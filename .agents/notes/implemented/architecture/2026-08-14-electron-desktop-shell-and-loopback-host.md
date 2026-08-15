# Agent Note: Electron desktop shell and loopback Host

Status: implemented

English | [中文](2026-08-14-electron-desktop-shell-and-loopback-host.zh.md)

This note partially supersedes the Electron transport reservations in the [GUI layering and RPC protocol note](2026-07-19-gui-layering-and-rpc-protocol.md), the [web client architecture note](2026-07-19-gui-web-client-architecture.md), and the [client plugin loading note](2026-07-23-client-plugin-loading-model.md). Those notes remain authoritative for the channel-independent RPC model, client object layer, and plugin graph.

## Problem

The Harness needs a native desktop window that presents the existing Web GUI with Codex-style desktop chrome while retaining the assembled Web profile, model-visible behavior, and RPC transcript semantics. A native shell also has to own process startup, renderer security, window persistence, packaging, and bounded shutdown without making those responsibilities part of the browser packages.

## Decision

### Runtime topology

`apps/desktop` is an Electron main process around the existing `dsh web` profile. The main process starts a separate Electron-as-Node Host child with `--expose-internals`, passes `web --host 127.0.0.1 --port 0`, and accepts readiness only from the canonical `dsh web: http://127.0.0.1:<port>` line. The child remains a separate process so Cordis disposal, signal handling, and Host failures do not run inside the native window process.

The renderer loads the OS-assigned loopback URL with `dsh-desktop=1`. It uses the existing Web client packages and Web carrier, including HTTP unary calls and WebSocket downlinks; Electron does not add an IPC API client. The main process restricts navigation and new windows to the ready Host origin, disables webviews and renderer permissions, and opens external HTTP(S) targets through the operating system.

The shell enforces one application instance, restores validated normal bounds and maximized state from `window-state.json`, and keeps a single in-flight window creation on macOS activation. A failed load or readiness wait destroys the hidden window before reporting the error. Host shutdown first sends the wrapper's IPC request and then uses `taskkill /T` on Windows or a POSIX process-group signal elsewhere; screenshot mode reports failures on stderr and exits without a blocking native dialog.

### Packaging and screenshots

Desktop packaging deploys the workspace dependency closure with pnpm's legacy layout and `--config.ignore-scripts=true`; deployment copies already-built artifacts, while install lifecycle scripts can require development-only packages. Because pnpm legacy deploy records deploy settings against the root workspace state, packaging snapshots `.pnpm-workspace-state-v1.json` and restores its original bytes after deploy succeeds or rejects. It restores direct hoists required by the deployed manifest and materializes staged junctions/symlinks before Electron Packager runs. The unpacked application keeps `app/` outside ASAR because the Host resolves Cordis plugins and native dependencies from the deployed filesystem. `verify-desktop-runtime-closure` checks the reachable closure and its peer supply separately from the root-supplied runtime graph.

On Windows x64, electron-builder consumes that prepackaged directory and creates an interactive per-user NSIS installer without rebuilding or pruning the application. The installer allows an installation-directory choice, creates Start menu and desktop shortcuts, and retains application data during uninstall.

The hidden `--screenshot` path uses the same Host and renderer as the visible application. It waits for the desktop frame, a hero or active conversation phase, the Composer, loaded fonts, two animation frames, and a short settling interval before capturing PNG bytes. This makes generated screenshots an executable startup check rather than a static mock.

### Distribution

The Windows release workflow builds the installer on manual dispatch and `desktop-v*` tags. A tag run creates or updates the matching GitHub Release and uploads the installer together with its SHA-256 checksum. The installer remains unsigned during developer preview.

## Alternatives considered

**Electron IPC as the desktop carrier.** The protocol deliberately supports carrier replacement, but the shipped shell keeps the WebApiClient and the Web profile over loopback. This reuses the tested Web composition and avoids a second renderer protocol while leaving IPC available for a future product decision.

**Embedding the Host in the Electron main process.** A shared process would couple Cordis teardown and Host signal behavior to BrowserWindow lifetime and would make a failed plugin composition harder to isolate. The supervised child preserves the existing Host lifecycle and a clear failure owner.

**A separate desktop-only renderer package.** Duplicating the Web object/UI layer would create a second source for session projections and model-visible strings. The desktop window is a native shell around the existing renderer, so visual changes stay in the client packages.

**ASAR packaging for the deployed app.** Dynamic plugin resolution and native module loading require ordinary filesystem paths in the staged runtime. The unpacked package is explicit about that requirement, and the NSIS build wraps the same prepackaged directory instead of changing its filesystem layout.

## Consequences

The desktop application is local-only: the Host binds loopback and the renderer cannot navigate to arbitrary origins, while external links leave through the OS. The implementation adds a native process, an ephemeral local port, a persisted window-state file, and packaging work for the dependency closure, but it does not fork the Web RPC protocol or the client plugin graph. Electron-specific lifecycle code remains in `apps/desktop`; layout, conversation behavior, and Codex-style presentation remain in `packages/client`. Distribution currently adds one unsigned Windows x64 installer and no automatic update channel.

## Verification

`pnpm run test:desktop` covers Host readiness/IPC shutdown, staged-link materialization, and pnpm workspace-state restoration after success, rejection, and an initially absent state file. `pnpm --filter @deepseek-ai/dsh-desktop run build` and `pnpm run verify-desktop-runtime-closure` validate the desktop artifact and reachable dependency graph. The hidden Electron screenshot command has been run at wide and narrow viewports, and a real loopback Browser session has exercised sidebar collapse, mode selection, Escape dismissal, and narrow-viewport overflow checks. A real NSIS package has completed silent installation, launched its installed executable through the screenshot path, and completed silent uninstall. There is no native Electron event harness for macOS `activate`; the single-flight and rejection path is kept local and the real Electron startup/screenshot path covers the renderer lifecycle.
