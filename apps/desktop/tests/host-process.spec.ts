import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { parseHostReadiness, startHostProcess } from '../src/host-process.ts'

describe('desktop Host process', () => {
  it('accepts only the canonical loopback readiness line', () => {
    expect(parseHostReadiness('dsh web: http://127.0.0.1:3080')?.href).toBe('http://127.0.0.1:3080/')
    expect(parseHostReadiness('dsh web: http://localhost:3080')).toBeUndefined()
    expect(parseHostReadiness('prefix dsh web: http://127.0.0.1:3080')).toBeUndefined()
  })

  it('waits for readiness and stops over IPC', async () => {
    const modulePath = fileURLToPath(new URL('./fixtures/host-child.mjs', import.meta.url))
    const output: string[] = []
    const host = await startHostProcess({
      executable: process.execPath,
      modulePath,
      moduleArguments: ['fixture-token'],
      cwd: process.cwd(),
      readyTimeoutMs: 2_000,
      stopTimeoutMs: 2_000,
      onOutput: (_channel, line) => { output.push(line) },
    })
    expect(host.url.href).toBe('http://127.0.0.1:45678/')
    expect(output).toContain('host execArgv: ["--expose-internals"]')
    expect(output).toContain('host arguments: ["fixture-token"]')
    await host.stop()
    await expect(host.exited).resolves.toEqual({ code: 0, signal: null })
  })
})
