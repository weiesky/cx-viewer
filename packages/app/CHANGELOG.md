# cx-viewer

## 1.2.12

### Patch Changes

- a7d27a0: Keep the last Codex quota visible while switching workspace tabs and refreshing usage.
- 0c0e0e9: Render user prompts as Markdown in chat with high-contrast text, links, tables and code on dark message bubbles.

## 1.2.11

### Patch Changes

- c10f2b4: 鼠标悬停在对话中的 ChatGPT 头像上时，头像轻微放大，光标变为系统手形指针。点击随机播放一段眼纹动画，结束后恢复静态头像。点击动画、流式头像和等待图标在浅色主题下使用白色眼纹，深色主题下使用彩色眼纹。
- c10f2b4: 修复删除文件夹后确认框持续等待、旧目录列表覆盖刷新结果以及子文件预览残留的问题。递归删除改为异步执行，耗时较长时会在后台继续核实结果。折叠目录或切回窗口后仍可收到删除完成通知。
- c10f2b4: 模型选择器优先显示当前标签页中该工作区上次加载成功的模型列表，随后在后台刷新。可先选模型，确认当前会话配置后再提交并启用 Fast 和推理强度控件。其他客户端的更新会同步显示。

## 1.2.10

### Patch Changes

- b5fc460: 对话等待图标和流式回复头像在每次切换眼纹前连续播放两遍 ChatGPT 动画，第二遍用时为第一遍的 2/3。
- b5162ac: 减少会话运行时文件树和输入框的重复渲染，避免等待图标和流式头像的动画反复触发长对话布局。
- 9d413c9: Align the chat scrollbar with the terminal outline, show split handles on hover, and keep the terminal edge button in PTY mode only.

## 1.2.9

### Patch Changes

- a46ecdb: 更新 Vite 开发服务器和构建、测试工具使用的 cross-spawn，修复两项严重安全公告涉及的依赖版本。

## 1.2.8

### Patch Changes

- 2d2c4ee: 降低长会话项目统计的内存峰值。逐条重建统计，分块并行校验历史归档，按会话和请求增量更新。保留提示词预览和原有统计字段，分段写入缓存，并防止较早的扫描覆盖新结果。
- 2d2c4ee: 调浅网页工作区中相邻未选中标签之间的分割线。

## 1.2.7

### Patch Changes

- 8fef7f0: 对话中央的等待图标使用彩色动画，MainAgent 流式回复时的 GPT 和 Codex 头像使用黑白动画。两处均交替播放 GPT 原动画和五种眼纹，依次为三勾玉、鼬的万花筒、六芒星万花筒、轮回眼和别天神。每种眼纹经圆形过渡展开，逆时针旋转一整圈后收回 GPT 标志。

## 1.2.6

### Patch Changes

