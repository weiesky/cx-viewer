# CC Viewer 项目统计 Worker 内存溢出交接

2026-12-27 · 目标仓库 `cc-viewer` · 本轮只做排查和隔离复现，CC 代码尚未修改。

**先修活动会话更新时整份保留对话事件的问题。** 在 CC 原版 Worker 上，约 120 MiB 的合成正文放进一个 epoch 文件，限制老生代为 96 MiB 后，冷启动和定向更新都能触发 `ERR_WORKER_OUT_OF_MEMORY`。已有统计缓存只能让部分入口绕过这次解析。第一步可以直接复用 CC 已有的逐行读取器和提示词提取函数，无需移植 CX 的归档格式或增加线程。

## 下一会话从这里开始

在 `cc-viewer` 根目录打开 `../cx-viewer/handoffs/cc-viewer-stats-worker.md`。可以直接使用下面这段任务说明。

> 请先读 `../cx-viewer/handoffs/cc-viewer-stats-worker.md` 和 CC 仓库现行规范，检查 git 状态，保留已有改动。用附录 A 重现原版 Worker 的冷启动及热缓存定向更新 OOM，记录基线。先完成第一阶段的逐条统计和回归验证，保持统计值、Prompt 预览及顺序、接口、代理统计和历史恢复一致。再根据测量推进第二阶段。冻结分片是否纳入统计等口径变更请单列，影响原结果时先确认。只使用隔离数据验证，不操作活动实例，不提交、推送或发版。交付峰值内存、耗时、逐字段差异、测试结果和剩余风险。

| 核对项 | 本轮基线 |
|---|---|
| CC Viewer | `packages/app/package.json` 为 `1.9.55`，本地 `main` 的 HEAD 为 `67672d52aa3f64a609adb53d2146c1279ac02870`。当时领先 `origin/main` 1 笔，另有 Web、测试、图片和 `history.md` 的未提交改动。统计 Worker 文件本身没有本地差异。 |
| CX Viewer | `1.2.7`，HEAD 为 `3a01eaf569ba6343ce4b4b8ea30eb0222cb4017b`。下述 CX 优化在本机工作树，包含未跟踪文件，单看 HEAD 或 `git diff` 会漏掉实现。 |
| 验证范围 | macOS arm64，Node `v24.14.0`。CC 用真实 Worker 和临时合成文件，另用真实 `V2Writer` 写临时会话。没有向 CC 真实日志目录发送统计消息，没有对活动服务、浏览器或 Electron 做内存采样。 |

文中路径默认相对 **CC 仓库根目录**。以下用 `S/` 简写 `packages/app/server/`。行号对应上表快照，后续以函数名定位。磁盘格式看 `docs/refactor/WIRE_FORMAT_V2.md`，尤其是 §4、§5a、§6、§14。`WIRE_FORMAT_V3.md` 讲的是服务端到浏览器的传输，项目统计缓存另有 `_v: 12`。

## 1. CC 已验证的现象

### 1.1 同一批请求，改变单文件大小或缓存状态

附录 A 用 480 条主会话请求，每条含 256 KiB 合成 assistant 文本和一条短用户提示，按行生成。一个会话目录，分别布局为 1 个或 8 个 `conversations/main/e<N>.jsonl` 文件。这里的 epoch 文件与轮转产生的 `parts/<N>` 冻结目录是两个概念。

| 顺序 | 文件布局及 Worker 老生代上限 | 启动前的项目缓存 | `init` | `scan-all` | 定向 `update` |
|---|---|---|---|---|---|
| 1 | 1 × 约 120 MiB，96 MiB | 无 | OOM | 未运行 | 未运行 |
| 2 | 同一目录，384 MiB | 无可用缓存 | 通过 | 通过 | 通过 |
| 3 | 同一目录，96 MiB，新 Worker | 保留第 2 轮缓存 | 通过 | 通过 | OOM |
| 4 | 8 × 约 15 MiB，96 MiB | 新目录 | 通过 | 通过 | 通过 |

第三轮没有改变 journal，仍在定向更新时溢出。第四轮总正文量相同，epoch 数和 `msgTo` 序列随布局改变，按各自预期校验轮次与会话数。该实验足以定位可复现的高峰路径。96 MiB 是人为设置的 V8 老生代限制，不能据此断言生产实例已发生 OOM、默认堆上限为 96 MiB 或存在持续泄漏。Worker 主动 `terminate()` 也可能报退出码 1，诊断须同时记录 `error.code`、阶段和触发消息。

