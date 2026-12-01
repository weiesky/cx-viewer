# B13 界面细节与复制

2026-11-30继续第二轮冻结基线d3c1f7fbf47c0424226acbe064ab4135e7ebe3cd。用户选择先按B13推进；压缩后续单列，以Codex原生配置、压缩能力及交互为依据，cc-viewer仅参考功能和入口，不移植Claude压缩实现或阈值。此前已发布1.2.0，本包仅patch changeset，不运行version、不重启用户实例。

旧临时源码目录的.git已被环境清理，已在`/tmp/cxv-b13-cc-source-20261130`按完整固定hash重新获取，未追随上游HEAD。

## E1：提示导航顺序与头像

- 上游f8d06c72695f1b8d160c361eb488d30e61062933的完整diff、ChatInputBar/ChatView调用链与CSS已读，并核对到冻结快照只有a87b61f5修改同组件其他子项，没有回退本项。
- 直接应用原patch：将桌面输入区prompt导航移至清空按钮之前，头像16px→22px。复用原Popover/Popconfirm、可访问名称与显示门控；清空仍调用原`_doClearContext`，不将clear冒充compact。不改已发布的Codex模型/Fast控件及手机、iPad入口条件。
- 构建成功；导航/工作区157/157、0skip；536边界/605源码门通过。隔离SDK manager→HTTP/WS/V2→生产UI，Chrome158/WebKit26.6×desktop/pad/phone×明暗12场12图通过：桌面22px、DOM顺序、原导航定位及清空取消保留历史，移动端原门控，0pageerror、0外部模型请求。pad/phone为模拟视口，不等于真机或活动实例。
- [GUI回执](./evidence/B13-composer-2026-11-30/result.json)，桌面截图（历史图片已清理），[可复现探针](./probes/b13-interface-gui.mjs)。启动需设置CXV_PLAYWRIGHT_MODULE与PLAYWRIGHT_BROWSERS_PATH到本地Playwright及匹配浏览器目录。日志`/tmp/cxv-b13-e1-{build,web,gui}.log`。
- 本地实现4b70aaefe662f3d55329ea3e964bceea9c42c1c2。E1完成，B13仍进行中。

## E2：文档Markdown原文复制（44d790f7daeef8dbc489db41e36d9876ed000bd0）

- 依据2476d7b5696821d5a9ba3e23b3fe9eddc95e9c04→72f0393c89f4d448e47fd754e582eaaac8a75739，核对到d3c1f7f没有后续回退。完整读取按钮/概念文档/系统提示词参数文档及剪贴板调用链；按钮JSX与CSS直接复制冻结最终源码，字节一致，24px点击区域、键盘、冷却与计时器清理保持。18语言的copyMarkdown/copyFailed按原词条迁入。
- 原ConceptHelp标题旁和SystemTextModal参数文档标题旁接线；保留本地Codex原生工具白名单、参数文档内容与原有加载/权限逻辑。只复制原始Markdown，不复制渲染后的HTML或纯文本，不写用户配置。
- build、161/161、537边界/605源码门通过。Chrome/WebKit×桌面/pad/phone/真实LAN HTTP×明暗共16场、36张通过截图（另2张初始探针失败调试图不算通过）。真实LAN页面非安全上下文，navigator.clipboard缺失，验证原execCommand回退/焦点恢复；系统剪贴板边界受控，不覆盖用户剪贴板。原文逐字、24px、键盘Enter/Space、快速点击冷却及关闭通过，0pageerror/外部模型请求。实际用户设备与活动实例仍未验。
- 初次探针错误假定移动UltraPlan有帮助入口，改用已有缓存抽屉的工具文档入口；第二次LAN参考GET漏带自有token，补齐oracle认证后完整重跑通过。均未通过改变产品入口、放松权限或修改实现来掩盖失败。日志`/tmp/cxv-b13-e2-{build,web,gui,gui-final,gui-final2}.log`。
- [回执](./evidence/B13-copy-2026-11-30/result.json)、手机WebKit截图（历史图片已清理），共用[探针copy阶段](./probes/b13-interface-gui.mjs)。本地独立提交主题`feat(alignment): copy Markdown source from documentation dialogs`，hash在最终矩阵回填。下一E3暗色Dropdown选中态。

## E3：暗色Dropdown选中态

- db741d5edc3b195c6edae15027e750a6afb7a5ec实际diff及固定最终AppBase/Antd Dropdown样式已核对，直接应用原10行patch：仅DARK_THEME_CONFIG.components.Dropdown.colorPrimary='#fff'，保留冻结引用与LIGHT主题。
- 当前产品菜单不设置selectedKeys；验收在真实既有Dropdown项中受控注入原生selected类，验证样式，不宣称新增或实际使用了菜单选中行为。Chrome/WebKit修复前暗色派生蓝色rgb(22,91,190)，修复后白色rgb(255,255,255)；浅色仍rgb(9,105,218)。前后各4场、各8张通过图，[颜色回执](./evidence/B13-dropdown-2026-11-30/selected-colors.json)。
- 初始探针先在过渡结束前读色、随后错误把输入主题色当派生色，均是探针假设；保留两张debug图，最终按真实计算色建立对照，未改产品动画。28/28、build/537边界/605源码门通过，0pageerror/外部模型请求。
- 本地独立提交主题`fix(alignment): improve selected Dropdown text in dark mode`；B13仍进行中，下一E4原快捷指令图标。

## E4：快捷指令闪电图标

