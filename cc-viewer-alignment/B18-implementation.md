# B18 Git当前分支（2026-11-30）

固定基线d3c1f7fbf47c0424226acbe064ab4135e7ebe3cd，承接B13收口ce7b1ea。已读取8dddb8a11591ee1a55330946c8aa51f9ba4d463e完整diff、GitChanges完整组件/CSS、gitApi、ChatView侧栏调用及服务器git-repos/status/log-unpushed→getUnpushedCommits链路；后续b8d5924b只改上下文菜单，本包不混迁。

## 实现与必要差异

- 原BranchChip/BranchRow与47行组件patch、45行CSS和两个18语词条直接迁入。单仓库顶部信息行，多仓库repoHeader内标签；12px圆角、等宽字、长名省略、title完整名与repoName最小56px。只读显示，不新增切分支动作。
- gitApi采用原三态：string正常、显式null按原协议显示detached HEAD（该协议也用于unborn），undefined不显示标签。旧服务端缺字段/HTTP失败/网络失败不再被`|| null`误映射为detached。
- 保留本地首次await前冻结所有实例/base/token URL的隔离修复，以及大未跟踪文件insertionsCapped统计；未将上游文件整份覆盖。实际diff的上下文因capped不同不能全补丁应用，核对后保留既有字段，新增显示块/CSS与最终源码一致。
- 复用现有Git组件测试夹具，新增真实fetch分支数据回归；未迁只匹配源码字符串的镜像断言。先红确认缺字段/HTTP失败/网络失败3个状态错误（连同外层共4fail），修复后完整155项Web通过；29项真实Git端点回归通过。

## 验收

- 最终release:check：2879/2879、0skip（9+7+28+826+1763+246），build/537边界/605源码/630稳定tarball路径通过。日志`/tmp/cxv-b18-{red,web,git-tests,build,release-check}.log`；红测为预期缺陷证明，不混记绿测。
- 真实临时Git仓库→SDK所属实例HTTP→gitApi→生产UI：Chrome/WebKit×1440px/900px桌面×明暗8配置，逐配置覆盖normal/detached/long/clean/multi/unborn/legacy/HTTPfailure八状态，共64状态、72通过图。无upstream提交保留原显示；完全干净时原空提示和无悬空分隔线；长名title与repo名宽度通过。旧接口/失败仅在该读请求边界受控，正常状态使用真实端点和Git数据。没有Git网络请求或用户仓库写入。
- 初始探针在强制PC的640px视口点击Git入口失败：既有CSS已隐藏该入口，故改为900px窄桌面并保留1张调试图，没有通过扩大手机入口来迁就探针。实际手机/iPad使用原独立MobileGitDiff，本包不新增标签或入口，不冒称该布局已验。
- 新真实tarball生产安装829文件与源/解包/安装三方逐字节一致，CLI=1.2.0、包内core解析通过；安装包独立启动Chrome/WebKit桌面明暗4配置再验八状态，32状态36通过图。合计12配置96状态108通过图，1调试图单列；0pageerror/外部模型请求。SDK原生协议受控，未调用真实模型或工具。
- [工作区GUI](./evidence/B18-branches-2026-11-30/result.json)、[生产包GUI](./evidence/B18-branches-installed-2026-11-30/result.json)。复用[共享探针git阶段](./probes/b13-interface-gui.mjs)与[生产安装探针](./probes/b13-installed-artifact.mjs)，完整映射1b9c99520a2a386f22a2f3dc4c8fa97b48a85d8b、实际包位置/hash/源码字节核对见[B18回执](./B18-validation-2026-11-30.json)。

版本仍1.2.0，仅新增patch changeset；未推送/发布/version，未停止用户实例、改全局Codex配置或旧归档。活动GUI、物理设备、Electron/Windows完整运行未验。下一包B14，D1/D2保持既有选择；压缩按用户本轮要求依Codex原生配置/实现/交互另项，不以本包核销。