### 1.2 另外三项实测，先固定行为再讨论口径

参照 `packages/app/test/v2-shard-manager.test.js` 的 `newWriter`、`fireTurns` 和 `fire`，在独立临时目录设 `shardPrompts: 3`。连续写 4 次主请求并 flush，等一次 `setImmediate` 再 flush，再写第 5 次并按相同方式刷盘。每次输入 3、输出 7。向同一个真实 Worker 依次发消息。

| 操作 | 本轮观察 | 后续处理 |
|---|---|---|
| 轮转完成后 `init` | `parts/1` 里有 seq 1–4，活动根目录有 seq 5。统计 `requestCount=1`、输入 3、输出 7、预览只有 `prompt-5`，`size` 等于含冻结目录的递归大小。 | 明确产品要统计活动部分还是全部历史。性能改动不要暗中将 1 改为 5。检查 `S/lib/v2/shard-manager.js` 的 `readShardCuts`、`rotateSessionDir`、`handle.paths` 及跨分片迟到的完成记录。 |
| 只将活动 `e0.jsonl` 的 `prompt-5` 等长改为 `edited-5`，journal 不动 | `scan-all` 仍给出 `prompt-5`，定向 `update` 给出 `edited-5`。 | 这是缓存依赖不足的反例。不能为省事直接删除定向强制重读。要区分正常追加和旧文件独立改写。 |
| 删除这份临时样本唯一的会话目录，没有代理分片，再发 `scan-all` | Worker 发出完成消息，原项目 JSON 仍在，仍有 1 个请求。 | 识别真实删除、暂时读不到、全员不可解析及仅有代理分片的区别。旧行为和拟修正行为分别写测试，避免误删最后一份可用统计。 |

### 1.3 源码定位

| 路径 | 当前行为与风险 |
|---|---|
| `S/server.js:469–525,631–649,4490`，`S/lib/v2/live-feed.js:812` | 初始化发 `init`。实时会话有输出时用 `cur.dir` 通知 `update`。代理通知另有 2 秒合并窗口。多项目 feed 传入同一个回调，而 `notifyStatsWorker` 用绑定的 `_projectName`，需另测查看项目与绑定项目不同的情况。检查旧 Worker 的 error/exit 是否会清掉新引用。 |
| `S/lib/stats-worker.js:161–255,403–454` | 已有会话级复用，键为版本、`files["sessions/<dirName>"]`、`journalSize` 和 `lastModified`（毫秒 ISO）。`update` 命中目标目录会强制重新解析，`scan-all` 仍可用旧值。目录名可能带时间前缀，不能用裸 UUID 替换。 |
| `S/lib/v2/jsonl-read.js:36–136` → `S/lib/v2/replay.js:23–29` → `S/lib/stats-worker.js:55–152` | `iterateJsonlLines` 已按字节分块，默认块上限 8 MiB。`readJsonlTolerant` 又把解析成功的每一行推入数组。journal 另有完整 req Map、done Set 和主请求排序数组。每个主对话 epoch 生成一次事件数组，先找 suggestion 再提取预览。最大 epoch、最大单行和 journal 元数据需要分开测量。 |
| `S/lib/v2/v2-writer.js:806–927,938–995` | 先写 blob 和对话事件，再写 journal req，最后尝试写可选的 `prompts.jsonl`。完成时先写响应，再写 done。req 可含 headers 和 params。统计已从 journal 读模型和用量，无需加载 `responses.jsonl` 正文或还原整段对话。 |
| `S/lib/stats-worker.js:164–172,240–308`，`S/lib/v2/layout.js:98` | 每轮读、解析原项目 JSON，变更会话递归算目录大小，最终整份 `JSON.stringify(stats, null, 2)` 直接覆盖文件。旧对象、新对象、字符串可同时占用内存。直接写入还有异常中断和并发读到半份文件的风险。此处峰值与竞争尚未定量。 |
| `S/lib/stats-worker.js:310–401`，`S/lib/proxy/proxy-stats.js:274–441,481–509` | 同一个 Worker 还读每日 `proxy_YYYY-MM-DD.jsonl`。变化分片整份读、split、解析，`_proxyCacheByDir` 留存各日 records，汇总还构造合并数组、排序副本、全局与分组耗时数组。需独立测跨项目增长和最后一个分片消失后旧缓存是否释放。 |

## 2. 一致性边界

### 2.1 以 CC 当前统计代码和测试建立对照

