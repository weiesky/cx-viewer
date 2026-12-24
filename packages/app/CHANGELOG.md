# cx-viewer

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
