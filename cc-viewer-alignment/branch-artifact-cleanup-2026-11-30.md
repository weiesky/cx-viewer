# 当前分支其余验收产物清理

按用户“检查其它commit并一起移除”的要求，扫描本地main `e292f4f`之后的全部35笔未推送提交。发现18笔仍混入验收位图或原始.log，去重后1,039张图、61份日志，共1,100文件34,575,679字节。它们都不在main中；分支没有改动产品目录中的图片/日志资源。

从这18笔的历史tree中移除对应产物；其后代的parent随之更新，因此35笔本地hash均改变。保留原提交拆分、消息、作者和时间；main及远端历史均未改、未推送。原生压缩当前实现为`c1580e8`，终端图片Enter修复为`2fc7b00`。两者没有功能变更。

## 含产物的18笔提交

| 清理前 | 清理后 | 图片路径数 | 日志路径数 | 原提交说明 |
| --- | --- | ---: | ---: | --- |
| `d04dd4e` | `4b70aae` | 12 | 0 | feat(alignment): align composer navigation order and avatar size |
| `120e4b9` | `44d790f` | 38 | 0 | feat(alignment): copy Markdown source from documentation dialogs |
| `c717da6` | `46ad5dd` | 18 | 0 | fix(alignment): improve selected Dropdown text in dark mode |
| `b411ed6` | `fa4b8e1` | 48 | 0 | feat(alignment): use lightning glyph for quick commands |
| `88f32ef` | `7356b26` | 38 | 0 | style(alignment): align transparent proxy and model chips |
| `681fcd9` | `01c2583` | 24 | 0 | fix(alignment): give mobile expert editor full width |
| `21e9fa7` | `e794815` | 25 | 0 | style(alignment): remove embedded UltraPlan input margin |
| `65ea581` | `2c73662` | 8 | 0 | chore(alignment): align question-hosting setting name |
| `f1a2682` | `ce7b1ea` | 12 | 0 | docs(alignment): close B13 with full and installed-package acceptance |
| `9cf01f6` | `1b9c995` | 109 | 0 | feat(alignment): show current Git branch in changes panel |
| `6176289` | `1b9127f` | 119 | 0 | feat(schedule): add native-scoped pending-task sidebar navigation |
| `11da290` | `75b9c35` | 167 | 14 | style(agents): align baseline chevrons and record refresh verification gaps |
| `d1f1591` | `0cdd714` | 101 | 9 | feat(files): align type-aware absolute-path copy menus |
| `62bb72e` | `4b380c7` | 85 | 7 | test(alignment): distinguish WebKit unload policy errors and close B17 |
| `e884ece` | `9f87d7d` | 48 | 6 | feat(workspaces): share launcher while preserving native Codex identity |
| `cf57e61` | `5b1b942` | 0 | 7 | feat(electron): validate workspace IPC and register launched tabs |
| `a14dc11` | `942d1e1` | 102 | 9 | feat(files): launch native workspaces from child folder menus |
| `890dd40` | `b419714` | 85 | 9 | feat(files): launch native workspaces from browser folder menus |

各笔diff中可能重复涉及同一路径，表格不累计为唯一文件数。全部35笔的完整hash映射见[机器回执](./branch-artifact-cleanup-2026-11-30.json)。上一轮4笔、442图/37日志的清理是独立历史阶段，见[前轮记录](./artifact-cleanup-2026-11-30.md)。

## 验证与保留规则

重写前后最终tree逐文件比较，差异必须且仅为清单内1,100个产物删除，所有其它文件字节完全一致。之后另笔补齐当前实现hash引用、主JSON回执的artifactRetention标记及本报告。代码、测试、探针与版本未变，不重复执行产品测试。

已核对35笔提交diff不再引入验收图片/.log、全部JSON回执仍存在且可解析、ignore规则覆盖移除文件而不覆盖产品图片/JSON/探针、main保持原hash、格式检查通过。保留evidence目录中的原始JSON字节及其历史文件名、截图数量和日志SHA；这些是过去执行的记录，不代表图片/日志仍存在。入口README和主验收回执均明确该保留策略。

忽略规则仅限cc-viewer-alignment下生成的位图/.log，既有产品资源、测试夹具、SVG和JSON不受影响。已在main中的旧工作包产物保留，此轮没有改写已发布历史。未运行version、发版或重启用户实例；B14/B16/B20及D1/D2仍按原状态。

本机恢复备份（不属于普通分支推送）：`refs/codex-backups/2026-11-30-branch-validation-artifacts-06c7f73`。独立bundle：`/private/tmp/cxv-branch-artifacts-before-cleanup-lrv4ms85/original-branch.bundle`。
