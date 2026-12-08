# cx-viewer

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
