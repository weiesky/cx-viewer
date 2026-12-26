# 从 CC Viewer 到 CX Viewer 的日志性能改造交接

2026-12-26 · 供 CX Viewer 后端、Web 和测试维护者使用

**性能改造以 Node.js 服务端为主，不引入 Rust 或新原生依赖。保留读写 Worker、磁盘格式、写入顺序和 Wire v2。** 已固定 Prompt 导航回归基线，单独实施 P1。P3 中只有同一次快照内复用分片布局已测到稳定收益，须先通过 P0 读取一致性验收。暂缓跨请求合并、跨页新索引、输入引用复用和写队列行为变更。

| 改动 | CX 本机对照结论 | 实施条件 |
|---|---|---|
| P1　去掉 SDK 成功回合外层复制 | 实施后复测 10 MiB 历史，从开始构造到入队的中位耗时下降 39.4%，到持久化确认下降 6.5%。持久化 p95 未稳定改善 | 本地已实施。保留适配器深拷贝和回调顺序，新增双向隔离回归。继续观察突发写入积压 |
| P0　读取边界及缓存兼容 | 原实验 288 次持续写入读取中有 1 次重试后仍失败。后续调整复核顺序的 D 组另有 2 / 72 次失败，签发前后仍有旧页反例 | 暂缓启用。先解决连续追加、末次切片和旧页问题。客户端仅配合条件请求、缓存隔离和失败重取 |
| P3　一次快照共用已验证的布局 | 1,800 条取 400 条，本机 HTTP 中位耗时原版 328.69 ms，仅加校验 329.21 ms，校验并复用布局 262.39 ms | 通过 P0 后独立实施。不要跨请求、跨切片缓存布局 |
| P2 及 P3 其余候选 | 尚无同时满足正确性和实际收益的证据 | 保留现状。继续量化可合并比例、分页与写入成本 |

第一节是 CC 的历史结果，第二至四节核查 [CX Viewer 1.2.5 源码][cx]，第五、六节给出实施条件和验证记录。**导航修复已单独提交为 `ff74649`。P1 在该基线上仅修改成功回合的日志构造，P0、P2、P3 的试验仍限于仓库外的副本。** 浏览器结果用于验证功能。性能数字来自服务端和本机 HTTP，不能据此推算真实会话的界面速度或内存降幅。

## 1. CC 已经验证了什么

CC 本地提交 `77e68a1b56320df2453fc7d7c3e35d0c70b45411`，基线 `8cf98de2`。在 CC 仓库用 `git show --stat 77e68a1b` 定位改动。下表后端文件位于 `packages/app/server/lib/v2/`。

| 问题 | CC 的做法 | CX 可沿用的原则 |
|---|---|---|
| 回放时还在追加，可能吞掉前一条完整记录，或把新消息同时从历史和实时通道发两次 | `read-boundary.js` 配合 `../attach-buffer.js`，先接住实时增量，再固定 journal、响应和各对话文件的身份与字节上限。边界失效时，发送前有限重试，发送后中断重连 | 一次快照只读到同一提交位置，实时通道从下一条接上 |
| 大会话一次物化全部正文 | `ordered-replay.js` 只加速单通道、序号连续、可独立恢复的范围。保留早期时间戳信息，遇到压缩、清空、乱序等情况回到通用回放 | 先证明新旧输出等价。缩小显示窗口也要保留恢复状态所需的历史 |
| 多连接重复构造，慢连接拖住其他读者 | `meta-rows.js` 合并边界和选项相同的在途计算，`cold-frames.js` 按各连接发送进度取数据 | 只共享不可变计算结果。每个连接独立维护权限、进度、背压和取消 |
| 迟到的完成事件或中断翻页导致内容、位置错位 | `apps/web/src/utils/v3Assembler.js` 按对应请求当时的前缀组装，按已交付窗口推进分页 | 以协议中的提交序号、修订号和客户端确认为准，保留晚到事件测试 |

**CC 同轮对照**。227 MiB 合成会话，到 `load_end` 的耗时与进程峰值 RSS，每格为毫秒 / MiB。两条 Node 路径都包含一致性检查，均未使用原生定位器。

| 窗口 | 完整回放 | 流式 Node | 流式 Worker |
|---|---:|---:|---:|
| 200 条 | 981.6 / 709.9 | 517.3 / 350.0 | 617.3 / 400.2 |
| 1,000 条 | 1125.3 / 871.9 | 789.7 / 438.1 | 888.9 / 415.2 |
| 全量 1,800 条 | 1364.1 / 1018.2 | 1060.4 / 356.4 | 1146.1 / 379.4 |

200 条窗口下，流式 Node 的耗时和峰值 RSS 分别下降约 47% 和 51%。1,000 条窗口下，使用 2 ms 定时器测得的主线程最长采样间隔中位数依次为 409.4、24.2、7.9 ms。Worker 的价值主要体现为主线程更及时地处理其他任务。把快照间隔从 50 改成 300，流式 Node 的 200 条窗口峰值又从 350 升至 718 MiB，说明历史结构会显著影响收益。

CC 共做了 54 次路由测量，每组 3 个独立进程取中位数，帧摘要均与对照相符。内存接收端未覆盖浏览器、真实网络和 PTY。早期的 811 ms 只测读取计算。上述结果不能预测 CX 的生产 p95。CC 的冻结分片索引只做影子比对。详细证据在 CC 的 `docs/research/log-replay-validation.zh.md`、同名 CSV 和 `log-replay-audit.mjs`。

## 2. CX 的日志链路与不可破坏的约束

先读 [Log Store V2][store] 和 [Wire v2][wire]。CX 已具备独立的存储、分页和增量恢复机制。直接复制 CC 的 `/events`、V3 帧、`main/e0` 假设或 8 MiB 阈值，都可能绕开这些机制。

1. **写入与提交**。SDK、代理等入口经 [interceptor][interceptor] 进入 [写队列][queue]。入队成功只代表已接收。保留 [脱敏与拆分][codec]、写锁、恢复及 [writer 的提交顺序][commit]。按内容寻址的对象（CAS）、线程输入和条目修订先落盘，再追加 `timeline.jsonl` 发布提交。请求摘要可重建，不能代替提交记录。
2. **快照**。[读取器][snapshot] 从分片基线恢复，应用完整的时间线记录，再选最近的有效条目（winner）。[移动端 200 条、桌面端 400 条][app] 限制首屏返回量。确定哪些修订最终生效、生成历史页索引和实时恢复状态仍需处理窗口之外的数据。
3. **顺序与版本**。[reducer][reducer] 要求 `seq` 连续，已记住的同序号同 `eventId` 可幂等处理，冲突或断档必须报错。条目修订按 `threadId + entryKey` 校验，当前 `winners` 却按全局 `entryKey` 删除后重插，顺序取最后一次物理提交。优化时保留此差异，单独覆盖跨线程同键。时间戳不能充当游标。
4. **分页、详情与实时**。[每次快照签发独立句柄][handles]。`refs` 限制能取的对象，[下一次请求携带 `ackPageToken`][page] 才推进历史页，未确认时重发原页和原 token。实时游标独立推进。[timeline-watcher][watch] 已按时间线和 generation 共享发布者，有回放环和订阅者队列，溢出时走重置流程。无需再加一套 CC 实时缓冲。

### 活跃、暂时空闲与冻结分片

**活跃日志只固定本次快照已读到的位置，写入照常继续。** 例如首屏读到第 32 笔，返回时文件已增长到第 34 笔，快照和历史页的游标仍指向第 32 笔完整提交的末尾。用 `afterSeq=32` 接入实时流，补齐 33、34，随后继续收 35。不能把新文件长度写回旧游标，也不能每次追加都重跑首屏，等文件静止才返回。

| 情况 | 正确处理 |
|---|---|
| 活跃会话，含首屏组装期间追加 | 固定本轮读取上限，只承认换行完整且通过校验的提交。快照截至 `throughSeq = N`，从 `N + 1` 追赶。半行补齐后只应用一次。历史分页仍锚定原快照 |
| 按文件名只读打开、刚关闭或长时间没写 | `readOnly` 限制连接能力。另一个进程仍可能写，旧会话也可能恢复。不能凭 PID、mtime 或静默时间永久缓存 |
| 已分片 | [manifest 中的 cuts][shards] 决定 `activePart = cuts.length`。根时间线是第 0 片，最新的 `parts/N` 可能还在写。只有 `part < activePart` 且 cut、基线、校验和及文件身份有效，才可按冻结片复用。线程偏移和 CAS 仍属整个会话 |

[扫描器][scan] 先按路径取大小，再打开文件，读到初始上限并识别不完整末行。[快照读取器][snapshot] 在扫描结束、组装摘要后重新按路径获取文件身份。两次操作之间可能发生替换。**同一次读取的记录、游标和分片布局必须对应同一提交边界。** 这项检查纳入 P0，关闭缓存时也要生效。

## 3. CX 已复现的正确性问题

### 已独立修复的 Prompt 导航问题

F5 后，当前输入和流式回复可能先于历史快照显示。导航项来自已提交的对话，待确认输入独立展示。刷新后先等同一归档的历史可用，再核对目标、实际可见气泡和高亮。只看消息总数会漏掉以下问题。

