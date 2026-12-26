# CX-Viewer

A Codex request monitoring system that captures and visualizes all API requests and responses from Codex in real time (raw text, unredacted). Helps developers monitor their context for review and troubleshooting during Vibe Coding sessions.
The latest version of CX-Viewer also provides a server-deployed web programming solution and mobile programming tools. Feel free to use them in your own projects — more plugin features and cloud deployment support are coming in the future.

Check out the fun part — here's what you can see on mobile:

<img width="1700" height="790" alt="image" src="https://github.com/user-attachments/assets/da3e519f-ff66-4cd2-81d1-f4e131215f6c" />

## Usage

### Installation

#### Homebrew (macOS and Linux)

```bash
brew tap weiesky/cx-viewer https://github.com/weiesky/cx-viewer.git
brew install weiesky/cx-viewer/cx-viewer
```

CX-Viewer requires the OpenAI Codex CLI. If Codex is not installed on macOS:

```bash
brew install --cask codex
```

Upgrade or uninstall later with:

```bash
brew upgrade weiesky/cx-viewer/cx-viewer
brew uninstall cx-viewer
```

Release-maintainer steps are documented in [docs/HOMEBREW.md](docs/HOMEBREW.md).

#### npm

```bash
npm install -g cx-viewer --registry=https://registry.npmjs.org
```

### Programming Mode

`cxv` launches the Web Viewer and then forwards the real Codex CLI surface through unchanged. CXV only adds a few wrapper features of its own:

- `cxv --cwd my-project` starts in `my-project` and creates missing directories. It works with both PTY and SDK launches.
- `cxv continue` is a convenience alias for `codex resume --last`
- `cxv -d` / `cxv --d` are convenience aliases for `codex --dangerously-bypass-approvals-and-sandbox`
- `cxv --ad` is a legacy compatibility flag kept only for CXV-side bypass toggles

Everything else should be treated as standard Codex CLI syntax.

For SDK mode, `cxv --sdk` keeps the existing exec transport. To opt into the
native App Server transport, use `cxv --sdk --sdk-transport=appserver` (tested
with Codex CLI 0.169.0). The selection also applies to workspaces opened from
that viewer; `--sdk-transport=exec` selects the original transport explicitly.
In an idle SDK conversation, send `/compact` to compact the current native
thread. Both transports preserve the conversation and support Stop during
compaction; pending replies or queued inputs must finish first. The command
accepts no arguments or attachments. This control path is tested with Codex
CLI 0.169.0. Automatic compaction follows Codex's effective configuration,
including `model_auto_compact_token_limit` and
`model_auto_compact_token_limit_scope`; existing `-c` overrides apply without
changing global configuration files.

Native mode supports model, cwd, sandbox, approval, `-c` TOML overrides,
search and feature flags. It currently rejects profile, image-input and
`--add-dir` options; configure writable roots in Codex instead. Use `--` before
literal prompt arguments that look like viewer options.

Both SDK transports validate launch options before creating a workspace or
starting a model turn. Unsupported options (including profile, image-input and
review mode in exec SDK) and missing option values are reported explicitly.
Supported options after `exec`/`e` are parsed normally; put literal prompts
after `--` to preserve option-like text. SDK mode does not forward arbitrary
Codex CLI flags through the SDK API.