- 4cdd025: 对话中助手用 Markdown 嵌入的本机图片可在正文中直接显示、放大。临时图片沿用当前会话的预览权限，加载失败时显示替代文字。
- bf218e4: 对话中正在生成的 Codex 回复按发生顺序展示进度、思考摘要和命令。长任务默认保留最近的更新及运行中的命令，支持展开本轮全过程并查看失败项。已完成的对话和历史日志沿用原有展示。
- c97d4dc: 修复对话中 OpenAI 图标在等待和流式回复动画中途内环断开的问题。
- 1e7fab4: 对话中未满一分钟的 shell_command 耗时显示到毫秒，省略为零的分钟和秒。连续命令折叠时，展开按钮与最后一条命令同行，展开后收起按钮单独占一行。
- c28e4c4: 对话中单独出现的简洁工具调用气泡随标签宽度收紧，长命令省略后不再在右侧留下大块空白。
- b1046eb: 对话中可直接预览助手链接的单文件临时 HTML。预览支持内嵌样式和脚本，不开放临时目录中其他文件的访问权限。
- bacba66: 对话中的本机临时图片链接可以直接在已有图片查看器中预览。服务端只对当前工作区的助手消息明确引用的 PNG、JPEG、GIF 和 WebP 图片提供受限预览。
- 4ba0bbb: 修复其他进程持续追加日志时，刷新、历史翻页和实时订阅可能误判旧记录已改变的问题。保留原有分页位置、文件身份和内容校验。
- 4ba0bbb: 修复刷新中断后残留的快照句柄挤掉其他会话历史页的问题。最后一个持有者离开时释放缓存索引，只读快照不再缓存实时检查点。
- fe2507a: 分片日志读取和写入恢复沿用本次基线校验还原的修订状态，避免重复构建。不同读取和写入继续独立校验。
- 4ba0bbb: 修复活跃日志在刷新、翻页和实时重连时可能混用不同版本的问题。快照按完整提交固定读取范围，校验文件、分片和已读内容，旧缓存或窗口不匹配时重新获取完整窗口。
- fe2507a: 合并同一本地实例内同时读取相同日志版本和窗口的快照计算。各连接独立校验、签发句柄和翻页，最后一个等待者断开后停止对应的读取 Worker。
- fe2507a: 活跃日志连续追加并刷新时，复用同一权限范围内逐项核对相同的只读记录。各版本独立保留分页顺序、游标和实时恢复位置。
- 66bfd91: 更新会话摘要时直接使用本次写入刚计算的输入哈希，减少长历史重复序列化。跨回合校验、分片预判和摘要重建保持独立。
- fe2507a: 一次日志快照内复用已验证的分片布局，减少构造历史页摘要索引时重复读取清单的开销。
- 66bfd91: 限制异步日志写入 Worker 同时接收的消息数，降低连续提交大段历史时的峰值内存。保留队列容量、回调隔离和按序刷盘。
- ff74649: 修复通过用户 Prompt 导航跳转时，流式回复把对话拉回底部、历史补载打断滚动或导致高亮错位的问题。保留手动滚动与回到底部的操作。
- f4aed45: 减少 SDK 成功回合生成日志时对完整对话历史的重复复制，保留日志输入快照与后续对话的隔离。
- f24a712: 修复 SDK 默认模式下活跃 SubAgent 面板缺失、子代理公开回复未显示在对话和历史中的问题。
- 24a41eb: SDK 的 exec 和 App Server 模式可在「系统提示词修改」中配置新会话的追加或覆盖指令。保留 Codex 原生指令文件优先级，已有会话和恢复的会话沿用原指令。
- 2ff7b51: 对话、活动面板和角色筛选中的 SubAgent 使用与 cc-viewer 一致的灰度机器人头像。用户头像缺失或加载失败时，显示与 cc-viewer 一致的默认人物头像。 MainAgent 缺少模型图标时使用 GPT 头像，保留原有模型名称。
- a982192: 在当前浏览器标签页内按工作区保留对话草稿。切换工作区或刷新后恢复文字、选区、引用和已添加的附件，切换期间完成的上传回到原工作区，不自动发送。
- 62f746f: 工作区标签的加载动画增加同色浅轨道，旋转时圆环保持完整。
- e4733f5: 修复切换工作区时对话输入框短暂显示默认用户头像的问题。同一页面复用已加载的系统用户资料。

## 1.2.5

### Patch Changes

- c382e65: 对话等待回复时和 Codex、OpenAI 流式头像使用新的 OpenAI 标志动画。六条曲线依次舒展、交织合拢，切换时保持实色，随深浅主题切换颜色。开启减少动态效果时显示静态标志。
- c5559a2: 桌面端血条仅通过鼠标悬停显示上下文面板，移出后收起。移除点击切换和手形光标，保留键盘操作和移动端点按。
- 6b0aaa4: 上下文血条按插件前缀合并 Skill 标签，悬停分组可查看成员列表，再悬停成员可查看描述。移动端支持点按展开。
- 693f00a: 对话中连续出现超过 3 条 shell_command 时，默认保留最近 2 条，可展开查看之前的命令。显示命令的开始时间和完成后的执行耗时。
- c3d79d0: 修复 shell_command 提交后 Git 变更面板刷新延迟或漏刷的问题。支持带 -C、-c 等全局参数的 Git 命令，并在包装脚本隐藏命令时通过提交摘要识别已完成的提交。
- 2a1d0b7: 切换工作区时保留标签栏、主题和当前视图，避免先显示空白网络页再切回对话。

## 1.2.4

### Patch Changes

- 9717fdd: 从首个项目开始显示工作区标签，优化 Markdown 编辑器滚动，支持 PDF 内联预览、Git 变更中的压缩包预览和 ZIP 就地解压。改进分栏差异滚动、代码高亮与斜杠命令参数显示。钉钉连接中断后自动尝试恢复，本机会话记录可发送消息，回复会发到钉钉。

## 1.2.3

### Patch Changes

