/**
 * Electron main process for the DeepSeek Harness desktop application. It
 * supervises the existing loopback Web Host, owns native window state, and
 * keeps every renderer navigation inside the ready Host origin.
 */
import { readFileSync, renameSync, writeFileSync } from 'node:fs'
import { mkdir, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { app, BrowserWindow, dialog, nativeTheme, screen, shell } from 'electron'
import { startHostProcess, type HostController } from './host-process.ts'

const APP_TITLE = 'DeepSeek Harness'
const DEFAULT_WIDTH = 1_440
const DEFAULT_HEIGHT = 900
const MIN_WIDTH = 840
const MIN_HEIGHT = 600
const TITLE_BAR_HEIGHT = 48
const RENDERER_READY_TIMEOUT_MS = 20_000
const STATE_FILENAME = 'window-state.json'

interface WindowState {
  x?: number
  y?: number
  width: number
  height: number
  maximized: boolean
}

interface ScreenshotRequest {
  path: string
  width: number
  height: number
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function finiteInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && Number.isInteger(value)
}

/** Validate the durable window-state file before using it as native geometry. */
function parseWindowState(value: unknown): WindowState | undefined {
  if (!isRecord(value) || !finiteInteger(value.width) || !finiteInteger(value.height)
    || typeof value.maximized !== 'boolean') return undefined
  if (value.width < MIN_WIDTH || value.height < MIN_HEIGHT || value.width > 10_000 || value.height > 10_000) return undefined
  const state: WindowState = { width: value.width, height: value.height, maximized: value.maximized }
  if (finiteInteger(value.x) && finiteInteger(value.y)) {
    state.x = value.x
    state.y = value.y
  }
  return state
}

function statePath(): string {
  return join(app.getPath('userData'), STATE_FILENAME)
}

/** Load a valid visible window state, otherwise use the desktop default. */
function loadWindowState(): WindowState {
  let parsed: WindowState | undefined
  try {
    parsed = parseWindowState(JSON.parse(readFileSync(statePath(), 'utf8')) as unknown)
  } catch (error) {
    // A missing, unreadable, or partial preference is replaceable local UI state.
    if (!(error instanceof Error)) throw error
  }
  if (parsed === undefined || parsed.x === undefined || parsed.y === undefined) {
    return parsed ?? { width: DEFAULT_WIDTH, height: DEFAULT_HEIGHT, maximized: false }
  }
  const visible = screen.getAllDisplays().some(({ bounds }) => {
    const right = parsed.x as number + parsed.width
    const bottom = parsed.y as number + parsed.height
    return right > bounds.x && parsed.x as number < bounds.x + bounds.width
      && bottom > bounds.y && parsed.y as number < bounds.y + bounds.height
  })
  return visible ? parsed : { width: DEFAULT_WIDTH, height: DEFAULT_HEIGHT, maximized: parsed.maximized }
}

/** Atomically persist the normal bounds and maximized state. */
function saveWindowState(window: BrowserWindow): void {
  const bounds = window.getNormalBounds()
  const state: WindowState = { ...bounds, maximized: window.isMaximized() }
  const path = statePath()
  const temporary = `${path}.tmp`
  mkdir(dirname(path), { recursive: true }).then(() => {
    writeFileSync(temporary, `${JSON.stringify(state, null, 2)}\n`)
    renameSync(temporary, path)
  }).catch((error: unknown) => {
    console.warn(`dsh desktop: could not persist window state: ${error instanceof Error ? error.message : String(error)}`)
  })
}

function readFlag(argv: readonly string[], name: string): string | undefined {
  const index = argv.indexOf(name)
  if (index < 0) return undefined
  const value = argv[index + 1]
  if (value === undefined || value.startsWith('--')) throw new Error(`dsh desktop: ${name} requires a value`)
  return value
}

function dimension(argv: readonly string[], name: string, fallback: number): number {
  const raw = readFlag(argv, name)
  if (raw === undefined) return fallback
  const value = Number(raw)
  if (!Number.isInteger(value) || value < 320 || value > 10_000) {
    throw new Error(`dsh desktop: ${name} must be an integer from 320 to 10000, got ${JSON.stringify(raw)}`)
  }
  return value
}

function screenshotRequest(argv: readonly string[]): ScreenshotRequest | undefined {
  const path = readFlag(argv, '--screenshot')
  if (path === undefined) return undefined
  return {
    path: resolve(path),
    width: dimension(argv, '--width', DEFAULT_WIDTH),
    height: dimension(argv, '--height', DEFAULT_HEIGHT),
  }
}

function openExternal(target: string): void {
  let url: URL
  try {
    url = new URL(target)
  } catch {
    return
  }
  if (url.protocol === 'http:' || url.protocol === 'https:') void shell.openExternal(url.href)
}

function lockRenderer(window: BrowserWindow, origin: string): void {
  window.webContents.on('will-navigate', (event, target) => {
    if (new URL(target).origin === origin) return
    event.preventDefault()
    openExternal(target)
  })
  window.webContents.setWindowOpenHandler(({ url }) => {
    openExternal(url)
    return { action: 'deny' }
  })
  window.webContents.on('will-attach-webview', (event) => { event.preventDefault() })
  window.webContents.session.setPermissionCheckHandler(() => false)
  window.webContents.session.setPermissionRequestHandler((_contents, _permission, callback) => { callback(false) })
}

async function waitForRenderer(window: BrowserWindow): Promise<void> {
  const deadline = Date.now() + RENDERER_READY_TIMEOUT_MS
  while (Date.now() < deadline) {
    const ready = await window.webContents.executeJavaScript(
      `(() => {
        const frame = document.querySelector('[data-desktop="true"]')
        if (frame === null) return false
        const conversation = frame.querySelector('[data-phase="hero"], [data-phase="active"]')
        return conversation !== null && conversation.querySelector('[data-composer-card]') !== null
      })()`,
      true,
    ) as boolean
    if (ready) {
      await window.webContents.executeJavaScript('document.fonts?.ready ?? Promise.resolve()', true)
      await window.webContents.executeJavaScript(
        'new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))',
        true,
      )
      await new Promise((resolve) => { setTimeout(resolve, 500) })
      return
    }
    await new Promise((resolve) => { setTimeout(resolve, 100) })
  }
  throw new Error(`dsh desktop: renderer did not mount within ${String(RENDERER_READY_TIMEOUT_MS)}ms`)
}

async function createWindow(host: HostController, screenshot: ScreenshotRequest | undefined): Promise<BrowserWindow> {
  const persisted = screenshot === undefined
    ? loadWindowState()
    : { width: screenshot.width, height: screenshot.height, maximized: false }
  const window = new BrowserWindow({
    ...persisted.x === undefined || persisted.y === undefined ? {} : { x: persisted.x, y: persisted.y },
    width: persisted.width,
    height: persisted.height,
    ...screenshot === undefined ? { minWidth: MIN_WIDTH, minHeight: MIN_HEIGHT } : {},
    show: false,
    autoHideMenuBar: true,
    backgroundColor: '#181818',
    title: APP_TITLE,
    titleBarStyle: 'hidden',
    titleBarOverlay: {
      color: '#181818',
      symbolColor: '#afafaf',
      height: TITLE_BAR_HEIGHT,
    },
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      backgroundThrottling: false,
    },
  })
  window.setMenuBarVisibility(false)
  lockRenderer(window, host.url.origin)
  if (screenshot === undefined) {
    window.once('ready-to-show', () => { window.show() })
    window.on('close', () => { saveWindowState(window) })
  }
  try {
    const target = new URL(host.url)
    target.searchParams.set('dsh-desktop', '1')
    await window.loadURL(target.href)
    await waitForRenderer(window)
    if (persisted.maximized && screenshot === undefined) window.maximize()
    return window
  } catch (error) {
    if (!window.isDestroyed()) window.destroy()
    throw error
  }
}