| 原触发条件 | 原版现象 | 必须保留的行为 |
|---|---|---|
| 从底部点击历史 Prompt，第一帧滚动前已有追底动画或收到流式更新 | 目标选对，滚动被追底覆盖。相同历史因事件先后不同而表现不同 | 点击即复用 `StickyBottomController` 的用户滚动机制，取消旧追底。用户回到底部后恢复正常跟随 |
| 打开导航时还有历史页，补载在平滑滚动中完成 | 即使没有新增气泡，写回原值也会打断滚动。插入旧消息后，原索引和 React key 可能已指向其他消息 | 无位移时避免写回。列表变化时按当前可见行重新核对消息角色、生成时间及文本、卡片 ID 或压缩来源。跳转已结束时保持阅读位置，用户改选、手动滚动或切换会话后不重放旧跳转 |
| 虚拟列表渲染时更换滚动容器回调，或滚动后高亮开始褪色 | 同一容器被解绑重绑，清掉滚动保护。旧高亮清理定时器也会被自身取消 | 保持 Virtuoso 的容器回调稳定。仅在真实解绑时释放滚动状态。旧高亮按时清除，新选择不受旧定时器影响 |

`ChatView` 仍在打开导航时请求剩余历史。没有更多历史且没有待处理页时，`AppBase._loadV2History` 直接返回。有历史时继续沿用逐页确认和实时缓冲。**不得通过停止写入、暂停订阅、固定延迟、关闭自动追底或只展示最近一页来规避竞争。** 回退服务端性能改动时保留本节修复。

### 服务端与缓存仍需解决的问题

**同一文件等长改写后，快照和翻页可能展示不同版本。** 在临时目录用真实 writer 写入 32 条记录，模拟只读路由响应，调用真实 Reader Worker 与前端缓存合并函数。先预热缓存，再等长替换根时间线首行 `eventId` 的一个字符，保留文件身份和最后 4 KiB。三个独立进程结果一致。

| 检查 | 当前结果 | 修复后预期 |
|---|---|---|
| 校验旧游标 | `CXV_LOG_V2_WIRE_RESET_REQUIRED` | 继续拒绝旧游标 |
| 携旧游标请求快照 | `notModified=true`，浏览器合并后保留旧记录 | 不命中，返回新检查点 |
| 无条件重读 32 条 | 第一条为新 ID | 仍为新 ID |
| 再开新句柄只取 8 条，向前翻页 | 其余 24 条里的第一条仍为旧 ID | 与无条件重读一致 |

[普通游标校验][identity] 在文件大小等于读取水位时会比较 `fileVersion`（mtimeNs 与 ctimeNs）。[客户端查询][query]、[服务端解析][parse]、[条件响应][conditional]、[前端合并][cache] 和 [共享分页索引][handles] 未一致使用它。改写保持了 generation、序号、字节数、文件 ID 和尾部摘要，导致旧检查点和旧索引都可能被复用。**只改浏览器仍会留下新句柄翻到旧页的问题。**

**扫描结束后发生变化，可能给旧记录签发新游标。** 在同步读取器完成时间线扫描后、生成游标前，分别注入以下变化，再用独立快照和增量读取对照。临时版本只增加了条件请求和共享索引的版本校验，未改变扫描过程。

| 注入动作 | 基线与临时版本的结果 | 必须验证的行为 |
|---|---|---|
| 读完 32 条后正常追加第 33 条 | 快照停在 32，后续只读到 33 | 快照与实时合并后恰好 33 条。若重新取快照已经包含 33，实时从 34 开始 |
| 等长改写首行，或用改写后的文件原子替换路径 | 第一条仍是旧 ID，游标却与含新 ID 的完整重读完全相同 | 拒绝混合结果，重新读取或明确要求重置，不能签发句柄或写入缓存 |
| 改写首行后再追加第 33 条 | 旧 ID 被保留，增量只读到 33 | 不能仅凭文件变长和序号连续判定旧前缀有效 |
| 第 33 条触发切片 | 旧游标要求重置 | 从新分片基线恢复，向前翻页时旧记录仍可取回 |

另测第 34 条缺末尾换行时，快照停在 33，补齐后只应用一次。上述改写均为临时文件故障注入，未测生产发生率。尾部摘要只覆盖水位前最多 4 KiB，文件版本也无法证明任意第三方改写后的整个前缀完全相同。

**窗口也会影响缓存是否可用。** 通过本机 HTTP 和 Web 请求、合并函数，刻意把同一归档的 32 条缓存用于 8 条窗口，得到 `windowCount=8` 和 32 条旧 winner。反向得到 32 和 8。只补版本校验仍会复现。正常 [Web 缓存键][scope] 已按代理路径、实例、所选文件和 `limit` 分开，本实验绕过了该分区，不能据此断言正常界面会串页。

**升级前生成的错误快照可以通过新游标校验。** 用原读取器在扫描后改写首条，得到“旧记录、新游标”。把它作为已缓存窗口交给实验版 HTTP 路由和 Web 合并函数。即使版本、条数、分片和游标全部相符，服务端也会返回 `notModified`，合并后仍是旧 ID，无条件读取才是新 ID。只换缓存键能隔离已经存在的记录，但新客户端连到旧服务端时还可能重新写入这类快照。P0.3 必须同时验证缓存来源和升级顺序。

**签发以后还有独立风险。** 先取正常 32 条快照，再等长修改第一条并追加第 33 条。[增量读取][suffix]仍只交付 33，客户端第一条与完整重读不同。正常 Writer 追加与外部改写是两种情况。P0.1 保护一次快照的扫描过程，不能据此推断已发游标、历史页或既有实时订阅都安全。此反例须长期保留。

**Worker 返回后也有时间差。** 用真实 Reader Worker 取 32 条中的末 8 条，在路由拿到结果、注册句柄之前注入变化，再用新句柄翻到第一条。原版与通过全套测试的组合实验版均复现下表。最后一列为独立的签发前校验探针，未计入全套测试或性能表。

| Worker 完成后发生的变化 | 原版和组合实验版 | 增加签发前校验的独立探针 |
|---|---|---|
| 正常追加 33 | 历史页 200，实时只补 33 | 读一次，历史页与增量结果不变 |
| 等长改写或原子替换 | 首屏 200，下一页 409 | 同一文件重读一次，翻页 200，第一条为新 ID |
| 改写第一条再追加 33 | 首屏和历史页都为 200，第一条仍是旧 ID，增量只补 33 | 同一文件重读一次，第一条为新 ID，快照已含 33，后续无重复 |

## 4. CX 已测到的重复工作

### SDK 成功回合复制了两次历史

[`_emitCompletedEntry`][manager] 先深拷贝 `_accumulatedMessages`，[`sdkToJSONLEntry`][adapter] 又为 `body.input` 做一次 JSON 深拷贝。用真实适配器对比模拟外层复制与直接传入原数组，均保留适配器内的快照。

| 合成消息正文 | 两次复制 | 保留一次 | 构造耗时降幅 |
|---|---:|---:|---:|
| 1 MiB | 2.70 ms | 1.38 ms | 49% |
| 10 MiB | 25.01 ms | 13.30 ms | 47% |
| 32 MiB | 83.63 ms | 45.10 ms | 46% |

macOS arm64，Node 24.14.0。每条为 4,096 个 ASCII 字符，交替 user / assistant，固定时间戳。每种大小和路径各 7 个新进程，交替执行，共 42 次。两条消息预热，显式 GC 后只计构造耗时，取中位数。每种大小的输出摘要一致，替换原数组首条消息的内容未改变已生成对象。这组耗时不含排队、落盘和回放，不能换算为整机内存收益。

另用模拟 exec 事件跑真实 SDK Manager、异步写队列和磁盘恢复。基线和单拷贝版本各 3 个进程，每次 4 回合、8 项写入。提交监听器内容与入队前快照一致，恢复后最终回答只出现一次，重置后没有旧输入。跨进程对比去掉 `_sdkTimestamp` 后的输入和响应，摘要一致。故意同时去掉两层拷贝时，修改首轮已交付日志里的工具参数会污染第二轮历史，断言如期失败。

**追加验证到持久化确认。** 从 `_emitCompletedEntry` 开始，到进入 `onEntry`、`appendLogEntry` 返回、`completion` 确认 `written && durable` 分别计时。三列是从同一起点量到不同终点的累计耗时，单位为 ms，每格为中位数 / p95。

| 历史正文 | 路径 | 日志构造 | 含同步入队 | 含持久化确认 |
|---|---|---:|---:|---:|
| 1 MiB | 原版 | 1.98 / 2.64 | 2.98 / 3.91 | 73.33 / 78.20 |
| 1 MiB | 保留一次复制 | 1.03 / 1.49 | 2.02 / 2.62 | 72.29 / 76.20 |
| 10 MiB | 原版 | 19.66 / 20.81 | 24.74 / 27.01 | 147.90 / 184.44 |
| 10 MiB | 保留一次复制 | 9.56 / 11.06 | 14.77 / 16.85 | 135.04 / 151.54 |

在 M4 Pro、Node 24.14.0 上恢复 64 条交替角色消息，每条正文为 16 或 160 KiB，带不同序号。模拟 exec 每轮新增一问一答，真实异步 Worker 串行写入。每档按 ABBA、BAAB 运行，A 为原版，B 为实验版。每进程预热 1 轮，再测 10 轮，每格 40 个样本，共计时 160 轮。本节 p95 均取排序后第 `ceil(0.95 × n)` 项。每轮另验监听器与入队内容，排空后逐条核对磁盘物化结果，跨进程去时间戳后按键排序比较输入和响应，全部一致。