- 64ba4a4: Use the active workspace color on its close button when hovered.
- c73dc59: Open the Agent Loop timeline from the network request list or a read-only session. Inspect and zoom turn and agent spans, with recorded native tool timing when both events are available.
- 4b77b7e: Keep simple log summaries plain and make additional prompt previews available by keyboard, mouse, or touch.
- 79505d0: Keep workspace tabs and live conversations responsive while large log archives rebuild their summaries. History readers now yield to active writers and preserve newer commits.
- f334434: Open HTML files from chat on desktop and mobile in the same sandboxed preview as the file browser.
- 46bdd70: Remove paired Codex protocol wrappers from archived user prompts while preserving user-authored markup and thumbnail positions.
- d647690: Add `cxv --cwd <dir>` for launching in a directory, creating it when needed.
- 71caf3b: Show concise summaries inside collapsed tool pills, including native Codex shell and search calls.
- d9998c3: Load earlier V2 pages when opening prompt navigation and let a selected prompt reveal its exact message in the conversation.
- 4452363: Serialize file validation with Git restore so concurrent requests can finish without transient missing-file errors.
- 743852f: Let local administrators confirm a guided update while another Viewer instance is running. Preserve exclusive ownership of staged downloads and restart handoffs.
- b712945: Pin the folded window in long live conversations and reveal all loaded messages with a single action.
- 94161f6: Keep shared session links in the address bar and follow session hash changes and browser history in the read-only archive viewer.
- d1732cf: Keep the Git stdin helper’s timeout and output collection active until the child exits.
- 08d1879: Publish the committed live conversation's native session link in the address bar while keeping the originating viewer attached to its workspace.
- f644795: Show an image icon for image markers in saved log overviews and keep mobile preview taps from selecting rows.
- cce00ad: Open the mobile prompt list from the menu, include earlier V2 pages and jump to the selected conversation message.
- 3fb4e0f: Open the workspace manager from the mobile menu to switch live workspaces or launch a new one.
- 2347657: Fill active role filter, file explorer and Git icons, and expose their pressed state.
- e06ce2e: Keep the latest update status when an HTTP response and a progress event arrive together.
- 0bd265d: Keep image indicators in prompt navigation, including image-only Codex prompts.
- 1430250: Scroll prompt navigation to the selected chat bubble when history loading controls are visible.
- ccd25e3: Prevent the capture proxy from crashing the Viewer when a client disconnects during WebSocket upgrade refusal.
- 6dbd893: Open a saved conversation by session UUID or project from a shared `#/` URL.
- e5e12f2: Recover ordinary PTY browser queues after a Viewer crash or update restart. Recovered prompts stay parked in the same workspace until explicitly sent or removed.
- 09f43ef: Recover browser prompts from the SDK queue after a Viewer crash or update restart. Recovered prompts stay in their workspace until explicitly sent or removed, and interrupted dispatches are marked as possibly already sent.
- 382491d: Keep restart and update progress visible while waiting for the replacement process.
- 8a0630f: Retry credential path validation when consecutive concurrent writers release their locks during a filesystem check.
- c199b85: Use theme-aware contrast for fallback role filter avatars.
- aa508cf: Show scheduled-task countdowns in the desktop composer or terminal toolbar with the alarm-clock icon.
- fc9d940: Align the SDK compaction notice with the composer and dismiss it manually or when a new ordinary turn begins.
- ad28615: Show the session-level Context Usage and MCP Status tabs only for main-agent request details.
- 8758d00: Use a stable Codex subagent portrait across the active-agent card and conversation.
- 0dffc4a: Shorten the active subagent card title and show the count as (N).
- bccc58b: Add unified and side-by-side Git diff layouts with a saved preference, inline word highlighting, and expandable unchanged lines.
- 2f972fc: Group chat filters by subagent role while keeping teammate names and native agent identities distinct.
- 014051e: Use task descriptions as fallback labels and hide completed or failed rows with no displayable text.
- 4064963: Keep a browser-local temporary address for a conversation before its archive is available and resolve it to the exact read-only session once the original owner publishes its archive.
- ed93935: Reconnect the viewed workspace by its exact directory when the Viewer restarts after an update.
- a97312b: Show linked user image thumbnails in the original and context views of the prompts modal, with zoom and a missing-image fallback.
- 300634c: Show zoomable prompt images in log previews when their saved archive or workspace owns the image.
- 38d168f: Give the new workspace picker a solid panel and apply its blur to the backdrop.
- 4bfffd2: Edit queued SDK and terminal prompts in place, preview their attachments, and see which workspace is busy. SDK proxy picks persist for their owning workspace. Open cumulative project statistics from the data statistics popover. Preserve queued prompts during native startup failures and restore workspace navigation after a failed update.

## 1.2.2

### Patch Changes

- Fix the live SDK conversation after refreshing by opening the current thread's archive. Connect to live progress while the conversation snapshot loads and preserve pending conversation data across control stream reconnects. Open historical logs on the current viewer origin and show request details for network-only archives.

## 1.2.1

### Patch Changes

