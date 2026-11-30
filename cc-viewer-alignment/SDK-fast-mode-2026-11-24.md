# SDK Fast 档位与 Codex 模型弹层

2026-11-24，用户要求补充 Codex 加速配置，并提供当前界面与原生 Codex 两张截图，要求样式对齐。实现提交：`0aee100a6bb5e18602c046fc965a20a10ce1925c`，分支 `feature/sdk-fast-mode`。这是独立 Codex 功能维护，不核销 B0 上游迁移项；B12 状态保持，下一包仍 B13。

## 行为与依据

- 原生 `model/list` 的 `serviceTiers`、`defaultServiceTier` 是能力依据。仅模型声明 Fast 档位时显示闪电开关，提交原生 tier ID；关闭明确恢复普通档位。当前安装的 `codex-cli 0.169.0` 对 `gpt-6.1-sol` 返回 `priority / Fast / 2x speed, increased usage`。因此不把用户回忆中的 1.5× 写成固定倍率；悬浮说明直接采用原生描述。
- 沿用当前工作区 SDK 模型设置接口、revision 校验与忙碌拒绝；当前运行/排队期间不可切换。下一次请求使用新档位，切换 effort 保留 Fast，切到不支持的模型清除 Fast。SSE 回放与刷新同步档位，兄弟工作区隔离；不写全局 Codex 配置。
- 读取过原生生成的 Model、TurnStartParams、ThreadSettingsUpdateParams schema，以及 [OpenAI `/fast` 文档](https://learn.chatgpt.com/docs/developer-commands#toggle-fast-mode-with-fast)。核对实际 [Codex 0.169 exec 源码](https://github.com/openai/codex/blob/rust-v0.169.0/codex-rs/exec/src/lib.rs) 后确认：exec resume 的 thread 参数不传 service tier，已有线程会恢复先前档位，单靠 `-c service_tier="default"` 无法可靠关闭 Fast。
- exec 因而在下一次已占用 busy 锁的请求提交输入前，以短生命周期原生控制客户端依次 initialize（experimentalApi）、resume **同一个线程**、`thread/settings/update`。关闭传 `null`，开启传原生 ID；失败时终止此次发送，不回放输入、不启动额外模型 turn。普通模型/effort 切换且没有档位选择时不增加这条路径。AppServer 使用原有 turn 参数覆盖，不改变默认 transport 或常驻策略。

## 样式

以用户第二张原生截图为参考：左侧闪电状态、居中模型/思考强度/箭头、圆角弹层、胶囊形进度轨道、内嵌刻度与白色圆形滑块。保留模型搜索、原生 effort 档位、禁用与错误状态、键盘操作及可访问名称。

已通过提问工具提供“完整弹层/只改开关”选项；等待期间按用户“样式也跟 Codex 对齐”的明确方向及已告知的推荐默认执行完整弹层，没有把未回复记为用户选择。沿用现有桌面/iPad 入口；手机端原本不显示此入口，本次没有新增手机界面。

截图：[用户原界面](./evidence/SDK-fast-2026-11-24/reference-existing.png)、[原生参考](./evidence/SDK-fast-2026-11-24/reference-codex.png)、[Chromium 实现](./evidence/SDK-fast-2026-11-24/chromium-desktop-fast.png)、[WebKit iPad 模式](./evidence/SDK-fast-2026-11-24/webkit-pad-fast.png)。参考图按原文件复制，未加工。

## 验证

| 范围 | 结果 |
| --- | --- |
| 定向后端 / Web | 10/10、5/5；包括无效目录/档位、忙碌与 revision、同线程开关、切换模型、原生控制失败不发送输入 |
| 隔离全量 | 2873/2873，0 fail、0 skip；分组 9 + 7 + 28 + 820 + 1763 + 246 |
| 构建与包门 | build 成功；536 边界文件、605 源码合同、630 稳定 tarball 文件通过 |
| 真实原生 Codex | exec 与 AppServer 两条生产 transport；各 2 个本地 Responses 请求，共 4 个，开启 wire `priority`、关闭 wire 普通档；UUID 与上下文历史保留 |
| 浏览器 | Chromium 159、WebKit 27.2 × 桌面/iPad 模式，共 4 场、12 张最终截图；开关颜色、键盘 effort 保留 Fast、Escape、刷新、无能力隐藏、兄弟会话隔离均通过，0 pageerror |
| 外部模型/实例 | 0 外部模型请求；原生测试仅复制模型元数据、不复制 auth；GUI 0 模型 turn；自有端口 60671 已关闭，无遗留 probe 进程 |

最后全量通过后只调整滑块 CSS 选择器优先级，随后重新 build、tarball 并完成全部 4 场 GUI 验收。没有重复跑与此 CSS 无关的全量。

初次原生验收实际发现关闭 Fast 仍发 `priority`，因此不能将仅配置参数通过视作完成；补原生 settings 更新后两条路径都通过。GUI 调试发现保存禁用导致焦点落回 body、Escape 不能关闭，以及 Antd 焦点样式缩小白色滑块，已修复并经最终 GUI 验证。手机入口本来隐藏、Select 输入被自定义标签覆盖、iPad 隐藏设置页也有 slider 均属探针定位问题，分别改为已有 iPad 入口、点击可见 Select 容器、限定弹层 slider；未改产品入口。`initial-pad-focus-debug.png` 是修复前调试图，不属于 12 张通过截图。

全量/构建/包门日志位于 `/tmp/cxv-sdk-fast-full.log`、`/tmp/cxv-sdk-fast-build.log`、`/tmp/cxv-sdk-fast-tarball.log`；可核对的摘要见[机器回执](./SDK-fast-mode-2026-11-24.json)，[原生回执](./SDK-fast-native-2026-11-24.json)，[GUI 回执](./evidence/SDK-fast-2026-11-24/result.json)。复现探针：[原生](./probes/sdk-fast-native.mjs)、[GUI](./probes/sdk-fast-gui.mjs)；GUI 使用任务环境已有 Playwright 和浏览器目录 `/tmp/cxv-b4-browser.4dNjIw`，可调整 import 与 `PLAYWRIGHT_BROWSERS_PATH` 到本地安装目录。原生探针可传 Codex 路径参数，要求可用的原生 Fast 模型元数据。

## 交付边界

包含 cx-viewer patch changeset，未运行 version、发布 npm 或建 tag。本轮本地提交，未新建 PR/推送；上轮 PR #15 已合并的事实保持。没有停止/重启用户 7008 或其他实例，没有改全局配置或旧归档；需正常重启后端并刷新才能加载本轮后端及界面。活动实例 GUI、真机 iPad/手机、Electron、Windows 未验；WebKit 桌面/iPad 模拟已验，不等于这些真实环境通过。
