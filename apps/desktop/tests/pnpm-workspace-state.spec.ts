import { lstat, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { withPreservedPnpmWorkspaceState } from '../src/pnpm-workspace-state.ts'

const temporaryDirectories: string[] = []

async function temporaryStatePath(): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), 'dsh-desktop-pnpm-state-'))
  temporaryDirectories.push(directory)
  return join(directory, 'node_modules', '.pnpm-workspace-state-v1.json')
}

afterEach(async () => {
  await Promise.all(temporaryDirectories.splice(0).map(directory => rm(directory, { recursive: true, force: true })))
})

describe('pnpm workspace-state preservation', () => {
  it('restores the original bytes after a successful operation', async () => {
    const statePath = await temporaryStatePath()
    const original = Buffer.from('{"production":false}\n')
    await mkdir(join(statePath, '..'), { recursive: true })
    await writeFile(statePath, original)

    const result = await withPreservedPnpmWorkspaceState(statePath, async () => {
      await writeFile(statePath, '{"production":true}\n')
      return 42
    })

    expect(result).toBe(42)
    await expect(readFile(statePath)).resolves.toEqual(original)
  })

  it('removes a state file created by the operation', async () => {
    const statePath = await temporaryStatePath()

    await withPreservedPnpmWorkspaceState(statePath, async () => {
      await mkdir(join(statePath, '..'), { recursive: true })
      await writeFile(statePath, '{"production":true}\n')
    })

    await expect(lstat(statePath)).rejects.toMatchObject({ code: 'ENOENT' })
  })

  it('restores the original bytes when the operation rejects', async () => {
    const statePath = await temporaryStatePath()
    const original = Buffer.from('{"production":false}\n')
    await mkdir(join(statePath, '..'), { recursive: true })
    await writeFile(statePath, original)

    await expect(withPreservedPnpmWorkspaceState(statePath, async () => {
      await writeFile(statePath, '{"production":true}\n')
      throw new Error('deploy failed')
    })).rejects.toThrow('deploy failed')

    await expect(readFile(statePath)).resolves.toEqual(original)
  })
})
