/** Package a self-contained production dependency closure with Electron. */
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { cp, mkdir, readFile, rm } from 'node:fs/promises'
import { dirname, join, resolve, sep } from 'node:path'
import { packager } from '@electron/packager'
import { Arch, build as buildInstaller, Platform } from 'electron-builder'
import { withPreservedPnpmWorkspaceState } from './pnpm-workspace-state.ts'
import { materializeStagedLinks } from './staged-links.ts'

const root = resolve(import.meta.dirname, '../../..')
const artifacts = join(root, '.artifacts')
const staging = join(artifacts, 'desktop-stage')
const output = join(artifacts, 'desktop')
const pnpmWorkspaceState = join(root, 'node_modules', '.pnpm-workspace-state-v1.json')
const args = process.argv.slice(2)
const hostOnly = args.includes('--host-only')
const installer = args.includes('--installer')

if (hostOnly && installer) throw new Error('package-desktop: --host-only and --installer cannot be combined')
if (installer && (process.platform !== 'win32' || process.arch !== 'x64')) {
  throw new Error('package-desktop: the Windows installer requires a win32 x64 host')
}

function pnpmCommand(args: readonly string[]): Promise<void> {
  const npmExecPath = process.env.npm_execpath
  if (npmExecPath === undefined) throw new Error('package-desktop: run through pnpm so npm_execpath identifies the workspace package manager')
  return new Promise((resolvePromise, reject) => {
    const child = spawn(process.execPath, [npmExecPath, ...args], {
      cwd: root,
      stdio: 'inherit',
      windowsHide: true,
    })
    child.once('error', reject)
    child.once('exit', (code, signal) => {
      if (code === 0) resolvePromise()
      else reject(new Error(`package-desktop: pnpm exited with code ${String(code)} signal ${String(signal)}`))
    })
  })
}

function safeArtifactPath(path: string): void {
  if (!path.startsWith(`${artifacts}${sep}`)) {
    throw new Error(`package-desktop: refusing generated path outside ${artifacts}: ${path}`)
  }
}

/** Restore direct packages that legacy deploy leaves beside its source root. */
async function restoreLegacyHoists(): Promise<void> {
  const manifest = JSON.parse(await readFile(join(staging, 'package.json'), 'utf8')) as {
    dependencies?: Record<string, string>
  }
  const sourceNodeModules = resolve(import.meta.dirname, '../node_modules')
  const restored: string[] = []
  for (const dependency of Object.keys(manifest.dependencies ?? {}).sort()) {
    const destination = join(staging, 'node_modules', dependency)
    if (existsSync(destination)) continue
    const source = join(sourceNodeModules, dependency)
    if (!existsSync(source)) {
      throw new Error(`package-desktop: deployed dependency ${dependency} is absent from ${destination} and ${source}`)
    }
    await mkdir(dirname(destination), { recursive: true })
    const nestedNodeModules = join(source, 'node_modules')
    await cp(source, destination, {
      recursive: true,
      dereference: true,
      filter: path => path !== nestedNodeModules && !path.startsWith(nestedNodeModules + sep),
    })
    restored.push(dependency)
  }
  const missing = Object.keys(manifest.dependencies ?? {})
    .filter(dependency => !existsSync(join(staging, 'node_modules', dependency)))
  if (missing.length > 0) throw new Error(`package-desktop: staged dependencies remain missing: ${missing.join(', ')}`)
  if (restored.length > 0) console.log(`dsh desktop deploy: restored ${restored.join(', ')}`)
}

safeArtifactPath(staging)
safeArtifactPath(output)
await rm(staging, { recursive: true, force: true })
await withPreservedPnpmWorkspaceState(pnpmWorkspaceState, () => pnpmCommand([
  '--filter', '@deepseek-ai/dsh-desktop',
  'deploy', '--legacy', '--prod',
  // Deployment copies already-built artifacts; install lifecycle scripts are not part of the runtime closure.
  '--config.ignore-scripts=true',
  '--config.node-linker=hoisted',
  '--config.auto-install-peers=false',
  '--config.link-workspace-packages=true',
  staging,
]))
await restoreLegacyHoists()
await materializeStagedLinks(join(staging, 'node_modules'))
if (hostOnly) {
  console.log(`dsh desktop Host: ${staging}`)
} else {
  await rm(output, { recursive: true, force: true })
  const manifest = JSON.parse(await readFile(join(staging, 'package.json'), 'utf8')) as { version?: unknown }
  if (typeof manifest.version !== 'string') throw new Error('package-desktop: staged package has no version')
  const products = await packager({
    dir: staging,
    out: output,
    overwrite: true,
    prune: false,
    asar: false,
    name: 'DeepSeek Harness',
    executableName: 'deepseek-harness',
    appVersion: manifest.version,
    electronVersion: '43.4.0',
    ...(installer ? { platform: 'win32' as const, arch: 'x64' as const } : {}),
  })
  for (const product of products) console.log(`dsh desktop package: ${product}`)

  if (installer) {
    if (products.length !== 1) {
      throw new Error(`package-desktop: expected one Windows package for the installer, received ${String(products.length)}`)
    }
    const [product] = products
    if (product === undefined) throw new Error('package-desktop: Windows package path is missing')
    const installerProducts = await buildInstaller({
      projectDir: resolve(import.meta.dirname, '..'),
      config: resolve(import.meta.dirname, '../electron-builder.yml'),
      prepackaged: product,
      targets: Platform.WINDOWS.createTarget('nsis', Arch.x64),
      publish: 'never',
    })
    for (const installerProduct of installerProducts) console.log(`dsh desktop installer: ${installerProduct}`)
  }
}
