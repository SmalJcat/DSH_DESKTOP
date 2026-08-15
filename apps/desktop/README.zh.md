# `@deepseek-ai/dsh-desktop`

[English](README.md) | 中文

此应用在 Electron 窗口中呈现现有 Web profile。渲染器加载操作系统分配的 loopback URL；主进程启动并监管 Host、把导航限制在 Host origin 内、持久化原生窗口状态并执行有界关闭。因此渲染器使用现有 HTTP/WebSocket Web 载体，不另造 Electron IPC 协议。桌面 Host 默认使用 `browse` 目录交互，因此侧栏既能列出当前 Session 的文件，也能添加工作区，不依赖原生对话框。

## Run

构建 workspace 并启动桌面应用：

```sh
pnpm run build:desktop
pnpm run dev:desktop
```

使用同一 Host 与渲染器启动路径生成隐藏窗口截图：

```sh
pnpm run screenshot:desktop
```

默认图片为 `.artifacts/dsh-desktop.png`。直接运行 Electron 时，在 `lib/main.js` 后传入 `--screenshot <path>`、`--width <pixels>` 和 `--height <pixels>`。

## Runtime and packaging

桌面启动用 `pnpm deploy --legacy --prod --config.ignore-scripts=true` 准备生产依赖闭包，恢复部署清单所需的直接 hoist，并在启动 Host 前把暂存的 junction 或 symlink 实体化。打包流程会在 deploy 后恢复根 pnpm workspace-state 文件，避免暂存过程改变后续仓库命令使用的依赖模式。Host 子进程以 `--expose-internals` 启动 `dsh web --host 127.0.0.1 --port 0`；Web profile 的 HMR service 要求这个参数。`pnpm run verify-desktop-runtime-closure` 检查可达 workspace 闭包及其 peer 供给。

`pnpm run package:desktop` 在 `.artifacts/desktop/` 下写出未打包进 ASAR 的 Electron 应用。`app/` 保持普通目录，使 Cordis 插件和原生依赖从部署路径解析。打包后启动实际 executable，以验证生产 Host 解析路径。

在 Windows x64 上，`pnpm run package:desktop:installer` 还会在 `.artifacts/installer/` 下写出交互式的当前用户 NSIS 安装器。安装器直接使用未打包应用，不重新构建其依赖闭包；用户可以选择安装目录，并会获得开始菜单和桌面快捷方式，卸载时保留应用数据。`desktop-v*` tag 会运行 Windows 发布工作流，并发布安装器及其 SHA-256 校验和。

## Limitations

桌面应用把 Host 绑定到 loopback，不提供远程 Web 访问。安装器仅支持 Windows x64，且尚未进行代码签名，因此 Windows 可能显示未知发布者警告。目前不提供 macOS 与 Linux 安装器、公证或自动更新。
