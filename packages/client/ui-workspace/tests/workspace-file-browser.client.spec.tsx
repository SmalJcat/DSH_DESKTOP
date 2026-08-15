// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { DirectoryListing } from '@deepseek-ai/dsh-client-runtime/client'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import { zh as commonZh } from '@deepseek-ai/dsh-client-locale/src/locales/zh.ts'
import type { WorkspaceFileBrowserProps } from '../src/client/WorkspaceFileBrowser.tsx'
import { WorkspaceFileBrowser } from '../src/client/WorkspaceFileBrowser.tsx'
import { zh } from '../src/client/locales.ts'

afterEach(cleanup)

const ROOT = '/workspace'
const SRC = `${ROOT}/src`
const README = `${ROOT}/README.md`
const APP = `${SRC}/app.ts`
const t: WorkspaceFileBrowserProps['t'] = makeTranslate(zh, commonZh)

function crumbs(path: string): DirectoryListing['crumbs'] {
  if (path === ROOT) return [
    { name: '/', path: '/', hidden: false },
    { name: 'workspace', path: ROOT, hidden: false },
  ]
  return [
    { name: '/', path: '/', hidden: false },
    { name: 'workspace', path: ROOT, hidden: false },
    { name: 'src', path: SRC, hidden: false },
  ]
}

function listing(path: string, overrides: Partial<DirectoryListing> = {}): DirectoryListing {
  return {
    path,
    home: ROOT,
    crumbs: crumbs(path),
    entries: path === ROOT ? [{ name: 'src', path: SRC, hidden: false }] : [],
    files: path === ROOT
      ? [{ name: 'README.md', path: README, hidden: false }]
      : [{ name: 'app.ts', path: APP, hidden: false }],
    truncated: false,
    ...overrides,
  }
}

function mount(overrides: Partial<WorkspaceFileBrowserProps> = {}) {
  const listDirectory = vi.fn(async (path?: string, _signal?: AbortSignal) => listing(path ?? ROOT))
  const openPath = vi.fn(async (_path: string) => {})
  const props: WorkspaceFileBrowserProps = {
    rootPath: ROOT,
    listDirectory,
    openPath,
    t,
    ...overrides,
  }
  const view = render(<WorkspaceFileBrowser {...props} />)
  return { view, props, listDirectory, openPath }
}

describe('WorkspaceFileBrowser', () => {
  it('loads the current directory and renders folders before files', async () => {
    const browser = mount()
    await waitFor(() => { expect(screen.getByText('README.md')).toBeTruthy() })
    expect(browser.listDirectory).toHaveBeenCalledWith(ROOT, expect.any(AbortSignal))
    expect(screen.getByText('src')).toBeTruthy()
    expect(screen.getByRole('tree', { name: '当前工作目录文件' })).toBeTruthy()
    expect(screen.getByRole('button', { name: '返回上级目录' })).toHaveProperty('disabled', true)
  })

  it('enters a folder and returns only to the workspace root', async () => {
    const browser = mount()
    await waitFor(() => { expect(screen.getByText('src')).toBeTruthy() })

    fireEvent.click(screen.getByRole('treeitem', { name: '打开文件夹 src' }))
    await waitFor(() => { expect(screen.getByText('app.ts')).toBeTruthy() })
    expect(browser.listDirectory).toHaveBeenLastCalledWith(SRC, expect.any(AbortSignal))

    fireEvent.click(screen.getByRole('button', { name: '返回上级目录' }))
    await waitFor(() => { expect(screen.getByText('README.md')).toBeTruthy() })
    expect(browser.listDirectory).toHaveBeenLastCalledWith(ROOT, expect.any(AbortSignal))

    const calls = browser.listDirectory.mock.calls.length
    fireEvent.click(screen.getByRole('button', { name: '返回上级目录' }))
    expect(browser.listDirectory.mock.calls).toHaveLength(calls)
  })

  it('opens a file with the Host opener and reports opener failures', async () => {
    const browser = mount()
    await waitFor(() => { expect(screen.getByText('README.md')).toBeTruthy() })
    fireEvent.click(screen.getByRole('treeitem', { name: '打开文件 README.md' }))
    await waitFor(() => { expect(browser.openPath).toHaveBeenCalledWith(README) })

    const failure = new Error('default app unavailable')
    browser.openPath.mockRejectedValueOnce(failure)
    fireEvent.click(screen.getByRole('treeitem', { name: '打开文件 README.md' }))
    await waitFor(() => { expect(screen.getByRole('alert').textContent).toContain(failure.message) })
  })

  it('handles no workspace, empty listings, truncation, failures, and refresh', async () => {
    const noRoot = mount({ rootPath: undefined })
    expect(screen.getByText('当前没有工作目录')).toBeTruthy()
    expect(noRoot.listDirectory).not.toHaveBeenCalled()
    noRoot.view.unmount()

    const empty = mount({
      listDirectory: vi.fn(async () => listing(ROOT, { entries: [], files: [] })),
    })
    await waitFor(() => { expect(screen.getByText('目录为空')).toBeTruthy() })
    empty.view.unmount()

    const cut = mount({
      listDirectory: vi.fn(async () => listing(ROOT, { truncated: true })),
    })
    await waitFor(() => { expect(screen.getByText('目录内容过多，仅显示部分项目')).toBeTruthy() })
    cut.view.unmount()

    const failedLister = vi.fn(async (): Promise<DirectoryListing> => { throw new Error('directory unavailable') })
    mount({ listDirectory: failedLister })
    await waitFor(() => { expect(screen.getByRole('alert').textContent).toContain('directory unavailable') })
    failedLister.mockResolvedValueOnce(listing(ROOT))
    fireEvent.click(screen.getByRole('button', { name: '刷新目录' }))
    await waitFor(() => { expect(screen.getByText('README.md')).toBeTruthy() })
  })
})