- 同一会话的**请求和用量按 `seq` 分别取第一条 req 和第一条 done**。首个 done 缺 usage 也会占用序号。req 没有模型仍算请求。按 done 出现时已知的 req 归属模型，`usage.in/out/cr/cw` 分别对应 `input_tokens/output_tokens/cache_read_input_tokens/cache_creation_input_tokens`。未配对 done 的用量目前进总计，不进模型桶。`WIRE_FORMAT_V2.md` §14 的一般回放规则与这个细节有差异，统计测试 `branch-lib-stats-worker.test.js:158` 已固定行为。不要改成 CX 的末条修订获胜。
- **轮次和会话统计**只取 `kind === 'main'` 且 `msgTo` 是数字的请求，按 seq 升序跳过 suggestion 序号，数值 epoch 去重后得到该目录的 `sessionCount`。`msgTo < maxMsgLen * 0.5` 且差值大于 4 才清零，增长才加一轮。项目 `fileCount` 是计入的目录数。保留 `isDiscardableSession` 的 quota probe、leader、teammate 边界。不要把历史列表的 turns 或文件数直接作为统计轮次或会话数。
- **预览和建议模式**沿用 `S/lib/user-prompt-extract.js:120–225`。epoch 文件按数字排序，跨文件共用 acc。过滤系统、命令、队友通知及建议模式，展平换行、截取前 100 个 JS 字符串代码单元，再按首次出现去重。`ctl / replace-tail` 的 `.msg` 也可能提供真实提示词。统计轮次排除集合目前只检查非空 `ev.msgs`。这与预览提取对 `.msg` 的处理不同。变更应覆盖两者。
- **读取与发布**要保留逐行解析失败跳过、未带末尾换行但 JSON 完整时可读、超长行诊断、单会话故障隔离、健康会话仍可统计等行为。`init-done / update-done / scan-all-done` 是消息协议。今天扫描失败也可能先发 error 再发 done，验收必须读取落盘文件，不能只看 done。刷新接口有 30 秒超时，代理刷新已有等待者合并。
- **代理统计**要保留 proxy-only 项目、时序与稳定排序、最近 50 条、连续成败、最快最慢、重试次数与状态码、profile/model/path 分组及精确 P50/P95/P99。不要用每日 P95 平均代替全局 P95。原始 records 不写入项目 JSON。`CCV_PROXY_STATS_RETAIN_DAYS` 会实际删除旧分片，保持默认关闭。

### 2.2 谁使用 `preview` 和项目缓存

| 消费者 | 依赖与保护点 |
|---|---|
| `S/routes/project-meta.js:16–157` | `GET /api/project-stats` 原样返回项目 JSON，`GET /api/all-project-stats` 会逐项目读取、解析后合并，`POST /api/refresh-stats` 触发全项目扫描。默认结构和访问范围要保留。 |
| `S/routes/proxy-stats.js:41–127` | `GET /api/proxy-stats` 解析同一文件只返回 `proxyStats`，`POST /api/refresh-proxy-stats` 复用 scan-all。两个单项目读取入口都要保持 `resolveViewRoot` 对已注册工作区、活动实例、绑定项目的约束。 |
| `S/workspace-registry.js:11–15,128–228` | 按项目并行读完整缓存，命中后用 `size` 并跳过目录遍历及探针判断。`STATS_CACHE_VERSION` 必须与 `STATS_VERSION` 一致。工作区 `logCount` 还影响自动续接。 |
| `S/lib/v2/session-list.js:90–143,191–203`、`resume-list.js:120–138`、`S/lib/log-management.js:90–192` | V2 历史和恢复条目主要读 `prompts.jsonl` 文件头，默认最多 256 KiB，空时回退到 e0 首行。写侧另有 2,000 条去重上限。它可能缺失、晚写或不完整，也不给出所有 suggestion 序号，不能直接代替统计预览。 |
| `S/lib/log-management.js:195–235` | V1 历史列表会从旧项目 JSON 的 `files[旧文件名].preview` 恢复显示。v12 的会话目录键与旧文件键不同。别删除兼容读取逻辑。 |
| `apps/web/src/components/viewers/LogTable.jsx:114`、`apps/web/src/utils/resumeSessions.js:38` | 列表显示首条、可能拼接第二条，弹层展示更多提示与图片引用。恢复列表会用首条预览兜底。 |
| `apps/web/src/components/dashboard/AppHeader.jsx:1762–1772,1799–1827,2704–2705` | 统计弹窗使用汇总、更新时间和每文件模型明细。未发现直接渲染统计 preview。当前整份响应存进 state，关闭只隐藏。可在取回后提取展示数据，关闭、切换查看项目和卸载时清理并防迟到回包。不能据此删掉 API 字段。 |

