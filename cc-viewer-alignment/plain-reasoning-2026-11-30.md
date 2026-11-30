# Reasoning 普通文本直接展示

2026-11-30，按用户要求维护对话显示，不核销新增上游项；B12保持完成，下一包仍B13。

- 已读取SDK adapter、AppServer bridge、Responses投影到ChatView实时/历史入口、ChatMessage两个渲染器及相关CSS。它们已统一输出thinking块，因此只调整共用展示入口，不改采集数据或归档。
- reasoning移除Collapse和MarkdownBlock，用React文本节点直接显示；按最新要求去掉“思考过程”标题，文本复用原标签的Text secondary组件与12px样式，浅色为rgba(0,0,0,0.45)、深色为rgba(255,255,255,0.45)。保留空内容提示和开启摘要操作。换行按原文保留，长内容自动换行；多段之间只插空行。复用已有流式光标CSS与选中引用标记；回答开始、完成、刷新后始终可见，不受原展开偏好影响。
- 已加cx-viewer patch changeset；未运行version、未改实际版本。

最新样式验收：重新build，Chrome桌面/手机视口×浅色/深色四场8图通过，实时/回答后/完成/刷新均无标题；实际computed font-size为12px，颜色与原标签使用的Antd colorTextDescription一致。双星号过滤、光标、换行、引用继续通过，0pageerror、0模型请求。见[最新回执](./evidence/plain-reasoning-typography-2026-11-30/result.json)和[深色桌面截图](./evidence/plain-reasoning-typography-2026-11-30/chromium-desktop-dark-history.png)。日志位于`/tmp/cxv-reasoning-typography-build.log`及`/tmp/cxv-reasoning-typography-gui.log`；自有端口60004已关闭。下方保留此前各阶段验收，不把旧测试数记为本次重跑。

后续要求：思考文本默认过滤全部`**`。在共用文本节点调用原生`replaceAll('**', '')`，只影响显示和选中引用文字；采集、归档与正常回答保持原样。已重新build，并沿用原隔离探针复验Chrome桌面/手机视口两场4图：实时、回答开始、完成与刷新后均无双星号，其他标记仍按普通文本显示，光标/换行/引用正常、0pageerror、0模型请求。最新[机器回执](./evidence/plain-reasoning-asterisks-2026-11-30/result.json)与[桌面历史截图](./evidence/plain-reasoning-asterisks-2026-11-30/chromium-desktop-history.png)；日志`/tmp/cxv-reasoning-asterisks-build.log`、`/tmp/cxv-reasoning-asterisks-gui.log`，自有端口59015已关闭。下面的Web/投影测试数与初轮截图保留为过滤前记录，未冒记为本次重跑。

验证：Web820/820、会话投影和SDK历史31/31、build、536边界/605源码合同通过。日志位于`/tmp/cxv-plain-reasoning-web.log`、`/tmp/cxv-plain-reasoning-build.log`、`/tmp/cxv-plain-reasoning-drift.log`与`/tmp/cxv-plain-reasoning-gui.log`。

隔离实际SDK manager、服务端HTTP/WS、V2与生产构建UI，使用受控exec协议输出，0外部模型请求。Chrome158桌面/手机视口两场验证：默认折叠偏好仍常显、reasoning阶段光标、回答后光标转移、完成及刷新后不折叠、多段无额外分隔线、Markdown与HTML原文显示、换行与无横向溢出、选中引用入口、0pageerror。已人工查看桌面历史与手机流式截图。

[机器回执](./evidence/plain-reasoning-2026-11-30/result.json)；[桌面历史](./evidence/plain-reasoning-2026-11-30/chromium-desktop-history.png)、[手机流式](./evidence/plain-reasoning-2026-11-30/chromium-phone-streaming.png)。探针暂存于`/tmp/cxv-plain-reasoning-gui.mjs`，沿用既有sdk-live-tools-gui的隔离启动方式。自有端口52394已关闭，探针已退出，无用户实例被停止。

初始浏览器尝试发现旧Playwright包与浏览器二进制已被清理，WebKit无法运行；改用现有Playwright和系统Chrome，沙箱首次启动被阻止，获准启动独立临时配置后通过。未把WebKit或真实手机算作通过。退出日志包含stats worker code1提示，页面断言与0pageerror事实独立记录。

GitHub交付：用户要求包括本地代码一起提交；reasoning实现为[`f301fca`](https://github.com/weiesky/cx-viewer/commit/f301fca)，保留本地Fast模式`0aee100`及验收`a6db4c2`，已一起推送[feat/codex-fast-and-reasoning](https://github.com/weiesky/cx-viewer/tree/feat/codex-fast-and-reasoning)。提交前重新检查Web820/820、SDK模型/会话投影/历史41/41，0失败/跳过，536边界/605源码门通过；日志`/tmp/cxv-github-submit-web.log`与`/tmp/cxv-github-submit-target.log`。未合并main、发布或重启用户实例。活动GUI、WebKit、真机、Electron、Windows未验。
