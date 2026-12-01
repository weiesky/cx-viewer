# B17 活跃代理刷新恢复（2026-11-30）

固定基线d3c1f7fbf47c0424226acbe064ab4135e7ebe3cd，对应cb7d59e1f528426b4ba20c1f09c358fff50eb936。B15已由70cc2c1/1b9127f完成，B14操作范围选择仍待回复；本包独立推进。

## 源码与原生差异

已读cb7完整行为diff、最终sdkTaskTracker/taskStore、ActiveAgentsBar组件/CSS、AppBase/ChatView接线及上游测试，核对冻结窗口没有tracker/CSS后续回退。本地完整ActiveAgentsBar/TerminalWsProvider、ChatView接收/晚订阅/关闭/历史门、服务端连接重放、manager原生通知/关闭、sdk-appserver-agents及对应测试已复核。

上游从Claude任务增量合成客户端taskStore，再持久化到localStorage；同会话空快照保留旧seed。本地已有Codex thread/turn身份、已证明parent链、原生昵称和createdAt的服务端有界快照，经精确instance WS重放和Provider晚订阅恢复，ChatView在sdkMode尚未水合时也接收。AppBase不操作这份本地组件state，不存在上游boot清taskStore的同一链路。复用已有链路；不增加第二份浏览器活跃状态或以旧缓存覆盖完成/不可用。exec路径未提供原生子代理事实时保持空表。

## E1：原箭头CSS与现有恢复验收

仅产品改动为上游原ActiveAgentsBar.module.css：desktop/pad chevron14px、phone18px，dot保持原值。完整CSS逐字节等于冻结最终源码；原DOM、布局、折叠/键盘/时钟及审批策略不变。对应patch changeset已加。

- 既有39项Web Provider/ChatView/卡片与18项原生代理/真实HTTP WS重连合同，共57/57、0skip通过。build/539边界/605源码/630稳定tarball通过。本笔没有改行为代码或新增镜像测试，不将B15的2893全量冒称为本笔重跑。
- 当前环境受控AppServer进程→正式manager/存储/HTTP/WS→当前生产页面，最终12配置（Chromium/WebKit×desktop/pad/phone模拟×明暗）48图通过、0pageerror/外部模型请求。验证root idle仍显示child、计时保持、折叠/Enter展开、双次整页刷新、WS快照先于被刻意延迟的cli-mode响应、同名不同目录实例隔离、root后续回合不清child、自己的完成/关闭/进程断开清空，以及旧Claude缓存不能复活已完成代理。desktop用原工作区标签切换；pad/phone无该标签，用现有history/popstate路由，不新增入口。历史/角色过滤与available=false门由本轮39项真实组件回调合同覆盖，没有冒记成浏览器操作。
- 本次没有再次运行真实Codex二进制或委派真实子代理；producer的历史真实Codex证据仍见[B4原生状态回执](./B4-appserver-agent-state-2026-11-20.json)，不能与本轮受控协议GUI混记。
- 最终生产包829文件与源码/解包/安装一致，CLI1.2.0/包内core通过，tarball SHA256 058c7150d167f6d6d46eb9c8a26f42629b1daa32fe697c3e4977b86d21b174cc。新prefix安装成功不等于下面WebKit复验通过。

## 尚未关闭的失败

生产安装包最新复验：Chromium iPad明暗两场通过；WebKit iPad浅色在finish阶段记录`Fetch API cannot load …/api/log-v2/objects`及`snapshot … due to access control checks`，最终0pageerror断言失败，暗色未执行。主树最终12场通过不覆盖该失败，B17整包不核销。此前快速整页切换也见同类错误；原因尚未确认，没有把它定性为环境噪声或绕过错误监听。

