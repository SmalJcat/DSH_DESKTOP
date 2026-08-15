/**
 * The sidebar's current-workspace file view. It lists one Host directory level
 * at a time, keeps navigation inside the current session directory, and hands
 * file rows to the Host opener. Directory selection remains owned by the
 * directory-picker dialog; this component only reads the shared listing feed.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import {
  IconChevronLeftOutline14, IconChevronRightOutline14, IconCodeOutline16,
  IconFolderOpenOutline16, IconRefreshOutline16, Tooltip,
} from '@deepseek-ai/dsh-client-ui-primitives'
import type { DirectoryEntry, DirectoryListing } from '@deepseek-ai/dsh-client-runtime/client'
import type { TranslateNS } from '@deepseek-ai/dsh-client-ui-slots'
import css from './WorkspaceFileBrowser.module.css'

/** Props for the current-workspace file view. */
export interface WorkspaceFileBrowserProps {
  /** Current session directory. Undefined means no session directory is selected. */
  rootPath: string | undefined
  /** List one Host directory level. */
  listDirectory: (path?: string, signal?: AbortSignal) => Promise<DirectoryListing>
  /** Hand a file path to the Host's default application. */
  openPath: (path: string) => Promise<void>
  /** Workspace namespace translations. */
  t: TranslateNS<'workspace'>
}

/** Strip trailing separators while retaining a filesystem root. */
function trimTrailingSeparators(path: string): string {
  const trimmed = path.replace(/[\\/]+$/, '')
  return trimmed === '' ? path : trimmed
}

/** Compare paths using the host's case-insensitive Windows convention when visible. */
function samePath(left: string, right: string): boolean {
  const windows = left.includes('\\') || right.includes('\\') || /^[A-Za-z]:/.test(left) || /^[A-Za-z]:/.test(right)
  const a = trimTrailingSeparators(left)
  const b = trimTrailingSeparators(right)
  return windows ? a.toLowerCase() === b.toLowerCase() : a === b
}

/** Render one directory or file row. */
function FileRow({ entry, directory, onOpenDirectory, onOpenFile, disabled, t }: {
  entry: DirectoryEntry
  directory: boolean
  onOpenDirectory: (path: string) => void
  onOpenFile: (path: string) => void
  disabled: boolean
  t: TranslateNS<'workspace'>
}) {
  return (
    <button
      type="button"
      className={css.row}
      role="treeitem"
      disabled={disabled}
      title={entry.path}
      onClick={() => { (directory ? onOpenDirectory : onOpenFile)(entry.path) }}
      aria-label={directory ? t('files.folder', { name: entry.name }) : t('files.open', { name: entry.name })}
    >
      {directory
        ? <IconFolderOpenOutline16 size={16} className={css.folderIcon} />
        : <IconCodeOutline16 size={16} className={css.fileIcon} />}
      <span className={css.rowName}>{entry.name}</span>
      {directory && <IconChevronRightOutline14 size={12} className={css.rowHint} />}
    </button>
  )
}

/**
 * Render the sidebar file browser.
 * @param props - current directory and Host operations.
 * @returns the file-tree region.
 */
export function WorkspaceFileBrowser({ rootPath, listDirectory, openPath, t }: WorkspaceFileBrowserProps) {
  const [path, setPath] = useState(rootPath)
  const [listing, setListing] = useState<DirectoryListing | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const requestSeq = useRef(0)
  const controller = useRef<AbortController | null>(null)

  const load = useCallback((target: string) => {
    controller.current?.abort()
    const nextController = new AbortController()
    controller.current = nextController
    const seq = ++requestSeq.current
    setPath(target)
    setLoading(true)
    setError(null)
    listDirectory(target, nextController.signal).then((next) => {
      if (seq !== requestSeq.current || nextController.signal.aborted) return
      setListing(next)
      setLoading(false)
    }, (reason: unknown) => {
      if (seq !== requestSeq.current || nextController.signal.aborted) return
      setListing(null)
      setLoading(false)
      setError(reason instanceof Error ? reason.message : String(reason))
    })
  }, [listDirectory])

  useEffect(() => {
    controller.current?.abort()
    requestSeq.current += 1
    setError(null)
    setListing(null)
    setPath(rootPath)
    if (rootPath !== undefined && rootPath.trim() !== '') load(rootPath)
    return () => { controller.current?.abort() }
  }, [load, rootPath])

  const goUp = (): void => {
    if (listing === null || rootPath === undefined || samePath(path ?? '', rootPath)) return
    const currentIndex = listing.crumbs.findIndex(crumb => samePath(crumb.path, listing.path))
    const rootIndex = listing.crumbs.findIndex(crumb => samePath(crumb.path, rootPath))
    if (currentIndex <= 0 || rootIndex < 0 || currentIndex <= rootIndex) return
    const parent = listing.crumbs[currentIndex - 1]
    if (parent !== undefined && currentIndex - 1 >= rootIndex) load(parent.path)
  }

  const openFile = (filePath: string): void => {
    setError(null)
    openPath(filePath).catch((reason: unknown) => {
      setError(reason instanceof Error ? reason.message : String(reason))
    })
  }

  if (rootPath === undefined || rootPath.trim() === '') {
    return <div className={css.empty} role="status">{t('files.noWorkspace')}</div>
  }

  const entries = listing?.entries ?? []
  const files = listing?.files ?? []
  const hasRows = entries.length > 0 || files.length > 0
  const currentLabel = path === undefined ? rootPath : path

  return (
    <div className={css.browser}>
      <div className={css.pathBar}>
        <Tooltip label={t('files.parent')} side="bottom" delayMs={500}>
          <button
            type="button"
            className={css.pathButton}
            aria-label={t('files.parent')}
            disabled={loading || samePath(currentLabel, rootPath)}
            onClick={goUp}
          >
            <IconChevronLeftOutline14 size={14} />
          </button>
        </Tooltip>
        <span className={css.pathLabel} title={currentLabel}>{currentLabel}</span>
        <Tooltip label={t('files.refresh')} side="bottom" delayMs={500}>
          <button
            type="button"
            className={css.pathButton}
            aria-label={t('files.refresh')}
            disabled={loading}
            onClick={() => { load(currentLabel) }}
          >
            <IconRefreshOutline16 size={14} />
          </button>
        </Tooltip>
      </div>
      {loading && <div className={css.status} role="status">{t('files.loading')}</div>}
      {error !== null && <div className={css.error} role="alert">{error}</div>}
      {!loading && error === null && listing !== null && !hasRows
        && <div className={css.empty} role="status">{t('files.empty')}</div>}
      {!loading && listing !== null && hasRows && (
        <div className={css.rows} role="tree" aria-label={t('files.tree')}>
          {entries.map(entry => (
            <FileRow
              key={entry.path}
              entry={entry}
              directory
              disabled={loading}
              onOpenDirectory={load}
              onOpenFile={openFile}
              t={t}
            />
          ))}
          {files.map(entry => (
            <FileRow
              key={entry.path}
              entry={entry}
              directory={false}
              disabled={loading}
              onOpenDirectory={load}
              onOpenFile={openFile}
              t={t}
            />
          ))}
        </div>
      )}
      {listing?.truncated === true && <div className={css.status} role="status">{t('files.truncated')}</div>}
    </div>
  )
}
