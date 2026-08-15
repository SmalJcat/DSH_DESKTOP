import { lstat, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { materializeStagedLinks } from '../src/staged-links.ts'

const temporaryDirectories: string[] = []

async function temporaryDirectory(): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), 'dsh-desktop-links-'))
  temporaryDirectories.push(directory)
  return directory
}

async function linkDirectory(target: string, destination: string): Promise<void> {
  await symlink(target, destination, process.platform === 'win32' ? 'junction' : 'dir')
}

afterEach(async () => {
  await Promise.all(temporaryDirectories.splice(0).map(directory => rm(directory, { recursive: true, force: true })))
})

describe('desktop staged links', () => {
  it('materializes every package link without copying nested node_modules', async () => {
    const root = await temporaryDirectory()
    const nodeModules = join(root, 'stage', 'node_modules')
    const firstSource = join(root, 'sources', 'first')
    const secondSource = join(root, 'sources', 'second')
    await mkdir(join(nodeModules, '@scope'), { recursive: true })
    await mkdir(join(firstSource, 'node_modules', 'omitted'), { recursive: true })
    await mkdir(secondSource, { recursive: true })
    await writeFile(join(firstSource, 'package.json'), '{"name":"@scope/first"}\n')
    await writeFile(join(firstSource, 'node_modules', 'omitted', 'marker.txt'), 'omit')
    await writeFile(join(secondSource, 'package.json'), '{"name":"second"}\n')
    const first = join(nodeModules, '@scope', 'first')
    const second = join(nodeModules, 'second')
    await linkDirectory(firstSource, first)
    await linkDirectory(secondSource, second)

    await materializeStagedLinks(nodeModules)

    expect((await lstat(first)).isSymbolicLink()).toBe(false)
    expect((await lstat(second)).isSymbolicLink()).toBe(false)
    await expect(readFile(join(first, 'package.json'), 'utf8')).resolves.toContain('@scope/first')
    await expect(lstat(join(first, 'node_modules'))).rejects.toMatchObject({ code: 'ENOENT' })
  })

  it('removes the staged executable-link directory', async () => {
    const root = await temporaryDirectory()
    const nodeModules = join(root, 'stage', 'node_modules')
    const source = join(root, 'command')
    const bin = join(nodeModules, '.bin')
    await mkdir(source, { recursive: true })
    await mkdir(bin, { recursive: true })
    await writeFile(join(source, 'entry.js'), 'export {}\n')
    await linkDirectory(source, join(bin, 'command'))

    await materializeStagedLinks(nodeModules)

    await expect(lstat(bin)).rejects.toMatchObject({ code: 'ENOENT' })
  })
})
