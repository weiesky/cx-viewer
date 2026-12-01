# cx-viewer 1.2.1 发布

用户于2026-12-01要求整合本地提交、PR到main、打标签并发布1.2.1。发布前main为e292f4f，npm latest为1.2.0，工作区干净。

发布范围为本地41笔提交；原始head为7caf4c7，备份在backup/pre-release-1.2.1-20261201，完整原始hash及说明见[机器回执](./release-1.2.1-2026-12-01.json)。原有逐项上游→本地映射保持，整合提交仅用于本次发布交付。包含B13界面细节、B18分支显示、B15定时任务导航、B17刷新、B14只读目录校验前置、B19普通目录启动E1–E5、原生手动压缩与项目自动压缩设置、终端附件Enter及菜单hover修复，以及既有验收产物清理。

使用Changesets消费14份patch记录，唯一公开包packages/app/package.json提升到1.2.1并生成CHANGELOG；私有workspace版本和锁文件保持。使用原生空changeset记录已应用版本计划，使既有CI status门保持有效而不计划下一个版本。按照仓库v*触发器采用v1.2.1标签。

首轮发布门继承当前Viewer五个模式/实例环境变量，导致23项鉴权/实例相关失败；清除CXV_CLI_MODE、CXV_INSTANCE_KEY、CXV_PROJECT_DIR、CXV_SDK_MODE、CXV_WORKSPACE_MODE后重跑完整发布门，不改产品源码。首轮日志/tmp/cxv-release-1.2.1-check.log，重跑日志/tmp/cxv-release-1.2.1-check-clean.log。整合后产品源码与原始head一致；482张既有受跟踪验收图片删除，当前受跟踪验收图片与日志为零。清除继承变量后，完整release:check通过：2934/2934、0失败/跳过、build、542边界、606源码、631稳定包文件门及830包预览，Changesets status通过。PR、main合并、标签及npm结果待实际执行后补记。原始测试/构建/发布日志均写入仓库外/tmp；仓库仅保留摘要和必要JSON。

B14范围选择、B16依赖、B19 D2及B20剩余工作保持。当前发布不将这些范围计为完成；活动用户GUI、Electron原生GUI、Windows完整运行、真机和自动压缩阈值真实触发时机仍未验证。未操作用户实例或全局Codex配置。