## 3. 给下一会话的实施顺序

**第一阶段先解决已复现的 OOM。** 先在同一批临时数据上记录旧结果，再改 CC 的 `parseSessionDir`。不要为让压力测试变绿而上调堆上限、主动拆用户文件、删预览或吞掉整个会话。

1. 在 `S/lib/v2/replay.js` 提取同步的容错 JSONL 迭代器，复用 `iterateJsonlLines(path, options)`。仅在解析 JSON 时捕获语法异常。保留 `readJsonlTolerant` 现有的数组返回契约，其他调用方仍按原方式使用。统计路径改为逐条处理。不要全局把数组替换为生成器。
2. journal 一次遍历，req 只留去重、模型和轮次需要的 `seq / model / kind / epoch / msgTo`，保留 done 去重。每次处理一条主会话事件，同时更新 `suggestionSeqs` 并交给 `collectPromptsFromEvents`。该函数接受 Iterable，可以在生成器逐条传递事件时顺便收集序号。共用一个 acc，不要对同一个一次性迭代器遍历两遍。最后按现有顺序计算轮次。
3. 用附录 A 先验收。增加高基数 journal、单行超大 snapshot、中文跨块、重复 seq、交错 done、ctl、e2/e10、探针和坏行测试。区分“单行过大”和“许多正常行累计过大”。逐行解析仍受最大单行、去重集合和统计结果大小限制。
4. 单独测量读取旧项目 JSON、`dirSizeSync`、代理聚合、序列化和浏览器留存。若项目 JSON 发布是瓶颈，先复用 `S/lib/json-store.js` 的原子替换与锁机制。`writeJsonAtomic` 自身仍会整份 stringify。需要降峰时再扩展成分段写临时文件、成功后替换。保持 CC 现有 JSON 格式，验证写失败时旧文件可读。弹窗数据生命周期可单独修复。

**第二阶段根据测量推进请求级增量。** 在第一阶段保留一条随时可用的全量流式路径作为对照。

- 区分通知和实际变化。以日志根、项目、会话目录及其代次隔离状态，跟踪 journal 和主对话各 epoch 的完整记录字节边界、文件集合、身份与已验证前缀。可参考 `S/lib/v2/read-boundary.js` 的 `captureSource / validateSource` 及 `jsonl-read.js` 的 `source / startOffset / endOffset / onLine`。这些工具允许部分文件增长，仍需检查旧前缀重写、新增 epoch、冻结目录和依赖变化。不要只记最大 seq，迟到的 done 可以补在旧请求上。
- 重复通知不重复入账，未闭合尾行下次重读。区分 JSON 完整但缺末尾换行与截断 JSON，不能先永久推进游标。非追加改写、截断、切片、重启、乱序、缓存淘汰及不明状态都可回退。缓存要有总量上限，不能保留正文。只有变更统计语义或缓存结构时才评估升级版本及联动工作区读取器。
- 统计按项目合并通知，保留实际变更的会话集合。发布前复核输入和已有输出版本，锁只覆盖短提交窗口。验证两个进程交错写、删除、丢失清单、同时刷新、切换查看项目以及旧 Worker 迟到退出。不要只凭一次 `scan-all-done` 认定刷新成功。
- 代理按天缓存另测。只在测出收益后改，给单日追加、乱序时间、跨日连续失败、保留策略和缓存淘汰做对照。先做有界读取和回收，再评估精确聚合。CC 没有 CX 那套逐个内容对象校验的相同开销，暂不引入并行校验池。

### 验收清单

