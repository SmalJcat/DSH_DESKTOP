/**
 * Supervise the loopback Web Host used by the Electron renderer. The Host
 * runs in a separate Electron-as-Node process so its signal handlers and
 * plugin lifecycle remain isolated from the desktop main process.
 */
import { fork, spawn, type ChildProcess } from 'node:child_process'
import type { Readable } from 'node:stream'

/** Maximum time from process launch to the stable `dsh web:` readiness line. */
export const HOST_READY_TIMEOUT_MS = 60_000
/** Grace after the IPC shutdown request before process-tree termination. */
export const HOST_STOP_TIMEOUT_MS = 7_000

/** One Host process exit observation. */
export interface HostExit {
  code: number | null
  signal: NodeJS.Signals | null
}

/** Running Host plus the URL that became ready. */
export interface HostController {
  child: ChildProcess
  url: URL
  exited: Promise<HostExit>
  /** Coalesced graceful stop with a bounded process-tree fallback. */
  stop(): Promise<void>
}

/** Inputs for {@link startHostProcess}. */
export interface StartHostProcessOptions {
  executable: string
  modulePath: string
  moduleArguments?: readonly string[]
  cwd: string
  environment?: NodeJS.ProcessEnv
  readyTimeoutMs?: number
  stopTimeoutMs?: number
  onOutput?: (channel: 'stdout' | 'stderr', line: string) => void
}

const READY_LINE = /^dsh web: (http:\/\/127\.0\.0\.1:\d+)(?:\s|$)/

/**
 * Read the canonical loopback URL from one complete Host output line.
 * @param line - one stdout line without its newline.
 * @returns the ready URL, or `undefined` for ordinary Host output.
 */
export function parseHostReadiness(line: string): URL | undefined {
  const match = READY_LINE.exec(line)
  return match?.[1] === undefined ? undefined : new URL(match[1])
}

/** Deliver newline-delimited process output while retaining a final partial line. */
function bindLines(stream: Readable | null, consume: (line: string) => void): void {
  if (stream === null) return
  let pending = ''
  stream.setEncoding('utf8')
  stream.on('data', (chunk: string) => {
    pending += chunk
    for (;;) {
      const newline = pending.indexOf('\n')
      if (newline < 0) break
      consume(pending.slice(0, newline).replace(/\r$/, ''))
      pending = pending.slice(newline + 1)
    }
  })
  stream.on('end', () => {
    if (pending !== '') consume(pending.replace(/\r$/, ''))
  })
}

/** Wait for an exit that may already have happened. */
function observeExit(child: ChildProcess): Promise<HostExit> {
  if (child.exitCode !== null || child.signalCode !== null) {
    return Promise.resolve({ code: child.exitCode, signal: child.signalCode })
  }
  return new Promise((resolve) => {
    child.once('exit', (code, signal) => { resolve({ code, signal }) })
  })
}

/** Resolve after `milliseconds` and do not retain the Node event loop. */
function delay(milliseconds: number): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, milliseconds)
    timer.unref()
  })
}

/** Terminate a Host process tree after graceful disposal cannot complete. */
async function forceProcessTree(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return
  const pid = child.pid
  if (process.platform === 'win32' && pid !== undefined) {
    await new Promise<void>((resolve) => {
      const killer = spawn('taskkill.exe', ['/PID', String(pid), '/T', '/F'], {
        stdio: 'ignore',
        windowsHide: true,
      })
      killer.once('error', () => { child.kill('SIGKILL'); resolve() })
      killer.once('exit', () => { resolve() })
    })
    return
  }
  if (pid === undefined) {
    child.kill('SIGKILL')
    return
  }
  try {
    process.kill(-pid, 'SIGKILL')
  } catch (error) {
    // The group may have exited between the liveness check and the signal.
    if (error instanceof Error && 'code' in error && error.code === 'ESRCH') return
    child.kill('SIGKILL')
  }
}

/** Request bounded Host disposal, then terminate the process tree if needed. */
async function stopChild(child: ChildProcess, timeoutMs: number): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return
  const exited = observeExit(child)
  if (child.connected) {
    child.send({ type: 'shutdown' }, (error) => {
      // A closed IPC channel means the wrapper cannot translate the request;
      // process termination below still preserves the bounded stop contract.
      if (error !== null && child.exitCode === null && child.signalCode === null) child.kill('SIGTERM')
    })
  } else {
    child.kill('SIGTERM')
  }
  const graceful = await Promise.race([
    exited.then(() => true),
    delay(timeoutMs).then(() => false),
  ])
  if (graceful) return
  await forceProcessTree(child)
  await Promise.race([exited, delay(2_000)])
}

/**
 * Launch the desktop Host and wait for its stable readiness signal.
 * @param options - executable, wrapper module, environment, timeouts, and output observer.
 * @returns the running Host controller.
 */
export async function startHostProcess(options: StartHostProcessOptions): Promise<HostController> {
  const child = fork(options.modulePath, options.moduleArguments ?? [], {
    cwd: options.cwd,
    execArgv: ['--expose-internals'],
    env: {
      ...process.env,
      ...options.environment,
      ELECTRON_RUN_AS_NODE: '1',
    },
    execPath: options.executable,
    detached: process.platform !== 'win32',
    silent: true,
  })
  const exited = observeExit(child)
  const tail: string[] = []
  let settleReady: ((url: URL) => void) | undefined
  let rejectReady: ((error: Error) => void) | undefined
  const ready = new Promise<URL>((resolve, reject) => {
    settleReady = resolve
    rejectReady = reject
  })
  let settled = false
  const emitLine = (channel: 'stdout' | 'stderr', line: string): void => {
    tail.push(`[${channel}] ${line}`)
    if (tail.length > 40) tail.shift()
    options.onOutput?.(channel, line)
    if (channel !== 'stdout' || settled) return
    const url = parseHostReadiness(line)
    if (url === undefined) return
    settled = true
    settleReady?.(url)
  }
  bindLines(child.stdout, (line) => { emitLine('stdout', line) })
  bindLines(child.stderr, (line) => { emitLine('stderr', line) })
  child.once('error', (error) => {
    if (settled) return
    settled = true
    rejectReady?.(new Error(`dsh desktop: Host launch failed: ${error.message}`, { cause: error }))
  })
  void exited.then(({ code, signal }) => {
    if (settled) return
    settled = true
    const detail = tail.length === 0 ? 'no process output' : tail.join('\n')
    rejectReady?.(new Error(`dsh desktop: Host exited before readiness (code ${String(code)}, signal ${String(signal)}):\n${detail}`))
  })
  const timeoutMs = options.readyTimeoutMs ?? HOST_READY_TIMEOUT_MS
  const timeout = setTimeout(() => {
    if (settled) return
    settled = true
    const detail = tail.length === 0 ? 'no process output' : tail.join('\n')
    rejectReady?.(new Error(`dsh desktop: Host did not become ready within ${String(timeoutMs)}ms:\n${detail}`))
  }, timeoutMs)
  timeout.unref()

  let url: URL
  try {
    url = await ready
  } catch (error) {
    await stopChild(child, options.stopTimeoutMs ?? HOST_STOP_TIMEOUT_MS)
    throw error
  } finally {
    clearTimeout(timeout)
  }

  let stopping: Promise<void> | undefined
  return {
    child,
    url,
    exited,
    stop() {
      stopping ??= stopChild(child, options.stopTimeoutMs ?? HOST_STOP_TIMEOUT_MS)
      return stopping
    },
  }
}
