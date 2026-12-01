# B19 路径菜单与工作区入口（2026-11-30）

固定基线d3c1f7fbf47c0424226acbe064ab4135e7ebe3cd。依据b8d5924bc016f299dbfa13ef9cffb45e9111348c及4a5ea59b/6f904397/09807265后续链按独立子项迁移。B14等待操作范围选择，B17已由4b380c7完成隔离收口；本包仅逐子项核销，不等同同cwd链完成。

## E1：按文件类型复制绝对路径

独立提交0cdd714。

读取b8实际菜单/Git/action/18语言diff，核对冻结最终态及后续4a的工作区入口变化；本地完整fileContextMenu/actions、FileExplorer、GitChanges及CSS、此前已读的FileBrowserModal完整调用链与target边界复核后，直接应用复制子补丁：文件菜单显示Copy File Path，目录/容器显示Copy Folder Path，移除Copy Relative Path及两个死handler。两份18语块与冻结最终源码逐字节一致；没有调整CSS、布局或原相邻菜单顺序。

保留本地原生差异：共享handler在创建时冻结target/project/instance URL，绝对路径仍由服务端resolve-path返回；target不出现聊天动作、原服务器读写策略保持。现有LAN HTTP剪贴板fallback不改；Git仍用原有navigator.clipboard分支，不借文案迁移扩大实现范围。本笔不接工作区启动，不启用forceNew或同cwd并列SDK，不改变D2。

现有162项实际组件/回调测试、0skip及build/539边界/605源码/630稳定tarball通过；未为低影响文字和删除死分支新增镜像测试。GUI以临时自有Git仓库/文件目录和正式HTTP→生产UI验证菜单类型、移除项、真实返回绝对路径。clipboard写入受控捕获，不冒称操作系统剪贴板或权限弹窗验收；target维持既有回调合同，不冒称本轮重新做target GUI。完整配置/截图/失败轨迹见[E1回执](./B19-E1-validation-2026-11-30.json)。首次探针选中关闭动画中的旧Dropdown导致0width截图失败，改选当前展开菜单/等待关闭，并修正使用实际Browse project files标题；后一次误以为手机可点击桌面Git入口，按原门禁改验无新增入口。产品代码未因此改变。

B19仍未完成：工作区启动共享helper/普通其他目录菜单接线及Electron入口未迁；同cwd forceNew、registry/writer、resume所有权与冷挂载仍按D2既有选择单列，b8/4a/6f/098均不整条核销。新UI构建/包结构门不等于新生产安装；本笔生产安装将随后续B19/B20统一验收。版本1.2.0保持，仅patch changeset；未推送/发布/version或重启用户实例，未改全局Codex配置/旧归档。活动GUI、真机、Electron/Windows及OS剪贴板未验。

E1最终视觉复验：12配置40通过图（桌面/iPad实际复制8配置、手机原入口门禁4配置；28张真实展开菜单与12张全页），0pageerror/外部模型请求。此前40张功能探针图因禁用动画未留下实际菜单，不计视觉通过；现等待原入场动画完成、验证菜单宽高后截菜单，已实际阅图确认文件/目录两类文案。没有为解决截图问题修改产品CSS或菜单代码。

## E2：复用原共享工作区启动helper

已重新读取b8d5924b的workspaceLaunch/WorkspaceList/IPC实际diff及后续4a/6f最终helper，完整本地WorkspaceList/CSS、NewProjectModal、AppBase导航、服务端launch分支、Electron picker/tab preload与worker链路。抽取原选择器启动逻辑，直接迁入上游isTransportError/HTTP错误解析及18语launchFailed块；原DOM/CSS未改。必要Codex适配仅保留buildWorkspaceCodexArgs的resume --last和完整native sdkMode/ptyMode/instanceKey/reused元数据，避免丢失原生导航身份；没有迁Claude -c或forceNew。

既有picker/DirBrowser调用共用新helper。Electron workspace picker或未来tabBridge调用走IPC、openedElsewhere不重锚当前页；本笔没有开放tabBridge新API、菜单入口或修改main进程。原生单cwd复用策略保持。

165/165定向、0skip，build/540边界/605源码/630稳定tarball通过。新增三项实际执行合同覆盖切视图后请求仍属原instance且返回native mode、双IPC桥不POST、403服务端消息/503/坏JSON/Safari TypeError恢复按钮且不导航；原选择器历史Codex参数测试保持。没有把旧2893全量计为本笔重跑。