- [ ] 同一份未变化的夹具分别用原版和候选版生成结果。目录内既有缓存可能直接命中，将旧结果保存到另一处临时目录，再让候选版冷重建。除 `updatedAt` 单独验证可解析外，逐字段、逐文件和逐项比较 `_v/project/models/files/summary/proxyStats`，保留 preview 顺序、size、journalSize 和 lastModified。对同一写入序列的每一步再比较增量与冷重建。
- [ ] 附录 A 四行均为 `passed`，无超时或 Worker OOM。新增正式回归时覆盖真实 Worker 消息与写盘。资源受限的压力用例可独立运行，常规测试另用小样本验证逐行消费。
- [ ] 对同一固定负载报告 Node、系统、内存限制、最大行、最大 epoch、请求数、变更数、耗时和峰值。分开记录进程 RSS、Worker 堆与外部 Buffer、浏览器快照。可订阅 Worker 内 `diagnostics_channel` 的 `ccv.jsonl` 查看迭代器读取量。它不覆盖直接读取项目 JSON 和 proxy 分片。记录冷启动、无变化、一次追加、一次完成、重复通知和连续刷新。
- [ ] 验证 V1/V2 历史、恢复标题、工作区统计、项目/全部项目/代理统计接口、弹窗关闭和快速重开，包含非绑定项目。附录 B 的 JSX 测试属于源码契约检查，不能替代实机交互。记录未验证平台和残余风险。
- [ ] 先读 CC 的 `CLAUDE.md` 和当前 `package.json`。按目标仓库规范执行 `pnpm run build`、相关测试和 `pnpm run test:cli`。触及 `packages/app` 按其规范补 patch changeset、单测和 `history.md`，不要手改版本。保留现有用户改动。原始日志、截图和转储放仓库外。

## 4. CX Viewer 的经验与适用范围

最初日志为 `[CX Viewer] Stats worker error: Worker terminated due to reaching memory limit: JS heap out of memory`。旧 Worker 在重建时组装完整请求数组，每个请求可能再次展开累计输入。项目级预览和整份 JSON 写出还会增加峰值。单凭错误日志无法确定当时最后失败的分配位置。

| CX 本地实现 | 能迁移的思路 |
|---|---|
| [统计主流程](../packages/app/lib/stats-worker.js)、[最终修订选择](../packages/app/lib/log-v2/materializer.js)、[归档扫描器](../packages/app/lib/log-v2/archive-scanner.js) | 一条条聚合，优先保留小字段。CX 按会话内 entryKey 选择最后提交，按线程验证修订，四类用量字段与 CC 不同。 |
| [增量缓存](../packages/app/lib/stats-cache.js)、[分批校验](../packages/app/lib/stats-verifier.js)、[分段写盘](../packages/app/lib/log-v2/storage.js) | 缓存仅驻留 Worker，序列化负载预算 64 MiB，优先淘汰修订状态。验证时间线、线程记录前缀和历史对象后才复用。单独破坏历史内容而不改时间线曾让简单游标方案漏检。复用这一故障思路，不要照搬 CX 的存储依赖。 |
| [弹窗数据处理](../apps/web/src/components/dashboard/AppHeader.jsx)、[存储说明](../docs/log-store-v2.md)、[回归测试](../packages/app/tests/stats-worker.test.js) | 仅保留展示字段，取消旧请求。对外仍保留预览。完整 API 传输和初次解析的瞬时开销仍存在。 |

CX 来自不同轮次的本机读数，用于区分测量范围，不能当作 CC 的性能目标。

- 474 个最终请求的真实会话，在 96 MiB 老生代限制下旧路径复现 OOM，优化后完成。第一阶段另一次独立进程对照，峰值 RSS 从 385 降到 78.4 MiB，结果摘要相同。
- 固定 405,346 个文件引用的**内容校验子步骤**，串行 88.45 秒、峰值 RSS 253.2 MiB。最多两个辅助线程配合统计线程，128 KiB 分块，独立复跑 35.06 秒、217.2 MiB。该口径不含整轮统计。
- 另一轮只读核对 150 个会话、70,214 个最终请求，增量结果与独立读取路径零差异。两个会话的 24 条新修订被重放，逐会话热路径累计约 53.8 秒。包含历史文件校验，未包括线上 API 发布。CX 最终本地构建、3,581 项测试及打包检查通过，未重启活动实例。

## 附录 A · 可直接执行的 CC 最小复现

在 **CC 仓库根目录** 用 Bash 或 zsh 执行。需要已安装的工作区依赖、Node 22.19 以上和足够的临时磁盘空间。脚本只在新建临时目录中写合成数据，每次结束清理。每一行结果来自新 Worker，只有前三轮共用同一会话目录。首轮原版预期在 `init` 报错，第三轮在 `update` 报错。捕获 OOM 后脚本会继续跑对照，最终返回非零。修复后四轮都应通过。这里的时间是发送消息到收到回执的单次耗时，未计入生成数据的时间。

