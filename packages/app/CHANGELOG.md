# cx-viewer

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
