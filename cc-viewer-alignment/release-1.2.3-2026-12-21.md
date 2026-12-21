# cx-viewer 1.2.3 发布

[PR #39](https://github.com/weiesky/cx-viewer/pull/39) 合入 `355d54968c7bec165cb87410d535a596838337ff`。发布包含最新主线已合并的 41 条变更及两项本地故障修复。Changesets 版本提交为 `5a5e8b8`，详见[完整变更记录](../packages/app/CHANGELOG.md#123)。

## 故障与验证

- `79505d0` 将工作区标签轮询限定为实时会话，归档列表、工作区统计和恢复列表使用读取线程。修复摘要时在锁外回放，写入繁忙时让行，写回前复核时间线。合入主线预览功能后，`ff2e37d` 移除重复导入。
- `ccd25e3` 在拒绝 WebSocket 升级前监听连接错误。测试注入异步 EPIPE，确认单个连接断开后代理仍可处理请求。正常拒绝保留 HTTP 426 和 HTTP/SSE 回退。
- 在隔离目录用 180 条记录重放归档耗时 2,045 毫秒。期间完成 54 组轻量请求，最慢一组 3 毫秒。写锁占用时请求降级，原始时间线字节未变。该数据来自本机合成负载。

## 发布验证

[分支 CI](https://github.com/weiesky/cx-viewer/actions/runs/50720208258) 和 [PR CI](https://github.com/weiesky/cx-viewer/actions/runs/50720217189) 共 10 项通过。合并结果与已测提交的 Git tree 一致。

[合并后 CI](https://github.com/weiesky/cx-viewer/actions/runs/50720651890) 的 5 项检查通过。合并提交上 `pnpm run release:check` 通过，3,014 项测试全部成功，npm 包预览 835 个文件，634 个固定路径匹配基线。首轮本地原生文件监听超时，中间一次复测受本地分支切换干扰，以上结果来自工作区稳定后的完整重跑。

`v1.2.3` 指向该合并提交。[发布工作流](https://github.com/weiesky/cx-viewer/actions/runs/50721082076) 在 Node 20、22、24 验证后使用 npm Trusted Publishing 发布。[GitHub Release](https://github.com/weiesky/cx-viewer/releases/tag/v1.2.3) · [npm](https://www.npmjs.com/package/cx-viewer/v/1.2.3)

npm CLI 于 2026-12-21 11:31:48 CST 报告发布成功，SHA-1 为 `2870dc69a8f1768fbbf4f06e4c6a715b48a7e54f`。[发布证明](https://search.sigstore.dev/?logIndex=4522146073) 已写入透明日志。GitHub Release 再次触发的[重复发布任务](https://github.com/weiesky/cx-viewer/actions/runs/50721855701)已取消。

公开 registry 记录的版本时间为 2026-12-21 11:40:58 CST，`latest=1.2.3`。下载节点一度缓存 404，缓存过期后通过标准 npm 包名从正式 registry 在临时目录安装成功，跳过安装脚本。核对了 835 个文件的存在性、SHA-1、SHA-512、`gitHead`、内置 `@cxv/core` 和 9 个修复相关后端文件的字节。实际执行 `cxv --version` 返回 `cx-viewer v1.2.3`。

`npm audit signatures` 查询内置私有包 `@cxv/core@0.0.0` 时收到 404，全依赖审计未完成。使用 npm 自带的 VerifySignatures 和 TUF 密钥单独校验 `cx-viewer@1.2.3` 的签名和来源证明通过，证明中的标签和提交与 GitHub 一致。

未全局安装或重启用户实例。本次未在用户活动会话中验证 GUI。已运行的旧后端在正常重启后加载新代码。
