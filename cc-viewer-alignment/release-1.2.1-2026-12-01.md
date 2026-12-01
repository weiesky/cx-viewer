# cx-viewer 1.2.1 发布

cx-viewer@1.2.1已发布npm，latest=1.2.1，命令仍为cxv。用户于2026-12-01要求整合本地提交、PR到main、打标签并发布；发布前main=e292f4f、npm latest=1.2.0，工作区干净。

本地41笔提交整合为05a8e0116d0bf9951f413f073853284dafb384cb。原始head=7caf4c7，备份分支backup/pre-release-1.2.1-20261201保留；完整原始hash与说明见[机器回执](./release-1.2.1-2026-12-01.json)。原有上游→本地映射保持，整合后产品源码与原始head一致。包含B13界面细节、B18分支显示、B15定时任务导航、B17刷新、B14只读目录校验前置、B19普通目录启动E1–E5、原生手动压缩与项目自动压缩设置、终端附件Enter及菜单hover修复，以及既有验收产物清理。482张既有受跟踪验收图片删除；提交前审核受跟踪验收图片和原始日志为零。

Changesets消费14份patch记录，公开包packages/app/package.json提升到1.2.1并生成CHANGELOG；私有workspace版本与锁文件保持。原生空changeset记录已应用版本计划，保留现有CI status门且不计划下一版。

首轮发布门继承当前Viewer的CXV_CLI_MODE、CXV_INSTANCE_KEY、CXV_PROJECT_DIR、CXV_SDK_MODE、CXV_WORKSPACE_MODE，出现23项鉴权/实例相关失败；清除这些继承变量后完整重跑通过，未改产品源码。最终release:check为2934/2934、0失败/跳过、build、542边界、606源码、631稳定包文件门和830包预览，Changesets status及diff检查通过。

[PR #17](https://github.com/weiesky/cx-viewer/pull/17)的push/PR两轮10项CI全部成功，于2026-12-01T02:36:19Z合并main 5ff7532c0c33654f889256ae1513d901b1d226f9。合并tree与已验head完全一致，均为b7a74fa41f5a8b085c38beca136051a56db95ab8；合并后[main CI](https://github.com/weiesky/cx-viewer/actions/runs/46562333537)5项也成功。v1.2.1指向同一合并提交，符合仓库v*发布触发器；[GitHub Release](https://github.com/weiesky/cx-viewer/releases/tag/v1.2.1)已创建。

[发布工作流46562373476](https://github.com/weiesky/cx-viewer/actions/runs/46562373476)的Node20/22/24及publish全部成功，重复release事件46562387281已取消。npm于2026-12-01T02:42:53.7881475Z返回+ cx-viewer@1.2.1，OIDC/latest发布，830文件，shasum=d22a2a96639226b17cd3cc1c81b117a12de10cec，[provenance透明日志](https://search.sigstore.dev/?logIndex=4193336297)。

npm接收后进入后台处理，首次metadata E404，未重复发布。公开版本/latest及tarball可用后，从正式registry精确安装cx-viewer@1.2.1到仓库外隔离目录；npm检查包完整性，验证gitHead与标签合并提交一致、SHA与发布日志一致、830文件、签名/provenance存在、manifest版本、cxv→cli.js软链、core在安装包内解析，实际执行隔离bin得到cx-viewer v1.2.1。公开可用观察时间、完整integrity和隔离路径见机器回执。安装后的首轮core归属断言直接比较macOS /var与真实/private/var，探针误报；已只将安装根realpath规范化，在同一正式安装上重跑全部检查通过。失败探针日志/tmp/cxv-release-1.2.1-smoke-path-alias.log保留，未改产品。安装使用--ignore-scripts，不替代PTY/native addon及GUI运行验收。

原始日志仅仓库外：/tmp/cxv-release-1.2.1-check.log（首轮）、/tmp/cxv-release-1.2.1-check-clean.log（最终）、/tmp/cxv-release-1.2.1-publish.log、/tmp/cxv-release-1.2.1-registry-wait.log、/tmp/cxv-release-1.2.1-smoke-registry-pending.log及/tmp/cxv-release-1.2.1-smoke.log。

B14范围选择、B16依赖、B19 D2及B20剩余工作保持；此次发布不将这些范围计为完成。活动用户GUI、Electron原生GUI、Windows完整运行、真机和自动压缩阈值真实触发时机仍未验证。未执行全局npm更新、重启用户实例或修改全局Codex配置；旧后端须正常重启并刷新后加载新入口与接口。