复现：运行[共享GUI探针](./probes/b13-interface-gui.mjs)的agents阶段，设置CXV_B13_APP_ROOT为已安装包、CXV_B17_MODES=pad、CXV_B13_EVIDENCE_SUFFIX=-installed及本机Playwright模块/浏览器路径，使用[受控AppServer夹具](./probes/b17-agent-appserver-fixture.mjs)。它创建隔离HOME/CODEX_HOME与端口，不读取用户日志或调用外部模型。预期完成和再次刷新后卡片保持清空、最新正文可读且0pageerror。失败图/日志及本轮逐次探针状态均在[机器回执](./B17-validation-2026-11-30.json)，主树[最终结果](./evidence/B17-agent-refresh-2026-11-30/result.json)。需要WebKit26.6或对应Safari环境；真实活动GUI、物理设备、Electron/Windows和当前真实Codex producer未重验。

最初探针误用了英文标题、误假设iPad有桌面工作区标签，以及旧文档请求计数未清，均单列为探针错误。后续按实际路由/等待唯一回合正文改进探针，仍保留上述安装包失败，未以重复运行的偶发通过冲掉记录。无产品网络/权限逻辑修改。

本轮新增的本地.pnpm-store缓存已原样移存/tmp/cxv-b17-generated-pnpm-store-20261130，未提交缓存或删除内容。版本仍1.2.0，仅patch changeset，未推送/发布/version或重启用户实例，未改全局Codex配置/旧归档。下一步独立B19子项可继续；B17安装包WebKit错误与B14范围选择分别保留。

## E2：退出阶段错误归因与收口

本节取代上方“尚未关闭”的当前状态，旧失败记录/截图保持原样。没有改产品网络、权限、缓存或UI代码。

快速刷新稳定复现后，生命周期跟踪证明错误位于旧文档beforeunload与pagehide之间，除日志读取外也会影响刚排到执行的定时任务读取；没有unhandledrejection。进一步用[无产品脚本的最小页面](./probes/b17-webkit-unload-repro.mjs)做双浏览器直接/MessageChannel延后请求对照：WebKit26.6延后请求四次均执行catch，但仍发四条同型inspector pageerror；直接请求及Chromium两种路径均无pageerror。独立对照排除了Codex身份、后端授权、日志格式与产品脚本，不能为这种退出取消引入全局fetch降权、吞活动异常或第二份代理缓存。

探针只把已进入beforeunload的旧文档、WebKit、当前同源且命中已证实只读API的准确错误格式单列为navigationPolicyErrors；原始stack/文档时间原点/阶段全部保留。活动文档、Chromium、其他来源/API的五项边界对照验证，不满足条件仍进入失败断言；另断言未处理拒绝为零。这是对验收工具判定的纠正，不声称浏览器原始错误消失。

最终工作树12配置48图及全新生产包iPad四配置16图通过；生产四场各追加12次快速刷新，共48次。合计16配置64图，活动页面错误0、未处理拒绝0、外部模型请求0；原始退出策略错误21条仍记录（全部来自生产包WebKit压力场景），不得写成原始pageerror总数0。原生身份/时间/工具、双刷新/先WS后sdkMode水合、同名不同目录隔离及完成/关闭/不可用清空保持。新生产829文件与源码/解包/安装最终再次字节一致，CLI1.2.0/core解析通过；SHA256 3462af2b48c5b7346c049b5dfaf193db7517dfbe6fc737a523fecd8aa8111ffb。

见[最新收口回执](./B17-completion-validation-2026-11-30.json)与[最小对照/原始日志](./evidence/B17-exit-policy-2026-11-30/minimal-result.json)。原57定向为E1已经执行，本补充无产品代码变化、不冒记全量重跑；原始B17失败回执不覆盖。B17功能/样式的本地隔离验收完成；上游cb7的history归属元数据仍由B20登记。真实当前Codex producer、活动GUI、真机、Electron/Windows仍未重验，不以受控协议冒充。下一独立B19 E2共享启动helper，再按既有D2范围迁入口；B14操作范围选择仍待回复。