将相邻两个进程配对，两个档位的入队中位耗时都在 4 对中全部下降。1 MiB 时到确认总体只快 1.04 ms，约 1.4%，其中一对还慢了 0.07 ms。10 MiB 时到入队快 40.3%，到确认快 8.7%。主要收益是缩短主线程处理长历史的时间。计时未包含模型等待、首次建档、队列积压或客户端展示。

### 相同快照仍会重复计算

同一临时归档上，游标完全匹配时只回传 start / end 两帧，仍调用一次 `readSnapshot`。同时发起 4 次相同快照请求，得到 1 种游标、4 个句柄、4 次读取。当前 [每次读取会创建 Worker][worker]，路由在读取结束后才判断 `notModified` 并共享索引。

在静止的 480 条合成归档上，4 个请求各取 400 条，内存响应下交替测量 7 轮，整组耗时中位数从 180.59 ms 降至 127.22 ms。实验在同一批请求内直接共享一次读取，检查点相同且句柄独立。没有计入共享前的身份验证，也未验证并发写入、取消和背压，不能据此启用 P2。

### 写入与分页的额外开销

直接调用持久化 Writer 连续 128 次，每次增加 1 条输入，单项正文为 512 或 8,192 个 ASCII 字符加序号，各测 3 次。每轮处理 8,256 个输入项，占累计 `append` 耗时的 20.6%～21.0%。其中包含序列化、哈希、文件存在性检查和必要的新对象写入。这个占比不能当作可节省的时间，也未包含异步排队。

同一批 128 条记录只取 8 条时，`readShardLayout` 未传入 manifest 的调用仍有 129 次。[摘要位置查询][locator] 为每个 winner 重新读取分片布局。先区分重复读取清单与重建整片各自的开销。

### Node.js 快照读取的三组对照

在同一批静止的合成归档上，A 为原版，B 仅加 P0.1 的单描述符读取、前缀摘要和结束复核，C 在 B 上把已验证的 `layout.cuts` 传给 `requestSummaryLocator`。C 所在副本也含 P1，读请求不执行 SDK 写入。三组都保留原条件响应、原索引共享方式和独立 Reader Worker。只发无条件只读 GET，计时从本机 `fetch` 开始到收齐响应体，含创建 Worker、读取、序列化和传输。每格为中位数 / p95，单位 ms。

| 物理记录 / 请求上限 | A 原版 | B 仅校验 | C 校验并复用布局 | C 相对 B 中位耗时降幅 |
|---|---:|---:|---:|---:|
| 480 / 200 | 115.51 / 136.80 | 114.40 / 133.08 | 98.21 / 105.49 | 14.2% |
| 480 / 400 | 119.44 / 129.51 | 121.97 / 142.83 | 102.24 / 115.88 | 16.2% |
| 1,800 / 400 | 328.69 / 356.90 | 329.21 / 393.79 | 262.39 / 274.29 | 20.3% |
| 480 / 200，第 160、320 条后切片，活动片返回 160 条 | 70.94 / 75.76 | 70.26 / 81.20 | 64.04 / 69.66 | 8.8% |
| 480 / 200，移走派生摘要后重建 | 157.95 / 176.06 | 162.81 / 202.41 | 142.34 / 159.67 | 12.6% |

每条写入一个独立键、一条简短用户输入和一条响应。按 ABC、CBA、BCA、ACB、CAB、BAC 依次启动 18 个服务端进程，每进程逐场景预热一次，再正反序各两轮。每格 24 次，合计 360 次计时。以每种执行顺序为一组，5 个场景的 30 次组内比较中，C 的中位耗时均低于 A 和 B。每进程另验句柄唯一，跨版本核对条数、响应字节数及移除随机句柄后的解析内容摘要，均一致。

另用同步读取器对未分片、缺摘要、大归档和三片分别取 200、400、延迟摘要的 8 条及含修订状态的全量，共 24 组。包含 `pageIndex` 和 `liveCheckpoint` 的完整结果摘要均一致。

1,800 条样本中，未传 manifest 的 `readShardLayout` 调用由 1,801 降到 1。该计数不含初始路径解析和结束复核。C 相对 A 的中位耗时降幅为 9.7%～20.2%。B 单独启用时部分 p95 上升，尤其是缺摘要与大归档，须保留校验成本对照。这里未测浏览器解析、磁盘冷缓存或并发写入下的延迟分布。关闭共享索引的内存代价单列在 P0.2。

## 5. P0–P4 实施条件与回退

**每笔只验证和交付一个改动。** 固定第六节的基线和失败样本。P1 可独立实施和撤回。P0 的正确性修复独立于性能开关。P3 的布局复用在 P0 通过后单独验收，无需等待 P2。P2 仍需证明有实际重叠请求，写入优化另需证明输入前缀不可变。任何功能差异均须先定位，不用速度提升抵消。

所有对照两端使用同一份已修复导航的 Web 构建。先用同一归档、同一追加序列和受控的投递顺序做正确性回放，再移除延迟注入测自然耗时。**服务端提速会改变推送或历史页到达导航动画的时刻。** 即使测试机上暂时无法自然撞到，也要保留早到、滚动中到达和结束后到达三种顺序。浏览器等待同一目标出现、滚动结束和实时追赶完成，不用固定毫秒数判成功。

### P0　先固定读取边界，再统一缓存判断

**P0.1　记录和游标必须来自同一个已验证的提交位置。**

1. 在 `log-v2-transport.test.js` 用可控的扫描完成信号重现第三节的并发场景，不靠 sleep 猜时间。保留路径归属、符号链接、分片基线、引用校验和及连续序号检查。先限定在 Wire 读取路径，避免改变写入恢复、修尾和离线检查共用的扫描语义。
2. 打开时间线后用同一文件描述符取身份与初始字节上限、扫描、计算已应用水位处的尾部摘要。结束前复核描述符、路径所指文件、归档和相关 cut。区分初始文件大小、最后完整行和实际应用到的 `timelineBytes`，尤其是半行和指定 `throughSeq` 的历史读取。所有退出路径关闭描述符。
3. 文件等长但版本变化时丢弃结果。文件变长时，保留正常追加能力。针对扫描期间的“改写再追加”，可在 Worker 内对扫描时已应用的原始字节计算摘要，仅在检测到并发增长时复读同一前缀比对。先验证其成本和持续写入下的进展。仅凭 inode、大小和尾部 4 KiB 相同无法通过该用例。此方案只覆盖本次读取，不能保证签发游标后任意外部改写都可检测。
4. 截断、换文件、切片或前缀校验失败时丢弃本次结果。实验在发送前仅对明确的读取期间变化重读一次同一授权目标，仍失败则明确报错，不签发句柄。第六节已稳定复现合法追加触发末次状态检查失败。下一步在每个拒绝分支记录原因、水位及耗时，验证能否固定已校验的提交前缀，把之后的合法追加交给增量通道。必须同时通过连续追加和改写再追加两组反例。不得靠无限重试或跳过校验消除报错。
   已开始发送时终止不完整响应，实时流沿用 reset。保留[活动文件恢复][conditional]的错误分类、单次回退和只读限制。[错误分类][classification]会把 `CXV_LOG_V2_WIRE_RESET_REQUIRED` 视为可换档错误，不能给普通读取竞态复用该码。权限拒绝、损坏和资源不足分别走原路径。
5. 在 Worker 返回后、注册句柄前复核。第三节独立探针把已应用原始字节的摘要保留在内部 `pageIndex`，不发给客户端。先复核文件身份及游标，发生增长时再比对截至原水位的前缀。只验证了未分片的四种注入动作。落地前还要验证分片、路径归属、半行、重复变化和复核本身的 I/O 成本。只通过这一关仍不能保证签发后不再变化。
6. 分清调用者。[写入器切片前][rotate]也会同步调用快照读取，持有写锁时不能套用 HTTP 重试、换档或忽略错误。单独验证切片前后中断、下一笔写入、恢复及旧片分页。跨请求复用前还要检查既有发布者和实时读取路径。

**连续追加下的下一步。** 第六节的 D 组表明，多读一次前缀只能把竞争往后移。保留末次布局复核的测试，暂不采用这版重试策略。按以下三段分别记录拒绝原因，避免把不同问题合成一个重试计数。

| 检查点 | 需要证明什么 | 失败时的约束 |
|---|---|---|
| Worker 扫描结束 | 已应用到 N 的完整前缀、归档、分片和输入基线一致。N 之后只有合法追加时，能返回 N 并从 N + 1 追赶 | 不能要求文件一直静止。分别计数前缀内容变化、等长换版、单纯长度增长、截断、替换与切片 |
| 交付快照前 | 复核原授权目标和最新 cuts。旧片停止增长后，新片仍可发布，旧文件的末次 `fstat` 相同不足以证明当前活动片未变 | 区分读取期间变化与持久损坏，不为普通竞争换档。同一请求的重试有上限，未通过时不签发句柄、不缓存 |
| 已签发后的分页和实时订阅 | 历史页保持原水位，增量交付从下一笔开始。单独验证外部改写再追加、跨进程恢复、订阅前切片及旧页迟到 | 无法确认旧前缀时沿用失效和重取路径。不得返回混合版本、跳过中间提交或让旧页覆盖已确认的新修订 |

先用可控写入点复现，逐项对照独立完整重读，再用真实 Writer 定时追加。两轮都统计成功数、重读数、最终失败数、重复读取的字节数、首屏耗时、追赶耗时和同期写入确认延迟。对合法追加，重试后仍失败、丢失已提交内容或让写入等待全量扫描均阻止启用。对异常改写，拒绝不一致结果属于预期行为，另列统计。