真实隔离HTTP→原新建工作区弹窗→helper→服务端SDK registry→URL原生实例导航，在Chromium/WebKit×desktop/pad/phone模拟×明暗12配置48图通过：失效目录400后弹窗保留、正常新目录无续接参数、历史目录resume --last且复用原实例、其他常驻实例/历史保持，0pageerror/外部模型请求。截图原弹层、拒绝状态、成功后页面均已留存；Electron桥为受控回调合同，未冒记Electron GUI。新生产安装尚未重跑，随B19整包验收。详见[E2回执](./B19-E2-validation-2026-11-30.json)。

E2没有接文件菜单。下一E3先迁普通子目录的原New Workspace (Session)入口；当前根forceNew和同cwd并列仍留D2，target浏览器不加启动入口。B14范围提问仍待回复，B17已由4b380c7完成隔离验收收口。版本1.2.0、未推送/发布/version或重启用户实例，未改全局Codex配置/旧归档。

## E3：先迁Electron IPC基础与启动边界

进入菜单接线时核对到旧tab preload没有launchWorkspace：若直接展示菜单，helper会退回HTTP而重定位当前worker。因此先迁b8d5924b原IPC基础，再接普通子目录入口；这只是既有依赖顺序，不改变D2或新建根会话语义。

直接迁入createTab目录stat校验、workspace-launch空/类型检查与argv字符串过滤、tabBridge.launchWorkspace→既有main IPC、worker在初始化后/PTY前registerWorkspace。Codex唯一必要路径适配为runtimeFile('workspace-registry.js')，保留原生normalizeCodexArgs、每cwd tab realpath去重、worker启动/ready顺序；无forceNew与界面/CSS改动。

新增三项执行完整实际函数/完整preload脚本的边界合同，先红后绿：失效/文件路径不改tabs，真实preload→IPC拒绝坏数据并过滤非字符串参数，完整worker确保登记先于PTY且坏registry不spawn/不ready。原2项launch、7项runtime/keychain合同保持，合计12/12、0skip；build/540边界/605源码/630稳定tarball通过，三个组装后Electron脚本与源码字节一致。不是源码字符串镜像断言，也没有实际fork用户进程。

原生GUI已在当前环境尝试：pnpm --filter @cxv/electron exec electron --version失败，已安装electron模块缺少下载的原生可执行文件（Electron failed to install correctly）。未按通用报错删除node_modules、未修改用户Electron安装；本轮不能标为Electron GUI通过。复现该命令即可确认前置失败；环境需要匹配当前electron包版本的原生runtime，再在隔离HOME/CODEX_HOME、假Codex进程下验证新tab/旧tab根不变、登记历史及坏目录无悬挂tab。Windows/Electron GUI/真机/活动实例均未验，见[E3回执](./B19-E3-validation-2026-11-30.json)。独立普通浏览器入口可继续；旧Electron preload缺少该能力时入口须保持不可用，不能走HTTP兜底。

E3尚未挂文件菜单，B19整包仍进行中；下一E4迁原普通子目录菜单与完整调用链，并保留旧preload能力/退役视图守卫。B14只读/写入范围仍待回复。版本1.2.0、未推送/发布/version或重启用户实例，未改全局Codex配置/旧归档。


## E4：普通子目录的原工作区菜单入口

重新读取b8d5924b的菜单/handler/完整FileExplorer、ChatView/App/Mobile回调链及CSS，核对4a5ea59b最终reentry守卫与6f/098的同cwd隔离后续。直接迁原New Workspace (Session)菜单位置、三份18语块、resolve-path/workspaces并行预检和30秒防重入。复用E2 helper、原AppBase导航与E3 IPC，没有新增/调整CSS、布局或手机入口。

本笔只开放普通侧栏目录节点：文件、当前根和target不加启动入口，普通FileBrowserModal留下一E5。Codex仍按历史使用resume --last，保留sdkMode/ptyMode/instanceKey/reused完整返回；单cwd重复打开复用，当前根forceNew/并列会话不迁，D2不变。旧Electron tabBridge缺launchWorkspace时隐藏入口且helper拒绝HTTP兜底，避免重定位旧worker。

直接迁入后两项实际执行回归先红：退役视图仍能在预检后启动目录，或已接受请求返回后导航新视图。补最小TreeNode存活守卫，并在handler的预检后、回调前及错误提示检查原组件代次；保留原instance冻结URL。五项新增合同覆盖路径空格/原生续接/返回身份、文件/root/target/旧桥门禁、A→B→A退役预检、接受后迟到回调、防重入与失败后重试。最终170/170定向、0skip；本轮完整release:check为2904/2904、0skip、build/540边界/605源码/630稳定tarball通过（12+7+28+844+1767+246）。

