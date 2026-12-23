# cc-viewer 1.9.49 至 1.9.54 增量对齐

2026-12-23 核对 [GitHub 固定差集](https://github.com/weiesky/cc-viewer/compare/274b5e094af933858e8853cd8660e65abc368dec...8cf98de22534b744514e224f1501bd9aa017464c)。上游 `v1.9.49` 为 `274b5e094af933858e8853cd8660e65abc368dec`，`v1.9.54` 与核对时的 `main` 均为 `8cf98de22534b744514e224f1501bd9aa017464c`。可达差集 19 笔，1,314 个文件，+25,508 / −911 行。下次增量从 `8cf98de2` 开始。

本地从 `000ef4b8cfdce0d97c1f71878c87537304294822` 建立 `feature/cc-viewer-1.9.54`，在全局安装目录的当前检出完成。[PR #40](https://github.com/weiesky/cx-viewer/pull/40) 以 main 为目标，Changesets 版本提交 `de1e136` 将应用从 1.2.3 升到 [1.2.4](../packages/app/CHANGELOG.md#124)。指定 Git 标签 `1.2.4` 不匹配 npm 发布工作流的 `v*` 触发条件。未重启用户实例。

## 逐提交映射

| 上游 | PR | 范围 | CX Viewer 实现或处理 |
| --- | --- | --- | --- |
| [`4cba2a7766f57aa577b4c7ee7daaeb2991833b30`](https://github.com/weiesky/cc-viewer/commit/4cba2a7766f57aa577b4c7ee7daaeb2991833b30) | [#189](https://github.com/weiesky/cc-viewer/pull/189) | Claude Code 2.1.346 工具说明与文档路由，含 1.9.50 | 路由已有，保留 Codex 工具目录 |
| [`bb3ff466823b9127475dc65410de3f4fa249e574`](https://github.com/weiesky/cc-viewer/commit/bb3ff466823b9127475dc65410de3f4fa249e574) | [#190](https://github.com/weiesky/cc-viewer/pull/190) | 参数、压缩包、Git 和双栏差异，含 1.9.51 | `7e63ec6`、`42c98a8`、`171e5c3`、`052c2a4`、`7e756a4`、`d76b25a`、`d90f90a` |
| [`8b233ea0d83e2559f1d45b5d83887a25f98f20b6`](https://github.com/weiesky/cc-viewer/commit/8b233ea0d83e2559f1d45b5d83887a25f98f20b6) | — | Star 趋势图片 | 上游仓库统计，跳过 |
| [`da51917b643e9b5aa476c074a7d94b4611077562`](https://github.com/weiesky/cc-viewer/commit/da51917b643e9b5aa476c074a7d94b4611077562) | [#191](https://github.com/weiesky/cc-viewer/pull/191) | 模块后缀与深浅色代码高亮 | `a841373` |
| [`c711efd0776909f09a5fa3fd4f58879a6b9f1ffd`](https://github.com/weiesky/cc-viewer/commit/c711efd0776909f09a5fa3fd4f58879a6b9f1ffd) | [#191](https://github.com/weiesky/cc-viewer/pull/191) | 钉钉连接恢复与进程监控 | `62f3f3b`、`05c55f9`、`09217fe`、`74b5c5d`，采用下一笔修订后的实现 |
| [`f31781a204bd0640faedbf67bd71294496410d0e`](https://github.com/weiesky/cc-viewer/commit/f31781a204bd0640faedbf67bd71294496410d0e) | [#191](https://github.com/weiesky/cc-viewer/pull/191) | 断线与退出修正、会话发送、最近入站目标 | `62f3f3b`、`05c55f9`、`d061d5d`、`436e5ac`、`552018b`，沿用原生 V2 记录 |
| [`ce5b34205d31d03b6ced70b819d3f02f471ab8b4`](https://github.com/weiesky/cc-viewer/commit/ce5b34205d31d03b6ced70b819d3f02f471ab8b4) | [#191](https://github.com/weiesky/cc-viewer/pull/191) | 会话记录、合并保护及输入框 | `a5a26af`、`a481ba2` |
| [`07025f3332a642cd9c6c0749d95392d92f81cc5b`](https://github.com/weiesky/cc-viewer/commit/07025f3332a642cd9c6c0749d95392d92f81cc5b) | [#191](https://github.com/weiesky/cc-viewer/pull/191) | 发布 1.9.52 | 仅登记上游版本 |
| [`6b712c9b76eb5c832f58d8524e8dcf0731eba26d`](https://github.com/weiesky/cc-viewer/commit/6b712c9b76eb5c832f58d8524e8dcf0731eba26d) | [#191](https://github.com/weiesky/cc-viewer/pull/191) | 合并 1.9.52 | 按来源提交核对 |
| [`2e7dbcb93247106528482e4a9aa3619b55797594`](https://github.com/weiesky/cc-viewer/commit/2e7dbcb93247106528482e4a9aa3619b55797594) | [#193](https://github.com/weiesky/cc-viewer/pull/193) | PDF 内联预览、资源与 MIME | `dab4b01`、`7340e33` |
| [`04ec46621a7b8a84e3aeb9f87aefa232a1c0ee56`](https://github.com/weiesky/cc-viewer/commit/04ec46621a7b8a84e3aeb9f87aefa232a1c0ee56) | — | Star 趋势图片 | 上游仓库统计，跳过 |
| [`6b7becc21e08c00079cad9463356ef6092116ff3`](https://github.com/weiesky/cc-viewer/commit/6b7becc21e08c00079cad9463356ef6092116ff3) | [#193](https://github.com/weiesky/cc-viewer/pull/193) | 浏览器式项目标签及圆角面板 | `1356d28`、`aa3e1ab`，Web 采用后续两笔修正 |
| [`e1325b292b4f6537dc2a8c0b11a50ac50dd49d28`](https://github.com/weiesky/cc-viewer/commit/e1325b292b4f6537dc2a8c0b11a50ac50dd49d28) | [#193](https://github.com/weiesky/cc-viewer/pull/193) | 首个活动项目即展示标签 | `1356d28` |
| [`1654ae1b7e9744641d54a48e31aff4e50584e3f1`](https://github.com/weiesky/cc-viewer/commit/1654ae1b7e9744641d54a48e31aff4e50584e3f1) | [#193](https://github.com/weiesky/cc-viewer/pull/193) | Claude Code 强制压缩、续跑与控制消息过滤 | 复核原生方案 `024b6c1`，保留引擎差异 |
| [`0a83f35e18e89628ac3c643bad50a3ace9064b5c`](https://github.com/weiesky/cc-viewer/commit/0a83f35e18e89628ac3c643bad50a3ace9064b5c) | [#193](https://github.com/weiesky/cc-viewer/pull/193) | 发布 1.9.53 | 仅登记上游版本 |
| [`18ba0be8271793a831f247bca5be14f8068dd9ef`](https://github.com/weiesky/cc-viewer/commit/18ba0be8271793a831f247bca5be14f8068dd9ef) | [#193](https://github.com/weiesky/cc-viewer/pull/193) | 合并 1.9.53 | 按来源提交核对 |
| [`900bfadf24ed5fa1d5abe96838d24a30cd79f6fc`](https://github.com/weiesky/cc-viewer/commit/900bfadf24ed5fa1d5abe96838d24a30cd79f6fc) | [#194](https://github.com/weiesky/cc-viewer/pull/194) | 限制工作区样式重算范围 | `1356d28` |
| [`33be75d03428cdc028d71ecf40ef8576283cc3b2`](https://github.com/weiesky/cc-viewer/commit/33be75d03428cdc028d71ecf40ef8576283cc3b2) | [#194](https://github.com/weiesky/cc-viewer/pull/194) | 发布 1.9.54 | 仅登记上游版本 |
| [`8cf98de22534b744514e224f1501bd9aa017464c`](https://github.com/weiesky/cc-viewer/commit/8cf98de22534b744514e224f1501bd9aa017464c) | [#194](https://github.com/weiesky/cc-viewer/pull/194) | 合并 1.9.54 | 本轮截止点 |

## 实现与源码对照

- `bb3ff466` 的 `packages/core/src/contentFilter.js` 在 `classifyUserContent` 中只配对同一文本块的命令和参数，保留换行与尖括号。`ArchivePreview`、`splitDragCalc` 和 `AppBase` 对齐 5px 分隔条、宽度限制及捕获阶段清理拖放遮罩。样式文件与上游仅存储键注释不同，实际宽度写入 `cx-viewer-archive-tree-width`。
- 桌面 `ChatView → opensInFileViewer`、手机 `MobileGitDiff → FileContentView` 跳过二进制 ZIP 文本差异。`FullFileDiffView` 按整个左右窗格同步双轴，各视图独立记忆展开状态，沿用本地模式切换清理。其 CSS 与截止点相同。`da51917b` 在 `fileTypes`、`fileIcons`、文件、工具输出和差异预览中统一识别 mjs/cjs，`global.css` 使用 VS Code Dark+ 和 GitHub Light 配色。
- `FileExplorer` 与 `FileBrowserModal` 的菜单经 `fileContextMenuActions` 在打开时固定实例。上游 `server/routes/files-fs.js` 与 `server/lib/archive-extract.js` 在本地对应 `packages/app/server.js` 与 `lib/archive-extract.js`。在当前项目内解压到 ZIP 所在目录，不给受限目标目录开放写入口。复用原生路径策略，以同一文件描述符预检和流式解压，拒绝越界、链接、受保护目录、重名、加密和超额条目。排他创建，失败时按设备与 inode 逆序清理本次创建项，保留原有目录与竞争写入。
- `2e7dbcb9` 的 `FileContentView → PdfPreview` 沿用本地实例、目标和下载参数。懒加载 `pdfjs-dist@6.5.438`，附带本地模块 worker、CMap、标准字体、ICC 与 WASM。`MIME_TYPES` 支持模块及解码资源。保留 192 个运行资源和许可证，包清单同步。`PdfPreview.module.css` 与上游一致，页码参数按 CX Viewer 的单花括号翻译规则适配。
- `6b7becc2 → e1325b29 → 900bfadf` 采用最终态。上游 `AppHeader` 的标签逻辑在本地 `SdkWorkspaceTabs`，沿用 SDK/PTY 精确实例、键盘排序及拖动。登记前占位项不可操作。挂载时给最近的 `[data-workspace-root]` 设置 `data-web-tabs`，卸载清除。`App.module.css` 沿用 `.layout[data-web-tabs]` 与 `.layout[data-electron-tab]`，不用跨工作区的标签后代查询。主面板圆角 12px，内面板圆角 8px。Electron 的 `tab-bar.html` 和 `main.js` 对齐首标签、活动项可见性、关闭确认后复查前台项与最后一项关闭时回到选择页。保留 CX Viewer 品牌和既有菜单图标。
- `c711efd0 → f31781a2` 对应 `lib/adapters/dingtalk-adapter.js` 和 `lib/im/dingtalk-im-{bridge,process-manager,lock,routes}.js`。关闭 SDK 的重复心跳，按当前 socket 探测 pong 与入站帧。连接替换不清空待回复轮次、去重集合和队列，旧回调不能进入新连接。每 30 秒检查已管理进程，连续死亡两次、无响应三次或重连耗尽且仍断线时重新探测。用户操作串行，重启退避，手动停止持久化 `enabled=false`。停止前复核 worker 身份，退出时撤销监控。
- `f31781a2` 的 `POST /api/im/dingtalk/inject` 由本机主服务转到经过令牌及启动身份核验的 worker。`dingtalk-im-last-inbound.js` 私有文件只记录应用标识和已授权会话路由。合成输入不改写路由，重新检查白名单和原有 8 KiB 输入限制。自测指定目标限同应用、明确许可的单聊，界面仅提交文本。回复真实发至最近获授权的钉钉会话。上游 Pi 专用提示匹配、合成 Anthropic user_id 和其他 IM 平台不适用，继续由原生线程、轮次与 nonce 关联 V2 提交。
- `ce5b3420` 的 `ImConversationModal`、`imLastReply` 接入本地 V2 归档和旧记录。原生投影已附加回复，旧记录才补末次响应。保留系统消息与只读推理摘要，过滤未重建的增量。只有 IM 历史占位帧把空响应当成未返回，普通会话显式 null 继续清除旧回复。抽屉 CSS 与上游一致，18 种语言覆盖发送提示。
- `4cba2a77` 新增的 Claude 工具说明不纳入 Codex 目录。`packages/app/server.js` 的 `/api/concept` 已接受下划线。`1654ae1b` 的 `auto-compaction.js`、`chat-queue.js`、SDK/PTY 与 Prompt 过滤依赖 Claude 用量、强制中断及合成续写。沿用[原生阈值设置](./native-compaction-settings-2026-11-30.md)和[历史运行验证](./upstream-delta-plan-2026-12-13.md)。`CompactionSettingsModal` 按实例读写 `model_auto_compact_token_limit`，检查版本冲突，由 Codex 下次启动应用。未注入 Claude 的强制压缩或续写消息，本轮没有重做真实模型压缩验收。

## 1.2.4 代码审查

- `d90f90a` 修正 ZIP 解压。等长损坏的文件原先会被接受，现按块核对 CRC 并在失败时回滚。允许目录记录排在子文件之后，继续拒绝同名文件冲突。拒绝可能将解压位置改到其他目录的 ZIP 符号链接。原生 CRC 和模拟缺少原生 CRC 的兼容路径各通过 24 项测试。
- `09217fe` 为钉钉状态探测设置总时限，截断、超量和持续滴流后均可继续探测。`74b5c5d` 在发停止信号前再次确认重启原因，避免终止已经恢复的进程。
- `436e5ac` 在停止被拒时返回 409，阻止继续拉起第二个进程。`552018b` 仅在入站消息获准排队后保存发送目标。空消息、超长消息或队列已满均不改变手动发送目标。锁、进程、路由和桥接共 43 项测试通过。

## 验收

在 macOS arm64、Node 24.14.0、pnpm 10.34.9 上，对 1.2.4 运行 `pnpm run release:check`，完成生产构建、测试、包预览与稳定路径核验。共 3,132 项通过，失败和跳过均为 0。Electron 15、content 7、core 28、Web 992、app 1,843、集成 247 项。依赖边界检查 567 个文件，0 违规。803 个发布源码路径、828 个稳定包路径匹配。临时 npm 包的 1,225 个文件逐一与组装结果比对，含 29 个内置 core 文件、两个 PDF worker 和 192 个 PDF 运行资源。构建仍提示大块、空的 vendor-react 块及 PDF 资源目录在运行时解析。

当前会话由 Viewer 启动，首次测试继承了实例和 SDK 等环境变量，影响路由、权限桥接与终端测试。普通会话显式 null 的回归已在 `a481ba2` 修复。复跑只清理测试子进程的变量。原生目录监听需允许系统事件，PTY 和本地 HTTP 需可用。首次包检查遗漏的 PDF 资源已由 `7340e33` 登记。

```sh
(
  unset CXV_BYPASS_PERMISSIONS CXV_WORKSPACE_MODE CXV_CLI_MODE CXV_SDK_MODE CXV_INSTANCE_KEY CXV_PROJECT_DIR
  pnpm run release:check
)
```

| 范围 | 隔离验证 | 限制 |
| --- | --- | --- |
| 工作区与 Markdown | 生产构建跑在临时 SDK 工作区。Chromium 验证首个标签、同名双标签和圆角面板。包含 42 个代码块的 Markdown 实际挂载 42 个 CodeMirror 编辑器。按 100 个动画帧间隔滚动至底部 2,226px，两次 P99 均约 16.8ms | 合成文件，未复现真实长历史，未做同机前后性能对比 |
| PDF 与 ZIP | 生成两页 PDF 验证模块 MIME、缩放、翻页及页码。ZIP 树拖动后保留宽度，右键就地解压只写入所选工作区。桌面和 390×844 手机视口在 Git 变更里打开同一压缩包，无该 ZIP 的文本差异请求。24 项解压测试含并发同名文件、受保护路径、虚报大小和逐层回滚 | 手机为 Chromium 模拟视口。未在真机核验触控 |
| 分栏差异 | Chromium 组件夹具验证左右同步至横向 180px、纵向 930px，展开分隔行后切换统一与分栏视图，状态互不影响 | 组件场景 |
| Electron | 本地依赖缺少可执行文件。取与依赖清单 SHA-256 匹配的 Electron 35.7.5 缓存，在独立用户目录创建隐藏 BrowserWindow。实际加载 `tab-preload.js` 和 `tab-bar.html`，验证首个标签、后台关闭 IPC、活动项、设备模式与最后标签移除。主进程关闭确认竞态另由测试覆盖 | 未启动用户桌面客户端，完整多窗口操作、Windows 打包和签名未验 |
| 钉钉 | 适配器及进程夹具覆盖断线重连、过期回调、保留队列、冷却、身份复查和显式停止。真实 loopback HTTP 连接模拟 worker，验证授权、UTF-8 与重启后路由。Chromium 组件夹具验证原生最终回复只出现一次，Shift+Enter 换行、Enter 提交一次并清空输入 | 未连真实机器人或外部模型，未发送外部消息 |

所有截图、测试输出和临时包在仓库外。现有活动实例未重启，当前检出包含新代码，运行中的后端需正常重启后才会加载。下一步继续第三阶段的 IM、受鉴权外部入口及工作区生命周期。B14 与 B19 D2 的决策范围未变，B16 仍依赖 B14。
