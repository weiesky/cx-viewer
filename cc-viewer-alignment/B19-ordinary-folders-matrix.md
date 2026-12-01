# B19 普通其他目录子项矩阵（2026-11-30）

固定上游d3c1f7fbf47c0424226acbe064ab4135e7ebe3cd；E1–E5普通其他目录子项已本地完成。B19和b8/4a/6f/098混合提交整体均不据此核销，根forceNew/同cwd链沿D2单cwd既有决定单列。

| 子项 | 上游 | 本地实现 | 验证与范围 |
| --- | --- | --- | --- |
| E1 类型化复制绝对路径 | b8d5924b | 0cdd714 | 原文案/18语，移除相对复制；162定向、12配置40实际通过图 |
| E2 原共享启动helper/选择器 | b8d5924b | 9f87d7d | 原错误分支与双IPC桥，保留Codex resume --last/完整native身份；165定向、12配置48图 |
| E3 Electron启动基础 | b8d5924b | 5b1b942 | 原目录stat/IPC校验/tab preload/worker登记；12合同、组装脚本字节；缺原生runtime，实际版本命令失败，GUI未验 |
| E4 侧栏普通目录菜单 | b8d5924b及4a5ea59b守卫子项 | 942d1e1 | 原菜单/CSS与5项执行合同；170定向、2904全量；工作树+新生产24配置56图、829字节 |
| E5 普通弹窗目录菜单 | 4a5ea59b | b419714 | 原树/网格/子目录空白区与成功关闭；8项执行合同，其中4项退役回归先红后绿；178定向、2912全量；工作树+新生产24配置72图、829字节及GUI后再次校验 |
| 根forceNew/同cwd并列 | 4a5ea59b/6f904397 | 未启用 | 与D2既有每cwd一个常驻SDK冲突；不迁Claude -c或forceNew，不改变registry/writer/resume策略 |
| 同cwd冷挂载WS及其他通道 | 09807265及同cwd依赖链 | 本包不核销 | 不能由单cwd普通目录验证推断同cwd并列已支持；原PR说明不覆盖SSE cold-load/history |
| 发布/history/其他元数据 | 各混合提交 | B20单列 | 不引入上游1.9.x版本；本轮实际app仍1.2.0，仅patch changesets |

最新完整release:check：2912/2912、0skip、build、540边界/605源码/630稳定tarball。E5新包829文件逐字节等于tarball及当前组装源、CLI v1.2.0、私有core解析及隔离正式HTTP→生产UI通过。受控Codex执行器，0外部模型请求；不冒称本轮真实Codex producer或普通PTY启动。每项原始失败/修正/成功证据保留，见[实施](./B19-implementation.md)、[E4回执](./B19-E4-validation-2026-11-30.json)、[E5回执](./B19-E5-validation-2026-11-30.json)。

Electron原生GUI、Windows/活动GUI/真机/OS剪贴板仍未验。未推送/发布/version、未重启用户实例、未改全局Codex配置/旧归档。B14操作范围提问仍待回复，B16依赖此选择；B20最终收口及原生压缩配置/执行仍未完成，不计为全部基线对齐。