- a87b61f572f7e38442094afc38e09fefac159c21→73b9a1d18ceaeb23b6b03a9089fb6008819bab5c：读取实际diff、完整共享图标/输入区/TerminalPanel与菜单CSS及最终引用，复用冻结最终ZapIcon，去掉已无引用的AgentTeamIcon。只替换图标与导入，不动快捷指令文案、发送/触摸/级联交互。
- 164/164、0skip，build/537边界/605源码门通过。隔离SDK输入区12场24图，真实普通PTY runtime/bridge/HTTP/WS终端12场24图，均Chrome/WebKit×三视口×明暗，验证现有菜单和手机虚拟键栏；未触发快捷指令；原有主题同步会向自有假终端写/theme，不记成零终端输入，0pageerror/外部模型请求。[输入区回执](./evidence/B13-shortcuts-2026-11-30/result.json)、[终端回执](./evidence/B13-terminal-shortcuts-2026-11-30/result.json)，终端受控原生协议不冒记真实模型CLI。
- E3实现46ad5dda2e89d119af46a5d5bd3eee09ed16c725。下一E5代理标签透明外观，Codex原生模型/Fast交互保留。

## E5：透明代理/模型标签

- a87b61f572f7e38442094afc38e09fefac159c21→73b9a1d18ceaeb23b6b03a9089fb6008819bab5c最终ProxyChip/CSS、SdkModelPicker与原生入口调用链已核对。代理标签采用最终透明默认/悬停背景，SDK基础标签透明；上游SDK只读，而本地是原生可交互选择器，故保留既有interactive hover/focus、键盘与Fast控件。
- 149项Web与10项原生模型切换回归（含service tier两路径及失败前不提交输入）、build/537边界/605源码门通过。双浏览器三视口明暗12场36通过图，覆盖透明背景/边框、代理悬停、键盘打开原生选择器及代理弹层/iPad抽屉、手机不新增标签；0pageerror/外部模型请求。GUI受控catalog没有Fast元数据，不冒记Fast真实请求。
- 初始探针重复写同一配置id被服务端正确400拒绝；随后错误假定iPad代理抽屉具有dialog角色，改按现有抽屉定位，保留两张调试图，未修改产品角色/权限来迁就探针。[回执](./evidence/B13-chips-2026-11-30/result.json)。E4本地fa4b8e1，下一E6移动专家编辑器。

## E6：移动专家编辑器

- 读取a87b61f5实际diff、冻结最终完整编辑器/CSS与ChatView/终端/定时表单调用链，核对后续无回退。直接应用原patch，仅将原有Loading上下文映射为本地已有Spin，不新迁加载器。isMobile同时覆盖pad/phone：不渲染docPanel/docToggle，不发CustomUltraplanExpert请求；桌面文档与折叠状态保持。
- 149/149、0skip，build/537边界/605源码门通过；双浏览器三视口明暗12场24图，通过桌面文档加载与两次折叠、移动零文档请求/全宽、输入草稿和取消、移动父弹层恢复，0pageerror/外部模型请求。[回执](./evidence/B13-editor-2026-11-30/result.json)。未保存专家或发送模型请求。E5本地7356b26，下一E7嵌入输入框间距。

## E7：嵌入UltraPlan输入框间距

- a87b61f5的两行CSS直接迁入，已核对固定最终UltraplanPanel/完整CSS与定时表单调用、读取/预览/保存/关闭链路，无后续回退。仅embedded margin归零；独立Popover保持左右14px，未重排表单或迁B15导航。
- 149项/build/537边界/605源码门通过；双浏览器三视口明暗12场24图，验证嵌入四边0px、无resize把手、桌面独立Popover仍14px及关闭，0任务写入/pageerror/外部模型请求。[回执](./evidence/B13-embedded-2026-11-30/result.json)。初次探针将只读POST preview误记为保存，已按实际接口语义修正并完整重跑，调试图单列。E6本地01c2583，下一E8核对托管文案与原生语义，随后整包验收。

## E8：托管名称与Codex语义

- 实读a87b61f5→73b9a1d1的i18n最终块、QuickAutoApproveRows/autoApproveOptions与原生request_user_input/托管picker调用链。18语言setting块直接采用冻结最终源码，包括韩语修正；只改中性“问答题托管”名称。
- 必要Codex适配：立即档实际经pickCodexAutoAnswers→pickAutoAnswers执行“推荐项优先、否则首项”，没有新的模型决策，故保留“0分钟（立即）”和实际规则帮助文字，不照搬“模型自主决策”。未改变reviewer/Plan/Ask默认值、档位、用户持久值与TLS/沙箱门，D1仍单列。
- 155项/build/537边界/605源码门通过，双浏览器桌面明暗4场8图检查新名称、默认Off、立即档准确文案，没有选择/写入设置或发送请求，0pageerror/外部模型请求。[回执](./evidence/B13-wording-2026-11-30/result.json)。E7本地e794815；B13实现子项齐备，整包验收中。

## 整包完成

最终release:check 2873/2873、0skip、build/537边界/605源码/630稳定包路径通过；首轮传入CXV_LOG_DIR污染content默认路径断言，清理运行态环境后全量重跑通过，未改产品/断言。全新prefix实际安装829文件三方字节一致、CLI/core解析及独立启动12场通过，最终重建后再次核对一致。全轮112场216通过图、7调试图，0pageerror/外部模型请求。见[完成矩阵](./B13-completion-matrix.md)与[机器回执](./B13-validation-2026-11-30.json)。下一B18；a87/73的B15/D1子项保持待办，压缩依用户要求按Codex原生配置与交互另项，不冒记本包完成。
