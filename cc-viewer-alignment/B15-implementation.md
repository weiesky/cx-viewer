# B15 定时任务导航（2026-11-30）

固定基线d3c1f7fbf47c0424226acbe064ab4135e7ebe3cd，上游a87b61f572f7e38442094afc38e09fefac159c21→73b9a1d18ceaeb23b6b03a9089fb6008819bab5c。B14已完成E1安全目录前置6a546c3，操作范围选择待回复；本包不依赖该选择，先推进独立定时导航。D1权限/Plan/Ask默认值与档位不在本包启用。

已读两笔实际diff、最终ScheduleNavButton完整组件/CSS与scheduleNav、ChatView侧栏/弹层调用、ScheduleTaskModal完整组件/CSS/保存和脏草稿路径，核对冻结快照无后续回退。原生scheduledTaskEvents已按project+instance过滤，不能倒退到上游仅project订阅。

## E1：原弹层一次性定位

- 直接应用a87/73的ScheduleTaskModal子补丁，复制冻结最终scheduleNav.js并用taskPreview替换原内联摘要。initialTaskId优先选择目标，打开时一次定位/双rAF滚动，SSE刷新不重复定位覆盖脏草稿，关闭后可重新定位。
- 必要原生适配：双rAF持有project/instance/open/目标的代次，关闭/切同名实例后旧回调不滚动；scope变化复位一次性定位守卫。保留既有精确实例请求与摘要形态保存保护，不改表单布局或审批策略。
- 161/161、0skip，build/538边界/605源码门通过。新增真实数据过滤/时钟偏差/摘要形态及React回调测试，未移植源码字符串镜像断言。修正测试夹具的React ref位置后，关闭/同名实例切换两个延迟滚动回归先红，补守卫后均绿；首次ref oracle错误单列，不冒记产品缺陷。
- 本笔没有挂侧栏入口，实际浏览器端到端待E2接线后验证；不把组件夹具当DOM/视觉通过。日志`/tmp/cxv-b15-e1-{initial,red,tests,build}.log`。下一E2迁原ScheduleNavButton/CSS和ChatView接线，再做完整GUI及产物验收。

## E2：原侧栏导航与最终验收

- E1已独立提交70cc2c1。本笔复制冻结最终ScheduleNavButton/CSS，按原位置接ChatView侧栏与两处既有任务弹层。仅有待执行任务时显示时钟；原悬停/点击列表、每秒倒计时、服务端时差、逾期刷新冷却、点击目标与一次滚动均保留。暂停任务不进入列表，手机沿既有更多菜单入口。CSS与scheduleNav.js逐字节等于冻结最终源码。
- Codex必要适配：复用精确project+instance订阅/请求，AbortController淘汰重叠及A→B→A旧代请求；不引入上游仅project订阅。保留脏草稿与既有任务保存/审批边界，D1/D2未改。
- 首轮12场功能断言通过后，实际阅图发现WebKit iPad暗色悬停列表会在主弹层上重开。保留首轮44图，新增隐藏断言后在同场真实复现失败，组件回归也先红；补父弹层modalOpen守卫，阻止迟到hover、关闭列表并释放计时器。未改上游CSS或重排布局。初轮与聚焦失败图不计最终视觉通过。
- 最终166定向与整包2893/2893、0skip，build/539边界/605源码/630稳定tarball门通过。工作树Chromium/WebKit×桌面/iPad/手机模拟×明暗12场44图；最终新生产安装包另跑iPad四场16图，共16配置60通过图，0pageerror/外部模型请求。验证真实HTTP任务存储/SSE→列表倒计时→目标选中/滚动→外部刷新保留脏稿→放弃确认→清理任务；自有任务均安排次日，不执行Run now。
- 最终tarball SHA256为066f4dcd9afdd53297ea4cb321b9a0c3ba71b93a89192348153f4c6d6014b973，新prefix生产安装829文件与源码/解包字节一致，完整检查后再次核对829文件；CLI1.2.0/包内core解析通过。初轮未含悬停修复的包与2892项结果不是最终交付依据。
- [机器回执](./B15-validation-2026-11-30.json)含最终证据与失败轨迹；[工作树图](./evidence/B15-navigation-2026-11-30/result.json)、[生产包图](./evidence/B15-navigation-installed-2026-11-30/result.json)。B15本地实施/隔离验收完成，混合上游a87/73仍有D1未决，不整条核销。B14仅E1完成，操作范围提问仍待回复。

版本仍1.2.0，仅patch changeset；未推送/发布/version、未重启用户实例或改全局Codex配置/旧归档。活动GUI、真机、Electron与Windows未验；隔离浏览器与生产安装不替代这些环境。
