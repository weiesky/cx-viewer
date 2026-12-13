## Before writing code

the agent stops at the first rung that holds:

1. Does this need to exist?   → no: skip it (YAGNI)
2. Already in this codebase?  → reuse it, don't rewrite
3. Stdlib does it?            → use it
4. Native platform feature?   → use it
5. Installed dependency?      → use it
6. One line?                  → one line
7. Only then: the minimum that works
   The ladder runs after it understands the problem, not instead of it: it reads the code the change touches and traces the real flow before picking a rung. Lazy about the solution, never about reading.
   Lazy, not negligent: trust-boundary validation, data-loss handling, security, and accessibility are never on the chopping block.

## 仓库产物保留：用户明确要求

- 验收图片和无价值日志不要留在仓库里！验收截图、录屏、原始测试/构建/调试日志及临时转储，统一输出到仓库外的临时目录，不加入Git提交。
- 仓库只保留有用的验收摘要、必要的JSON结果和可复现脚本；不把完整日志改成Markdown/JSON后塞回来。产品图片、功能必需的资源和有明确用途的测试夹具保留。
- 提交前检查新增、修改及已跟踪的验收产物并清理；`.gitignore`不会阻止已跟踪文件再次进入提交，不能只依赖忽略规则。

## Proactive communication

1. Use `request_user_input` to clarify user intent whenever the request is ambiguous.
2. Do not act unilaterally. Any major decisions or directional choices must be communicated using `request_user_input` to avoid going further down the wrong path.
3. Don't do anything that goes against the user's intentions; always focus on the user's prompt.
4. 用户要求后续问题必须通过提问工具列出选项，让用户直接选择，不用正文问句或仅提示另行回复；需要当场确定的选择优先使用 request_user_input。既有授权与已选方案持续有效。B3已明确授权自主迁移并选择渐进启用，不重复确认。

## cc-viewer 功能对齐进度