**P0.2　条件响应和分页索引必须同时安全。** 先在 `log-v2-object-api.test.js` 固化旧索引复现。条件快照逐项比较归档、`throughSeq`、`timelineBytes`、`fileId`、`fileVersion` 和 `tailHash`。共享索引还需绑定服务端验证过的实例与权限范围、日志根目录、最终选定的文件、分片及 cut。当前 [句柄注册函数][handles]没有接收完整作用域，缺少依据时只用本次读取生成的 `pageIndex` 和 `liveCheckpoint`。禁止用请求参数替代授权检查，禁止把两个空值相等当作命中。

**不能把全局关闭索引共享当成性能优化。** 对同一份 1,800 条、窗口 400 的快照，每次 `structuredClone` 后注册一个只读句柄。以第 1 个句柄为基准，分别在 4、16 个句柄时显式 GC 三次，记录 `heapUsed` 增量。每种策略 4 个独立进程取中位数。

| 已完成快照的索引策略 | 4 个句柄 | 16 个句柄 |
|---|---:|---:|
| 现有共享键，含已知错误复用风险 | 1.22 MiB | 6.16 MiB |
| 每个句柄独立保留索引 | 9.69 MiB | 48.50 MiB |
| 实验键加入模拟的服务端作用域、只读状态、路径、归档、版本、分片和 cuts 摘要 | 1.22 MiB | 6.17 MiB |

实验键在同域同边界下复用，11 个作用域、路径或身份变化及缺失的反例没有共用索引。这里测的是保留的 JS 堆，未测 RSS、峰值、真实权限注入或并发在途合并。先接通服务端可信作用域，再复测相同与不同实例、句柄过期和回收。无法证实时使用独立索引并监测内存，不能退回原来的不完整键。

**P0.3　兼容旧缓存和不同窗口。** 建议在 HTTP 查询中增加可选的 `knownFileVersion` 和缓存实际条数 `knownWindowCount`，保留 Wire v2 帧。服务端按实际读取结果核对，缺项、格式无效或条数不符时发送完整窗口。解析数字前先区分缺失、空串和合法的零值。客户端保留按 `limit` 分区，独立核对游标、分片、检查点水位及 `checkpoint.winners.length === start.windowCount`。不能直接要求条数等于请求上限。

在 `log-v2-workspace-cache.test.js` 中预置一份“旧记录带新游标”的快照。先验证新服务端能安全处理旧请求，再启用客户端缓存。实验用可选响应头 `X-CX-Log-Snapshot-Validated: 1` 标识完成新校验的服务端响应，仅在校验成功后发送。该标记只用于区分缓存来源，不能充当权限凭证或证明缓存内容未被篡改。代理去掉响应头、旧服务端及回滚都按缺少标记处理。旧服务端仍有分页索引缺陷，不能仅凭首屏正确宣布修复。

**P0 的客户端改动只保留三处必要配合。**

1. `logV2Transport.js` 传递版本和实际窗口条数，将响应头转换为本地缓存标记。保留 Wire v2 帧、请求取消、鉴权和原有解析逻辑。
2. `logV2Cache.js` 更新[快照键前缀][scope]，保留 CAS 对象缓存。缺标记的完整响应可以展示，不写入可复用快照。读取、合并都验证来源，命中时校验上述字段并刷新句柄。
3. `AppBase.jsx` 的[活动会话][app]和[只读归档][local]各传入缓存的实际 winner 数。沿用已有的一次无条件重取、取消和实例切换保护。不改 UI、渲染、排序、分页确认、实时合并或状态管理。P1 和 P3 布局复用均不需要客户端改动。

| 场景 | 验收要求 |
|---|---|
| 新客户端、新服务端，同一有效快照 | 只返回 start / end，刷新句柄，复用已验证检查点。验证空数据、少于上限、恰好上限、200 / 400 条和全量 |
| 旧客户端请求新服务端，或旧缓存缺版本 | 不要求旧客户端补字段。完整返回本次窗口和新句柄，不清空历史 |
| 新客户端请求旧服务端，命中依据不足或代理剥离标记 | 完整响应正常展示。仅当收到无法验证的条件命中时，保留目标、窗口、只读状态和取消信号，无条件重取一次。再次失败走原有错误处理。切换后迟到结果不得覆盖新会话 |
| 同一游标跨窗口、换文件或等长改写 | 双向测试 8 与 32 条，检查声明条数、实际条数、首尾 ID、详情授权和下一页位置。条件读取、无条件读取和新句柄翻页结果一致 |

[现有客户端测试][legacy]要求有效命中时复用检查点并刷新句柄，但夹具含文件 ID 和尾部摘要、缺少 [Wire 游标校验要求的版本][cursor]。直接严格校验会使该用例失败。实施时保留原成功断言，用完整合法游标覆盖成功路径，并把原缺版本输入单独保留为降级用例，验证最终可见记录一致。不得删除、跳过用例，或为缺字段的测试数据放宽生产校验。

**P0.4　历史页和实时流分开验收。** 已发未确认的页照原样重发，错误或其他句柄的 token 不推进位置。[客户端完成页面提交][ack]后才记录确认值。生成下一页时验证原水位。合法追加不移动历史页，实时从下一序号继续。失效游标不能生成新页，历史页返回 409，实时连接要求重置。不要把同一快照的严格版本相等套到后续追加。

活跃文件需要分别检查三种变化。

- **同一分片继续写。** 先确认原水位之前的记录仍有效。允许文件尾继续增长，半行留到补齐后处理。保持[先启动实时订阅再投影首屏][bootstrap]的顺序。翻页期间同一条目已有更高序号的修订时，[旧页不能覆盖新值][mergePage]。验收既要比对每笔提交，也要比对最终可见条目，不能用行数代替序号。
- **追赶积压。** 保留[发布者回放和每订阅者队列][watch]各自的限制。订阅者待处理上限为 256 笔、16 MiB，任一超限走重置。验证重取快照后能继续收到下一笔。持续写入下若反复重置而无法完成首屏，视为验收失败。不得靠丢弃中间提交或无界缓存追赶。
- **切片或切换会话。** 同一会话发生切片时按新分片基线恢复，不能把旧片字节偏移当作新片偏移。活动文件切换时沿用[实时连接的归档切换检查][activeSwitch]，隔离旧请求和订阅的迟到结果。两种情况都不能当作普通追加。

对第三节“签发后改写再追加”的样本，分别对照旧句柄翻页、已连接的实时流和断线续读。先在服务端用完整前缀比对作验证基准，测量额外 I/O。未证明能区分改写与合法追加之前，不扩大旧索引或发布者的复用范围，不把每个增量都全量重扫作为默认路径。

**回退**　同时绕过条件命中和共享索引，用经过边界校验的完整读取为各请求独立建索引。若读取本身无法验证，禁止把旧缓存当作成功结果。仅回退客户端无法修复服务端旧索引。

### P1　去掉 SDK 成功回合的外层深拷贝

已在 `_emitCompletedEntry` 同步传入 `_accumulatedMessages`。由 `sdkToJSONLEntry` 复制 `body.input`，回调交付后才将非空最终 assistant 消息追加到历史。工具、待确认、报错、重试、恢复和提交监听器所需的副本全部保留。回退时只恢复进入适配器之前的外层复制。

- 在 `sdk-manager.test.js` 中修改首次回调已交付的 `body.input` 嵌套工具参数，验证下一轮仍保留原值。反向修改后续历史，已交付记录也不能改变。非空最终回复只出现在本轮响应和下一轮历史各一次，空回复不追加。
- 分别验证 exec 和 appserver 的工具结果、图片、审批、取消后重试、压缩、clear / resume、旧回合迟到及相邻工作区隔离。按第四节用真实异步队列再验入队、提交监听器、落盘、重开和恢复，不能只比适配器输出。
- 两处 `cloneJson` 在序列化异常时都可能返回原引用。若发现不可序列化输入、可变引用泄漏或回调顺序变化，停止放量，单独回退 P1。另行检查原路径是否也受影响，不能把多一次复制当成异常输入的保护。

### P2　合并相同快照的在途计算

**先统计实际可合并比例。** 首屏默认读取活跃片，即使已经切片，读取旧冻结片也只覆盖部分历史请求。分别统计活跃首屏和冻结片读取，先旁路记录哪些请求会合并，仍独立读取并比对结果。若请求开始时无法低成本确认同一边界，保留独立读取。不能用读取结束后才生成的游标推定两个请求开始时等价。

通过 P0 后才试验进程内在途任务表。以服务端已验证的读取边界和权限范围，加 `limit`、`part`、`throughSeq`、`includeRevisionState`、`deferSummaries` 等实际读取选项区分任务。只共享只读计算结果。限制并发、排队数和预计驻留字节，成功、失败及最后一个等待者离开均清理。

每个请求重新签发句柄。`refs`、只读权限、翻页确认、live 游标、断开信号和活动文件恢复逻辑各自独立。单个慢连接或取消不能阻塞其他请求。客户端游标不能单独作为跳读凭据，服务端还必须有有效索引、授权引用和恢复状态，才能省去重建。