- 4b70aae: Align the composer prompt-navigation order and avatar size with the frozen interface baseline.

  Add the baseline Markdown-source copy button to concept and parameter documentation, including the existing clipboard fallback for LAN HTTP.

  Use the baseline white selected-item text in dark Dropdown menus.

  Use the baseline lightning glyph for quick commands in the composer and terminal menus.

  Align transparent proxy/model chips with the baseline while retaining the native Codex model picker.

  Give the mobile custom-expert editor the full width and skip its desktop documentation panel and request.

  Remove the baseline UltraPlan input margin when embedded in the scheduled-task form.

  Align the question-hosting setting name with the baseline without changing its native answer policy or defaults.
- 6a546c3: Reuse native Codex memory path validation for filtered directory metadata without creating missing configuration or memory directories.
- 70cc2c1: Add the scheduled-task sidebar list and live countdown with one-shot task location, preserving unsaved drafts and native instance boundaries.
- 75b9c35: Align active-agent card chevrons with the baseline while preserving native server-owned refresh recovery.
- 1b9c995: Show the baseline read-only current-branch chip in single- and multiple-repository Git Changes panels, preserving unknown and detached branch states.
- b419714: Align ordinary file-browser folder workspace entries with native Codex launch and modal ownership.
- 5b1b942: Route tab workspace launches through Electron main, validate launch directories and arguments, and register launched workspaces before reporting tabs ready.
- 942d1e1: Add the baseline workspace launcher to ordinary folder menus, preserving Codex instance ownership and requiring a supported Electron launch bridge.
- 9f87d7d: Share workspace launching across native browser and Electron callers while preserving Codex continuation, instance identity, and localized launch failures.
- 0cdd714: Use file and folder specific absolute-path copy labels and remove the relative-path context-menu action.
- 024b6c1: Add the upstream context-compaction settings entry to terminal and composer menus. Edit Codex's native project token threshold, with default inheritance, conflict protection and save feedback for newly started sessions.
- c1580e8: Support native Codex /compact on the existing thread for exec and AppServer sessions, preserving history, configuration, queue ownership and cancellation.
- be23a6c: Give the standalone upload and scheduled-task menu rows the same hover highlight as neighboring quick-setting rows in terminal and chat menus.
- 2fc7b00: Fix Enter staging uploaded images in the native Codex terminal by using individually framed bracketed pastes in supported alternate screens, retaining pending files when transport send fails.

## 1.2.0

### Minor Changes

- Release 1.2.0 with the native workspace and package alignment, safer update and restart handoff, SDK model and Fast tier controls, live tool progress, and directly visible plain-text reasoning.

### Patch Changes

- 3a4bf40: Extract bundled content into a private workspace while preserving live development lookup and the published asset paths.
- 3a4bf40: Extract shared native modules into a private bundled core package.
- 3a4bf40: Carry private core modules as real files in the isolated desktop runtime.
- 3a4bf40: Align native discovery, IM conversation/configuration controls, footer data gates and package/release contracts; preserve native approval and credential boundaries.
- 3a4bf40: Group IM, native input approval and proxy helpers behind compatible entry paths.
- 3a4bf40: Share the V2 archive scanner without a static module cycle.
- f014bf9: Preserve the LAN URL access token across an in-app self-update using a private, short-lived restart handoff. Keep manual-start rotation, password-session authentication and separate OTEL credentials unchanged.
- 9943faf: Follow release tarball redirects while retaining integrity verification, timeout and partial-download cleanup.
- f301fca: Show conversation reasoning directly as plain text instead of collapsed Markdown, stripping double-asterisk markers and using the former label's small secondary text style without a heading.
- e9f0017: Prevent SDK context bars from jumping back to an old completed reply when delayed archive notifications or retired SSE connections overwrite the current native context snapshot.
- 5ab4adc: Keep the latest output visible in live SDK tool cards and compact popovers when their character or line preview limits are reached.
- 7af2d75: Compare complete tool-result text before reusing pooled strings so live previews cannot replace updated or canonical results with colliding older content.
- 817e698: Show SDK shell calls and available output as live conversation progress, restore it on reconnect, and replace it with the canonical MainAgent result without duplicate cards.
- fcbaf59: Read owned Codex exec context usage and window from native history, update the existing context bar, and preserve the measurements for cold replay without confusing cumulative consumption with active context.
- 0aee100: Add the native catalog-driven Fast tier toggle to the SDK model picker, preserve tier changes across exec thread resumes, and align the picker layout with Codex.
- 8227874: Enable the SDK composer model chip to select models and reasoning efforts from the current Codex executable, preserving the workspace thread and synchronizing reconnect state.
- b61814f: Show native ChatGPT plan usage in the existing footer pill in SDK mode.
- fcbaf59: Label non-fatal SDK diagnostics as warnings and deduplicate repeated notices within a turn, while preserving terminal error handling.
