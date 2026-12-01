# Codex原生压缩预检（2026-11-30）

本页保留初次预检事实。后续手动压缩已实现，默认exec与AppServer均已执行真实原生压缩/停止/续发；最新状态见[实现说明](./native-compact-implementation-2026-11-30.md)和[验收回执](./native-compact-validation-2026-11-30.json)。

用户本轮明确：压缩配置、实现与交互参照Codex本身，cc-viewer只借鉴功能和入口。用户先选择推进B13，本轮B13/B18完成；本预检仅为后续压缩实施提供现场协议依据，不代表压缩功能已经完成。

在隔离HOME/CODEX_HOME下调用本机codex-cli 0.169.0的`app-server generate-json-schema`，分别生成普通与experimental schema。普通协议也包含`thread/compact/start`，参数只有必填threadId，响应为空对象。原`ContextCompactedNotification`明确标记deprecated，要求使用ContextCompaction item类型。生成文件与SHA见[预检JSON](./native-compact-preflight-2026-11-30.json)；没有读取/修改全局配置或触发模型/压缩。

现有SDK代码仅在AppServer完成contextCompaction原生item时广播sdk-compact；WebSocket用户输入当前进入sendUserMessage队列。后续必须验证专门的原生控制调用、精确thread/instance归属与默认exec路径的支持方式，不能仅添加按钮或把`/compact`作为普通模型提示词发送，也不能将`/clear`冒充压缩。

配置项及作用域尚待基于现场配置schema与对应版本实际代码复核；本预检没有验证自动阈值、自动触发、手动压缩执行或取消，也没有授权新增全局配置写入。后续实现须让原生Codex决定自动压缩和模型能力，不固化Claude阈值/模型名称推测；不为了入口一致切换用户已选transport或放宽权限。验证应覆盖同线程历史保留、空/忙状态、失败/停止、切实例、重连和真实隔离原生请求，再分别登记已实现与未验证边界。