验收目标为同一可合并样本的 4 个并发请求只启动 1 次快照读取，产生 4 个不同句柄。只有已获相应引用的句柄能取详情，其他句柄请求同一未授权对象仍返回 403。不同分片、水位、实例、权限或窗口不得误合并。中途追加、首个请求取消、慢连接及 Worker 异常都要单测。共享条件失效时退回独立 Reader Worker，权限拒绝和数据损坏沿用原错误处理，避免集体重试。

### P3　分别测量分页和写入，再决定是否改动

| 候选点 | 先测什么 | 实施边界 |
|---|---|---|
| 摘要位置查询 | 第四节已对照 5 个 HTTP 场景和 24 组完整快照。下一步验证并发切片、摘要替换及损坏 | 仅将本次已验证的布局传给定位函数。保留分片路径安全检查、摘要校验和按原始记录重建。布局变化时丢弃失效结果 |
| 跨片分页 | [路由][page] 对 part 0 使用现成索引，较新分片可走 [按水位重建快照][replay]。记录每页扫描字节、Worker 启动次数和对象读取量 | 至少跨两次切片。新索引先旁路计算，逐页比较 winner、摘要、详情、输入基线、顺序和下一页位置。出现差异继续返回旧结果 |
| 重复处理输入 | [writer][input] 在差量计算之前对每项调用 [对象存储][cas]。分别测命中、新写、校验和刷盘。用同长度首项修改、删除再追加及输入路径变化做反例 | 仅在能证明同 generation、线程、路径、基础修订及不可变前缀时复用引用。长度或对象引用相同不足以证明内容一致。编辑、压缩、恢复、多写者切换或证明不足就全量计算。保留脱敏、内容校验和崩溃恢复 |
| 写队列峰值 | 默认限制 4,096 个待处理写请求，未限制总字节。分别测监听器复制、Worker 消息复制、排队字节及提交延迟 | 有数据后再加字节预算，避免为计量增加一次整包 JSON 序列化。超限须显式报告，已接收写入可排空，`flush` 和 `close` 始终可进入 |

写入候选先旁路比较输入引用、差量操作和完整重建内容，只有原路径提交。单独验证磁盘不足、队列满、Worker 退出及提交前后中断。出现差异时停用候选，保留已接收任务的完成或失败回执，禁止盲目重放已提交写入。

### P4　Node.js 服务端验收与回退

沿用 Node.js 和现有 Worker。优先用 `node:perf_hooks`、`process.memoryUsage()` 与现有队列计数定位剩余开销。记录数量、字节和时间，不采集消息正文、凭证或完整路径。每项优化单独对照、单独撤回，回退无需重写日志、迁移数据库或更换客户端。

- **功能优先**　正常路径出现任何未解释的内容、顺序、权限、回执或恢复差异，立即停止启用。已复现的错误行为以明确的新断言验收。修复读取边界后，撤回性能优化仍保留校验。
- **收益验收**　P1 以构造至入队时间为主，另看持久化确认和队列积压。P3 以同等校验下的整条 HTTP 耗时为主，另看 p95、主线程延迟和多句柄内存。至少再换序复测一轮，按小会话、长历史、分片及缺摘要分别报告。收益只出现在局部函数、无法重复或伴随持续回退时，保留原性能路径。
- **回退顺序**　P1 恢复外层复制。P3 恢复逐条布局查找。P2 恢复每个请求独立读取。P0 兼容失败时禁用条件命中与不可信共享，返回已校验完整窗口。禁止关闭校验换取速度。

## 6. 验收与复现

### P1 实施后的独立复测

工作区构建通过，`pnpm test` 3,154 / 3,154，无跳过。实际打包清单 829 项匹配。以下数据针对 P1，未启用 P0、P2 或 P3。

以 `ff74649` 为基线，两个临时工作区的产品代码只差 `sdk-manager.js` 中的外层复制。Node.js 24.14.0，沿用第四节的 64 条恢复历史、模拟 exec 事件和真实异步写入队列。第一轮 ABBA、BAAB，第二轮反转顺序。每个进程预热一次，第一轮计 10 回合，第二轮计 15 回合。两种大小、两条路径各 100 个样本，共 400 回合。时间从进入 `_emitCompletedEntry` 起算，单位 ms，每格为中位数 / p95。

| 历史正文 | 路径 | 日志构造 | 含同步入队 | 含持久化确认 |
|---|---|---:|---:|---:|
| 1 MiB | 原版 | 1.99 / 2.23 | 2.99 / 5.22 | 75.64 / 123.93 |
| 1 MiB | P1 | 1.04 / 1.24 | 2.00 / 2.44 | 73.16 / 80.28 |
| 10 MiB | 原版 | 20.24 / 21.83 | 25.57 / 27.97 | 150.38 / 166.48 |
| 10 MiB | P1 | 9.80 / 11.61 | 15.50 / 17.35 | 140.67 / 174.36 |

两档入队中位耗时分别下降 33.1% 和 39.4%，各 8 对进程均有改善。10 MiB 到持久化确认的 p95 第一轮从 158.49 增至 178.80，第二轮从 175.37 降至 166.37。合并后 p95 增加约 4.7%。**可重复的收益在主线程构造和入队。** 不承诺落盘尾延迟、内存或端到端界面速度改善。

- **隔离和持久化。** `sdk-manager.test.js` 新增三回合断言，`sdk-appserver-manager.test.js` 扩展图片工具结果断言。两项在原版和 P1 都通过，临时移除最后一次输入复制时两项都失败。计时过程中另验提交监听器、磁盘物化及跨版本去时间戳后的输入和响应。再用两版各 3 个进程跑工具调用、恢复及重置，每进程 4 回合、8 笔提交，输出摘要一致。
- **写入积压。** 10 MiB 历史，连续发 14 回合，发送端不等待每笔持久化。每种节奏每版各跑 4 个进程。无间隔时原版和 P1 的待写峰值分别为 12 和 13，整批排空中位耗时 2,623 和 2,572 ms。按 200 ms 目标间隔发送时分别为 5～7 和 5，整批约 2,819 和 2,808 ms。全部回执顺序、监听器和磁盘摘要一致，排空后待写为零。保留原有队列上限和过载处理。
- **活跃会话。** 在同一套已修复的 Web 资源上，两版各用独立的 Chromium 上下文打开 462 条合成记录的会话。首屏 400 条，分静止、流式、追加工具、结束回合和完成后刷新五次选择第 7 条 Prompt，在跳转中放行历史页。两版均 5 / 5 定位正确。最终 464 条记录、23 条 Prompt、928 条还原消息，序号、角色、内容、页面落点与磁盘对照通过。使用模拟模型输出，未连接用户活动实例。

### 刷新、导航与活跃日志

下表使用隔离服务和 Chromium。会话副本只在临时目录使用，新增输出、工具调用和长会话均由夹具生成。原版为 `2e6e4af`，导航修复使用相同的 Node.js 日志读写逻辑。样本数用于说明覆盖情况，不估计用户遇到问题的概率。

| 场景 | 原版或对照 | 导航修复后的结果 |
|---|---|---|
| F5 后从底部选择第 3 条 Prompt | 246 条记录的副本，暂停输出 3 / 3 正确，持续输出 0 / 4 正确 | 会话已增至 334 条。暂停 3 次、持续输出 4 次、追加工具记录 2 次、结束回合 1 次，10 次均定位正确。两版副本水位不同 |
| 控制第一条推送到达的时刻 | 合成短会话，10 次中 4 次在离开吸底状态前收到更新，均被拉回底部 | 10 / 10 正确。保留同一轮内推送早到和晚到两个分支，时间本身不作阈值 |
| 465 条记录，桌面首屏 400 条，选择第 7 条 | 在跳转中放行剩余 65 条，原版 3 / 3 被打断。只跳过同值写回的诊断对照 3 / 3 正确 | 预先完成 1 次、跳转中完成 3 次、结束后完成 1 次、自然时序 2 次，7 / 7 正确。最后一页完成后清掉加载行 |
| 每 8 条 Prompt 切片，共两次切片 | 从第 17 条开始显示，选择第 18 条，再补齐两个旧片 | 早到、晚到、连点、滚轮接管、回到底部、追加并翻页、键盘选择共 7 种。连点以第 20 条为准，手动接管后没有旧目标重跳，新增第 25 条后顺序仍完整 |
| 平板布局和手机虚拟列表 | 手机原版的虚拟列表会在点击后解绑同一容器，清掉滚动保护 | Chromium 强制平板和手机布局，分别测静止和持续输出，4 / 4 定位正确。未在真机或原生 WebView 运行 |

**独立核对内容。** 在 334 条记录的副本和追加后的 345 条副本上，按 SDK 最后一个成功回合的累计输入加本轮响应构造预期。分别在加载、跳转及再刷新后逐条比对，630 / 652 条消息的角色、内容和顺序都与对应的磁盘还原结果一致。每组再核对归档唯一、请求序号连续、Prompt 文本和时间一致。这两个样本没有重复修订，含修订、分片或非 SDK 的会话须另按 reducer 的 winner 规则验收。

**后续每个候选都要复跑。**

