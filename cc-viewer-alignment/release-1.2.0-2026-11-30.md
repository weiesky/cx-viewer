# cx-viewer 1.2.0 发布

用户于2026-11-30明确要求发布cxv 1.2.0。npm包名为cx-viewer，命令为cxv；发布前registry latest为1.1.20，1.2.0不存在。

通过Changesets的minor发布准备，消化18笔既有patch记录，唯一公开包packages/app/package.json提升到1.2.0并生成CHANGELOG；私有workspace版本及锁文件保持。包含既有B11/B12与SDK模型/用量/上下文/工具进度维护，以及原始Fast提交0aee100、reasoning提交f301fca，不新增上游核销，下一包仍B13。

版本准备发现更新测试把远端新版固定为1.1.21，导致当前1.2.0正确判断为latest但测试期望available；初轮发布门4项失败与定向复现保留。仅修正测试夹具：从真实包版本推导下一个patch及major，保留原断言和生产逻辑。定向修复后5/5通过，最终完整release:check通过：2873/2873、0失败/跳过、build、536边界/605源码/630稳定包文件门。

发布准备提交75452ac通过[PR #16](https://github.com/weiesky/cx-viewer/pull/16)检查时，Node24的Changesets status因全部记录已消费而失败。读取已安装Changesets 3.0.0的status实现及远端失败日志后，使用其原生changeset add --empty生成发布已version标记，保留CI门及版本1.2.0，不增加下一版发布计划。远端失败日志保存在`/tmp/cxv-release-1.2.0-node24-failed.log`，修正后的status结果另记。

日志：`/tmp/cxv-release-1.2.0-version.log`、初轮`/tmp/cxv-release-1.2.0-check.log`、最终`/tmp/cxv-release-1.2.0-check-final.log`、定向修复前后`/tmp/cxv-release-1.2.0-updater-before.log`与`/tmp/cxv-release-1.2.0-updater-after.log`。

交付结果：版本提交75452ac、原生空记录de3cc74，保留Fast与reasoning原始提交。PR #16的push和PR两轮共10项CI全部成功后，于2026-11-30T06:01:30Z合并main 081bc01115309ef8f7cf913dade2819405fe5c51；合并tree与head均为778ee3540128e0510370724acd04efaacf1723fa。本地main已同步，v1.2.0标签指向同一合并提交，包版本1.2.0。

[GitHub Release](https://github.com/weiesky/cx-viewer/releases/tag/v1.2.0)已创建。[发布工作流46363548066](https://github.com/weiesky/cx-viewer/actions/runs/46363548066)的Node20/22/24验证和publish全部成功；release事件重复触发的46363548689已主动取消，避免重复发布。npm于2026-11-30T06:08:07Z返回`+ cx-viewer@1.2.0`，使用latest标签及OIDC，生成[签名透明日志](https://search.sigstore.dev/?logIndex=4186887848)。发布包829文件，shasum为3f69c64b090547423055951f790d585925b369da。

npm接收后进入后台处理，初次registry和后续tarball分别短暂404，未重复发布。2026-11-30T06:18:44.939Z首次观察到registry版本与latest均1.2.0，06:19:40.730Z确认下载地址可用。公开metadata的gitHead与合并提交一致，shasum与发布日志一致，integrity为sha512-dDkme1HwKdgeWGjibH/zkAV57rigBIax4rWQCju0Vq/3OzZk6EDakzgtevDEC2ZOX4ZD7/4yiUrWr7asptogJw==。不把npm已接收与公开可安装混记为同一状态。

从正式registry精确安装cx-viewer@1.2.0到隔离目录，npm校验包完整性；验证manifest版本1.2.0、bin cxv→cli.js、私有core实际解析在安装目录内，实际执行CLI得到`cx-viewer v1.2.0`。安装使用--ignore-scripts，不替代PTY/native addon重建与实际GUI验收。未执行全局npm更新，也未重启用户实例或修改全局Codex配置/旧归档；B12完成、下一包B13保持。

日志：`/tmp/cxv-release-1.2.0-publish-job.log`、`/tmp/cxv-release-1.2.0-registry-wait.log`、`/tmp/cxv-release-1.2.0-tarball-wait.log`、`/tmp/cxv-release-1.2.0-smoke.log`；初始两段处理中404另保留在`/tmp/cxv-release-1.2.0-smoke-registry-pending.log`与`/tmp/cxv-release-1.2.0-smoke-tarball-pending.log`。完整[机器回执](./release-1.2.0-2026-11-30.json)包含CI、registry与隔离安装数据。活动GUI、最新reasoning WebKit、真机、Electron/Windows完整运行仍未验，已有平台合同通过不抵扣这些范围。
