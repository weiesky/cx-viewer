# Codex 原生压缩实现（2026-11-30）

验收产物清理：本轮图片和原始测试日志已按用户要求移出仓库及未推送提交，保留JSON回执、历史测量和失败说明。下文的截图/日志数量是历史执行记录，不表示原文件仍在；提交映射见[清理记录](./artifact-cleanup-2026-11-30.md)。

实现提交c1580e8，独立PID夹具修复a94f5f8。本轮实现手动 `/compact`，覆盖默认exec和显式AppServer；自动压缩继续使用Codex自己的有效配置和执行算法。后续原生项目 token 阈值设置入口已由024b6c1实现，见[设置入口记录](./native-compaction-settings-2026-11-30.md)；配置保存供新启动会话使用，不写全局配置。本页保留手动压缩实施与当时验收。此前[预检](./native-compact-preflight-2026-11-30.md)仅为历史协议调查，不再代表最新实现状态。

## 使用与边界

在SDK对话中完成至少一轮后，空闲时输入 `/compact` 并回车。使用原输入框与原系统提示行显示“正在压缩上下文…”及完成反馈；现有停止按钮可以中断。空会话、正在回复或仍有待发队列时明确拒绝；不取消待答问题/审批。命令不接受参数或附件。原生普通PTY继续走原TUI命令路径，本轮没有改变其队列或执行器。

压缩保持native thread ID和viewer完整历史。后续只向Codex发送新的输入，由Codex读取自己落盘的压缩上下文；没有把viewer累计历史重新提交，也没有将 `/compact` 作为模型提示词或清空会话。失败保留同线程，允许用户再次明确压缩；不会触发模型“继续”重试提示词。

自动压缩沿原Codex配置链，包括项目/用户配置和已有 `-c model_auto_compact_token_limit=…`、`-c model_auto_compact_token_limit_scope=…` 覆盖，具体触发由原生Codex决定。没有根据模型名称计算阈值、复制Claude百分比、创建新的自动调度器或修改全局配置文件。真实Codex实测原生config/read读到50000/total，两个transport均携带这些配置并完成压缩。该50000仅是隔离fixture值，不是产品默认值或推荐阈值；其他原生配置原样继承。

## 源码依据与最小适配

cc-viewer固定基线d3c1f7fbf47c0424226acbe064ab4135e7ebe3cd，研究副本原始对象缺失时补取后复核实际diff；原入口/系统反馈依据[efc7f8eab199a04f3b8dcb660a5bfde593138f66实际diff](https://github.com/weiesky/cc-viewer/commit/efc7f8eab199a04f3b8dcb660a5bfde593138f66)、完整对应handler/notice/CSS、后续最终producer及skills-only菜单规则。保留原notice位置、最新一条/最多10条、既有字色/间距/CSS；sdkNoticeBanner区块SHA256为8a04eeaef2049dd4f67731c000a7606295940e792929e4090cae97dc065b38a3，与冻结源码相等。没有新增按钮或把原skills菜单改成另一套命令菜单。

Codex实现冻结为本机0.169.0对应rust-v0.169.0，tag解引用d32063f96c2dff1dc96af839b3952abb6acfeda4，另核本机普通/experimental生成schema。读取了[原生RPC](https://github.com/openai/codex/blob/d32063f96c2dff1dc96af839b3952abb6acfeda4/codex-rs/app-server/src/request_processors/thread_processor.rs)、[compact handler](https://github.com/openai/codex/blob/d32063f96c2dff1dc96af839b3952abb6acfeda4/codex-rs/core/src/session/handlers.rs)、[CompactTask](https://github.com/openai/codex/blob/d32063f96c2dff1dc96af839b3952abb6acfeda4/codex-rs/core/src/tasks/compact.rs)、原生compact完成持久化、turn输入和配置scope。关键事实是：RPC只接threadId并立即返回空对象；原生Compact会替换活动任务；实际完成由同线程/回合的contextCompaction item与turn终态判定。因此本地先拒绝忙/队列状态，再调用专门控制方法。

- AppServer复用现有受控run/事件队列；手动compact从turn/started取得本回合ID，过滤异线程/旧回合，处理通知早于RPC回执。空RPC回执不算成功；15秒没有原生start即报错，停止可在start前后生效。未完成的compact item不会因为出现在失败turn.items中而变成成功。
- exec复用已有短生命周期原生控制能力，resume精确当前线程并调用同一compact transport，完成/停止/失败均关闭控制进程；后续仍是exec resume。现有模型/推理强度/Fast选择通过原生settings保持，不切换用户transport。
- manager复用既有busy/queue/generation/abort/archive状态机；同步占用busy后再回执，控制命令不进入用户输入历史。完成通知继续只由原生完成item产生，保留去重，不捏造前后token计数。
- 浏览器沿用原输入框、请求ID和错误恢复，压缩使用专用sdk-compact-start控制帧；新前端对旧后台不会发送普通sdk-user-message作为压缩指令，旧后台须正常重启后才能处理新帧。control回执只移除对应待确认命令；queue快照携带compact操作状态用于重连恢复，完成/停止/重置清除。原提示行新增18语压缩中词条及status语义，CSS不变。同名skill不会劫持原生 `/compact`，待答问题不受typed-interrupt取消。重连首帧早于CLI-mode水合的实际回归先红后绿，当前线程ID匹配时保留正在压缩的快照，换线程则清除。

## 验证

最终全量与生产安装/浏览器结果见[机器回执](./native-compact-validation-2026-11-30.json)。实际本机Codex0.169.0+隔离HOME/CODEX_HOME+受控loopback Responses验证两个transport：每条各5次本地模型请求，包括原始输入、原生压缩、后续输入，以及真实压缩中Stop和停止后续发；同thread、原生完成通知恰好1、后续真实请求包含原生摘要、viewer历史保留。原生config/read读取隔离阈值和scope；共10次本地模型请求，0外部模型请求、0复制真实认证，见[真实执行回执](./native-compact-execution-2026-11-30.json)。另有受控协议的停止、失败、busy、同名skill、重连、视图归属与启动超时合同。两类证据分开记录，GUI fixture不冒称真实模型。

初轮错误与修复均保留：exec原生item完成通知曾被旧appserver-only门挡住；假exec未模拟--cd导致日志写错位置；测试直接执行缺少CXV_TEST导致watcher不退出，已只清理本轮runner并改用仓库测试环境；只读getter赋值的测试夹具错误。首次GUI错误地等待shell专用in-progress卡片，也暴露了compact只有通用spinner，于是沿原notice行补压缩中状态。随后补同名skill优先、待答问题不取消、专用控制帧和首帧水合归属守卫，并对最终代码重跑全量。最后全量复现两个旧夹具在PID文件写完前读取空内容、把它当PID 0的竞态，单独以a94f5f8改成原子rename发布；两项实际进程检查2/2通过，生产进程控制未改。中间2921/2923及控制帧/水合守卫前的2924通过不替代最后源码的全量；旧失败不计通过图。

未验证：活动用户实例GUI、Windows/Electron/物理触控、普通PTY本轮真实压缩、真实外部模型与自动阈值实际触发时机。原生控制按0.169.0实测；较旧/不支持RPC的Codex会报错，不会回落成普通模型输入。全局安装链接并不等于用户活动后端已加载，代理没有重启用户实例。版本仍1.2.0，只加patch changeset；未推送/发布/version，未改旧归档。B14/B16范围选择、B19 D2及B20剩余事项不随本项核销。