1. 保持服务端写入，在同一浏览器上下文刷新。首轮无缓存，后续覆盖条件命中和文件增长。当前输入先到时单独记录待确认气泡，不计为已提交历史。以同一会话和水位对齐快照、实时增量和独立重读。
2. 分别只刷新、只打开导航、点击早期或最近的 Prompt、快速连点两个目标。记录选中行的身份、实际可见气泡及高亮。可居中时核对居中位置，首尾受边界限制时核对目标可见。仅菜单高亮或 `scrollIntoView` 被调用不能判定通过。
3. 控制首个推送在滚动开始前后到达。再拦住本机 `/api/log-v2/page`，分别在点击前、滚动途中、结束后放行。覆盖同高度、删除加载行、插入旧气泡和折叠展开。补载期间允许实时修订与追加，必须保留原来的选中请求、输入草稿和附件。
4. 验证鼠标滚轮、触控拖动、键盘、回到底部和切换工作区。用户接管后不重放旧定位，回到底部后新输出正常跟随。补测相同时间戳、相同文本、无时间戳、图片、Plan / Ask、压缩标记及角色筛选。缺少可靠身份时不得跳到复用旧序号的另一条消息。

**本轮验证结果。** Node.js 24.14.0，新增 8 项回归。首次沙箱运行因禁止查询子进程而中断在原生桥接和 PTY 清理阶段。改用独立的 HOME、CODEX_HOME、TMPDIR 并允许测试回收自有进程，最终工作区构建通过，`pnpm test` 3,153 / 3,153，无跳过。实际打包清单 829 项匹配，哈希资源按入口引用另验。下方专项 24 / 24 通过，覆盖状态和回调顺序。真实滚动落点仍需上述浏览器验证。

```bash
node --test --test-name-pattern='prompt|history arriving|manual scrolling|late history page|session change cancels|native navigation|composer prompt|shard prepend' \
  apps/web/tests/sdk-workspace-tabs.test.js apps/web/tests/terminal-ws-liveness.test.js \
  apps/web/tests/prompt-nav.test.js
```

### 连续追加和末次切片的补充对照

沿用第四节的 C 组。D 组仅在临时 Node.js 读取器中调整两处。末次检查如果只有文件增长的迹象，再比对一次 **已应用到 N 的同一段原始字节**，保持原水位。把分片布局和路径复核放到最后一次前缀核对之后，复核期间文件再变则拒绝。没有放宽同长度改写、替换、截断或前缀不一致的检查。D 未进入产品。

| 注入位置与动作 | C | D |
|---|---|---|
| 扫描结束写 33，前缀复核后再写 34 | 拒绝本轮，需重读 | 快照仍为 32，增量只交付 33、34 |
| 在 D 的附加核对后继续写 35 | 先在上一处拒绝 | 仍会拒绝，不能保证持续追加下的进展 |
| 33 仍在根片，34 恰在初次前缀复核后触发切片 | 旧片文件大小不变，返回快照后立即从该游标读增量，得到 `CXV_LOG_V2_WIRE_RESET_REQUIRED` | 返回快照前发现 cuts 改变，丢弃本轮结果 |
| 在扫描后或复核后改写首行再追加、等长改写、替换或截断 | 均拒绝 | 均拒绝。另在附加复核后替换或切片，也拒绝 |

使用真实 Reader Worker，先由直接 Writer 写 160 条，再以 4 ms 定时器追加。无切片、独立条目键、全量窗口、缓冲写入。按 C、D、D、C、C、D 顺序运行，每个进程 24 次。仅对读取期间变化重读同一目标一次。成功样本包含重试耗时，从调用 Worker 到取得快照为止。随后拼接增量，核对连续序号和事件 ID，并与完整重读比对。

| 方案 | 成功 / 请求 | 触发整次重读 | 最终失败 | 成功样本中位 / p95（ms） |
|---|---:|---:|---:|---:|
| C | 72 / 72 | 3 | 0 | 85.06 / 153.80 |
| D | 70 / 72 | 4 | 2 | 87.94 / 135.28 |

142 次成功读取均追到了追加记录，合并结果一致。各进程最终记录数为 635～695 条，调度和输入量有差异。**D 的两次失败不得从验收分母中剔除。** 只看成功样本 p95 会误判，当前不采用 D。C 仍有确定性切片反例。本组独立于下文的 288 次试验，不能合并计算，也未验证签发后的旧页安全。

### 历史服务端实验与回归记录

**第一轮局部对照。** 在 `2e6e4af` 上用临时模块加载钩子模拟改动，保留原有测试输入和断言，测试服务器统一绑定本机回环地址。以下各轮运行同一批 37 个文件、307 项测试，无跳过。重复轮次不累加用例数。

| 运行版本 | 轮次 | 每轮通过 | 每轮失败 |
|---|---:|---:|---:|
| 原始日志逻辑 | 2 | 307 | 0 |
| 仅 P1 去掉外层拷贝 | 2 | 307 | 0 |
| 仅模拟 P0 版本传递、严格比较和索引按版本分离 | 1 | 306 | 1 |
| 上一行与 P1 同时启用 | 1 | 306 | 1 |

两次失败均为 P0.3 的[缺版本夹具][legacy]。上表未实现并发边界保护或窗口校验。后续给统计 Worker 增加观测，复测中的退出码 1 出现在 `stopViewer` 主动调用 `statsWorker.terminate()` 之后。此次观察只解释关闭阶段的这条日志。

**第二轮隔离构建和回归。** 从同一提交导出干净源码，各用独立的 HOME、CODEX_HOME、TMPDIR 和合成日志，清除继承的 `CXV_CLI_MODE`、`CXV_SDK_MODE`、`CXV_PROJECT_DIR`、`CXV_INSTANCE_KEY`、`CXV_WORKSPACE_MODE`。全套执行 `pnpm run build` 和 `pnpm test`，专项执行下方扩展回归。下表各轮均无跳过。

| 隔离副本 | 测试输入 | 结果 |
|---|---|---|
| 原版 | 仓库原测试 | 构建通过，全套 3,145 / 3,145 |
| 服务端实验版，P0.1 + P1 + P3 布局复用 | 仓库原测试 | 构建通过，首次 PTY 夹具读取失败 1 项，原样重跑全套 3,145 / 3,145 |
| 在服务端实验版上模拟严格 HTTP 和缓存校验 | 原专项测试 | 304 / 307。三处缺少新校验依据，不能直接启用 |
| 同一严格校验，补齐合法样本并保留旧输入做降级断言 | 仅调整临时测试数据并增加覆盖 | 专项 308 / 308 |
| 组合实验版，加入同目标重读一次、独立分页索引、可选 HTTP 标记和 Web 三处配合 | 上一行的兼容性用例加其余仓库测试 | 构建通过，全套 3,146 / 3,146。未接入模拟的权限共享键 |

原版继承工作区变量时，前缀 SSE 测试返回 404 且有进程清理用例未退出。隔离变量后 SSE 文件 22 / 22，通过同等权限重跑全套。服务端实验版首次失败位于 `scratch-pty-tree.test.js:38`，检测到临时文件存在后解析 JSON 报内容不完整。未修改 PTY 代码、夹具或超时。原版和实验版各单跑两轮，每轮 2 / 2。保留首次失败，尚未确定触发时序。

严格校验下三处失败分别涉及[本地快照持久化][workspaceTest]缺来源标记、[客户端命中][legacy]缺合法版本与窗口、[服务端直调][routeTest]未提供缓存实际条数。实验保留分区、复用检查点、刷新句柄和省略正文的原成功断言。旧输入分别验证不持久化、拒绝合并、返回完整窗口。三处变更只在临时副本，不能把 3,146 项通过解释为原测试对严格协议原样通过。

**故障和交错验证。**

- 活跃会话专项使用真实 Writer、Reader Worker、快照与翻页路由、实时发布者和 Web 归档合并模块，在内存中接收响应。原版与组合实验版均从第 32 笔的末 8 条开始，在 Worker 返回后和订阅前分别写入 33、34，翻页时用 35、36 修订第 18、30 笔对应的条目，再追加 37。实时收到 33～37 各一次，未确认的页重发内容和 token 相同，三页均锚定 32。最终 35 条有效记录的序号、事件 ID、键和修订与完整重读一致。
- 再从 32 开始，订阅前一次积压 256 笔小提交时全部按序补齐。积压 257 笔时触发 `v2_reset`，探针重取快照到 289，重新订阅后仅收到 290。原版与组合实验版结果一致。这是单次积压且未触及字节上限的样本，未验证持续超限时的浏览器恢复。
- 在扫描完成后注入第三节的 5 种变化。B、C 在正常追加时只追到 33，等长改写、替换、改写再追加和切片均拒绝本次混合读取，重新读取同一文件成功。旧游标签发后再改写的反例仍未解决。
- 先写 160 条，再用 4 ms 定时器持续追加。每次真实 Reader Worker 取快照后拼接增量，逐项与完整重读比较序号和事件 ID。三轮不重试的结果为原版 72 / 72、B 69 / 72、C 71 / 72。另测同目标最多重读一次，B、C 每轮各 48 次，三轮分别成功 96、96、95 次。合计 288 次中 14 次触发重读，287 次返回的数据均一致。C 有 1 次连续拒绝，未返回快照。该样本仅有合法追加，不涉及外部改写。调度会影响结果，不能据此估计线上失败率。
- 用同步读取器单独控制追加时序。扫描后只追加 33 时，B、C 都能从 32 追到 33。如果首次读取在扫描后追加 33、前缀核对后再追加 34，重读时同样追加 35 和 36，B、C 的最后一次 `fstat` 比较均连续拒绝两次。停写后完整读回 1～36。此实验确认一条可复现的拒绝路径，压力测试未逐分支记录，无法认定那一次失败必定同因。验收须同时检查请求能完成、已提交内容无遗漏。
- 另测活动与只读各 4 种错误分支，连续变化不签发句柄、不换档，权限拒绝不重试，只有活动档损坏才允许触发原恢复逻辑。
- 通过回环 HTTP 对旧、新服务端和旧、新 Web 模块的四种组合各测两轮。新服务端配旧客户端完整返回，双方支持版本与窗口校验时有效缓存正常命中，旧服务端配新客户端可重取首屏但仍可能翻到旧页。检查双向窗口、12 组异常查询、6 组异常缓存、独立句柄、错误 token、详情 200 / 403、脱敏、半行和替换后 409。
- 单独构造空时间线，合法的序号、字节水位和窗口条数均为 0。原版把前两项缺失或空串都解析成 0，四种请求都命中，旧协议也未检查窗口条数。组合版保留合法零值命中，三项各自缺失或空串的六种请求全部返回完整空窗口。
- 另将原版生成的混合快照交给带来源标记的组合版，模拟 IndexedDB 验证拒绝旧缓存的读写、拒绝错误合并、完整重取、合法命中和服务端降级。此组合版未运行 React 交互或真实浏览器存储。导航修复的浏览器验证使用原有服务端，不能替代新旧缓存兼容测试。

