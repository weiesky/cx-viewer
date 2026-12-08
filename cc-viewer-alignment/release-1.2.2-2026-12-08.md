# cx-viewer 1.2.2 发布

1.2.2 修复 SDK 工作区刷新后读错线程、快照加载迟滞实时进度、控制连接重连中断对话处理，以及历史网络请求归档显示为空的问题。发布使用 Changesets 生成版本和变更记录。

本地实现提交为 `831886e`。首轮 GitHub CI 中两个 WebSocket 测试夹具未绑定当前线程，与新选档语义不匹配。补充夹具的线程身份后，原有实时流、游标、分片与删除断言继续通过，修正提交为 `08f2751`。

本地发布检查通过，2,938 项测试全部通过，构建、边界、包内容检查和 830 文件的包预览均通过。沙箱内首轮原生进程测试因 `ps` 权限失败，获批后重新运行通过。受跟踪的验收截图与原始日志为零。

[PR #18](https://github.com/weiesky/cx-viewer/pull/18) 最终 10 项 CI 全部通过，合并至 `19fc4246781dc25cc82a80133f4e70c896b918c4`。合并 tree 与已验提交一致，合并后 [main CI](https://github.com/weiesky/cx-viewer/actions/runs/47968977897) 成功。`v1.2.2` 指向该合并提交。[GitHub Release](https://github.com/weiesky/cx-viewer/releases/tag/v1.2.2)

[发布任务](https://github.com/weiesky/cx-viewer/actions/runs/47969018239)通过 Node 20、22、24 检查并使用 npm Trusted Publishing 发布。npm 于 2026-12-08 10:19:03 CST 接收 `cx-viewer@1.2.2`，SHA-1 为 `5caaa5a418f5c3a856f2e38d2c0b16d89a5b0097`。GitHub Release 产生的重复工作流已取消。[发布证明](https://search.sigstore.dev/?logIndex=4291299414)

公开 registry 稍后显示 `latest=1.2.2`。从正式 registry 在仓库外隔离安装，校验包的 830 个文件、完整性、签名和 provenance、`gitHead`、内置 core 与 `cxv` 命令。实际执行 `cxv --version` 返回 `cx-viewer v1.2.2`。隔离安装跳过安装脚本。

未重启活动 Viewer 或更新全局 npm 安装。当前运行实例须正常重启后才能加载选档修复。浏览器界面和 Electron 原生 GUI 未验。
