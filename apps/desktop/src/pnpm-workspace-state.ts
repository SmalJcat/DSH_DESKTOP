/** Preserve the repository dependency mode around pnpm legacy deploy operations. */
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'

function isMissing(error: unknown): boolean {
  return error instanceof Error && 'code' in error && error.code === 'ENOENT'
}

/**
 * Run an operation without retaining its update to the root pnpm workspace state.
 *
 * @param statePath - Absolute path to `.pnpm-workspace-state-v1.json`.
 * @param operation - Legacy deploy operation that may update the state file.
 * @returns The operation result after the original file state is restored.
 */
export async function withPreservedPnpmWorkspaceState<T>(
  statePath: string,
  operation: () => Promise<T>,
): Promise<T> {
  let original: Buffer | undefined
  try {
    original = await readFile(statePath)
  } catch (error) {
    if (!isMissing(error)) throw error
  }

  try {
    return await operation()
  } finally {
    if (original === undefined) {
      await rm(statePath, { force: true })
    } else {
      await mkdir(dirname(statePath), { recursive: true })
      await writeFile(statePath, original)
    }
  }
}
