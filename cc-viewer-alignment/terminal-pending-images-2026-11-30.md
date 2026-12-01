# 终端附件 Enter 修复

实现 `2fc7b00`。用户报告：主终端上传图片后预览仍在，按 Enter 不能放入 Codex 输入区。保持现有入口、预览条、布局与两次 Enter 交互。

## 根因与源码依据

固定 cc-viewer `d3c1f7fbf47c0424226acbe064ab4135e7ebe3cd` 的完整 TerminalPanel 上传、按键、预览/CSS 和本地调用链均已核对；上游 Enter 分支用 `!inAlternateScreen` 全面阻止附件注入，本地原样保留。真实 Codex 0.169.0 输入区实际为 alternate buffer 且开启 bracketed paste。Codex `d32063f` 的 chat_composer::handle_paste_image_path/clipboard_paste::normalize_pasted_path 按每次 paste 的单一路径识别图片，普通拼接多个路径不足以逐张识别。

复用现有 `planFileDropInput`（路径验证、引用、粘贴消毒及包裹）和 `sendTerminalSocketMessage`：alternate screen 只在开启 bracketed paste 时允许注入，每个附件有独立包裹；第一次 Enter 不带回车，第二次交回 xterm 提交。发送返回 false/抛错时保留预览。未开启该能力的 alternate 程序保持原行为。移除不再使用的路径引用 import，无 CSS 或后端变动。

## 本轮验证

- 新增实际 initTerminal 注册的键盘回调回归，覆盖 Codex alternate、两张图片、空格/引号/中文路径、后续 Enter、普通 buffer、无 paste 能力、连接关闭、发送 false/抛错和控制字符路径。单项 1/1、组件加 clipboard 两个文件 183/183，0 fail/skip。
- `pnpm run build` 通过；540 文件边界门 0 违规、605 published source 门及 diff 检查通过。未重跑全量套件。
- 隔离 HOME/CODEX_HOME、自有 CLI/PTY/loopback Responses，真实 Codex 0.169.0 + Chromium 156.0.8078.4：实际上传用户提供的截图；单图及双图第一次 Enter 均清除预览并显示原生 Image 占位，未提交模型；第二次 Enter 的当前用户消息分别含 1/2 个 input_image。0 pageerror、0 外部模型请求。验收临时进程均已清理，未操作用户实例。
- 多图探针第一次错误地统计完整历史图片总数；保留该失败的说明，改为精确验证最后一条用户消息后通过。沙箱进程检查 EPERM 和临时浏览器依赖缺失属于环境失败，未计通过。

[机器回执](./terminal-pending-images-2026-11-30/validation.json)、[单图](./terminal-pending-images-2026-11-30/result.json)/[双图](./terminal-pending-images-2026-11-30/multiple-result.json)记录。原始验收脚本及其它截图保留在本轮临时 fixture 目录，路径见记录；验收图片已按用户要求从仓库和本轮提交中移除，只保留JSON摘要与历史图片SHA。

## 生效与边界

前端已构建到 packages/app/dist，刷新运行页面加载新资源。当前版本仍 1.2.0，仅增加 patch changeset；未推送/发布/version，未重启用户实例或改全局配置。活动 GUI、WebKit、Electron、Windows、物理设备及移动虚拟 Enter 未验，本次只修复主终端实体键盘 Enter 路径。B14/B16/B20 和 D1/D2 决定不变。