**尚未达到发布条件。** 合法追加可能造成读取失败，组合版仍会在 Worker 返回后遇到改写再追加时翻到旧页。独立探针须在完整调用链复验。已签发游标之后的改写尚未解决，真实权限作用域及真实浏览器升级尚未验证。组合版为验证正确性使用独立索引，第四节的 HTTP 降幅只对应 A、B、C 三组，不能当成组合版的整体收益。接入可信作用域后，须在相同条件下重测完整组合的延迟、吞吐量和内存。

**工作区交付边界。** 上述服务端实验的全套测试来自源码副本。当前导航维护沿用现有 `docs/` 打包规则，清单新增本文件。服务端实验补丁、测试会话和原始日志不进入交付包。先运行 `pnpm run build`，再运行 `pnpm test` 和 `pnpm run verify:tarball`。清单核对和本地验证不触发发布。

**每笔实施后重新验证。** 用同一组输入交替运行基线和候选，再交换顺序复测。正常路径以原行为为准，第三节已知错误须先证明基线能复现，再按修复后的期望判定。新增用例应增加覆盖范围，不能靠减少断言、跳过或更新预期输出消除差异。使用独立临时目录，避免触碰用户会话。

- **正确性**　新旧路径逐项对比序号、事件 ID、线程、修订、winner 顺序、输入与工具内容、对象权限和分页位置。随机句柄值独立验证。覆盖半行、边读边写、重连、同序号冲突、迟到事件、断页重试、慢订阅者重置、两次以上切片、截断替换和摘要缺失。
- **混合回放**　已验证的合成样本在第 14、28 笔后切片，第 42 笔取最近 2 条。每页取 3 条，与第 43～52 笔实时更新交错，每条增量投递两次。包含跨线程同键、逆序时间、输入编辑和路径变化。11 次翻页后剩 14 条有效记录，与独立维护的预期和每页取 4 条的完整重读一致。后续同时核对对话投影、网络详情和选中行。
- **客户端**　活动与只读入口分别验证首次打开、刷新、快速切换、后退、翻页中断和重连。真实浏览器中预置旧 IndexedDB 数据，检查失败重取、句柄更新、对话和网络页内容。只读句柄不能订阅实时流。单个请求取消不能终止其他请求。
- **性能**　区分冷启动、缓存命中、1 / 4 个标签页、200 / 400 条首屏、连续翻页和持续写入。记录首屏可交互时间、提交到可见时间、事件循环延迟、峰值 RSS、Worker 数和队列字节。分别报告中位数、p95、样本量及输入分布。实际写入压测需取消 `CXV_TEST=1` 和 `CXV_SYNC_LOG_WRITES=1`，两者都会绕过默认异步入口。
- **放量**　合并前用最终实现和实际包文件重跑全仓测试。先旁路对比，再小范围启用。出现遗漏、重复、顺序错误、权限扩大、静默丢写或持续性能回退，停止启用并单独撤回对应优化，复跑触发样本和原始回归集。不改写历史文件。真实外部模型、活动 GUI、完整 Electron 客户端、移动真机、Windows 及线上 p95 尚未验证。

在安装好工作区依赖的 CX 仓库根目录执行以下命令。快速回归选取 10 个测试文件，原版 63 项通过。这一组不含新增故障用例。

```bash
(
  unset CXV_CLI_MODE CXV_SDK_MODE CXV_PROJECT_DIR CXV_INSTANCE_KEY CXV_WORKSPACE_MODE
  work="$(mktemp -d)"
  export HOME="$work" CODEX_HOME="$work/.codex" CXV_TEST=1 CXV_LOG_DIR="$work/logs"
  mkdir -p "$CODEX_HOME" "$CXV_LOG_DIR"
  node --test packages/app/tests/sdk-adapter.test.js \
    packages/app/tests/log-v2-{object-api,transport,write-queue,reducer,shards,resume-watermark}.test.js \
    apps/web/tests/log-v2-{bootstrap,workspace-cache}.test.js tests/log-v2-shards-client.test.js
)
```

以下命令从仓库根目录启动扩展回归。布局迁移测试按当前工作目录解析脚本，须在 `packages/app` 内运行。原始基线复跑 307 项全部通过，已包含上面 63 项。命令不注入临时改动，也不包含第三节的故障注入或第四节的异步 SDK 探针。

```bash
(
  set -e
  unset CXV_CLI_MODE CXV_SDK_MODE CXV_PROJECT_DIR CXV_INSTANCE_KEY CXV_WORKSPACE_MODE
  work="$(mktemp -d)"
  export HOME="$work" CODEX_HOME="$work/.codex" CXV_TEST=1 CXV_LOG_DIR="$work/logs"
  mkdir -p "$CODEX_HOME" "$CXV_LOG_DIR"
  cd packages/app
  node --test --test-concurrency=3 tests/log-v2-*.test.js \
    ../../apps/web/tests/log-v2-*.test.js ../../tests/log-v2-*.test.js \
    tests/ws-mux-routes.test.js \
    tests/sdk-{manager,adapter,appserver-manager,live-tools,queue,queue-recovery,resume-history,session-registry,exec-context}.test.js
)
```

<details>
<summary>附录　运行等长改写与并发读取探针（只创建临时合成会话）</summary>

在 CX 根目录使用 Node 24 和 Bash 或 Zsh 执行。用内存响应代替 HTTP 连接，直接调用路由、读取 Worker 和浏览器缓存合并函数。探针不会读取或修改实际会话。

```bash
node - <<'NODE'
const fs = require('node:fs')
const path = require('node:path')
const { EventEmitter } = require('node:events')
const dir = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'cxv-probe-'))
process.env.CXV_TEST = '1'
process.env.CXV_LOG_DIR = dir

async function run() {
  const { LogV2Writer } = await import('./packages/app/lib/log-v2/writer.js')
  const { readV2WireSnapshotAsync } = await import('./packages/app/lib/log-v2/materializer.js')
  const { assertV2WireCursorFile } = await import('./packages/app/lib/log-v2/transport.js')
  const { serveLogV2Snapshot, serveLogV2Page } = await import('./packages/app/server/lib/log-v2-routes.js')
  const { reconcileV2CachedSnapshot } = await import('./apps/web/src/utils/logV2Cache.js')
  const writer = LogV2Writer.open({ rootDir: dir, projectId: 'project', canonicalCwd: '/workspace/project',
    sessionId: 's', rootThreadId: 's', source: 'app-server', startReason: 'startup', durability: 'buffered' })
  const target = path.join(writer.sessionDir, 'timeline.jsonl')
  const file = path.relative(dir, target).split(path.sep).join('/')
  for (let i = 0; i < 32; i++) {
    writer.append({ timestamp: new Date(1770000000000 + i * 1000).toISOString(), url: 'codex://one',
      method: 'POST', body: { input: [{ role: 'user', content: 'q' + i }] }, response: { status: 200 } },
      { sessionId: 's', rootThreadId: 's', threadId: 's', agentRole: 'main', isRoot: true })
  }
  let reads = 0
  const readSnapshot = (...args) => { reads++; return readV2WireSnapshotAsync(...args) }
  async function call(route, opts) {
    const chunks = []
    const res = Object.assign(new EventEmitter(), {
      writeHead(code) { this.code = code; this.headersSent = true },
      write(s) { chunks.push(s); return true },
      end(s) { if (s) chunks.push(s); this.writableEnded = true }
    })
    await route(new EventEmitter(), res, { logDir: dir, ...opts })
    if (res.code !== 200) throw Error(chunks.join('').slice(0, 160))
    const frames = chunks.join('').trim().split('\n').map(line => JSON.parse(line))
    return { start: frames[0], checkpoint: frames.find(f => f.kind.endsWith('.checkpoint')), end: frames.at(-1) }
  }
  const snapshot = (knownCursor, limit = 200) => call(serveLogV2Snapshot,
    { file, limit, readSnapshot, readOnly: true, knownCursor })
  const first = await snapshot()
  const known = { ...first.end.cursor, windowCount: first.checkpoint.winners.length }
  reads = 0
  const hit = await snapshot(known)
  console.log('unchanged', !!hit.start.notModified, reads)
  reads = 0
  const batch = await Promise.all(Array.from({ length: 4 }, () => snapshot()))
  console.log('reads / handles', reads, new Set(batch.map(s => s.start.objectHandle)).size)

  const raw = fs.readFileSync(target, 'utf8')
  const oldId = JSON.parse(raw.split('\n')[0]).eventId
  const newId = (oldId.startsWith('a') ? 'b' : 'a') + oldId.slice(1)
  const updated = raw.replace(oldId, newId)
  if (raw === updated || raw.slice(-4096) !== updated.slice(-4096)) throw Error('invalid fixture')
  fs.writeFileSync(target, updated)
  try { assertV2WireCursorFile(dir, file, known) } catch (e) { console.log(e.code) }
  const conditional = await snapshot(known)
  const fresh = await snapshot()
  if (fresh.end.cursor.fileVersion === known.fileVersion) throw Error('unchanged fileVersion')
  const limited = await snapshot(null, 8)
  const page = await call(serveLogV2Page, { body: {
    handle: limited.start.objectHandle, archive: limited.start.archive, limit: 32 } })
  const isNew = s => s.checkpoint.winners[0].descriptor.eventId === newId
  console.log('notModified / fresh / page', !!conditional.start.notModified, isNew(fresh), isNew(page))
  console.log('reconciled', isNew(reconcileV2CachedSnapshot(first, conditional)))
}
run().finally(() => fs.rmSync(dir, { recursive: true, force: true }))
NODE
```

