# Agent Note: Sidebar workspace file browser

Status: implemented

English | [中文](2026-08-15-sidebar-workspace-file-browser.zh.md)

## Problem

The sidebar exposes Workspace and Session navigation but does not show the filesystem rooted at the active Session's working directory. Operators must leave the application to inspect that directory, while the existing browse capability reports directories only and therefore cannot support a file list without changing its response contract.

## Decision

The sidebar has a local Sessions/Files mode switch. Files mode resolves its root from the current Session's `cwd`, then falls back to the recent Workspace path when no current Session directory exists. It lists one level at a time through `WorkspaceRuntime.listDirectory`, enters directory rows, prevents parent navigation above that root, refreshes the current level on demand, and hands file rows to `WorkspaceRuntime.openPath`. The collapsed rail retains the switch and expands the sidebar before showing the selected mode. Search, Session ordering, and Workspace creation controls remain Session-mode actions; their state survives a round trip through Files mode.

`DirectoryListing.entries` remains the directory-only array consumed by the directory-selection dialog. A new optional `files` array carries regular-file rows through the directory-picker seam and Host API schema. The browse backend returns both arrays, follows symlinks to regular files or directories, skips broken links and special entries, and applies one `maxEntries` limit to the combined name-sorted level. Keeping `files` optional permits directory-only providers and existing fixtures to remain valid.

## Alternatives considered

**Mix files into `entries`.** The directory-selection dialog treats every `entries` row as enterable. A mixed array would require a discriminant migration across existing consumers and could turn a file click into an invalid directory navigation.

**Add a sidebar-specific filesystem RPC.** A second listing method would duplicate path validation, abort behavior, symlink policy, truncation, and wire schemas already owned by the directory-picker browse capability.

**Load a recursive tree.** Recursive enumeration increases latency and wire volume for large repositories and complicates cancellation. One-level navigation bounds each request and matches the existing Host listing primitive.

**Construct child paths in the browser.** Host-provided absolute paths preserve platform spelling and prevent client-side separator or normalization errors.

## Consequences

The sidebar can inspect the current workspace without changing the selected Session, and opening a file uses the operating system's configured application rather than embedding an editor. Host opener failures, unreadable directories, empty levels, and truncated levels remain visible in the file view. The listing wire may carry more data, but its shared limit bounds directory and file rows together. Directory-picker consumers continue to read only `entries`, while file-aware consumers opt into `files`. The desktop Host selects the browse interaction explicitly so Windows' native chooser does not leave the sidebar without a listing capability; ordinary Web deployments retain adaptive selection unless they set the same mode override.
