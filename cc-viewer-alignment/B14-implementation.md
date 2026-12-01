# B14 记忆目录浏览（2026-11-30）

承接B13/B18收口093f262；固定上游d3c1f7fbf47c0424226acbe064ab4135e7ebe3cd。依据bdf4257f55068693dff10012291abf8a75fe5b4c→495931dfb0f081032b0137bfed27f5932c17e917，已读取实际diff、target-scope/memory-scope及本地Codex记忆读取、文件访问策略、target读写/预览链路；原FileBrowserModal完整组件/CSS与图标/宿主调用已读，后续B16/B19改动分别保留范围。

## 范围决策

本地Codex记忆专用接口只读，根为CODEX_HOME/memories，允许MEMORY.md/memory_summary.md及rollout_summaries/skills内生成Markdown；raw_memories.md及未知根/隐藏路径不展示。上游记忆是每项目Claude目录，浏览器提供全套写操作并在打开时mkdir，两者不能直接套用。

已通过提问工具请用户选择“只读浏览”或“开放白名单内写操作”，尚待选择。本段不是新增写入授权。先完成两种方案共用的原生根/路径/目录元数据前置；未启用浏览入口、target memory路由、目录创建或写入操作，不宣布B14完成。

## E1：原生安全路径与目录元数据前置

- 复用codex-memory.js原normalizeCodexMemoryPath，目录模式只接受根或既有允许子树；抽取原文件读取中的根锚定/逐段lstat/realpath校验为resolveCodexMemoryPath，原文件读取保留O_NOFOLLOW、私有凭据descriptor与2MB限制。
- 新listCodexMemoryDirectory只读取元数据：目录优先，最多5000可见项，32层限制，过滤未知根文件、内部raw文件、隐藏/非Markdown/链接及私有凭据硬链接。配置的memories根本身可为符号链接，延续原生既有语义，后代链接拒绝。空根仅返回空列表，不创建CODEX_HOME或memories。
- 原12项读取/能力/权限回归与4项新目录边界共16/16、0skip，537边界/605源码门通过；没有增加仅匹配实现源码的镜像测试。初次测试对localeCompare的大小写排序预期有误，改验白名单集合和目录优先，未修改产品排序。
- 隔离HOME/CODEX_HOME/实际文件→现有HTTP记忆概览/明细、raw拒绝、跨源拒绝及新目录helper实例化通过，0模型请求，原三份记忆字节保持。初次探针遗漏CLI模式，误用HTTP连接自动HTTPS服务；按真实CLI模式修正探针并通过，产品TLS门未修改。[探针](./probes/b14-native-memory.mjs)；回执在E1提交时归档。

E1仅前置，不折算B14浏览器/GUI/写入完成。下一步按用户选择接原文件夹入口与服务端memory target，保持原布局、根锚定和身份/访问策略；需要扩展权限的子项必须沿明确选择实施。版本仍1.2.0，仅patch changeset；未推送/发布/version或重启用户实例，未改全局Codex配置/旧归档。

E1补充生产验证：最终B15生产包SHA256 066f4dcd9afdd53297ea4cb321b9a0c3ba71b93a89192348153f4c6d6014b973（829文件字节一致）实际独立启动，现有原生记忆概览/明细、安全目录元数据、raw拒绝/跨源拒绝与文件字节保持通过，0模型请求。仅验证E1读取前置，未启用memory target/浏览入口/写操作；见[E1回执](./B14-E1-validation-2026-11-30.json)。