Open **Edit System Prompt** in the header menu to configure new conversations.
Both SDK transports support **Append** (adds developer instructions) and
**Override** (replaces the model's base instructions), tested with Codex CLI
0.178.0. An explicit native `model_instructions_file` takes precedence. Changes
do not rewrite Codex configuration or alter existing or resumed threads.
Keep secrets out of prompts. They can appear in session logs and, for SDK
exec append mode, process arguments.

```bash
cxv                                         # == codex (interactive mode)
cxv continue                                # == codex resume --last
cxv resume --last                           # == codex resume --last
cxv -c 'model="gpt-5.5"'                    # == codex -c 'model="gpt-5.5"'
cxv exec "summarize this repo"              # == codex exec "summarize this repo"
cxv review                                  # == codex review
cxv --search --model gpt-5.5                # == codex --search --model gpt-5.5
cxv -d                                      # == codex --dangerously-bypass-approvals-and-sandbox
cxv --d                                     # same as cxv -d
```

The author's most-used command is:

```bash
cxv continue --d
```

After launching in programming mode, a web page will open automatically.

You can use Codex directly from the web page while viewing the full request payloads and code changes.

Even better — you can even code from your mobile device!


### Logger Mode

⚠️ If you still prefer using the ChatGPT/Codex desktop app, native codex tool, or VS Code extension, use this mode.

In this mode, launching `codex` or `codex --dangerously-skip-permissions` automatically records requests in `~/.codex/cx-viewer/<encoded-project-id>/YYYYMMDD_<encoded-session-id>.cxvsession/`.

Enable logger mode:
```bash
cxv -logger
```

When the console cannot print the specific port, the default first port is 127.0.0.1:7008. Multiple CX Viewer processes use sequential ports like 7009, 7010.

This command automatically detects how Codex is installed locally (NPM or Native Install) and adapts accordingly.

- **ChatGPT/Codex App on macOS**: Installs a launchd-managed loopback capture proxy and a reversible managed block in `~/.codex/config.toml`. Restart the desktop app after enabling or uninstalling logger mode.
- **NPM version Codex**: Automatically injects an interceptor script into Codex's `cli.js`.
- **Native version Codex**: Automatically detects the `codex` binary, configures a local transparent proxy, and sets up a Zsh Shell Hook to forward traffic automatically.
- NPM-installed Codex is the recommended approach for this project.

The desktop integration starts and health-checks the local proxy before changing `config.toml`. It preserves an existing non-local `openai_base_url` as the upstream and restores that exact line on uninstall. If `openai_base_url` already points to another loopback proxy, installation stops instead of replacing it.

Uninstall logger mode:
```bash
cxv --uninstall
```

### Troubleshooting

If you encounter issues starting cx-viewer, here is the ultimate troubleshooting approach:

Step 1: Open Codex in any directory.

Step 2: Give Codex the following instruction:

```
I have installed the cx-viewer npm package, but after running cxv it still doesn't work properly. Please check cx-viewer's cli.js and findcx.js, and adapt them to the local Codex deployment based on the specific environment. Keep the scope of changes as constrained as possible within findcx.js.
```

Letting Codex diagnose the issue itself is more effective than asking anyone or reading any documentation!

After the above instruction is completed, `findcx.js` will be updated. If your project frequently requires local deployment, or if forked code often needs to resolve installation issues, keeping this file lets you simply copy it next time. At this stage, many projects and companies using Codex are not deploying on Mac but rather on server-side hosted environments, so the author has separated `findcx.js` to make it easier to track cx-viewer source code updates going forward.

### Other Commands

See:

```bash
cxv -h
```

The most useful inherited Codex commands in CXV are:

- `cxv resume [session-id]`
- `cxv exec [prompt]`
- `cxv review`
- `cxv -c key=value`
- `cxv --search`
- `cxv -C <dir>`

### Configuration Override

If you need to use a custom API endpoint (e.g., a corporate proxy), configure `openai_base_url` in `~/.codex/config.toml` or set the `OPENAI_BASE_URL` environment variable. `cxv` will automatically detect and correctly forward requests.

### Silent Mode

By default, `cxv` runs in silent mode when wrapping `codex`, keeping your terminal output clean and consistent with the native experience. All logs are captured in the background and can be viewed at `http://localhost:7008`.

Once configured, use the `codex` command as normal. Visit `http://localhost:7008` to access the monitoring interface.


## Features

### Scheduled tasks

Open **Scheduled tasks** from the (+) menu in the chat input bar or terminal toolbar. Choose hourly, daily, weekdays, weekly, a custom five-field cron, or a one-time date. A task either **injects its prompt into its exact live workspace session** (queued while busy) or **starts an isolated headless session** in SDK mode. The prompt uses the UltraPlan panel, with an empty template by default; expert templates and uploaded attachments are assembled when the task runs. Isolated runs use Codex's `on-request` approval policy and `workspace-write` sandbox by default.

Definitions and scheduling state are stored in the `scheduledTasks` key of `preferences.json`; the last 20 runs per task are stored separately in `scheduled-task-runs.json`. Scheduling uses the server's local timezone and per-task jitter. A ten-second timer claims runs under a cross-process file lock. After a restart or sleep, it catches up the most recent missed run within seven days, without replaying every missed occurrence.

You can **Run now**, pause, resume, delete, and open an isolated run's session from its history. Dispatch is silent; completion and failure appear as notifications. Tasks require a running, launched `cxv` workspace. An unlaunched workspace manager and IM workers do not execute tasks. A missing or replaced target session is recorded as a failure rather than redirected to another workspace.


### Programming Mode

After launching with cxv, you can see:

<img width="1500" height="765" alt="image" src="https://github.com/user-attachments/assets/ab353a2b-f101-409d-a28c-6a4e41571ea2" />


You can view code diffs directly after editing:

<img width="1500" height="728" alt="image" src="https://github.com/user-attachments/assets/2a4acdaa-fc5f-4dc0-9e5f-f3273f0849b2" />

While you can open files and code manually, manual coding is not recommended — that's old-school coding!

### Mobile Programming

You can even scan a QR code to code from your mobile device:

<img width="3018" height="1460" alt="image" src="https://github.com/user-attachments/assets/8debf48e-daec-420c-b37a-609f8b81cd20" />

Fulfill your imagination of mobile programming. There's also a plugin mechanism — if you need to customize for your coding habits, stay tuned for plugin hooks updates.

### Logger Mode (View Complete Codex Sessions)

<img width="1500" height="768" alt="image" src="https://github.com/user-attachments/assets/a8a9f3f7-d876-4f6b-a64d-f323a05c4d21" />


- Captures all API requests from Codex in real time, ensuring raw text — not redacted logs (this is important!!!)
- Automatically identifies and labels Main Agent and Sub Agent requests (subtypes: Plan, Search, Shell)
- Direct `POST https://api.openai.com/v1/responses` create requests are labeled `Master`. Master is a neutral network-request type: it is not treated as MainAgent, does not establish tool-diff baselines, and is excluded from MainAgent conversation/session statistics. The match uses the original captured HTTPS URL and accepts an optional trailing slash or query string, but not response resource URLs such as `/v1/responses/{id}`.
- When a proxy rewrite targets the direct OpenAI Responses create endpoint, Conversation also excludes that effective transport. Request type still follows the original captured URL, so proxy routing does not silently rewrite request identity.
- MainAgent requests support Body Diff JSON, showing collapsed differences from the previous MainAgent request (only changed/new fields)
- Each request displays inline token usage statistics (input/output tokens)
- Compatible with Codex Router (CCR) and other proxy scenarios — falls back to API path pattern matching

### Conversation Mode

Click the "Conversation Mode" button in the top-right corner to parse the Main Agent's complete conversation history into a chat interface:

<img width="1500" height="764" alt="image" src="https://github.com/user-attachments/assets/725b57c8-6128-4225-b157-7dba2738b1c6" />


- Agent Team display is not yet supported
- User messages are right-aligned (blue bubbles), Main Agent replies are left-aligned (dark bubbles)
- `thinking` blocks are collapsed by default, rendered as Markdown — click to expand and view the thinking process; one-click translation is supported (feature is still unstable)
- User selection messages (`request_user_input`) are displayed in Q&A format
- Native Responses `compaction` markers replace the covered transcript with a green, expandable context-compaction row. It is expanded by default in Conversation and remains collapsed by default in the context popover; raw or encrypted compaction payloads are not rendered.
- Bidirectional mode sync: switching to conversation mode auto-scrolls to the conversation corresponding to the selected request; switching back to raw mode auto-scrolls to the selected request
- Settings panel: toggle default collapse state for tool results and thinking blocks
- Mobile conversation browsing: in mobile CLI mode, tap the "Conversation Browse" button in the top bar to slide out a read-only conversation view for browsing the complete conversation history on mobile

### Statistics Tool

The "Data Statistics" floating panel in the header area:

<img width="1500" height="765" alt="image" src="https://github.com/user-attachments/assets/a3d2db47-eac3-463a-9b44-3fa64994bf3b" />

- Displays input/output token usage by model
- Tool usage statistics: displays call frequency for each tool sorted by number of calls
- Skill usage statistics: displays call frequency for each skill sorted by number of calls
- Supports teammate statistics
- Concept help (?) icon: click to view built-in documentation for MainAgent and each tool

### Log Management

Via the CX-Viewer dropdown menu in the top-left corner:
<img width="1500" height="760" alt="image" src="https://github.com/user-attachments/assets/33295e2b-f2e0-4968-a6f1-6f3d1404454e" />

**Log Compression**
Log compression does not change the captured Codex/OpenAI payload semantics. It only optimizes repeated MainAgent context stored by CX-Viewer, which can substantially reduce log size for long sessions without requiring gzip. The parser for these compressed entries is included in this repository.

### More Useful Features

<img width="1500" height="767" alt="image" src="https://github.com/user-attachments/assets/add558c5-9c4d-468a-ac6f-d8d64759fdbd" />

You can quickly locate your prompts using the sidebar tools.

--- 

<img width="1500" height="765" alt="image" src="https://github.com/user-attachments/assets/54cdfa4e-677c-4aed-a5bb-5fd946600c46" />

You can upload images and describe your needs. You can also paste images directly with Ctrl+V, and the complete content will be displayed in the conversation.

---

<img width="600" height="370" alt="image" src="https://github.com/user-attachments/assets/87d332ea-3e34-4957-b442-f9d070211fbf" />

You can customize [hook and directory service plugins](docs/plugin-services.md), mount remote React panels, deploy behind a [public reverse-proxy URL](docs/base-url.md), manage all CX-Viewer processes, and hot-switch API-key or ChatGPT OAuth sessions to third-party services. Native Responses providers are passed through; Chat Completions providers such as DeepSeek use the built-in Codex text/reasoning/function/custom-tool adapter. Official login state is preserved while third-party model traffic uses isolated credentials.

---


<img width="1500" height="746" alt="image" src="https://github.com/user-attachments/assets/b1f60c7c-1438-4ecc-8c64-193d21ee3445" />

More features waiting to be discovered... For example: the system supports Agent Team, and has a built-in Code Reviewer. Codex Code Reviewer integration is coming soon (the author highly recommends using Codex to review Codex's code).


### Auto-Update

CX-Viewer automatically checks for updates on startup (at most once every 4 hours). Within the same major version (e.g., 1.x.x -> 1.y.z), updates are applied automatically and take effect on the next restart. Cross-major-version updates only show a notification.

Auto-update follows Codex's global configuration in `~/.codex/config.toml`. Set `auto_update = false` there, or set `CODEX_DISABLE_NONESSENTIAL_TRAFFIC=1`, to skip CX-Viewer update checks.

### Multi-language Support

CX-Viewer supports 18 languages, automatically switching based on system locale:

简体中文 | English | 繁體中文 | 한국어 | Deutsch | Español | Français | Italiano | Dansk | 日本語 | Polski | Русский | العربية | Norsk | Português (Brasil) | ไทย | Türkçe | Українська

### Conversation and terminal output

The Conversation view and the terminal are separate GUI components. Structured
session history is loaded into the Conversation view. The adjacent terminal is a
direct view of Codex's PTY byte stream; resume and fork output are not delayed or
reconstructed by CX Viewer. An independent terminal renderer consumes PTY bytes
from process start; a browser receives its current visible screen and then only
subsequent bytes. CX Viewer keeps no raw terminal replay window or transcript
files.

Older releases may have left terminal transcripts under
`~/.codex/cx-viewer/runtime`. They can contain sensitive terminal content. To
inventory the exact regular files without changing anything, run:

```bash
cxv cleanup-terminal-history
```

Review the dry-run list, then add `--delete` only if you want those legacy files
removed. The cleanup rejects symlinks, hard links, non-matching names, and
atomically stages each entry for metadata revalidation immediately before
deletion. As with any same-user filesystem cleanup, stop other processes that
may be rewriting the runtime directory before confirming deletion.

## NPM Release Preparation

The npm package name is `cx-viewer`. The project is configured to publish to the public npm registry through `publishConfig.registry`.

Before publishing, verify the registry state and local account:

```bash
npm view cx-viewer version --registry=https://registry.npmjs.org
npm whoami --registry=https://registry.npmjs.org
```

Run the local release checks before changing the version:

```bash
npm run release:check
```

This command runs tests, the frontend build, and an `npm pack --dry-run` package
preview. The release check does not publish anything. The dry-run wrapper uses a temporary npm cache so the check is not
blocked by stale root-owned files in `~/.npm`. Review the dry-run file list before
release; `prepublishOnly` also runs `npm run build` during the real publish step,
and the `files` whitelist in `package.json` controls what gets included.

For an actual release, bump the package version first, commit the release, push to GitHub, then publish manually:

```bash
# Choose patch, minor, or major based on the release scope.
npm version patch --no-git-tag-version

git status --short
git add package.json README.md scripts/npm-pack-dry-run.mjs
git commit -m "chore: prepare cx-viewer release"
VERSION=$(node -p "require('./package.json').version")
git tag "v${VERSION}"
git push origin main --tags

npm publish --registry=https://registry.npmjs.org
```

Do not publish without a version bump; npm will reject republishing an existing version such as `1.0.3`.

## License

MIT


## Development package manager

Use the pinned `pnpm@10.34.9` declared in package.json (Node 20/22/24 development and CI). Install with `pnpm install --frozen-lockfile`, then run `pnpm test`, `pnpm run build`, and `pnpm run pack:dry-run`. Native node-pty and the other reviewed installation scripts are explicitly listed in pnpm-workspace.yaml; changes to this list require reviewing the dependency's build behavior. The pnpm 10 pin keeps the existing Node 20 CI lane usable; it does not change the published application's runtime requirements.

npm remains the publication tool and users can continue installing cx-viewer through npm. The A1 migration changes dependency installation and build invocation; workspace directory migration is a separate step.


## Workspace layout

- `packages/app`: the only published `cx-viewer` package, including Codex runtime modules, content assets, and nine app-owned shared utility modules.
- `apps/web`: private frontend source, public assets, Vite configuration, and frontend tests.
- `apps/electron`: private desktop source, runtime staging, signing scripts, and desktop path tests.
- `tests`: cross-package integration and public contract checks; other tests live with their owning package.

Run commands from the repository root: `pnpm test`, `pnpm run build`, `pnpm run pack:dry-run`, and `pnpm run electron:build`. The root package is private. Publish the app package only; assembly copies the built web assets and Electron runtime into its existing npm layout. `cxv`, the server/interceptor exports, and LOG_DIR/profile credential ownership retain their existing public and data contracts. Changesets and further content/core extraction are separate work.

### Guided npm updates

The version dialog checks and downloads a verified npm release. Installation runs after you confirm **Restart and update**; the helper preserves the original working directory and arguments. Other running viewer instances block staging. Source checkouts, pnpm, Homebrew and Electron keep manual or installer-managed updates. A failed installation records diagnostics and attempts to restart the previous CLI; it does not promise filesystem rollback after a partial npm failure.

Configuration sync is currently local. The documentation-only [cloud contract](docs/config-cloud-sync.md) ([中文](docs/config-cloud-sync.zh.md)) records the frozen scope and credential boundary; no cloud service or upload is enabled.
