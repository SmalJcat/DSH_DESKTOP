# `@deepseek-ai/dsh-desktop`

English | [中文](README.zh.md)

This app presents the existing Web profile in an Electron window. The renderer loads an OS-assigned loopback URL; the main process starts and supervises the Host, restricts navigation to that Host origin, persists native window state, and performs bounded shutdown. The renderer therefore uses the existing HTTP/WebSocket Web carrier, not a second Electron IPC protocol. Its Host defaults the directory-picker interaction to `browse`, so the sidebar can list the active Session's files as well as add a Workspace without depending on a native dialog.

## Run

Build the workspace and start the desktop application:

```sh
pnpm run build:desktop
pnpm run dev:desktop
```

Create a hidden-window screenshot using the same Host and renderer startup path:

```sh
pnpm run screenshot:desktop
```

The default image is `.artifacts/dsh-desktop.png`. Direct Electron runs accept `--screenshot <path>`, `--width <pixels>`, and `--height <pixels>` after `lib/main.js`.

## Runtime and packaging

Desktop startup prepares a production dependency closure with `pnpm deploy --legacy --prod --config.ignore-scripts=true`, restores direct hoists required by the deployed manifest, and materializes staged junctions or symlinks before launching the Host. Packaging restores the root pnpm workspace-state file after deploy so staging cannot change the dependency mode used by later repository commands. The Host child starts `dsh web --host 127.0.0.1 --port 0` with `--expose-internals`; the flag is required by the Web profile's HMR service. `pnpm run verify-desktop-runtime-closure` checks the reachable workspace closure and its peer supply.

`pnpm run package:desktop` writes an unpacked Electron application under `.artifacts/desktop/`. `app/` stays outside ASAR so Cordis plugins and native dependencies resolve from ordinary deployed paths. Run the packaged executable after packaging to verify the production Host resolution path.

On Windows x64, `pnpm run package:desktop:installer` also writes an interactive per-user NSIS installer under `.artifacts/installer/`. The installer consumes the unpacked application without rebuilding its dependency closure, offers an installation-directory choice, creates Start menu and desktop shortcuts, and preserves application data during uninstall. A `desktop-v*` tag runs the Windows release workflow and publishes the installer with its SHA-256 checksum.

## Limitations

The desktop application binds the Host to loopback and does not provide remote Web access. The installer supports Windows x64 only and is not code-signed, so Windows may display an unknown-publisher warning. macOS and Linux installers, notarization, and automatic updates are not provided.