async function capture(window: BrowserWindow, request: ScreenshotRequest): Promise<void> {
  const image = await window.webContents.capturePage()
  const png = image.toPNG()
  if (png.length < 1_024) throw new Error(`dsh desktop: captured image is unexpectedly small (${String(png.length)} bytes)`)
  await mkdir(dirname(request.path), { recursive: true })
  await writeFile(request.path, png)
  console.log(`dsh desktop screenshot: ${request.path}`)
}

const argv = process.argv.slice(1)
const screenshot = screenshotRequest(argv)
if (screenshot !== undefined) nativeTheme.themeSource = 'dark'
const instanceLock = app.requestSingleInstanceLock()
if (!instanceLock) {
  app.quit()
} else {
  let window: BrowserWindow | undefined
  let creatingWindow: Promise<BrowserWindow> | undefined
  let host: HostController | undefined
  let hostStopped = false
  let quitting = false

  const stopHost = async (): Promise<void> => {
    if (host === undefined || hostStopped) return
    hostStopped = true
    await host.stop()
  }

  const reportWindowFailure = (error: unknown): void => {
    const message = error instanceof Error ? error.stack ?? error.message : String(error)
    console.error(message)
    dialog.showErrorBox(APP_TITLE, message)
    void stopHost()
      .catch((stopError: unknown) => {
        console.error(`dsh desktop: Host shutdown failed after window error: ${stopError instanceof Error ? stopError.message : String(stopError)}`)
      })
      .finally(() => { app.quit() })
  }

  const openWindow = (): void => {
    if (window !== undefined || host === undefined || creatingWindow !== undefined) return
    const pending = createWindow(host, undefined)
    creatingWindow = pending
    void pending
      .then((created) => {
        if (quitting) {
          created.destroy()
          return
        }
        window = created
      })
      .catch(reportWindowFailure)
      .finally(() => {
        if (creatingWindow === pending) creatingWindow = undefined
      })
  }

  app.on('second-instance', () => {
    if (window === undefined) return
    if (window.isMinimized()) window.restore()
    window.show()
    window.focus()
  })
  app.on('activate', () => {
    openWindow()
  })
  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit()
    else window = undefined
  })
  app.on('before-quit', (event) => {
    if (host === undefined || hostStopped) return
    event.preventDefault()
    if (quitting) return
    quitting = true
    void stopHost().finally(() => { app.quit() })
  })

  const run = async (): Promise<void> => {
    await app.whenReady()
    const wrapper = fileURLToPath(new URL('./host-wrapper.js', import.meta.url))
    const developmentHost = app.isPackaged ? {} : {
      moduleArguments: [fileURLToPath(new URL('../../../.artifacts/desktop-stage/node_modules/@deepseek-ai/dsh/lib/bin.js', import.meta.url))],
    }
    host = await startHostProcess({
      executable: process.execPath,
      modulePath: wrapper,
      ...developmentHost,
      cwd: process.cwd(),
      // The desktop sidebar includes the current-workspace file browser. Keep
      // its Host interaction on the in-app browse capability; ordinary Web
      // launches retain the adaptive native chooser when no override exists.
      environment: {
        DSH_DIRECTORY_PICKER_MODE: process.env.DSH_DIRECTORY_PICKER_MODE ?? 'browse',
      },
      onOutput(channel, line) {
        const output = channel === 'stdout' ? process.stdout : process.stderr
        output.write(`${line}\n`)
      },
    })
    void host.exited.then(({ code, signal }) => {
      if (hostStopped || quitting) return
      hostStopped = true
      const message = `The local Host stopped unexpectedly (code ${String(code)}, signal ${String(signal)}).`
      if (screenshot !== undefined) {
        console.error(message)
        app.exit(1)
        return
      }
      dialog.showErrorBox(APP_TITLE, message)
      app.quit()
    })
    window = await createWindow(host, screenshot)
    if (screenshot !== undefined) {
      try {
        await capture(window, screenshot)
      } finally {
        if (!window.isDestroyed()) window.destroy()
        window = undefined
      }
      await stopHost()
      app.quit()
    }
  }

  void run().catch(async (error: unknown) => {
    const message = error instanceof Error ? error.stack ?? error.message : String(error)
    console.error(message)
    if (app.isReady() && screenshot === undefined) dialog.showErrorBox(APP_TITLE, message)
    await stopHost()
    app.exit(1)
  })
}
