/**
 * Electron-as-Node wrapper around the published dsh CLI. IPC shutdown is
 * translated into the CLI's SIGTERM path so Cordis disposal remains bounded
 * and consistent on Windows, where parent-delivered POSIX signals are not
 * available.
 */
import { createRequire } from 'node:module'
import { dirname, isAbsolute, join } from 'node:path'
import { pathToFileURL } from 'node:url'

interface ControlMessage { type: 'shutdown' }

function isShutdownMessage(value: unknown): value is ControlMessage {
  return typeof value === 'object' && value !== null
    && 'type' in value && value.type === 'shutdown'
}

let shutdownRequested = false
const requestShutdown = (): void => {
  shutdownRequested = true
  if (process.listenerCount('SIGTERM') > 0) process.emit('SIGTERM')
}
process.on('message', (message: unknown) => {
  if (isShutdownMessage(message)) requestShutdown()
})
process.on('disconnect', requestShutdown)
process.on('newListener', (event) => {
  if (event !== 'SIGTERM' || !shutdownRequested) return
  setImmediate(() => { process.emit('SIGTERM') })
})

const require = createRequire(import.meta.url)
const providedEntry = process.argv[2]
if (providedEntry !== undefined && !isAbsolute(providedEntry)) {
  throw new Error(`dsh desktop: CLI entry must be absolute, got ${JSON.stringify(providedEntry)}`)
}
const cliBin = providedEntry ?? join(dirname(require.resolve('@deepseek-ai/dsh/package.json')), 'lib', 'bin.js')
process.argv.splice(0, process.argv.length, process.execPath, cliBin, 'web', '--host', '127.0.0.1', '--port', '0')
await import(pathToFileURL(cliBin).href)