```bash
env -u NODE_OPTIONS node --input-type=module <<'JS'
import assert from 'node:assert/strict';
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { once } from 'node:events';
import { Worker } from 'node:worker_threads';
const entry = resolve('packages/app/server/lib/stats-worker.js');
const N = 480, text = 'x'.repeat(256 * 1024);
const row = x => JSON.stringify(x) + '\n';
for (const epochs of [1, 8]) {
  const root = mkdtempSync(join(tmpdir(), 'ccv-stats-'));
  const dir = join(root, 'p', 'sessions', 's');
  const main = join(dir, 'conversations', 'main');
  const journal = join(dir, 'journal.jsonl');
  const output = join(root, 'p', 'p.json');
  try {
    mkdirSync(main, {recursive:true});
    writeFileSync(join(dir,'meta.json'), row({wireFormat:2,sessionId:'s',pid:1,startTs:'2026-01-01T00:00:00Z'}));
    writeFileSync(journal, row({ph:'meta',wireFormat:2}));
    for (let i = 0; i < N; i++) {
      const seq = i+1, rid = 'r'+seq, epoch = Math.floor(i/(N/epochs)), k = i%(N/epochs);
      const msgs = [{role:'assistant',content:text},{role:'user',content:'p'+seq}];
      appendFileSync(join(main,'e'+epoch+'.jsonl'), row({seq,rid,t:k?'append':'snapshot',msgs}));
      appendFileSync(journal, row({ph:'req',seq,rid,kind:'main',conv:'main',epoch,model:'m',msgFrom:k*2,msgTo:k*2+2})
        + row({ph:'done',seq,rid,status:'ok',usage:{in:3,out:1,cr:2,cw:1}}));
    }
    let reference;
    for (const heap of epochs === 1 ? [96,384,96] : [96]) {
      const w = new Worker(entry, {execArgv:[],resourceLimits:{maxOldGenerationSizeMb:heap},
        env:{HOME:root,TMPDIR:root,CCV_LOG_DIR:root,CLAUDE_CONFIG_DIR:root,CCV_INSTANCE_ID:''}});
      const report = {epochs,heap,ms:{}};
      try {
        await once(w,'online');
        for (const type of ['init','scan-all','update']) {
          report.step = type;
          const wait = once(w,'message',{signal:AbortSignal.timeout(30000)});
          const start = performance.now();
          w.postMessage({type,logDir:root,projectName:'p',logFile:dir});
          const [reply] = await wait;
          assert.equal(reply.type,type+'-done');
          report.ms[type] = Math.round(performance.now()-start);
          const {updatedAt,...s} = JSON.parse(readFileSync(output,'utf8'));
          assert.ok(Number.isFinite(Date.parse(updatedAt)));
          assert.deepEqual(s.summary,{requestCount:N,sessionCount:epochs,turnCount:N,fileCount:1,
            input_tokens:3*N,output_tokens:N,cache_read_input_tokens:2*N,cache_creation_input_tokens:N});
          assert.deepEqual(s.files['sessions/s'].preview,Array.from({length:N},(_,i)=>'p'+(i+1)));
          if (reference) assert.deepEqual(s,reference);
          reference = s;
        }
        report.step = 'passed';
      } catch (e) {
        if (e.code !== 'ERR_WORKER_OUT_OF_MEMORY') throw e;
        report.error = e.code;
        process.exitCode = 1;
      } finally {
        await w.terminate();
        console.log(JSON.stringify(report));
      }
    }
  } finally { rmSync(root,{recursive:true,force:true}); }
}
JS
```

## 附录 B · CC 已跑过的相关测试

在 CC 根目录用 Bash 或 zsh 执行。下列 12 个文件共 180 项测试，在原版上全部通过、零跳过。它们没有拦住附录 A 的 OOM，两个入口都要保留。命令为测试进程隔离 HOME、配置目录和日志目录。临时产物仅在系统临时目录中。

```bash
(
set -eu
D=$(mktemp -d)
mkdir -p "$D/config"
env -i PATH="$PATH" HOME="$D" TMPDIR="$D" CLAUDE_CONFIG_DIR="$D/config" \
  CCV_INSTANCE_ID= CCV_LOG_DIR=tmp CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1 \
  node --test --test-force-exit --test-timeout=120000 \
  packages/app/test/{stats-worker,branch-lib-stats-worker,stats-worker-notification-filter,stats-worker-proxy,proxy-stats,api-proxy-stats,user-prompt-extract,v2-session-list,v2-jsonl-read,v2-shard-manager,workspace-registry-limit}.test.js \
  apps/web/test/project-stats-fullscreen.test.js
)
```
