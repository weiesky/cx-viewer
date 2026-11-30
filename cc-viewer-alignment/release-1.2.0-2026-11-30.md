# cx-viewer 1.2.0 发布

用户于2026-11-30明确要求发布cxv 1.2.0。npm包名为cx-viewer，命令为cxv；发布前registry latest为1.1.20，1.2.0不存在。

通过Changesets的minor发布准备，消化18笔既有patch记录，唯一公开包packages/app/package.json提升到1.2.0并生成CHANGELOG；私有workspace版本及锁文件保持。包含既有B11/B12与SDK模型/用量/上下文/工具进度维护，以及原始Fast提交0aee100、reasoning提交f301fca，不新增上游核销，下一包仍B13。

版本准备发现更新测试把远端新版固定为1.1.21，导致当前1.2.0正确判断为latest但测试期望available；初轮发布门4项失败与定向复现保留。仅修正测试夹具：从真实包版本推导下一个patch及major，保留原断言和生产逻辑。定向修复后5/5通过，完整最终发布门进行中。

日志：`/tmp/cxv-release-1.2.0-version.log`、初轮`/tmp/cxv-release-1.2.0-check.log`、最终`/tmp/cxv-release-1.2.0-check-final.log`、定向修复前后`/tmp/cxv-release-1.2.0-updater-before.log`与`/tmp/cxv-release-1.2.0-updater-after.log`。

交付流程：提交版本准备→GitHub PR到main→CI通过后合并→在同版合并提交上建立v1.2.0标签→既有npm-publish.yml通过三版本Node验证后OIDC发布→核对registry版本/latest及安装产物。当前处于发布准备，尚未推送发布标签或发布npm；结果随后回填。不重启用户实例、不修改全局Codex配置或旧归档。
