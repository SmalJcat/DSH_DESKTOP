# Agent Note: Electron 桌面壳与 loopback Host

Status: implemented

[English](2026-08-14-electron-desktop-shell-and-loopback-host.md) | 中文

本笔记部分取代[GUI 分层与 RPC 协议笔记](2026-07-19-gui-layering-and-rpc-protocol.md)、[Web 客户端架构笔记](2026-07-19-gui-web-client-architecture.md)和[客户端插件装载笔记](2026-07-23-client-plugin-loading-model.md)中关于 Electron 传输的预留。上述笔记关于通道无关 RPC 模型、客户端对象层和插件图的内容仍是权威。

## Problem

Harness 需要一个原生桌面窗口，以 Codex 风格的桌面 chrome 呈现现有 Web GUI，同时保留组装后的 Web profile、模型可见行为和 RPC transcript 语义。原生壳还必须负责进程启动、渲染器安全、窗口持久化、打包和有界关闭，且这些职责不能进入浏览器包。

## Decision

### Runtime topology

`apps/desktop` 是现有 `dsh web` profile 外面的 Electron 主进程。主进程用 `--expose-internals` 启动独立的 Electron-as-Node Host 子进程，传入 `web --host 127.0.0.1 --port 0`，并且只接受规范的 `dsh web: http://127.0.0.1:<port>` 输出行作为 ready 信号。子进程保持独立，使 Cordis 释放、信号处理和 Host 故障不在原生窗口进程内运行。

渲染器加载带 `dsh-desktop=1` 的操作系统分配 loopback URL。它使用现有 Web client 包和 Web 载体，包括 HTTP unary 调用与 WebSocket 下行；Electron 不增加 IPC API client。主进程把导航和新窗口限制在 ready Host 的 origin 内，禁用 webview 与渲染器权限，并通过操作系统打开外部 HTTP(S) 目标。

壳保证应用单实例，从 `window-state.json` 恢复经过校验的普通边界和最大化状态，并在 macOS activate 时保持单个进行中的窗口创建。加载或 readiness 等待失败会先销毁隐藏窗口，再报告错误。Host 关闭先发送 wrapper 的 IPC 请求，然后在 Windows 使用 `taskkill /T`、在 POSIX 使用进程组信号进行有界终止回退；截图模式把故障写到 stderr 并退出，不弹出阻塞式原生对话框。

### Packaging and screenshots

桌面打包用 pnpm legacy 布局和 `--config.ignore-scripts=true` 部署 workspace 依赖闭包；部署复制的是已构建产物，而安装生命周期脚本可能要求仅开发环境提供的包。pnpm legacy deploy 会把部署设置记到根 workspace state，因此打包流程会快照 `.pnpm-workspace-state-v1.json`，并在部署成功或失败后恢复其原始字节。随后恢复部署清单所需的直接 hoist，并在 Electron Packager 运行前把暂存的 junction/symlink 实体化。未打包进 ASAR 的应用保留 `app/`，因为 Host 要从部署文件系统解析 Cordis 插件和原生依赖。`verify-desktop-runtime-closure` 单独检查可达闭包及其 peer 供给，不改变根目录供给的运行时图检查。

在 Windows x64 上，electron-builder 直接使用这个预打包目录创建交互式的当前用户 NSIS 安装器，不重新构建或裁剪应用。安装器允许用户选择安装目录，创建开始菜单和桌面快捷方式，并在卸载时保留应用数据。

隐藏的 `--screenshot` 路径和可见应用使用同一个 Host 与渲染器。它等待 desktop frame、hero 或 active conversation phase、Composer、已加载字体、两帧动画以及短暂稳定期后再捕获 PNG 字节。因此生成的截图是可执行的启动检查，不是静态 mock。

### Distribution

Windows 发布工作流会在手动触发和 `desktop-v*` tag 上构建安装器。tag 运行会创建或更新匹配的 GitHub Release，并上传安装器及其 SHA-256 校验和。开发者预览期间的安装器保持未签名状态。

## Alternatives considered

**把 Electron IPC 作为桌面载体。** 协议有意支持替换载体，但交付的壳让 WebApiClient 和 Web profile 通过 loopback 工作。这样复用已测试的 Web 组合，避免第二套渲染器协议，同时为未来产品决策保留 IPC 选项。

**把 Host 嵌入 Electron 主进程。** 共享进程会把 Cordis teardown 和 Host 信号行为绑定到 BrowserWindow 生命周期，也会让插件组合失败更难隔离。受监管的子进程保留现有 Host 生命周期和清晰的故障归属。

**另做桌面专用渲染器包。** 复制 Web 对象/UI 层会产生第二份会话投影和模型可见字符串真源。桌面窗口是现有渲染器外的原生壳，因此视觉改动仍留在 client 包。

**对部署应用使用 ASAR。** 动态插件解析和原生模块加载需要暂存运行时中的普通文件系统路径。未打包应用明确表达这一要求，NSIS 构建直接包装同一个预打包目录，不改变其文件系统布局。

## Consequences

桌面应用只面向本机：Host 绑定 loopback，渲染器不能导航到任意 origin，外部链接经操作系统打开。实现增加了原生进程、临时本地端口、持久化窗口状态文件和依赖闭包打包工作，但不分叉 Web RPC 协议或 client 插件图。Electron 生命周期代码留在 `apps/desktop`；布局、对话行为和 Codex 风格呈现仍留在 `packages/client`。当前分发增加一个未签名的 Windows x64 安装器，不提供自动更新通道。

## Verification

`pnpm run test:desktop` 覆盖 Host readiness/IPC 关闭、暂存链接实体化，以及操作成功、失败和状态文件起初不存在时的 pnpm workspace-state 恢复。`pnpm --filter @deepseek-ai/dsh-desktop run build` 与 `pnpm run verify-desktop-runtime-closure` 校验桌面产物和可达依赖图。隐藏 Electron 截图命令已在宽窄 viewport 运行，真实 loopback Browser 会话也验证了侧栏折叠、模式选择、Escape 关闭和窄 viewport 溢出检查。真实 NSIS 包已完成静默安装，通过截图路径启动已安装的 executable，并完成静默卸载。目前没有原生 Electron macOS `activate` 事件 harness；单飞与 rejection 路径保持在本地实现中，真实 Electron 启动/截图路径覆盖渲染器生命周期。
