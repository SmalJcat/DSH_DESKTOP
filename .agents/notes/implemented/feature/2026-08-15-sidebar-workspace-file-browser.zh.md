# Agent Note: 侧栏工作区文件浏览器

Status: implemented

[English](2026-08-15-sidebar-workspace-file-browser.md) | 中文

## 问题

侧栏提供 Workspace 与 Session 导航，但不会显示以当前 Session 工作目录为根的文件系统。操作者必须离开应用才能查看该目录，而现有 browse 能力只报告目录，因此不修改响应约定就无法支撑文件列表。

## 决策

侧栏提供本地的 Session／文件模式切换。文件模式优先以当前 Session 的 `cwd` 为根；当前 Session 没有目录时，回退到最近 Workspace 的路径。它通过 `WorkspaceRuntime.listDirectory` 每次列举一层，可进入目录行，禁止返回到根目录之上，支持按需刷新当前层级，并把文件行交给 `WorkspaceRuntime.openPath`。折叠 rail 保留切换按钮，并在显示所选模式前先展开侧栏。搜索、Session 排序与 Workspace 创建控件仍只属于 Session 模式；往返文件模式时，这些控件的状态保持不变。

`DirectoryListing.entries` 继续作为目录选择对话框消费的纯目录数组。新增的可选 `files` 数组通过 directory-picker seam 和 Host API schema 传递普通文件行。browse 后端返回两个数组，会跟随指向普通文件或目录的符号链接，跳过断链与特殊条目，并对按名称排序的完整层级施加一个由两个数组共享的 `maxEntries` 上限。`files` 保持可选，因此纯目录提供方和现有 fixture 仍然有效。

## 考虑过的替代方案

**把文件混入 `entries`。** 目录选择对话框会把每个 `entries` 行都当作可进入目录。混合数组需要为现有消费方迁移判别字段，也可能把文件点击变成无效的目录导航。

**新增侧栏专用文件系统 RPC。** 第二套列举方法会重复 directory-picker browse 能力已经负责的路径校验、中止行为、符号链接策略、截断处理与 wire schema。

**加载递归树。** 递归枚举会增加大型仓库的延迟与协议数据量，并使取消逻辑更复杂。单层导航限制了每次请求的成本，也与现有 Host 列举原语一致。

**在浏览器中拼接子路径。** 使用 Host 返回的绝对路径可以保留平台路径写法，并避免客户端的分隔符或规范化错误。

## 后果

侧栏可以在不改变所选 Session 的情况下查看当前工作区，打开文件时会调用操作系统配置的应用，而不是内嵌编辑器。Host 打开失败、目录不可读、空层级和截断层级都会留在文件视图中显示。列举协议可能携带更多数据，但文件行与目录行共享的上限会约束总量。目录选择消费方继续只读取 `entries`，需要文件的消费方则选择读取 `files`。