基线输出如下。

```text
unchanged true 1
reads / handles 4 4
CXV_LOG_V2_WIRE_RESET_REQUIRED
notModified / fresh / page true true false
reconciled false
```

P0 完成后，错误码仍应出现，最后两行应分别为 `notModified / fresh / page false true true` 和 `reconciled true`。前两行只记录读取次数和句柄数量。此例直接传入游标，未经过 HTTP 查询解析，不能代替 P0.3 兼容测试。第 0 片仍可写，不能仅凭 `readOnly` 要求合并。冻结片应通过跨片翻页单独验收。

</details>

[cx]: https://github.com/weiesky/cx-viewer/tree/2e6e4af474919bf44fb23949337daf8d59f61e4d
[store]: https://github.com/weiesky/cx-viewer/blob/2e6e4af474919bf44fb23949337daf8d59f61e4d/docs/log-store-v2.md
[wire]: https://github.com/weiesky/cx-viewer/blob/2e6e4af474919bf44fb23949337daf8d59f61e4d/docs/log-v2-wire-protocol.md
[interceptor]: https://github.com/weiesky/cx-viewer/blob/2e6e4af474919bf44fb23949337daf8d59f61e4d/packages/app/interceptor.js#L298-L387
[queue]: https://github.com/weiesky/cx-viewer/blob/2e6e4af474919bf44fb23949337daf8d59f61e4d/packages/app/lib/log-v2/write-queue.js#L94-L143
[codec]: https://github.com/weiesky/cx-viewer/blob/2e6e4af474919bf44fb23949337daf8d59f61e4d/packages/core/src/log-v2/entry-codec.js#L15-L85
[commit]: https://github.com/weiesky/cx-viewer/blob/2e6e4af474919bf44fb23949337daf8d59f61e4d/packages/app/lib/log-v2/writer.js#L695-L745
[snapshot]: https://github.com/weiesky/cx-viewer/blob/2e6e4af474919bf44fb23949337daf8d59f61e4d/packages/app/lib/log-v2/transport.js#L425-L531
[app]: https://github.com/weiesky/cx-viewer/blob/2e6e4af474919bf44fb23949337daf8d59f61e4d/apps/web/src/AppBase.jsx#L1461-L1488
[reducer]: https://github.com/weiesky/cx-viewer/blob/2e6e4af474919bf44fb23949337daf8d59f61e4d/packages/core/src/log-v2/reducer.js#L131-L195
[handles]: https://github.com/weiesky/cx-viewer/blob/2e6e4af474919bf44fb23949337daf8d59f61e4d/packages/app/server/lib/log-v2-routes.js#L128-L171
[page]: https://github.com/weiesky/cx-viewer/blob/2e6e4af474919bf44fb23949337daf8d59f61e4d/packages/app/server/lib/log-v2-routes.js#L475-L565
[watch]: https://github.com/weiesky/cx-viewer/blob/2e6e4af474919bf44fb23949337daf8d59f61e4d/packages/app/lib/log-v2/timeline-watcher.js#L14-L216
[bootstrap]: https://github.com/weiesky/cx-viewer/blob/2e6e4af474919bf44fb23949337daf8d59f61e4d/apps/web/src/AppBase.jsx#L1491-L1513
[mergePage]: https://github.com/weiesky/cx-viewer/blob/2e6e4af474919bf44fb23949337daf8d59f61e4d/apps/web/src/utils/logV2Archive.js#L67-L97
[activeSwitch]: https://github.com/weiesky/cx-viewer/blob/2e6e4af474919bf44fb23949337daf8d59f61e4d/packages/app/server/lib/log-v2-routes.js#L725-L742
[shards]: https://github.com/weiesky/cx-viewer/blob/2e6e4af474919bf44fb23949337daf8d59f61e4d/packages/app/lib/log-v2/shards.js#L27-L55
[scan]: https://github.com/weiesky/cx-viewer/blob/2e6e4af474919bf44fb23949337daf8d59f61e4d/packages/app/lib/log-v2/storage.js#L269-L313
[identity]: https://github.com/weiesky/cx-viewer/blob/2e6e4af474919bf44fb23949337daf8d59f61e4d/packages/app/lib/log-v2/transport.js#L35-L77
[query]: https://github.com/weiesky/cx-viewer/blob/2e6e4af474919bf44fb23949337daf8d59f61e4d/apps/web/src/utils/logV2Transport.js#L94-L114
[parse]: https://github.com/weiesky/cx-viewer/blob/2e6e4af474919bf44fb23949337daf8d59f61e4d/packages/app/server.js#L3179-L3206
[conditional]: https://github.com/weiesky/cx-viewer/blob/2e6e4af474919bf44fb23949337daf8d59f61e4d/packages/app/server/lib/log-v2-routes.js#L400-L461
[cache]: https://github.com/weiesky/cx-viewer/blob/2e6e4af474919bf44fb23949337daf8d59f61e4d/apps/web/src/utils/logV2Cache.js#L162-L184
[manager]: https://github.com/weiesky/cx-viewer/blob/2e6e4af474919bf44fb23949337daf8d59f61e4d/packages/app/lib/sdk-manager.js#L1281-L1314
[adapter]: https://github.com/weiesky/cx-viewer/blob/2e6e4af474919bf44fb23949337daf8d59f61e4d/packages/app/lib/sdk-adapter.js#L246-L263
[worker]: https://github.com/weiesky/cx-viewer/blob/2e6e4af474919bf44fb23949337daf8d59f61e4d/packages/app/lib/log-v2/materializer.js#L491-L500
[replay]: https://github.com/weiesky/cx-viewer/blob/2e6e4af474919bf44fb23949337daf8d59f61e4d/packages/app/lib/log-v2/transport.js#L620-L635
[input]: https://github.com/weiesky/cx-viewer/blob/2e6e4af474919bf44fb23949337daf8d59f61e4d/packages/app/lib/log-v2/writer.js#L648-L674
[cas]: https://github.com/weiesky/cx-viewer/blob/2e6e4af474919bf44fb23949337daf8d59f61e4d/packages/app/lib/log-v2/storage.js#L419-L433
[scope]: https://github.com/weiesky/cx-viewer/blob/2e6e4af474919bf44fb23949337daf8d59f61e4d/apps/web/src/utils/logV2Cache.js#L12-L15
[locator]: https://github.com/weiesky/cx-viewer/blob/2e6e4af474919bf44fb23949337daf8d59f61e4d/packages/app/lib/log-v2/transport.js#L169-L173
[local]: https://github.com/weiesky/cx-viewer/blob/2e6e4af474919bf44fb23949337daf8d59f61e4d/apps/web/src/AppBase.jsx#L2097-L2130
[legacy]: https://github.com/weiesky/cx-viewer/blob/2e6e4af474919bf44fb23949337daf8d59f61e4d/tests/log-v2-client-archive.test.js#L525-L553
[cursor]: https://github.com/weiesky/cx-viewer/blob/2e6e4af474919bf44fb23949337daf8d59f61e4d/packages/core/src/log-v2/wire-schema.js#L108-L139
[ack]: https://github.com/weiesky/cx-viewer/blob/2e6e4af474919bf44fb23949337daf8d59f61e4d/apps/web/src/AppBase.jsx#L1322-L1394
[suffix]: https://github.com/weiesky/cx-viewer/blob/2e6e4af474919bf44fb23949337daf8d59f61e4d/packages/app/lib/log-v2/transport.js#L684-L733
[classification]: https://github.com/weiesky/cx-viewer/blob/2e6e4af474919bf44fb23949337daf8d59f61e4d/packages/app/server/lib/log-v2-routes.js#L22-L46
[rotate]: https://github.com/weiesky/cx-viewer/blob/2e6e4af474919bf44fb23949337daf8d59f61e4d/packages/app/lib/log-v2/writer.js#L562-L601
[workspaceTest]: https://github.com/weiesky/cx-viewer/blob/2e6e4af474919bf44fb23949337daf8d59f61e4d/apps/web/tests/log-v2-workspace-cache.test.js#L5-L37
[routeTest]: https://github.com/weiesky/cx-viewer/blob/2e6e4af474919bf44fb23949337daf8d59f61e4d/packages/app/tests/log-v2-object-api.test.js#L103-L128