隔离正式HTTP→原右键菜单→生产UI→服务端SDK registry验证新目录空参数启动、原生实例导航、历史目录resume --last复用、父会话/历史保留、真实阻塞预检中A→B→A不启动。使用受控Codex执行器，0外部模型请求；不冒称真实Codex producer。最终工作树与新安装包配置和截图结果见[E4回执](./B19-E4-validation-2026-11-30.json)。首次功能探针12配置通过，但Chromium iPad暗色图捕到透明入场过程；新包首次WebKit菜单顺序断言读到测量/切换中的菜单而失败，未计整套通过。改为等唯一展开菜单的真实label、原动画与opacity稳定后重跑，产品代码未改；保留原始日志/图。

新生产包独立临时prefix安装829文件逐字节等于tarball和当前组装源，CLI v1.2.0与私有core解析通过；未更新全局安装。Electron原生二进制缺失仍按E3列未验，Windows/活动GUI/真机/OS剪贴板/本轮普通PTY真实启动未验。版本1.2.0保持，仅patch changeset；未推送/发布/version、未重启用户实例或改全局Codex配置/旧归档。B19仍进行中，下一E5普通文件浏览器弹窗接线，root/forceNew/同cwd链受D2约束；B14范围提问仍待回复，B16依赖此选择。


## E5：普通文件浏览器弹窗的原工作区入口

重新读取4a5ea59b实际diff、冻结最终完整FileBrowserModal/CSS及本地完整组件、FileExplorer父调用、共享handler/helper、AppBase导航与后续6f/098；后续没有修改该弹窗链路。只迁原ModalTreeNode递归、GridCell、子目录container的onLaunchWorkspace接线和成功后launchAndClose；没有迁B16地址栏/排序/过滤/列表，也没有修改DOM/CSS。普通根container留D2不展示；target入口不接launch回调，旧Electron preload缺能力同E4隐藏。

复用E4 handler的isActive边界。本地弹窗关闭后仍挂载，单独alive布尔会在重开后复活旧请求；以open+精确viewScope生成启动owner并在effect cleanup退役，绑定树/网格/container的工厂回调。关闭后重开、A→B→A、卸载中预检、接受后迟到回调四项实际组件执行回归先红后绿。新增共8项，另验原生完整身份/instance冻结、Electron新标签不关闭原弹窗且不HTTP启动、服务端拒绝后保留弹窗且可重试、target/旧桥不可用。178/178定向；本轮完整release:check为2912/2912、0skip/build/540边界/605源码/630稳定tarball通过（12+7+28+852+1767+246）。

真实隔离生产HTTP→原Browse project files弹窗→树/网格/子目录空白菜单→原生SDK实例导航通过；新目录空参数、后两次历史resume --last与同实例复用、父会话保留、网页成功关闭。两浏览器desktop明色另实际阻塞resolve-path并关闭/重开原弹窗后释放，0launch POST；phone只核原入口门禁。Codex执行器受控，0外部模型请求，不冒称真实Codex producer；Electron新标签仅本轮回调合同，GUI仍缺二进制。配置/截图/生产包详见[E5回执](./B19-E5-validation-2026-11-30.json)。

两次探针失败单列保留：首次错误调用不存在的getSdkSession，改用既有instance anchor；第二次iPad误用桌面双击导致单击入口重复进入，改按原iPad单击/桌面双击。未修改产品交互。通过图仅计最终整套结果，已实际阅图核对目录/空白菜单原顺序、明暗样式。

新生产包独立临时prefix安装829文件与tarball/当前组装源字节一致，CLI v1.2.0和私有core解析通过。E1–E5普通其他目录子项已本地完成；B19整体仍不核销：当前根forceNew/同cwd并列SDK registry/writer/resume及冷挂载链受D2既有单cwd决定约束；Electron原生GUI、Windows/活动GUI/真机/OS剪贴板/本轮普通PTY真实启动与真实Codex producer未验。B14范围问题仍待回复，B16依赖此选择；压缩只完成原生预检，不算配置/执行/入口已实现。版本1.2.0保持，仅patch changeset；未推送/发布/version、未重启用户实例或改全局Codex配置/旧归档。