- 当前对齐（2026-12-13）：固定新增基线 `d3c1f7f..b28e500`（cc-viewer 1.9.47），56 笔、353 个净变更文件。阶段 1 由 [PR #25](https://github.com/weiesky/cx-viewer/pull/25) 收尾。阶段 2 的只读归档、已载入历史折叠与导航和活跃 SDK 地址已合并。`3467a72` 的 SDK 和普通 PTY 队列恢复分别由 [PR #28](https://github.com/weiesky/cx-viewer/pull/28) 与 [PR #29](https://github.com/weiesky/cx-viewer/pull/29) 合并。隔离 Chrome 和子进程覆盖恢复标签、同名隔离及显式处置，SDK 与普通 PTY 均通过真实临时 npm 安装更新。[PR #30](https://github.com/weiesky/cx-viewer/pull/30) 记录真实 Codex 0.169.0 加回环模型的 SDK 两种传输阈值验收，AppServer 有完成通知，exec 的 JSON 流无对应事件。阶段 2 临时地址、早期 V2 历史定位和 Agent Loop 时间线分别由 [PR #32](https://github.com/weiesky/cx-viewer/pull/32)、[PR #33](https://github.com/weiesky/cx-viewer/pull/33) 和 [PR #34](https://github.com/weiesky/cx-viewer/pull/34) 合并。隔离 Chrome、SDK AppServer 与普通 PTY 验证精确会话和时间线，桌面与手机覆盖真实分片和同时间戳提示定位。旧式工作区启动也经同名只读归档验证。实际 Codex 0.169.0 的普通 PTY 通过 20,000 和 50,000 token 自动压缩阈值正反例。全量 2,998 项及包校验通过。历史工具记录缺少完整原生事件时仍显示估算。阶段 3 首批多实例更新确认与按目录恢复工作区由 [PR #36](https://github.com/weiesky/cx-viewer/pull/36) 合并。`f55d67f` CLI 工作目录已实测普通 PTY 与 SDK 启动及真实 npm 更新后保持目录，全量 3,006 项与包校验通过。继续 `91ba13d/0caaf96` 会话代理与其余阶段 3 提交。活动 GUI、真实外部模型、Electron 和真机待验。B14 权限范围和 B19 D2 会话模型待产品选择，B16 依赖 B14。见[增量计划和提交映射](cc-viewer-alignment/upstream-delta-plan-2026-12-13.md)。
- 最新交付（2026-12-08）：cx-viewer@1.2.2 已发布 npm，latest=1.2.2。修复 SDK 刷新后实时对话选错线程、控制流重连中断对话加载，以及历史网络请求归档的打开和查看。[PR #18](https://github.com/weiesky/cx-viewer/pull/18) 经 10 项 CI 后合并至 19fc424，v1.2.2 指向同一提交；本地 2,938 项测试、合并后 CI、三 Node 验证、OIDC 发布及正式 registry 隔离安装通过。见[1.2.2 发布回执](cc-viewer-alignment/release-1.2.2-2026-12-08.md)和[1.2.1 发布回执](cc-viewer-alignment/release-1.2.1-2026-12-01.md)。B14 范围待答，B16 依赖 B14，B19 D2 与 B20 余项继续。活动 GUI、Electron GUI、Windows 完整运行、真机及自动压缩阈值实际触发待验。未更新全局安装、重启用户实例或修改全局 Codex 配置；活动旧后端须正常重启。验收图片与原始日志仅留在仓库外。
- 源码优先迁移约束（2026-11-19 用户明确）：这是基线对齐，不是重新设计。每笔实施前先读固定基线 PR 的实际 diff、完整组件/调用链与 CSS，核对后续修复/回退；规划文档不能替代代码依据。保持上游布局、样式与交互，Codex 差异仅作有证据的最小必要适配；不得自行新增或重排界面。已偏离的实现须恢复待纠偏状态，测试通过不等于视觉对齐。详见[源码优先迁移规范](cc-viewer-alignment/migration-code-first.md)。
- 专项入口：[cc-viewer-alignment/README.md](cc-viewer-alignment/README.md)；任务与依赖见[对齐规划](cc-viewer-alignment/cc-viewer-alignment-plan.md)，逐项状态与证据见[提交台账](cc-viewer-alignment/cc-viewer-alignment-commit-ledger.md)。
- 已交付基线：B12的06be1ce6→9943faf下载重定向、03aad20b→f014bf9访问token安全交接已完成，2862全量/829包字节及真实自有prefix更新/失败恢复通过，见[B12矩阵](cc-viewer-alignment/B12-completion-matrix.md)。经[PR #15](https://github.com/weiesky/cx-viewer/pull/15)合并8a63f94，原13笔映射保留；原生Fast 0aee100与纯文本reasoning已随1.2.0/PR #16发布，最新状态见上方交付回执。密码会话重启需重登、活动GUI及其他平台未验边界保持，大包下载监听告警未在B12修复。
- 普通工作区入口纠偏（2026-11-22）：B7 E12/E13已恢复普通PTY registry与原Header“＋”，经真实CLI双引擎启动/切回原会话验证；E31队列经真实原生8场20图验证。B8 E16只读复核活动7008/PID38260已具ptyMode=true/ptyQueueAvailable=true，sdkMode=false；该API核对不替代活动实例GUI验收。历史[缺口记录](cc-viewer-alignment/B2-pty-workspace-entry-gap-2026-11-21.md)与[B7实施](cc-viewer-alignment/B7-implementation.md)保留。
- 最近运行入口回执（2026-11-24 SDK用量维护时只读；本轮Fast维护未重测）：全局bin/cxv软链本仓库packages/app/cli.js；7008监听PID14189，cliMode=true、sdkMode=true；新/api/sdk-plan-usage仍SPA HTML fallback，活动后端尚未加载该接口。代理未停止/重启该进程或其他用户实例；新dist/npm链接不等于新后端已加载，须正常重启才加载后端。活动实例GUI不由API读取或隔离Chrome替代。见[最近回执](cc-viewer-alignment/SDK-plan-usage-2026-11-24.json)；历史[B11只读回执](cc-viewer-alignment/B11-active-entry-readonly.json)与[重启交接](cc-viewer-alignment/B6-runtime-entry-2026-11-21.md)保留。
- 每次完成本专项的一轮迭代后，同步更新本标记，写明已完成内容、当前工作包、下一步以及阻塞或未验证事项；同时在提交台账中记录对应上游提交、本地实现和验证结果。保持本段为最新状态，不追加过时的进度记录。
- 持续推进约定：用户要求持续推进到 B0 台账中的提交全部对齐，遇到需要产品、权限或迁移方案决策时再询问；不得将部分子项实现等同整条提交完成。
- 用户后续授权（2026-11-24，最新明确）：用户要求代码提交GitHub、PR到main并由代理自行合并；已通过PR #15合并8a63f94，保留13笔原始提交，10项远端CI成功，合并后更新文档。此前2026-11-23授权与交付：SDK两项修复已整为4a56de7，经PR #14合并fcbaf59，合并后更新文档。此前B11授权与完成记录：本次变更合为一个commit，PR到main，由代理自行合并，合并完成以后更新文档。本轮B11原34笔已备份整合为539822e，PR #13已于2026-11-23T07:19:32Z合并main 3a4bf40，随后更新本进度；原始映射/已验bundle保留。此前B9/B10 PR #12交付不混记；独立任务AppServer/常驻transport不变、Ask托管默认关、后端TLS密码门持续有效；活动7008及其他用户实例不由代理停止。
- 迁移提交约定：按用户要求小步迁移，每笔只处理一个独立改动，验证通过后单独提交，再进入下一笔；保留上游 hash 与本地 commit 映射，不把混合提交整批搬入。
- 实例化验证约定：每轮实施后先在当前环境尝试；若无法跑通，记录失败原因、可复现步骤、预期结果和环境要求，交由用户验证，不阻塞可独立推进的后续工作。不得将未完成的实例化验证标为通过。

- B11工程方向（2026-11-23用户选项确认）：引入Changesets，继续core/content私有包与相应边界门；单cx-viewer npm发布包保持。版本记录使用cx-viewer patch changeset；版本工具仅在发版准备时运行version，先提交版本再建同版tag，不因普通实现自动改实际app版本。
