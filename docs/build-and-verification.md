# ZanAgent 构建、发布打包与验证手册

> 返回总览：[README.md](../README.md)

## 构建与验证

### 开发版持续验收进度

**第32批进行中（2026-12-19，隔离开发版，未装回主目录）。** 32B 冻结包 EXE `A8F5263A`、资源 `634D21E0`，内嵌资源逐字节匹配 78/78。见 `batch32-offline-b-7a55f5c845/integrity.json`。

**32B 离线回归。** Node 15 组 633/633，零失败、零跳过。保留第31批全部 590 项，新增 43 项。随包 SDK 0.2.22 的独立编译器对照另计 9/9。冻结快照和 SDK 摘要前后一致，结果仅对应 32B。见 `batch32-node-a8529d6782dd/summary.json`。

**第32批任务重验 v3（独立源码对照）。** 在第31批冻结输入上仅更新三份原生源码和两份测试。积分上限改为 20 后，第31批有 7 例仍误报完成，本机 MVC 客户端实收 37。v3 均提示核对、未提交，另 5 例继续拦截，3 例改正条件后完成，含合法改名和换入口。独立诊断宿主重启读回状态一致，改正后客户端实收 20。

- **误拦与旧账本。** 中间版把另一入口共用的 `if (!ok)` 误判为旧条件，同一份 WAL 和候选文件在 v3 从 1/2 恢复到 2/2。回放第31批重排 WAL 可追查旧断言，新增无关需求不受阻，重新声明同编号任务不沿用旧绑定。另用去掉具名绑定和执行标记的合成旧 WAL，改正后可完成。未改变 WAL 格式，缺失的历史绑定无法补推。见 `batch32-points-026f963f*/v3/verified.json`。
- **离线 Worker 33/33。** 输入清单 `B4B5FCBA`，Worker `51B0BAF6`，随包 SDK 0.2.22。沿用第31批白名单，`solutionpoints` 5/5、`recovery` 276/276，`recheck`、`quality`、`process` 及 `mergeconflict` 通过。使用空包清单和本机回环，排除 `publish`、`probetools`。跟踪进程均退出，临时目录已清理。仅计 v3 独立输入，未验桌面或在线模型。见 `batch32-worker-33-9f4d235a*/summary.json`。

**32B 多标签 38/38，退出 0。** 设置 `ZAN_TABS_MANY_CAPACITY=1`，用 `tests/editor.project.ps1 -TabsMany -OfflineWebViewPolicy -Executable <32B 冻结 EXE>`。无头 Chrome 159 通过本机回环加载内嵌页面，使用合成工程、独立配置和只读空包清单。

- **同窗对照。** 120 页、1440 × 880、同一活动页，默认两行完整显示 20 个标题，展开四行显示 39 个，收起恢复 20 个。只计完整可见的文件名及其目录提示。窗口高度降至 760、640、560 像素时分别显示三、两、一行。560 像素高时，两种设置的编辑区均高 219.5 像素。
- **编辑与恢复。** 右键后台标签、键盘切换、长标题与同名目录、模拟 1.25 像素比、偏好写入失败和同源重载均通过。顶部与侧栏各连续点选同一脏页 10 次、切页 20 次，反向选区、续输和撤销正常。打开 257 页，重载自动恢复 256 页，再手动补至 257 页，三次均有 128 个模型，全关归零。退出后核对原件字节未变。
- **验证范围。** 交互在 Chrome 中完成，未测 WebView2 内的物理键鼠或换端口后的行数偏好。Chrome 和 WebView2 均核对到独立配置目录和 12 项离线参数。第 04 轮 8,711 次进程树端点采样仅见回环地址，采样不能排除间隙内的流量。65 个进程均退出，本轮夹具已清理。此前第 02 轮因过早核对配置目录而中止，清理被策略拒绝，保留一份合成夹具。第 03 轮 Chrome 拒绝调试管道，补齐隔离配置目录结构后复验。见 `batch32-tabs-b8364a5b56/` 下的 `04/summary.json`、`04/run.log`、`02/cleanup.json` 和 `share/` 中的菜单及展开前后截图。

**32B 隐藏 WebView2。** `tests/editor.project.ps1` 指定冻结 EXE 和 `-OfflineWebViewPolicy`，使用合成工程、独立配置和只读空包清单。四组脚本均退出 0。交互通过页面事件和编辑器命令完成，未验证实体键鼠、系统输入法或前台首键预登记。

- **标签与最近文件。** `-NativeTabs` 打开 24 个文件，展开更多标签行再收起，可见行数为 2 → 3 → 2，完整可见标题数为 15 → 22 → 16。操作后台标签未切换模型，反向选区、续输和撤销通过。`-NativeRecentTabs` 的 14 步覆盖正反切换、Esc、失焦和切根取消等。分别核对 24 份和 26 份原件未变。
- **双窗口编辑保护。** `-EditLease` 设置 `ZAN_EDIT_LEASE_INPUT=hidden`，分别以 `ZAN_EDIT_LEASE_RESTORE_BLOCK=short` 和 `long` 验证。两轮均重复点选同一脏页 10 次、连续输入 8 次，并识别同时间戳外改。短锁在回执前释放，自动还原。长锁持续到回执，`/check` 明示还原失败并保留草稿。重启窗口 B 后，窗口 A 仍在编辑时显式恢复被拒，撤销释放后按同一版本恢复，两份原件逐字节一致，待恢复记录清除。
- **长锁监控例外。** 外层监控首次通过 3/4。长锁中原窗口 B 未自然退出，夹具超时后强制结束该宿主（PID 56364，退出 1），再用同一隔离配置启动 PID 70476。保留 `04/summary.json` 的失败结果，另核对了上述进程、恢复版本和磁盘字节。四组作业共 144 个进程均退出，7 个 WebView2 浏览器主进程均核对到 12 项离线参数。6,027 次端点采样仅见回环，不能排除采样间隙内的流量。见 `batch32-native-7f3f65dea971/summary.json` 及各组 `run.log`。

**第32批构建前的单文件对照。** 无头 Chrome 159 使用第31批冻结网页，仅替换 `editor.js`，对照 `68E508EE` 与 `E3624F56`。代码和 Markdown 源码页各从顶部、侧栏连续点选同一未保存文件 10 次，四组 `wb_stat_file` / `wb_read_file` 请求合计从 `29/29` 降至 `0/0`。与干净页往返切换 20 次时，两版每组均为 `20/10`。选区、续输和撤销均正常。

首次回读暂时失败或遇到待恢复的保存记录后，两处入口再点均查状态、读正文各一次。关闭 Playwright 默认焦点模拟后，Chrome 产生可信的失焦和聚焦事件。后台等长、同修改时间的合成外改在返回时被识别，冲突提示出现，草稿保留。标签检查 84/84，焦点补测 11/11。原输入 31/33、删除边界 2/2，两项组合输入结束事件仍不可信。模拟宿主未验证系统输入法、原生锁或实际磁盘耗时。见 `batch32-chrome-activation-68E508EE-23b850e2/pair-44700fe3c3/review.json` 和 `batch32-chrome-activation-E3624F56-c3e6c0d7/comparison.json`。

**第31批（2026-12-19，主目录当前 Windows x64 开发版，未发布）。** 随包 SDK `0.2.22`，EXE `25B04AFB339E7752`，资源 `FF7F840E3393D82C`，内嵌 `web/editor.js` 为 `5BC0CF02`。以下摘要均为 SHA-256 前缀。

- **构建与完整性。** `scripts/build.sh` 和 `--version` 均退出 0。168 份构建输入与冻结快照一致，构建前后输入和 SDK 未变。EXE 内嵌资源包与 `bin/web_assets.bin` 逐字节一致，78/78 项匹配。见 `batch31-build-32dc16edb8bb/integrity.json`。
- **离线回归。** 冻结快照 Node 15 组 590/590，零跳过，另用随包编译器独立对照 9/9。保留 30C 的 560 项，新增编辑保护 5 项、泛型重载 25 项。包中心仅核对内嵌 JS 和 CSS 字节。此组未启动语言服务或验证在线包服务。见 `batch31-plan-2e9da2be09c7/node/summary.json`。
- **离线 Worker 33/33。** 用本批冻结快照独立编译 Worker `57E28642`，87 份编译输入逐项匹配。沿用 30C 白名单，首轮退出 0。组内 `recovery` 276/276、`solutionpoints` 4/4，新增重排并重启后拦截过期断言、修正后交付积分上限的检查。仅用本机回环和只读空包清单，未跑 `publish`、`probetools`。跟踪进程均退出，临时目录已清理。见 `batch31-worker-33-e3272161*/summary.json`。

**第31批桌面升级回退验收中止（2/6 次启动）。** `tests/editor.upgrade.ps1 -OldPreservesBom -NewPreservesBom -SessionHistory` 的隔离副本使用合成工程、独立配置和空包清单。30C 两次正常退出。夹具在启动前拒绝了许可缺失、组件损坏和新旧资源错配。30C 重开后识别了回放的 97 项待恢复记录，阻止重叠保存和聊天追加，文件原始字节（含 BOM 和 CRLF）、会话页、WAL 和 JSONL 均未变。

本轮 TCP 采样在 30C 的 `msedgewebview2.exe` 子进程（PID `67904`）中记录到非回环远端 `52.123.224.162:443`。采样未记录连接状态或载荷，无法判断连接是否建立或是否传输数据。为遵守仅限回环的验收条件，在首次启动第31批前停止脚本，本轮桌面测试未验证跨版还原、回退和历史续写。两版原件及随包 SDK 未变，隔离目录已清理。见 `batch31-upgrade-30c-07b7b63fbe8a/` 下的 `run.log`、`result.json`、`verification.json` 和 `cleanup.json`。

**30C ↔ 第31批原生数据兼容对照通过（无 WebView2）。** 用两版冻结源码分别编译独立宿主，仅用隔离合成工程。`run3` 和 `run5` 共 15 次进程启动、457 次原生调用。未启动产品 EXE，不计入上述桌面验收，也未测自动更新、断电或会话格式转换。

- **保存与恢复。** 4 组真实保存日志原样回放后均恢复成功，每组 97 项。另用文件占用阻止第 65 项替换和第 1 项回滚，两版各留下 1 份真实 `.pending`，均由另一版按版本恢复。原件逐字节一致，覆盖带 BOM 和无 BOM 的 UTF-8 文本、中文、emoji、CRLF 及空文件。仅增删 BOM 的 12 次过期保存均被拒绝。
- **会话与防覆盖。** 待恢复时拒绝 28 次保存或聊天追加。两版交替续写并重开，WAL、JSONL 与会话页一致，已清空或删除的历史未复活。占用 JSONL 导致清空、删除失败时，WAL 和历史均恢复原始字节。

首轮编译缺少生成文件 `WebAssets.zan`，补入对应版本的已核验副本。前两次夹具运行分别因报告参数重名、误设日志目录已存在而失败。`run4` 在反向恢复前读取 `request.json` 失败，原因未明，待恢复记录完整。相同程序和夹具换新目录重跑通过。见 `batch31-data-324ff4bbc1/verification.json`、`run3/result.json` 和 `run5/result.json`。

**第31批内嵌版标签与编辑状态 5/5，均退出 0。** 使用隔离工程和本机回环。WebView2 仅在隔离的包内入口副本加载测试脚本，未覆盖产品 JS 或 CSS。见 `batch31-tabs-0f3aeb4ec788/summary.json`，可分享截图在同目录 `share/`。

| 场景 | 实测结果 |
|---|---|
| `-TabsMany`，`ZAN_TABS_MANY_CAPACITY=1` | 无头 Chrome 159 通过 35/35，含容量扩展。120 页下从数量按钮或 `Ctrl+Alt+T` 转到侧栏，保留独立筛选和文件树滚动位置。直接输入后撤销，双草稿和反向选区仍在。打开 257 页，重载自动恢复 256 页并提示跳过 1 页，可搜索补回第 257 页。全部关闭后模型数为 0。 |
| `-NativeTabs` | 24 页通过换行导航、直接点击回焦、后台关闭、侧栏固定与取消关闭，24 份源码字节未变。 |
| `-NativeRecentTabs` | `Ctrl+Tab` 正反向切换、取消、撤销和切换工程后重建历史通过，两工程 26 份源码字节未变。 |
| 编辑保护状态 | 延迟登记与回执，核对待确认、撤销后释放、超时及迟到回执。切回时检出等长且时间戳相同的磁盘修改，保留冲突输入、选区和含 BOM 的原始摘要。 |
| 侧栏回焦 | 代码、Markdown 源码及分屏可继续输入并撤销，预览保持原视图。主动移到筛选框后未被抢回焦点，`Ctrl+Tab` 最近列表不显示该入口。 |

隐藏 WebView2 使用页面事件和 Monaco 输入命令，未测实体键鼠、系统前台焦点或全部输入法。上表的编辑保护状态使用单窗口和实际磁盘改写。

**第31批内嵌版双窗口 6/6。** 两个 WebView2 实例共用隔离工程，各用独立配置，模型仅走本机回环。六组均退出 0 并记录 JSON `pass`。13 次宿主启动均匹配冻结版本，跟踪进程、夹具和缓存文件无残留。见 `batch31-edit-lease-25B04AFB-e0f6210c1da44a3da4afad5d2f7f96d2/summary.json` 及各组 `stdout.log`。

- **`-EditLease` 默认、短锁、长锁。** 延迟 A 首次登记时，B 仍可抢先提交。登记后 A 无需重新聚焦即提示冲突，取消覆盖后输入和磁盘版本均保留。三组六次重叠 `/check` 均被拒，未观察到暂存。默认组另验兄弟文件可提交、部分撤销仍拦截、完整撤销后提交成功，恢复空检查点未复活草稿。
- **真实还原。** 短锁在收到还原临时文件创建通知时释放，30C 失败的场景本轮返回 `CHECK_DONE`。`Invoice.zan` 原件、暂存、自动还原摘要依次为 `5074121e`、`7ee8ab41`、`5074121e`。长锁持续至失败回执，保留 `probe` 记录。夹具强退 B 并重启一次，按原版本调用原生还原接口一次，两份原件逐字节一致，历史文件未变，记录已清除。进程内草稿和检查点不跨重启。未测物理 `Ctrl+Q`，通知时间不能证明内部等待时长。
- **`-EditLeaseWorker` 默认、`first`、`auto`。** 审查中登记阻止最终写入。补丁前或语法检查后登记，均未再启动验证或暂存。三组均保留源码，未创建测试文件或标记任务完成。这三项不计入完整 Worker 套件。

**第31批内嵌版语义 7/8 组退出 0。** Chrome 159 通过本机回环加载冻结宿主的内嵌页面。11 个子场景的宿主均正常退出，磁盘原件未变。见 `batch31-semantic-25B04AFB-118ebfb617e6/results.json`。

- **常规回归。** `mixed-overload`、`both`、`partial`、`library-scope` 合计 675/675，另验 `actions` 8/8。编译器对照 85/85，含 38 个预期拒绝。
- **泛型重载仍有 15 项失败。** `generic-overload` 401/416，退出 1。编译器另验 36/36。本地索引 88/88、Monaco 137/137、RPC 98/98，原始 LSP 78/93。SDK `0.2.22` 仍误选 3 项补全、6 项定义和 6 项引用，与此前独立 stdio 记录一致。
- **独立界面复验。** `generic-rename` 76/76，F2 应用后编译通过，`object` 重载未改，整组撤销恢复两份未保存输入。`generic-highlight` 11 阶段 44/44。待 SDK 修复后复验原始查询及 `generic-overload` 因前置失败未执行的 F2 应用和后置编译。

**30C 与第31批纯前端对照。** 无头 Chrome 159 按此顺序加载两版包内网页，模拟业务回执，使用同一批 1504 份合成文件（1500 篇 Markdown、3 份代码、1 份工程清单）。各预热 2 轮、测量 10 轮，各完成 40 次侧栏切换、20 次后台关闭和 150 篇文档的打开、预览焦点核对及关闭。150 个 Markdown 模型均销毁，对应 Worker 均终止。每轮结束各留 1 个标签和 1 个模型。

| 同负载采样 | 30C | 第31批 |
|---|---:|---:|
| 每轮操作耗时中位数（`workMs`，毫秒） | 1851.25 | 1315.70 |
| 渲染进程私有内存合计（预热末 / 测量末 / 空闲 30 秒，MiB） | 310.05 / 360.60 / 238.07 | 284.60 / 379.85 / 245.36 |

30C 从第 3 轮起变慢，未控制外部负载，不能据此归因提速或判断内存泄漏。未启动原生宿主，未测真实磁盘、LSP 或输入法。系统采样未见远端端点，Chrome 日志仍记录 47 / 44 次 IPv6 可达性探测，均返回地址不可达。仅计最终有效组，见 `batch31-chrome-479fc77e48/` 下的 `说明.md` 和 `pair-6e200f735b/comparison.json`。

**后续源码验证，未入第31批开发包。** 主包 `25B04AFB` 仍内嵌 `editor.js` `5BC0CF02`。修订源码 `979188C4` 仅对干净、可写的主编辑区预登记，普通 `Backspace` 和 `Delete` 在 `keydown` 时处理。未产生编辑时，取消、失焦或空闲超时会释放预登记。脏稿回读超时或失败后保留待查，重新聚焦或任务结束时定向补查，激活标签时仅补查该页。Node 保存状态 68/68、相邻回归 31/31，单列于包内 590 项之外。见 `edit-delete-node-0c80b73ae622/` 下的 `green.log` 和 `adjacent.log`。

无头 Chrome 159 模拟宿主回执，同一组 33 项主包页面通过 17 项，修订源码通过 **31/33，退出 1**。两版 CDP 组合输入取消、提交均收到 `isTrusted=false` 的 `compositionend`，虽取消还原和提交后撤销正确，可信结束事件两项仍计失败。另测文件头退格、文件尾删除 **2/2**，均未登记，正文、模型版本和焦点未变。实测首次输入和删除时先发登记请求，模型变化后才收到回执。首次登记成功前另一窗口仍可能抢先提交，本组未测真实 WebView2、系统输入法或双窗口抢写。见 `batch31-chrome-input-979188C4-d3193751/pair-d8e9997e7f/review.json`。

**第31批后续隔离候选，未替换主包。** 首轮 `979188C4` 的 Node 原例通过 589/590。首次回读受阻且文件修改时间未变时，显式检查仍等到 200 毫秒后重试才发现外改。修复后显式检查立即核对磁盘，保留最新输入和原始字节摘要。原失败用例按原断言通过。

第二轮从第31批冻结快照仅合入编辑预登记和回读修订。隔离版 `editor.js` `68E508EE` 与当时源码 `48429F85` 仅差包中心新增的 `projectDiagnostics`、`outputDiagnostics` 和 `recheckPackages` 三处共四行，候选未包含这些新增代码。Node 原例 590/590、新增 18/18，随包编译器 9/9，内嵌资源逐字节匹配 78/78。真实 WebView2 待验。见 `batch31-candidate2-3b67f83fd1/` 下的 `summary.json` 和 `diagnostic/comparison.json`。

隔离候选 `68E508EE` 在无头 Chrome 159 复测 **31/33，退出 1**，仍有两项组合输入结束事件不可信。文件头退格、文件尾删除 **2/2**，均未误登记。按 `wb_stat_file` / `wb_read_file` 请求次数计，首键为 `0/1`，脏稿续输 10 键为 `0/0`，连续点选同一脏标签 10 次为 `10/10`，脏页与干净页快速切换 20 次为 `20/10`，正文读取均来自脏页。仅用合成文件和模拟宿主，未测真实磁盘开销、跨窗口锁或系统输入法。见 `batch31-chrome-input-68E508EE-3855b860/pair-440473f39d/review.json`。

**第31批构建前对照（2026-12-19）。** 桌面对照使用第30批 C 冻结宿主 `F43F876E`、资源 `641820F0`。网页源码、独立 Worker 和原生测试宿主的结果按各轮实际输入记录。

- **30C 双窗口与持锁还原。** `-EditLease` 三轮退出 0/1/0，六次应拒绝的 `/check` 均未观察到暂存。第二轮在撤销后获准验证，`Invoice.zan` 未还原，原因未定。Worker 默认、first、auto 均过。另在暂存后持锁，长锁按预期留下 `probe` 记录，短锁在收到还原临时文件创建通知时释放，仍未自动还原，退出 1。两组各重启 B 一次，经原生接口显式还原，两份原件逐字节一致，历史未变。首轮长锁采证缺退出码，不计通过。见 `batch31-edit-lease-F43F876E-*/summary.json`、`batch31-probe-restore-F43F876E-*/review.json`。
- **原生保存与恢复专项。** Windows 独立测试宿主运行 `node tests/agent.recovery-path.cjs --blocked-commit`。旧实现 `40092EA4` 在 6 例状态不确定时丢弃保存记录，中间版仍复现短锁还原失败。修订版 `EditorSaveBatch.zan`（`5C4A17FB`）最终 22/22。11 例覆盖 Agent 提交和编辑器批量保存。每例 180 份文件，在第 91 份写入受阻后核对回滚、原件字节和重试，其中 8 例保留记录并按版本恢复。另 11 例验证临时还原，约 5 毫秒短锁 3 次及共享打开 1 次自动还原，持续占用、外改、同内容替换、删除、暂存文件或记录变化时保留记录并提示 `Ctrl+Q`。早期夹具与最终负载有差异，未测桌面按键、性能或其他平台。见 `batch31-blocked-commit-*/review.json` 的 `final2-fixed`。
- **泛型重载。** 30C 常规语义 675/675，编译器对照 85/85。新增 `generic-overload` 用同一宿主和 Chrome 159 比较 `List<Screen.Item>`、`List<Catalog.Item>` 和 `object`。按 30C 内嵌版、首轮网页源码（`editor.js` 为 `FAD8F1AA`）、修订源码（`2F0573B5`）的顺序，总分为 321/416、395/416、401/416。本地索引分别为 54/88、88/88、88/88，Monaco 分别为 91/137、131/137、137/137。三轮编译器对照各 36/36（含 15 个预期拒绝），RPC 均为 98/98，原始 LSP 均为 78/93。**三轮均退出 1**，保留全部失败，未进入 F2 实际应用。见 `batch31-semantic-*/results31.json`、`batch31-highlight-*/summary-all.json`。
  - **独立验证界面。** 修订源码 `generic-rename` 76/76。F2 只改 `Router.zan` 的目标声明和 `Page.zan` 的对应调用，`object` 重载及其调用未变。应用后的缓冲副本编译通过，一次撤销恢复两份原有未保存输入。`generic-highlight` 11 阶段 44/44，方向键触发 Monaco 实际高亮，两个调用同属 `object` 时同时标出，分属两个列表重载时各自独立。未发高亮 RPC。三组源码测试均未保存文件，磁盘原件一致。
  - **随包语言服务仍有误选。** SDK `0.2.22` 的 `zan-lsp.exe`（SHA-256 前缀 `62B933DC0C1E441C`）经 `generic-stdio` 直接查询，正常组 8/8，`foreign`、`two-lists`、`foreign-short` 各 3/8，合计 17/32，退出 1。绕过宿主和浏览器仍复现同样的 3 项补全、6 项定义和 6 项引用错误。界面通过仅覆盖本地能确认归属的用例。见 `batch31-stdio-*/compare.json` 和该轮 `generic-stdio/report.json`。
- **需求重验。** 30C 独立 Worker 在积分上限改为 20、先保存新需求标记再重排任务后，旧断言仍使任务完成，实际接口返回 37。修订源码的真实 Worker `solutionpoints` 四阶段通过。重排并重启后拦下旧断言，修正实现和断言后本机 HTTP 接口返回 20。`recheck` 通过。另用旧 WAL（`B3E92DC9`）回放，已排队任务不带验收凭据，能识别未随需求更新的具名断言。修正条件或仅新增无关需求可通过，重新声明同一任务 ID 不继承旧断言。首轮冷编译在进入重验前超时，保留该记录。见 `batch31-points-*/verified.json`、`02-prior.log`、`03-prior.log`、`green.log`、`03-history.log`。
- **首次编辑。** WebView2 夹具延迟登记请求与回执。30C 未显示保护待确认状态，在编辑器收到回执前撤销，切回时只查文件属性，漏读等长同时间戳的外部修改。同宿主换 `editor.js` 源码 `FAD8F1AA` 后提示、回读及超时后迟到回执保护通过。该组未测两窗口抢写。见 `batch31-edit-status-*/` 下两轮 `page.json`、`result.json`。
- **在侧栏显示。** 30C 内嵌版缺少入口。Chrome 159 `-TabsMany -UseWebSource` 在初版 `A87B75C5` 已通过，但隐藏 WebView2 仍有 5 项回焦失败，包括焦点落到页面空白处、从筛选框抢走焦点。合并版 `editor.js`（`5BC0CF02`）在 Chrome 通过 34/34，核对 120 页、独立筛选、文件树滚动恢复、继续输入和撤销。隐藏 WebView2 复验代码、Markdown 源码、分栏和预览回焦通过，`Ctrl+Tab` 未显示该入口。原件不变。原生夹具使用页面事件和 Monaco 输入命令，未测物理按键或系统前台焦点。见 `batch31-tabs-sidebar-*/source-1e6e9d0a/`、`batch31-focus-*/verification.json`。

**单独复验第31批语义。** 在 Windows 工程根目录用 PowerShell 7.4+，配置 `NODE_PATH` 使 Node 可加载 `playwright-core`，保留 `bin/sdk`。首条仅启动随包语言服务。后三条还需设置 `CHROME_PATH`，将 `$exe31` 指向配有同版资源包和加载器的第31批冻结 EXE。各条独立执行，首两条在上述版本均退出 1。仅复现构建前源码对照时，才改用 30C 宿主并加 `-UseWebSource` 加载对应版本的 `web/`。

```powershell
pwsh -NoProfile -File tests/editor.semantic-parity.ps1 -Scenario generic-stdio
pwsh -NoProfile -File tests/editor.semantic-parity.ps1 -Scenario generic-overload -Executable $exe31
pwsh -NoProfile -File tests/editor.semantic-parity.ps1 -Scenario generic-rename -Executable $exe31
pwsh -NoProfile -File tests/editor.semantic-parity.ps1 -Scenario generic-highlight -Executable $exe31
```

**第30批 C（2026-12-19，Windows x64 历史开发版，未发布）。** 随包 SDK `0.2.22`，EXE `F43F876EDE6FF4DD`，资源 `641820F09EBF8F96`，`web/editor.js` 为 `89C9316D`。以下结果对应构建 `431265f14521`。

- **构建保护。** 首次在主目录运行 `scripts/build.sh` 时，编译期间 `web/editor.js` 从 `1ABFA360` 变为 `89C9316D`。构建 `19ca61063f67` 在替换前报 `Build inputs changed during compilation`，退出 1，第29批七项产物的 SHA-256 均未变。按新输入重建退出 0，`--version` 通过，内嵌资源与文件逐项匹配 78/78，含新增包中心 JS 和 CSS。见 `batch30c-build-431265f14521/` 下 `first-failure-protection.json`、`integrity.json`。
- **离线回归。** 冻结快照 Node 14 组 560/560，零跳过，另用随包编译器独立对照 9/9。模型组 13/13，B 版失败的 LSP 跨文件批量编辑用例已通过，已打开但模型已释放的目标能按需重建，操作列表存续期间保留目标和版本。保存状态组 45/45，新增用例让同源存储锁阻塞超过切根等待的 1,500 毫秒，`1ABFA360` 失败、`89C9316D` 通过。无更新冲突时切回可恢复主动打开的 `Restore.md`，旧写入不会在解锁后补发。两例用 Node 模拟语言服务回执或锁时序，未据此认定下述 B 版桌面超时的原因。见 `batch30c-node-8271bfb480f2/verified.json`、`batch30b-lock-1ABFA360-3ada441cdf53/verified.json`。
- **标签与模型。** 使用冻结五件套、隔离工程和空包清单，仅用本机回环。无头 Chrome 159 加载宿主内嵌页面，`-TabsMany` 普通组 33/33，`ZAN_TABS_MANY_CAPACITY=1` 扩展组 34/34（含普通组），均无页面错误。打开 257 页、同源重载按子项目自动读取上限恢复 256 页、手动补至 257 页时均有 128 个模型，全关归零。重载前核对三页模型重建后的选区方向、焦点、前进后退和编辑页的重做、撤销，257 份原件未变。128 是驻留模型软上限，为保留编辑历史等可超过此数。跨端口记录另限每工程最多 256 页、128 KiB，不限制手动开页。
- **重启与双页。** `node tests/editor.tabs-many.cjs --restart <C版EXE>` 在包内入口注入页面脚本，使用工程外的同一隔离用户配置启动 WebView2 宿主三次（`57461` → `57461` → `57462`），121 页顺序、正文、3 个固定页及活动页 `Page048.zan` 均一致。另在同一宿主的两个同源 Chrome 页面核对包中心 JS、CSS 响应与包内字节一致。第一页固定 `Winner.zan` 后，第二页打开 `Stale.zan` 收到停写提示，10.67 秒内未发出标签保存请求。两页各自保留活动页，共享本地记录与磁盘记录保留第一页的选择。未触发原生拒写，未测满额换端口、物理键鼠或外部包服务。四组均退出 0，夹具清理完毕，见 `batch30-tabs-C-d18f406a*/` 下 `ordinary`、`capacity`、`restart`、`pair-local`。
- **离线 Worker 33/33。** 以 C 版构建快照和配套资源索引独立编译 `CAB8E04D`，87 份编译输入逐项匹配。`recovery` 276/276、`solutionpoints` 3/3，子项和顺序与前两轮一致。使用只读空包清单和本机回环，未跑 `publish`、`probetools`。跟踪进程均退出，临时目录已清理，主包和 SDK 哈希未变。见 `batch30c-worker-33-88b3376f*/summary.json`。
- **桌面五组均退出 0。** `batch30c-desktop-89C9316D-73bc65d48055` 内各组 `result.json`、`stdout.log` 对应冻结的 C 版。WebView2 通过页面脚本验证 `-NativeTabs` 1/1、`-NativeRecentTabs` 1/1（焦点、最近切换与取消），`-Recovery` 3/3（含双文件冲突撤销重做），`-SaveBatch` 12/12（含中断还原和丢回执，探针及提交分类提示使用模拟记录）。无头 Chrome 的 `-Solution` 31/31，含跨工程调试、脏稿、保存和切回 Markdown 预览。未测物理键鼠。
- **切换工程时的同源存储锁。** 同目录 `locks`、`locks-02` 均在建立基线时失败，未进入持锁阶段。首轮未记录回执详情，第二轮以空 `expectedVersion` 保存两页，原生返回 `changed:true`。从 `locks-03` 起先等自动打开的 `package.json` 保存成功，再带版本建立基线。浏览器 Web Locks 阻塞写入时，`locks-03` 和使用工程外用户配置的 `locks-05-external` 分别在 1,506.42 和 1,508.86 毫秒后发出切换请求，均通过。解锁后旧写入未补发，同窗口切回恢复 `Restore.md`，滚动位置在保存新选择后仍为 480，6 份原件哈希不变。`locks-04-external` 采证程序因缺少 `WEBVIEW2_USER_DATA_FOLDER` 异常退出，未记录测试退出码，不计通过。见各轮 `web-locks.json` 和 `observer-error.json`。专项不另计 `-Solution`，也未确定 B 版超时原因。
- **原生窗口首次快速选页。** 使用工程外的独立用户配置，每次仅启动一个 WebView2，通过页面脚本操作，未另开浏览器。首次收到标签记录的磁盘变更通知前已依次选中 `page.ts` 和 `Restore.md`。从前端切到后端再切回，三页正文和活动预览均恢复，滚动位置为 480。换端口重启后仍恢复三页正文和活动预览，滚动位置为 0。6 份原件哈希不变。见 `batch30c-native-frontend-7f2573113ac34ea7a88b152ca3f8ce60/run1/result.jsonl`。
- **`-EditLease` 首轮失败，原样复跑通过。** `142423` 双窗口重叠 `/check` 的 `registered group` 检查记录 `events:['journal']`、`untouched:false`，断言失败，退出 1。两份文件前后摘要一致，`seen` 和 `remaining` 为空，`staged:false`。`142759` 原样复跑时该检查事件为空，`untouched:true`，整组退出 0。`lease-watch` 两轮仅增加观测，保留原判定和断言，均通过。仅第二轮允许暂存的无关文件对照中，`fs.watch` 返回了文件名为 `null` 的匿名事件，同时观察到 `.part`、`.pending` 路径。原夹具对匿名事件和保存目录事件使用同一标记 `journal`。首轮未记录文件名，无法判定是否发生过暂存，也不能认定误报。见 `review.json`、`lease-watch/watch.diff` 及两轮 `stdout.log`。

**第30批隔离开发版 B（2026-12-19，未发布）。** EXE `7C593A28070207BD`，资源 `F2018C80CA1D9FC8`，内嵌 76/76 项匹配。随包 SDK `0.2.22`，相对 A 仅更新 `EditorSaveBatch.zan`、`WorkspaceTabs.zan` 和 `editor.js`（`8B28AE3D`）。未覆盖主 `bin`，不含并行包中心修改或后续 `1ABFA360`。见 `batch30b-build-332ee9860702/integrity.json`。

- **`-Solution` 首轮超时，原因未定。** 无头 Chrome 加载 B 版内嵌页面，首轮通过 8 项后，切回 `frontend` 等待 Markdown 预览结束忙碌状态超时。前三次预览均收到回执，未记录第四次请求，缺少当时的活动页与文件读回证据。同版隔离夹具增加观测，保留原断言及 15 秒时限，两轮各 31/31，均恢复 `Restore.md` 并收到第四次预览回执。另做子项目、总目录各 10 次切根往返，活动页、预览及滚动位置均恢复。总目录的配置路径位于工程内，原生拒读标签设置，走同源本地记录。这 20 次专项不计作整组通过。见 `batch30b-solution-diag-7C593A28-12e4d5d09918/comparison.json`。
- **标签与重启。** 无头 Chrome 159 的 `-TabsMany` 普通组 33/33，另设 `ZAN_TABS_MANY_CAPACITY=1` 的扩展组 34/34（含普通组），均无页面错误。打开 257 页、同源重载恢复 256 页、手动补至 257 页时各有 128 个模型，全关归零。重载前核对后台页重建后的正反向选区、焦点及已编辑页的重做，257 份原件未变。原生 WebView2 另用 `--restart` 注入页面脚本，同端口和换端口重启均恢复 121 页、3 个固定页和活动页 `Page048.zan`，未测满额换端口或物理键鼠。见 `batch30-tabs-B-eda33023*/` 下 `ordinary`、`capacity` 和 `restart`。
- **同源双页。** 同一宿主的两个 Chrome 页面中，第一页打开并固定 `Winner.zan`，第二页打开 `Stale.zan`。首轮等待第二页保存回执超时。改为观察请求和提示后，第二页显示停写警告并保留自己的活动页，10 秒内未发出保存请求，两页共享的本地记录和磁盘记录均保留第一页的选择。见同目录 `pair/result.jsonl`、`pair-local/result.jsonl`。
- **原生回执版本保护。** 独立宿主直接调用 `wb_workspace_tabs`，新旧对照 44/44。B 版读取及保存成功均返回 `version`，页面下次保存携带 `expectedVersion`。不同内容的过期写入返回 `changed:true`，内容相同则无需重写。另测首次创建、跨进程、旧协议和旧宿主读回。此处直接验证原生拒写，与上面的页面提前停写分开计。见 `batch30-tabs-cas-8338c8fd8e2a/results.json`。
- **离线回归。** B 快照 Node 14 组 558/559，含原 12 组 502/502、保存状态 44/44、模型 12/13。失败项为 LSP 跨文件批量编辑时，已打开但模型已释放的目标未按需重建。独立编译器 9/9。见 `batch30b-node-8B28AE3D-a9f62d0ee049/verified.json`。另以 A 快照仅替换 `EditorSaveBatch.zan` 为 `40092EA4` 跑 Worker 33/33（恢复 276/276），未含 B 的标签改动，见 `batch30-worker-B-40092EA4-7670b3f3*/summary.json`。

**第30批隔离开发版 A（2026-12-19，未发布）。** EXE `555DBB287C36816C`，资源 `013207F02C22F5A4`，内嵌 76/76 项匹配。随包 SDK `0.2.22` 和主工作区 `bin` 产物未变，包中心沿用第29批。以下桌面结果仅对应 A 版，不覆盖后续 `editor.js` 改动。见 `batch30-build-d420e5bb9244/integrity.json`。

- **原生 WebView2 重启通过。** `node tests/editor.tabs-many.cjs --restart <A版EXE>` 在同一隔离用户目录启动三次。首次写入后，同端口 `49569` 重启和换到 `49570` 重启均恢复 121 页、顺序、3 个固定页和活动页 `Page048.zan`。121 份原件未变，三次自然退出。使用页面脚本，未测物理键鼠。见 `batch30-tabs-A-555DBB28-454f5ede*/restart.jsonl`。
- **无头 Chrome 159 普通组 33/33，容量组未通过。** `-TabsMany` 普通组无页面错误。另设 `ZAN_TABS_MANY_CAPACITY=1`，打开 257 个子项目文件，同源重载恢复 256 页（含末尾活动页），手动补开至 257 页。打开和重载时 Monaco 各报一次已有 200 个监听器，整组退出 1，尚未证实泄漏。这轮未测跨端口满额重启。见同目录 `ordinary/result.json`、`capacity/result.json` 和 `capacity/stderr.log`。
- **独立原生接口 97/97。** 以与 A 版相同的 `WorkspaceTabs` 和路由源码独立编译，三个进程直接调用 `wb_workspace_tabs`，覆盖跨进程占用、过期写入拒绝、异常路径与多余字段拒绝、写入失败保留旧记录、256 页重读和 20 个工程淘汰上限。见 `batch30-workspace-tabs-0b47c9dc*/run4/result.json`。
- **A 版同源双页失败。** 首轮 Chrome 夹具遇文件占用，未完成。第二轮确认过期页面打开 `Stale.zan` 后无提示地覆盖了另一页固定 `Winner.zan` 的本地和原生记录，4 份工程文件未变。见 `batch30-tabs-two-pages-76722391*/A2/result.jsonl`。

**第29批 `F94B4623` 补测及独立对照。**

- **第29批源码离线 Worker。** 排除工作区 5 份改动和 2 份新增文件，按第29批构建清单核对快照和随包 SDK `0.2.22`。独立编译的 Worker `9253C880` 首轮 33/33，含 `quality`、`process`、`mergeconflict`，组内 `recovery` 276/276、`solutionpoints` 3/3。仅用回环和空包清单，未跑 `publish`、`probetools`。见 `batch30-worker-33-F94B4623-e969bf12*/summary.json`。
- **独立原生提交回滚。** `node tests/agent.recovery-path.cjs --blocked-commit` 单阻挡、双阻挡各两轮。第 91 份替换受阻时，单阻挡自动还原前 90 份。再阻挡第 1 份回滚时，自动还原 89 份，保留 `commit` 记录。仍被占用或版本过期时拒绝恢复，解锁后用正确版本还原余下 1 份。四轮均核对 180 份原始字节并重试提交成功。使用独立宿主 `F702E25F`，未操作桌面。见 `batch30-blocked-commit-47061caf10cd/results.json`。
- **两文件冲突恢复。** 第29批 WebView2 页面脚本扩测 `-Recovery`，磁盘文件仅变更了 BOM。恢复该文件的草稿并撤销、重做后，“全部保存”和“保存并关闭”均拒绝整组写入。另一文件撤销回磁盘原文后仍误标“未能确认保存结果”，磁盘字节未变。相同宿主与夹具加 `-UseWebSource`，仅替换 `editor.js`、`zan-tabs.js`，三阶段通过，含撤销重做、取消与确认覆盖、整组保存关闭及重启核对。见 `batch30-recovery-F94B4623-4f530e5b*/01/failure.txt`、`02-source/run.json` 和 `stdout.log`。
- **第29批跨端口重启失败。** `node tests/editor.tabs-many.cjs --restart` 用同一隔离 WebView2 用户目录三次启动桌面宿主。原端口重启恢复 121 页、固定 3 页，活动页为 `Page048.zan`。换端口后只剩 `src/App.zan`，无固定页。三次均正常退出，121 份原件未变，使用页面脚本，未测物理键鼠。另在无头 Chrome 159 扩测 `-TabsMany` 时，Monaco 两次报告已有 200 个监听器，整组失败，尚不能据此认定泄漏。见 `batch30-tabs-red-F94B4623-1087e9b6*/restart1.jsonl`、`many1/stderr.log`。

**第二十九批内嵌开发版（2026-12-19，未发布）。** EXE `F94B46236F79180F`，资源 `46A340A512B200AD`，内嵌 76/76 项匹配。离线 Node 12 组 502/502，零跳过，另有独立编译器对照 9/9。见 `batch29-build-a77e2b0a5c7d/integrity.json`、`batch29-node-F94B4623-8be349d1*/verified.json`。

- **内嵌版五组均退出 0。** `-TabsMany` 30、`-NativeTabs` 1、`-NativeRecentTabs` 1、`-Recovery` 3、`-Solution` 31。无头 Chrome 159 中，切回总目录和同源重载后均恢复 121 页、固定 3 页，选中 `next/src/App.zan`，父子工程的同名文件与符号索引保持隔离。退出后核实 120+8 份原件及子项目清单、源码字节未变。两组原生标签测试使用 WebView2 页面事件，未测物理键鼠或换端口后的完整应用重启。见 `batch29-desktop-b9dfcce8*/green1/summary.json` 及 `01-TabsMany` 下的 `tabs-many.json`。
- **旧版复现。** 第28批 `C208AAF3` 的 `-TabsMany` 前两轮因输入分组不明确，撤销后仍有修改。第三轮改为两笔输入，逐笔核验撤销和未保存标记。切入 `next` 再返回总目录后，原先固定且活动的 `next/src/App.zan` 标签丢失，磁盘原件未变。未执行后续同源重载。见 `batch29-desktop-b9dfcce8*/red3/01-TabsMany/`。
- **独立原生受限读取。** `node tests/agent.recovery-path.cjs --restore-child` 用路由 `6CE4604E` 和冻结的旧版资源索引编译无头夹具，34/34 通过，含恢复 6、普通读取 4、永久排除 21、缺失 2、工程切换 1。核对了同名文件、空文件、中文路径及含 BOM 的字节边界。夹具已清理，首次进程匹配 1 条未归因，两次复查均为零。见 `batch29-restore-child-6d84a387ac40/verified.json`、`cleanup-recheck.json`。

**第二十八批 C 版（2026-12-19，内嵌开发版，未发布）。** EXE `C208AAF3D4FB622A`，资源 `83BEA71B87C23ACF`，内嵌 76/76 项匹配。离线 Node 12 组 502/502，零跳过，独立编译器对照 9/9。见 `batch28c-build-41dcf7503a0f/integrity.json`、`batch28c-node-C208AAF3-91ca7874*/verified.json`。

- **C 版七组均退出 0。** `-NativeTabs` 1、`-TabsMany` 29、`-Recovery` 3、`-NativeRecentTabs` 1、`-SaveBatch` 12、`-EditLease` 1（JSON `pass`）、`-Workflow` 29。16 个宿主及网页均匹配。隐藏 WebView2 验证固定后焦点回位，无头 Chrome 159 验证同名目录、右键及中键关闭，128 份原件未变。强杀重启覆盖仅变 BOM、单文件冲突撤销重做、改回磁盘正文保存后再编辑并连续撤销、确认覆盖后继续编辑。未测物理键鼠或多文件冲突重做。见 `batch28c-desktop-eeae65eb*/run-20261219-122709-161414/summary.json` 及各组 `stdout.log`。
- **C 版 Markdown 预览同负载长测。** `Original`、`KeepSize` 按相同顺序各完成 200 轮、3,000 次预览，焦点和磁盘核对通过，窗口探测均零超时。保持隐藏编辑器尺寸的 CSS 仅注入 `KeepSize` 夹具，产品未采用。Monaco 缩至 5 像素的次数分别为 3,000、0。按稳态末五轮与首五轮中位数之差，WebView2 进程树私有内存分别增长 359.4、439.7 MiB，增长原因仍未查明。两组均受外部并行编译干扰，负载不同，无法将耗时或内存差异归因于布局，也未证实性能改善或泄漏。见 `batch28c-soak-layout-C208AAF3-07526377*/comparison.json`。
- **首版 Worker 单列。** `D479CB32` 快照 `02` 通过 32/33，`recovery` 格式化提交时移动临时文件失败，未到中断检查点即退出 1，原因未明。同快照 `03` 于 12:35:16 退出 0，33/33 通过。见 `batch28-worker-33-ae6404a4*/02`、`03` 各自的 `summary.json` 及 `02/stderr.log`。
- **独立提交回滚。** `node tests/agent.recovery-path.cjs --blocked-commit` 两轮均在第 91 个文件替换时受阻。已替换的 90 份回滚，180 份原件逐字节一致，草稿和检查点保留。解除阻挡后在同一进程重试相同请求，180 份全部提交。该对照不能解释 Worker `02` 的失败原因。见 `batch28-commit-blocked-c085da047e72/stdout.jsonl`。
- **修订前对照。** 第27批 `1F805E35` 的 `-TabsMany` 失败 7 项，重做冲突草稿后“全部保存”曾无提示覆盖。第28批首版两次 `sidebar-pin-return` 焦点与 Tab 停靠点不一致。第27批宿主配 `-UseWebSource`（`editor.js` `D688D86B`）改回磁盘正文保存、再编辑并撤销两次后未能拒写。B 版 `9FE7ABD4`（内嵌 `editor.js` `6FE672BD`）同一 `-Recovery` 通过 3/3。见 `batch28-tabs-red-1F805E35-ffa23305*`、`batch27-recovery-redo-1F805E35-b3ddd5c4*`、`batch28-native-*-D479CB32-*`、`batch28-source-D688D86B-04e3feac*`、`batch28b-recovery-9FE7ABD4-b3c6f0e1*`。

**第二十七批内嵌开发版（2026-12-19）。** 桌面七组和离线 Worker 33 组均通过，未正式发布。随包 SDK `0.2.22`，EXE `1F805E35385C13FC`，资源 `8714FA45364BD595`。较第26批改动 `EditorSaveBatch.zan` 和 `WorkbenchRouter.zan`，七项产物仅 EXE 变化，内嵌 76/76 项匹配。Node 12 组 502/502，零跳过，独立编译器对照 9/9。见 `batch27-build-275048eb*/integrity.json`、`batch27-node-1F805E35-2ee34d24*/verified.json`。

- **独立单文件保存。** Playwright 在无头 Chrome 159 操作宿主的本机回环页面，未测 WebView2 或系统按键。5 次 `Ctrl+S` 各发出一次 `wb_lsp_save`。完整路径长 222、223、259 和文件名长 218（完整路径长 257）的样本保存成功，核对原始字节、BOM、CRLF、切换及重开。文件名长 219（完整路径长 258）时明确拒写，取消关闭后输入和未保存标记仍在。路径长 260 时打开失败，未触发保存，旁边标签的输入不变。另对已有和缺失目标直接请求保存，均提示路径过长，未误报删除或新建父目录。宿主自然退出，跟踪进程无残留，新夹具 `pxnEgAN` 已清理。见 `batch27-single-save-path-1F805E35-95994093*/result.json`、`stdout.jsonl`。
- **独立原生对照。** 同一组 21 项中，第26批源码的 `wb_lsp_save`、`wb_write_file` 各通过 7 项，第27批最终源码各通过 21 项。中间版两入口均未通过长度 259 的新建样本，最终版补测多级目录及长度 255、256，另核对仅变 BOM、只读、无效编码和旧客户端。独立夹具及构建目录已清理。见 `batch27-single-save-df1f162a*/summary.jsonl`、`paired-mxtvcqqt.jsonl`、`cleanup.json`。
- **独立长路径恢复。** `node tests/agent.recovery-path.cjs` 18/18，退出 0。`.pending` 路径长 259 时保存、暂存及还原通过，260、282 时拒写。目标路径长 259 时能还原暂存删除的文件，260 时整组写入前拒绝。本轮仅用第27批源码编译的独立宿主，历史记录由当前夹具构造，未配对旧宿主。见 `batch27-recovery-path-bec76f39*/summary.json`、`stdout.jsonl`。
- **离线 Worker。** 用本批冻结源码和随包 SDK 单独编译无界面宿主 `3B31A67F`，显式指定的 33/33 组通过，退出 0，标准错误为空。组内 `recovery` 276/276、`solutionpoints` 3/3，逐项名称和顺序与第26批一致。使用隔离短目录和本机回环，未调用外部模型，未跑 `publish` 或 `probetools`。临时目录和缓存已清理，无跟踪进程残留。见 `batch27-worker-33-1F805E35-b2c92f8d*/summary.json`、`subchecks.json` 和 `stdout.log`。
- **桌面前六组。** 隐藏 WebView2 用页面事件验证 `-NativeTabs`、`-NativeRecentTabs`，各 1/1。无头 Chrome 159 `-TabsMany` 21/21，128 份源码字节不变。前六组的 30 张截图均来自该组，含窄窗、同名筛选和返回文件树定位。双窗口 `-EditLease` 通过（JSON `event:pass`），首次登记前提交仍可先落盘，登记后拦截重叠提交和验证，完整撤销后同版本可重试。
- **其中两组批量保存。** `-SaveBatch` 12/12（含两条模拟暂存和提交提示），`-SaveBatchLongPath` 9/9。后者 `.pending` 路径实长 222，旧临时路径推算长 260，页面合成 `Ctrl+Shift+S` 触发一次关联保存，两份文件字节匹配。两组另直接调用 `wb_lsp_save_batch`，180 份新增在强制中断时分别已创建 8 份和 1 份，重启整组还原通过。六组均退出 0，15 个宿主及网页资源匹配，夹具和临时缓存已清理，无跟踪进程残留。见 `batch27-desktop-1F805E35-7e3ec927*/summary.json`、`screenshots.json` 和各组 `stdout.log`。
- **第七组 `-Workflow`。** 29/29，退出 0。覆盖保存顺序、编译期间继续编辑、断点重启、文件移动后 F12 和批量关闭冲突。移动后旧 LSP 响应实际注入 0 条。仅发布并运行本地隔离示例，输出 `36`，未发布 ZanAgent。留存 15 张截图，夹具和临时缓存已清理，无跟踪进程残留。见 `batch27-workflow-1F805E35-6e90fecb*/summary.json`、`07-Workflow/stdout.log`。

**第二十六批内嵌开发版（2026-12-19）。** 随包 SDK `0.2.22`，EXE `055025E5F08D058D`，资源 `8714FA45364BD595`。较第25批修订版仅改动保存内核 `EditorSaveBatch.zan`，七项产物仅 EXE 变化，内嵌 76/76 项匹配，未发布。Node 12 组 502/502，零跳过，另有编译器对照 9/9。见 `batch26-build-830f2c99*/integrity.json`、`batch26-node-055025E5-cbb9f4d6*/verified.json`。

- **Windows 长路径。** `node tests/agent.recovery-path.cjs --baseline <旧版 EditorSaveBatch.zan 路径>` 用新旧保存内核分别编译独立宿主，合计 18/18。长度按 UTF-16 代码单元计。`.pending` 路径长 259 时可保存、暂存及还原，260、282 时明确拒绝，原件和备份不变，缩短配置路径后可恢复。目标路径长 223、259 时均能还原暂存删除的文件，长 260 时在整组写入前拒绝。暂存文件被改动或备份校验失败时未发生部分还原或清理。见 `batch26-recovery-path-41148cca*/paired-release.jsonl`。
- **旧记录兼容。** 文件名长 219 的样本在旧版可暂存删除但还原失败。新版在删除前拒绝新请求，旧版留下的记录可分别还原或保留磁盘版本。未实测在取消自动删除和改名之间强制结束进程，可能残留随机命名的临时副本。上述对照不覆盖单文件 `Ctrl+S` 或长路径界面操作。
- **内嵌桌面。** 六组均退出 0。隐藏 WebView2 的 `NativeTabs`、`NativeRecentTabs` 各 1/1，仅测页面事件。Chrome 159 `TabsMany` 21/21，128 份源码字节不变。`SaveBatch` 首轮 12 项通过，直接调用批量保存 RPC，强制中断时已创建 9 份、仍暂存 171 份，重启后整组还原通过。验证暂存与提交的两条界面记录为模拟输入。双窗口 `EditLease` 拒绝与已登记编辑重叠的整组验证，解除后同版本可重试。`Workflow` 29 项通过。这六组留存 45 张截图，隔离工程和临时缓存已清理，无跟踪进程残留。见 `batch26-desktop-c280ccce*/summary.json` 和各组 `stdout.log`。
- **长路径界面验收与重测。** 前三轮夹具分别误读阶段文件、漏匹配快捷键步骤、用错误的根路径大小写查找标记。修正后 `-SaveBatchLongPath` 9 项、`-SaveBatch` 12 项通过，均退出 0。专项中 `.pending` 路径长 222，旧临时路径长 260 仅按长度推算。页面合成 `Ctrl+Shift+S` 键盘事件触发真实保存一次，两份文件的字节均匹配，未测系统按键。两组另用 `wb_lsp_save_batch` 直接提交 1 份修改和 180 份新增，强制中断时均已创建 2 份、仍暂存 178 份，重启还原通过。两组重测夹具已清理。前三轮失败夹具的清理请求被自动审批拒绝，三处目录均保留，未重试。见 `batch26-save-long-055025E5-570eb*/summary.json`、`prior-fixtures.json` 及两组 `stdout.log`。
- **第26批单文件保存失败记录。** `Ctrl+S` 在目标路径长 222 时成功，223、259 时无法写入临时文件，原件字节不变，输入、编辑缓冲和未保存标记保留。长 260 的已有文件无法打开，直接调用 `wb_lsp_save` 误报“已被外部删除”，原件未变。另一个同长度的缺失目标写入失败，留下新建的空父目录。旧夹具 `ssx5QOD` 清理被策略拒绝，已保留。见 `batch26-single-save-055025E5-0d8f*/stdout.jsonl`。第27批对照见上。
- **离线 Worker。** 用本批冻结源码和随包 SDK 单独编译无界面宿主 `D1E4D04C`，33/33 场景通过，退出 0。`recovery` 276 项和 `solutionpoints` 3 项为组内检查。仅用本机回环，未调用外部模型，未跑 `publish` 或 `probetools`。隔离目录已清理，无跟踪进程残留。见 `batch26-worker-33-055025E5-dd571c1e*/summary.json`。

**第二十五批修订开发版（2026-12-19）。** 随包 SDK `0.2.22`，EXE `ECE2640B52927E6A`，资源 `8714FA45364BD595`，内嵌 76/76 项匹配，较初版仅 `editor.js` 变更，未发布。Node 12 组 502/502，另有编译器对照 9/9。见 `batch25b-build-a4c8eb4f*/integrity.json`、`batch25b-node-ECE2640B-f75c780c*/verified.json`。

- **仅看已打开文件。** 初版 `28B525AF` 两次 `NativeTabs` 失败，复测定位到隐藏窗口中按 `Home` 后焦点已移到首项，Tab 停靠项未跟随。修订版 `NativeTabs`、`NativeRecentTabs` 各 1/1，验证页面键盘事件，未测物理按键。Chrome 159 `TabsMany` 21/21，128 份源码字节不变。见 `batch25-tabs-28B525AF-64336fb4*/NativeTabs*.log`、`batch25b-tabs-ECE2640B-16d42a80*/`。
- **同名库类型。** 未导入的同名类型曾干扰重载、引用和 F2 目标，`target-sync` 从 29/33 到 33/33（已计入 Node）。修订版实测包作用域 57/57、根目录 53/53，含未保存修改与撤销，编译器对照 23/23（含 8 项预期拒绝）。见 `batch25-library-scope-cd0b2bfe*/` 和上述标签目录的 `library-scope.log`。
- **语义与重构。** 混合重载 252/252（五阶段 180、F2 应用前预览 4、应用和撤销各 34），`qualified` 62/62、`hot` 183/183、`partial-single` 与 `partial` 各 34/34。`actions` 另有 8 条操作 PASS，覆盖拒绝过期菜单、生成与撤销、跨文件重命名及拒绝不完整改写。这六组编译器对照 62/62，含 30 项预期拒绝。见 `batch25b-semantic-ECE2640B-88e7bfbb*/review.json`、各组子目录的 `runner.log` 和混合重载 `report.json`。
- **共享草稿。** 第24批 `64784402` 首笔备份已落盘但回执和首次回读均丢失后，强退只能找回上一笔。修订版同一用户双宿主 15/15，标准 `-Recovery` 另计 3/3。首笔或后续更新丢回执后，核实版本再写，强退可恢复最新输入。满额时另 31 份不变，显式放弃只删核实的版本，超限拒绝返回前后缩小正文均可恢复。8 个丢回执场景均走 `check_put`，含 `-get` 两例，未实测旧版 `list/get` 回退或断电。独立原生双进程争用最后一份名额 16/16 轮仅一方写入。见 `batch25b-recovery-shared-ECE2640B-0704ed6b*/review.json`、`batch25-recovery-d89893df*/race.log`。
- **HTTP 字段核对。** 同一脚本在第24批 `64784402` 上通过 23 项后，等待 `reward_points` 缺口提示超时。修订版能定位未直接读取该字段的前端请求和服务端输出，排除已读取的另一调用方。仅在用户主动交接时将只读提示加入任务或追加到 Agent 草稿，原输入保留，写入范围不扩大。`-Solution` 31、`-AgentTask` 32、`-AgentImpact` 14 条 PASS，均退出 0。三组均由 Playwright 驱动独立的无头 Chrome 159，经本机回环加载真实宿主提供的内嵌页面，未操作宿主 WebView2 窗口。见 `batch25-http-red-64784402-6a12c6ce*/stderr.log`、`batch25b-http-ECE2640B-94c39308*/summary.json`。
- **离线 Worker。** 独立无界面宿主 `26CD4675` 在隔离短目录中通过 33/33，退出 0。`recovery` 276 项和 `solutionpoints` 3 项为组内检查。仅用本机回环，未跑真实模型、`publish` 或 `probetools`。见 `batch25b-worker-33-ECE2640B-2e50af05*/summary.json`。
- **清理范围。** 修订版恢复的 16 个夹具、上述三组夹具及缓存、Worker 短目录均已移除，无跟踪进程残留。本批用第24批宿主复现 HTTP 失败时留下的 `batch25-http-red-64784402-6a12c6ce*/cache`（44 件）清理被策略拒绝，不得重试。此前另两处清理也被自动审批拒绝，旧目录未再处理，见 `batch23-recovery-shared-red-F2D0E8A8-d4141f15*/review.json`、`batch25-recovery-shared-red-64784402-78aed394*/review.json`。
- **未解决的长路径风险。** 同版保存内核的 Windows 独立实测中，日志临时文件路径 259 字符可写，260 时保存和验证暂存失败，原件未变。已有日志本身达 260 字符时可能漏报待恢复记录。临时验证删除的源文件路径 222 字符可还原，223 时还原临时路径达 260，恢复失败但备份仍在。请保留日志和备份，勿清除恢复记录。见 `batch25b-recovery-path-red-61088213*/red.jsonl`。
- **长测使用第24批冻结版 `64784402`。** 文件树跟随先开后关，同序各 200 轮、1,500 份文档。按末五轮与首五轮中位数之差，WebView2 进程树私有内存分别增长 304.9、311.8 MiB，宿主增长 20.0、19.9 MiB。窗口采样 9,320、9,134 次均无超时，关闭跟随仍有增长，原因未明。见 `batch25-soak-follow-64784402-0e5cfbdb*/comparison.json`。
- **修订版预览布局诊断。** 原布局与仅在夹具内保持隐藏编辑器尺寸的布局按相同文档顺序各跑 10 轮。稳态中 Monaco 缩至 5 像素的次数分别为 150、0，画布宽度变化 600、0 次，高度变化均为 1,350 次。两组各 150 次预览均未被隐藏编辑器抢走焦点。未改产品，短测不能说明性能改善或解释上述内存增长。见 `batch25b-layout-smoke-ECE2640B-2013d326*/steady-comparison.json`。

**第二十四批内嵌开发版（2026-12-19）。** 随包 SDK `0.2.22`，EXE `647844025899D370`，资源 `8BB037FACA21D875`，内嵌 76/76 项匹配，未发布。Node 11 组 447/447，新增 30 项的复跑不重复计数。另有编译器对照 9/9。见 `batch24-build-a371476b*/integrity.json`、`batch24-node-64784402-b85e6a7b*/verified.json`。

- **共享草稿。** 同一用户配置、独立 WebView2 目录，`live`、`claim`、`capacity`、`disabled`、`failed` 五组均通过。另一窗口不能读删活跃副本，首笔备份暂缓时也不能重复恢复。满 32 份时更新后强杀重启找回最新正文，其余 31 份未变。停用备份或超限拒写后可找回原副本。标准 `-Recovery` 另有 3/3 通过，含强杀、两次重启和仅变 BOM 的冲突。见 `batch24-recovery-shared-64784402-0d94ceb8*/review.json`。
- **原生并发。** 独立编译的两个无界面宿主使用与本批相同的 `EditorRecovery.zan`。争用最后一个名额时，16/16 轮调用有重叠，每轮仅一方写入，另一方收到繁忙提示，重试因已满被拒。见 `batch24-recovery-race-6a4e4505*/01/summary.json`。
- **标签。** 第二十三批 `-NativeRecentTabs` 首次 `Ctrl+Tab` 未被接管。第二十四批 `-NativeRecentTabs` 1/1 通过。新版探针记录的 19 次预选未提前切页，11 次松键各切换一次，`Esc`、失焦、切工程均取消，选区与撤销通过。`-NativeTabs` 1/1，Chrome 159 `-TabsMany` 20/20，128 份源码字节不变，留存 25 张截图。见 `batch23-recent-tabs-AAEFF48F-06242fd3*/verification.json`、`batch24-tabs-64784402-7e86f34a*/verification.json`。
- **混合重载。** 第二十三批在同名类型冲突和撤销 `Router` 修改两个阶段误选重载，Monaco 混入 `Other`，F2 预览受阻。五阶段对照从 158/180 升至本批 180/180，本地索引从 22/30 升至 30/30，Monaco 从 41/55 升至 55/55。两版 RPC 均为 50/50、LSP 均为 45/45。见 `batch25-mixed-overload-red-f3989f50*/review.json`（第二十三批 EXE）和 `batch24-semantic-64784402-730341f0*/review.json`。
- **F2 实际应用与撤销。** 扩展后共 252/252，含上述 180 项、预览 4 项、应用和撤销各 34 项。仅将 `Pick(Screen.Item)` 的声明及一处调用改为 `Choose`，`Pick(object)` 不变。一次 `Ctrl+Z` 还原两份文件，原有未保存输入和焦点保留，磁盘未改。编译器对照从 27 项扩至 28/28，含 12 项预期拒绝及应用后编辑器内容的隔离副本编译。见 `batch24-mixed-f2-64784402-a1646f1b*/round1/review.json`。
- **其他语义与重构。** `qualified` 62/62、`hot` 183/183、`partial` 与 `partial-single` 各 34/34。`actions` 单列 8 条操作 PASS，覆盖分片已有实现时拒绝过期菜单、生成接口实现和方法后撤销、跨文件 F2 与整组撤销，以及三例拒绝不完整重命名并保留输入。
- **桌面五组均退出 0。** `SaveBatch` 12、`Workflow` 29、`AgentTask` 32、`Solution` 30，共 103 条 PASS。`EditLease` 按 `01-EditLease/stdout.log` 的 `"event":"pass"` 另计一次，已登记和部分撤销时均阻止重叠暂存，完整撤销后同版本可重试。首轮采证脚本转换 CRLF 造成网页比对误报，按原始字节复验两窗口均匹配。见 `batch24-desktop-five-64784402-04f9c102*/verification.json`。
- **离线 Worker。** 独立宿主 `49D0A7A7` 普通场景 33/33，含 `recovery` 276 项，退出 0，未跑 `publish` 和 `probetools`。见 `batch24-worker-33-64784402-0ef54df8*/summary.json`。
- **`lsp-stall` 同负载对照。** 本批两轮 B 将 `documentSymbol` 响应分别暂缓 3043、3050 ms，`Ctrl+S` 到页面收到保存回执为 23、20 ms（第二十二批为 19、19 ms），均在放行前完成。本批四轮交互 72/72 通过，`WM_NULL` 采样 260 次无超时。受控短测不能推断长期表现。见 `batch24-lsp-stall-64784402-aca2be00*/review.json`。

WebView2 快捷键仅验证页面合成事件。未验证物理按键、系统权限隔离、断电，或恢复后首笔备份已写入但回执与回读同时丢失的情形。

**第二十三批内嵌开发版（2026-12-19）。** 随包 SDK `0.2.22`，EXE `AAEFF48F61CF693C`，资源 `3D0DCDD74EE5BDCA`，内嵌 76/76 项匹配，未发布。Node 八组 417/417，另有编译器对照 9 项。见 `batch23-build-fb094aa8*/integrity.json`、`batch23-node-AAEFF48F-422f771c*/verified.json`。

- **内嵌桌面七组。** `Recovery` 3、`SaveBatch` 12、`TabsMany` 20、`NativeTabs` 1、`Workflow` 29、`AgentTask` 32、`Solution` 30，共 127 条 PASS。七组均退出 0，运行包与网页核对一致，夹具已清理。见 `batch23-desktop-seven-AAEFF48F-5fc0f8494b824db8b8fc78433c85966e/summary.json`。
- **双窗口编辑。** `-EditLease` 首轮在 `review_changes` 失败，未记原因。交替对照 `06-23` 记录到只读预审繁忙。夹具仅对明确未执行、未写入的相同繁忙回执限次重试。`07-fixed-22` 在整组含已登记文件和仅部分撤销两种情况下仍实际暂存。`08-fixed-23` 第二次预审成功，两处 `/check` 均在暂存前拒绝，兄弟文件及完整撤销后同版本重试通过。两版均实测首次登记被延迟时另一窗口能提交，登记后可见警告，取消覆盖保留输入和原基线。见 `batch23-review-compare-963a59de*/comparison.json` 及各轮日志。
- **托管任务。** 第二十二批两种提前登记均启动了验证。第二十三批 `-EditLeaseWorker` 三组通过，补丁前、语法检查后登记均阻止后续暂存和验证命令，审查期间登记阻止最终提交。见 `batch23-worker-lease-early-red-F2D0E8A8-e4330dd1*/` 和 `batch23-edit-lease-four-AAEFF48F-6c4bfbdd*/summary.json`（含上述首轮失败）。
- **共用配置。** 第二十二批 B 能读删 A 活跃副本，强杀 A 后无法找回。第二十三批双宿主独立 WebView2 配置下，B 看不到该副本，旧式读取、删除和同编号覆盖均被拒。强杀 A 后原 B 可恢复同一版本，新副本写入确认后才移除旧件。正文、CRLF、含 BOM 的原始基线、B 输入和另一工程副本均核对通过。见 `batch23-recovery-shared-red-F2D0E8A8-d4141f15*/02.log`、`batch23-recovery-shared-AAEFF48F-0723bc30*/review.json`。
- **同包追加四例均失败。** 两窗口预览同一遗留版本，A 恢复后暂缓首笔备份，B 仍能恢复。已有 32 份时更新被拒，重启只找回旧正文，另 31 份未变。停用备份或超过 1 MiB 被拒后，B 仍能读取并删除 A 恢复的原件。见 `batch24-recovery-shared-red-AAEFF48F-069b3c32*/review.json`。
- **离线 Worker。** `6ACE94C0` 普通场景 33/33，含 `recovery` 276 项，未跑发布。独立恢复对照从 268/276 到 276/276，覆盖增改删整组暂存、后到编辑与自动还原、三类中断记录主动还原，以及总目录暂存中断后阻止受影响子工程运行。另跑 `probetools` 13 项，包括 2 项模拟按钮和 11 项原生检查，7 种受阻命令均未启动。见 `batch23-worker-33-AAEFF48F-58016573*/summary.json`、`batch23-worker-probe-c676d50b*/launch-green1/comparison.json`、`batch23-probetools-AAEFF48F-ab0bf327*/summary.json`。

**第二十二批内嵌开发版（2026-12-19）。** 随包 SDK `0.2.22`，独立 EXE 返回 `ZanAgent 1.0.0 windows-x64 development`，未发布。EXE `F2D0E8A8BEAB3659`，资源包 `919937D6450A90D0`。较上批仅 `RpcStdioTransport.zan` 和 `zan-bridge.js` 变化。构建零警告，内嵌资源 76/76 逐字节匹配，许可、Loader 和只读五件套核验通过。见 `batch22-build-473cf0d8*/` 的 `integrity.json` 和 `freeze.json`。

**LSP/DAP 传输。** 单独编译原生传输层，通过管道连接受控的 Python 子进程，仅在测试副本读取响应表计数。同一组 359 项断言，旧版失败 21 项，新版 359/359。两种协议各四轮迟到响应，旧版依次留存 8、16、24、32 条，停止后仍有 32 条，新版各轮均为 0。孤儿、重复、交错、超时边界、写失败和重启均通过。未测进程总内存或长期增长。见 `batch21-transport-5ad33d46*/final/summary.json`。

**前端桥接。** Node 测试延迟交付响应体，带版本的符号查询不再阻塞后续变更、保存和关闭。专项从 6/10 到 10/10。新增用例发现写入发出后仍会合并写入前后的符号查询，修复后从 10/11 到 11/11。重打包前 `editor.test.cjs` 最后一轮 291/292，唯一失败为旧资源包与 `zan-bridge.js` 字节不符。见 `batch22-bridge-bff94a9c*/` 的 `02` 至 `07` 日志。

**`lsp-stall` 三版对照。** 在隔离工程中隐藏运行宿主，无头 Chromium 经本机回环操作页面，夹具转发随包 LSP 的真实响应。每版按 A、B、B、A 跑四轮，每轮切换三份文件、编辑、保存、继续输入并撤销。A 立即放行，B 暂缓一次 `documentSymbol` 响应约 3 秒。下表为 `Ctrl+S` 到页面收到保存回执的毫秒数。

| 宿主与网页 | A 两轮 | B 两轮 | 通过轮数 |
|---|---|---|---|
| 第二十一批内嵌 | 46、55 | 2202、2268 | 2/4 |
| 第二十一批加载新版网页源码（`-UseWebSource`） | 37、29 | 31、30 | 4/4 |
| 第二十二批内嵌 | 27、32 | 19、19 | 4/4 |

首轮夹具误用末次摘要读取时间判断首次打开，且对已过期的保存版本仍要求 `didSave`，未计入表中。改查点击至首次激活间的读取，并按发送时文档版本核对 `didSave` 后，第二十一批内嵌版两轮 B 均在放行后才提交，退出时磁盘字节正确。两组新版网页的 B 轮均在放行前写盘并确认，各写一次，迟到符号标为过期，焦点、草稿和撤销检查通过。仅为受控短测，未测前台物理键鼠或常规保存延迟分布。见 `batch21-lsp-stall-B908ADC3-7e73a62a*/review.json` 和 `batch22-lsp-stall-F2D0E8A8-1ec919ea*/review.json`。

**标签与焦点。** Chrome `159.0.8154.108` 下 `-TabsMany` 20/20，迟到读取未抢焦点，128 份原件字节未变。`-Tabs -TabsCompare` 8/8，较第九批完整标题数 12 组增加、2 组持平，450 px 首、中、末页可见 6、6、5 个。`-NativeTabs` 隐藏 WebView2 页面事件回焦通过，未测前台键鼠。后两组各 24 份原件未变。

**`-Solution` 等本次导航完成后，标准环境 30/30，退出 0。** 原首轮和独立复跑均在 19 条 PASS 后退出 1。切到 `server/src/App.zan` 后按 `Alt+Shift+J`，Monaco 有焦点，HTTP 面板未打开，等待 `GET /api/users/list` 5 秒超时（`editor.task.cjs:731`）。两轮未采集导航时序。47 张标签截图及日志见 `batch22-desktop-F2D0E8A8-7aa8b139*/index.html`。

同包加观察器复现（19 条 PASS 后失败）。恢复旧标签时光标已到第 5 行第 17 列，本次导航仍忙，按键触发“正在切换项目并定位接口”。`tests/editor.task.cjs` 改为等本次点击返回的 Promise 完成再核位置、发快捷键，保留导航 7 秒和面板 5 秒时限。带观察器复验和撤掉观察器的标准复测各 30/30，通过项相同。仅改测试，未验证导航期间按键可排队。见 `batch22-solution-observe-cbd2ef01*/comparison.json`、`03-standard/result.json` 和 `03-standard/verified.json`。

**离线检查。** Node 八组 409/409，零跳过，另有编译器对照 9 项通过。隔离 Worker `04A84EFF` 功能 33/33，含 267 个恢复子例。编译前后和运行后输入一致，未发布。见 `batch22-node-F2D0E8A8-54c5eabb*/verified.json` 和 `batch22-worker-33-F2D0E8A8-5b111083*/summary.json`。

**工作流与保存。** `Workflow` 29、`SaveBatch` 12、`Recovery` 3，共 44 条 PASS。文件移动后 F12 定位通过，旧响应注入 0 次。批存中断和草稿恢复各按计划强杀一次，`probe`、`commit` 日志仅模拟界面提示与取消。

**`-DebugTree` 修正测试后同包 10 条 PASS，退出 0。** 首轮无目标票据的补全误期望 `staleDocument:true`，实得 `undefined`（`editor.debug.cjs:16`），0 条 PASS，退出 1。`tests/editor.debug.cjs` 改为监听编辑器实际 `wb_lsp_open`，分验无票据补全被 `staleTarget` 拒绝、持有效票据的 14 种过期版本查询均被 `staleDocument` 拒绝。第二轮这两条通过后，截图夹具按文本选错同为 `}` 的行，裁剪高度非正，退出 1。两轮均未进入断点调试。见 `batch22-desktop-F2D0E8A8-d0f7ea5c*/02-DebugTree/stderr.log` 和 `batch22-debugtree-F2D0E8A8-4e6f1677*/01-DebugTree/`。

夹具按行位置和文本定位后，深浅主题着色、F2 输入保护及 F5 调试通过（含上述两条）。正常运行 `amount=55`。另在条件断点暂停时仅强制终止隔离 `zan-dap`，确认断开提示、子进程退出、构建目录清理、拒绝旧帧，未保存输入和磁盘原件保留。保存后 F5 重启，断点从第 21 行移到第 22 行，继续得到 `amount=56`。属受控中断。上述工作流、保存、恢复及调试夹具和缓存已清理，无跟踪进程残留。见 `batch22-debugtree-colors-F2D0E8A8-be47f537*/summary.json` 和 `01-DebugTree/stdout.log`。

**第二十一批内嵌开发版（2026-12-19）通过根层导航复验。暂无正式发布。** EXE `B908ADC3CD78DB1E`，资源包 `D252D5091674066F`。内嵌资源 76/76 匹配，网页较第二十批仅 `editor.js` 变化。使用随包 SDK `0.2.22`，未启用 `-UseWebSource`。见 `batch21-build-0718f7c1*/integrity.json`。

**标签与焦点。** Chrome `159.0.8154.108` 下 `-TabsMany` 20/20，`Page048.zan` 回执迟到时 `Page031.zan` 的输入、焦点和反向选区均保留，一次撤销恢复原文，128 份原件字节未变。`-Tabs -TabsCompare` 8/8，与第九批同版浏览器相比，完整可见标题数 12 组增加、2 组持平，450 px 中间位置从 3 个增至 6 个。`-NativeTabs` 在隐藏 WebView2 用页面事件验证回焦和后台关闭，未测前台物理键鼠。后两组各 24 份原件未变。

**`-Solution` 30 条 PASS。** 实际加载 `editor.js` `8763DBAE`，与第二十批源码对照一致。根层 `F12` 定位通过，`Shift+F12` 在原文、插入未保存调用、撤销后分别命中 1、2、1 处。TypeScript 专用 Worker 和跨项目 HTTP 复核通过。以上四组均退出 0，隔离工程已移除，未见跟踪进程残留。47 张截图、焦点样本及日志见 `batch21-tabs-B908ADC3-025720a2*/index.html` 和 `verified.json`。

**离线检查。** Node 八组 403/403，零跳过。另跑 `editor.compiler.cjs` 通过 9 项。见 `batch21-node-B908ADC3-e99f9332*/verified.json`。

**桌面语义与重构七组。** 同一宿主和资源包，11 个隔离场景的脚本摘要、预期磁盘字节均匹配，工程均已清理。`default` 中 `qualified` 62/62、`hot` 183/183，`partial` 单文件和分片各 34/34，`partial-close` 49/49，`partial-discard` 71/71，`partial-target` 152/152，`target-switch` 330/330，合计 915/915。另计 `actions` 日志 8/8，涵盖过期生成拒绝、正常生成与撤销、跨文件 F2 和分片重命名保护。七组编译器对照共 66/66。见 `batch21-semantic-B908ADC3-1e5956ec*/` 的 `review.json`、`resource-check.json` 和 `actions/run.log`。

**内嵌桌面六组均退出 0。** `Workflow` 29、`AgentTask` 32、`SaveBatch` 12、`Recovery` 3，共 76 条 PASS。双窗口 `EditLease`、`EditLeaseWorker` 各有一条 JSON `pass`，单列。16 次宿主启动中，14 次退出码为 0，批存中断和草稿恢复各按计划强杀一次。隔离工程与测试缓存已清理，未见跟踪进程残留。

`Workflow` 和 `AgentTask` 使用本机回环无头 Chrome，直接指定现有 `bin/sdk`。文件移动后 F12 定位通过，旧响应注入 0 次，未覆盖该竞态。`SaveBatch` 的 `probe`、`commit` 日志仅模拟界面提示与取消。双窗口撤销由 Monaco 命令触发，未测前台按键。见 `batch21-desktop-B908ADC3-edcfbbc8*/` 的 `review.json` 和 `summary.json`。

**隔离 Worker 功能 33/33，输入一致性核验未通过。** 临时 Worker `7AEB04BC` 退出 0，含 267 个恢复子例，未发布。收尾核验时仅 `src/workbench/RpcStdioTransport.zan` 与初始摘要不同，`inputs=false`。见 `batch21-worker-33-B908ADC3-d02bf82d*/summary.json`。

**LSP 默认配置并发对照。** 同夹具、同 SDK，未设置 `ZAN_IO_SHARDS`。暂缓 `documentSymbol` 时，三轮 `refresh-same` 的 `wb_list_files` 从第二十批的 5006、4997、5016 ms 降至 10.96、11.44、11.76 ms。本批三轮共 12 次刷新，列表、健康检查、工作区查询共 36 次均在放行前返回，列表耗时 7.83–17.59 ms。常规、`-ProtocolProbe` 和 `-ReferenceProbe` 各一轮通过。引用由夹具注入 1,002 条，按序保留 1,000 条，1835 ms 含 RPC 和证据写入，未测真实千条引用发现速度。见 `batch21-lsp-B908ADC3-87c708b8*/verified.json`。

**LSP 队列与停机。** 首轮清理 WebView2 的 `BrowserMetrics` 文件时访问被拒，整组退出 1，清理记录仍有一处临时目录。仅在夹具原清理重试中补捕获访问拒绝，复跑退出 0。两波各 20 个请求，每波 2 个因繁忙被拒，健康和工作区查询仍可用。首波拒绝过期全文，保留后续未保存输入，同版本重试成功。第二波带 18 个在途请求自然停机，15 个收到可重试回执，3 个断连。以上为受控短测，未验证长期稳定性。见 `batch21-lsp-queue-B908ADC3-9fe8ebc0*/` 的 `01/queue.json`、`02/queue.json` 和 `cleanup.json`。

**第二十批内嵌开发版（2026-12-19）已修复第十九批第 20 项的焦点回退。暂无正式发布。** `ZanAgent 1.0.0 windows-x64 development`，EXE 和 `web_assets.bin` 的 SHA-256 前缀分别为 `3A84DE109F3B5990`、`EED0A6CAE69609CF`。内嵌资源 76/76 项匹配，较第十九批仅 `editor.js` 和 `zan-documents.js` 两项变化。构建期间 SDK 和输入未变，5 份只读备份与输出一致。见 `batch20-build-fce916e7*/integrity.json` 和 `freeze.json`。

**`-TabsMany` 从 19/20 到 20/20。** 两批内嵌版均用 Chromium 151，延迟交付同一份 `Page048.zan` 真实读取结果。第二十批中，用户切回 `Page031.zan` 输入后，迟到回执未触发模型切换。焦点、输入、反向选区和未保存标记均保留，一次撤销恢复原文。退出后 120 份源码和 8 份长标题样例字节未变。

**标题与原生回焦。** `-Tabs -TabsCompare` 首轮误用 Chromium 151，与第九批基线 Chrome 159 不符，版本断言失败，退出 1。改用基线同版 Chrome `159.0.8154.108` 复跑 8/8，14 组完整标题数与第十九批一致，较第九批 12 组增加、2 组持平。`-NativeTabs` 在隐藏 WebView2 内用页面事件打开 24 页，回焦和后台关闭通过，剩 21 页，24 份原件未变。宿主和跟踪的 6 个 WebView2 进程均退出。未测前台物理键鼠。截图及原始报告见 `batch20-tabs-3A84DE10-30d2c02f*/index.html`。

**离线检查。** Node 八组 396/396，零跳过，含打开顺序 6 项。另跑 `editor.compiler.cjs` 通过 9 项。见 `batch20-node-3A84DE10-e83e3e8e*/verified.json`。

**第二十批内嵌语义复验。** 第十九批的三处失败已在以下场景通过。使用随包 SDK `0.2.22`，未启用 `-UseWebSource`。

- `partial-target` **152/152**，另有编译器对照 12/12。`src/domain/detail/`、`src/tests/` 各 39/39。工程根 `tests/Product.More.zan` 仅列出和实际打开后各 37/37，打开后不再把独立文件的成员混入主工程。
- `partial-discard` **71/71**，另有编译器对照 5/5。延迟 `change` 回执时放弃并关闭分片，关闭阶段 35/35。`F12` 重开后，旧版本 7 的 `close` 被拒绝，返回 `staleDocument:true`，版本 8 的引用查询前后均命中同一处。以上四个隔离工程的原件字节未变。
- `target-switch` 首轮 330 项页面检查通过，退出后核验失败，整组退出 1。测试观察器漏掉首次编辑器打开前已由宿主打开的独立文档，8 条消息未能绑定到 `tests/App.zan`。仅修正验收脚本，按启动状态、原文摘要、版本和关闭顺序核对该文档。相同内嵌版连续两轮各 **330/330**，每轮 18 个阶段，编译器对照各 10/10，两路语言服务消息均无违规。每轮在 5 个时点采样，均见该轮相同的两个语言服务进程，未测全程峰值。

**切换后的保存。** 每轮两次单存、两次混合批存，均未重发。6 份文件回执中，5 条 `didSave` 的版本和正文摘要匹配。另一份是切至 `tests/Other.zan` 后后台保存的 `tests/App.zan`，旧语言服务版本已失效，仅落盘，未抢回当前文档。退出后 `App.zan` 和 `src/Run.zan` 符合预期，`Other.zan` 和 `zan.proj` 字节未变。见 `batch20-semantic-3A84DE10-ca906357*/review.json` 及 `batch20-target-switch-rerun-3A84DE10-f84d82e4*/` 两轮的 `report.json`、`wire.json` 和 `after.json`。

**常规桌面语义与重构。** `qualified` 62/62、`hot` 183/183、`partial` 单文件和分片各 34/34、`partial-close` 49/49。`actions` 8/8，过期生成被拦截，正常生成和跨文件重命名可撤销，三例分片重命名均拒绝。见 `batch20-semantic-regression-3A84DE10-f73f5330*/` 的 `review.json` 和 `actions/run.log`。

**隔离 Worker 33/33。** 临时 Worker `8D121BFD` 通过全部 33 组功能检查，含 267 个恢复子例，未执行发布。见 `batch20-worker-33-3A84DE10-75482076*/summary.json`。

**第二十批内嵌 `-Solution` 首轮失败。** 10 条 PASS 后退出 1。总目录下 `Ctrl+T` 能列出 `Pick(int)`，但从未修改的 `PointsUse.zan` 按 `F12`，等待定位到根层 `PointsBox.zan` 第 3 行第 16 列超时。后续跨项目搜索和 HTTP 复核未执行。见 `batch20-solution-3A84DE10-34f06f17*/run.log` 和 `result.json`。

**`-Solution -UseWebSource` 同宿主对照。** 第二十批宿主实际加载 `editor.js` `8763DBAE`，网页仅此文件与内嵌版不同，运行期间未见变化。30 条 PASS，退出 0。根层 `F12` 定位通过，`Shift+F12` 在原文、插入未保存调用、撤销后分别返回 1、2、1 处引用。后续 TypeScript 和跨项目 HTTP 复核通过。该修复已在第二十一批内嵌版复验通过。见 `batch20-solution-navigation-source-3A84DE10-38162de2*/verified.json` 和 `run.log`。

**LSP 并发基线三轮均失败，原因未定。** `editor.lsp-isolation.ps1 -ConcurrentProbe` 未设置 `ZAN_IO_SHARDS`。夹具暂缓符号响应时，三轮 `refresh-same` 的 `wb_list_files` 分别耗时 5006、4997、5016 ms。健康检查和工作区查询两轮也等待约 5 秒，另一轮均在 3 ms 内返回。三轮均出现 `documentSymbol` 超时，`LspTap` 等待刷新超时退出，未观察到下一次 `refresh-add` 请求。见 `batch20-lsp-concurrent-3A84DE10-06b601d1*/verified.json`。

**单分片仅为实验配置。** 仅给隔离宿主设置 `ZAN_IO_SHARDS=1`，常规、`-ReferenceProbe` 和并发诊断各一轮通过。并发诊断中 4 次列表刷新耗时 8.82–12.97 ms。该组探针脚本与上述基线不同，无法据此归因。`-ReferenceProbe` 由夹具注入 1,002 条位置，按序保留 1,000 条，过滤 2 条越界位置。2016 ms 包含 RPC 和证据写入，未测真实千条引用发现速度。见 `batch20-lsp-shards1-3A84DE10-c62776d5*/verified.json` 和 `02-ReferenceProbe/stdout.log`。

**第十九批内嵌开发版（2026-12-19）历史记录。** 当批 `partial-target`、`partial-discard`、`target-switch` 的原始失败保留如下，第二十批复验见上文。暂无正式发布。 `ZanAgent 1.0.0 windows-x64 development`，EXE 和 `web_assets.bin` 的 SHA-256 前缀分别为 `7AD79FAAAB1CF688`、`04288C471B94FCE0`。内嵌资源与 `src/`、`bin/` 两份资源包一致，76/76 项匹配原件。构建期间随包 SDK 和输入未变，5 份冻结文件摘要与构建输出一致。见 `batch19-build-37309739*/integrity.json` 和 `freeze.json`。

**标签与离线检查。** `-Tabs -TabsCompare` 8/8，450 px 工作台在首、中、末页分别完整显示 6、6、5 个标题。`-TabsMany` 19/19（原 14 项及长标题 5 项），退出后 128 份原件字节未变。`-NativeTabs` 在隐藏 WebView2 内通过 24 页切换和回焦检查，使用页面事件，未测前台物理键鼠。Node 六组 368/368，零跳过，另跑 `editor.compiler.cjs` 通过 9 项。见 `batch19-tabs-7AD79FAA-*/verified.json` 和 `batch19-node-7AD79FAA-*/summary.json`。

**标签新增第 20 项失败。** 同版 `-TabsMany` 扩展复跑 **19/20**，退出 1，原 19 项不重复计数。仅延迟一次真实 `wb_read_file` 回执。用户切回 `Page031.zan` 输入并反选后，`Page048.zan` 的迟到回执抢回活动页和焦点。`Page031.zan` 仍标为未保存，未执行后续撤销，退出后 128 份原件字节未变。第二十批内嵌版已通过同一用例，见上文。见 `batch19-tabs-late-open-7AD79FAA-6fa9764e*/verified.json`。

**内嵌桌面六组均退出 0。** `Workflow` 29、`AgentTask` 32、`SaveBatch` 12、`Recovery` 3，共 76 条 PASS。双窗口 `EditLease` 和 `EditLeaseWorker` 各自返回 JSON `pass`，单列。运行版本及页面核对通过，输入未变，无进程残留。`AgentTask` 按外部 SDK 方式直接指定开发包现有 `bin/sdk`，未用 `-Bundled` 复制 SDK，未验证自动发现。见 `batch19-desktop-7AD79FAA-62ebbe6d*/` 的 `summary.json` 和 `environment.json`。

**独立 Worker 四组通过。** 仅在隔离副本中从第十六批存档取回 `LspClient.zan` 和 `WorkbenchRouter.zan`，79 份原生源码摘要均匹配第十九批，另从该批 EXE 提取 8 个网页模块。用 `bin/sdk` 0.2.22 排除 `src/App.zan` 后编译临时 Worker `476283A6`，未启动桌面 EXE。`quality` 1、`recovery` 267、`recheck` 1、`solutionpoints` 3，恢复汇总行不另计。临时目录已清理。见 `batch19-worker-7AD79FAA-ea1d7598*/` 的 `origins.json`、`run.json`、`result.json` 和 `cleanup.json`。

**内嵌语义与重构。** `editor.semantic-parity.ps1` 未启用 `-UseWebSource`。前四次调用均退出 0。默认 `qualified` 62/62、`hot` 183/183。`partial` 单文件和分片各 34/34，分片本地索引从第十八批 0/10 恢复至 10/10，两个 `Pick` 重载各确认 1 处引用。`partial-close` 49/49（关闭后 26/26）。`actions` 8/8，过期生成被拦截，合法生成与普通跨文件重命名可撤销，三例分片 `F2` 均拒绝。该组编译器前置对照 6/6，生成后的缓冲副本 3/3。

**单列失败。** 第五次 `-Scenario partial-target` 退出 1。编译器对照 12/12，`src/domain/detail/` 和 `src/tests/` 各 39/39。工程根 `tests/Product.More.zan` 仅列出时 37/37，打开后 **29/37**。LSP 5 项、Monaco 3 项失败，与下方源码对照逐项相同。

五轮共 9 个隔离工程，36 次关键脚本加载的字节摘要均匹配内嵌清单。EXE、资源包、工具和验收脚本摘要稳定。退出后 48 份原件字节未变，9 个宿主正常退出，夹具已清理。见 `batch19-semantic-7AD79FAA-40bf0f6b*/` 下的 `runs.json`、`verified.json` 和 `05-partial-target.err`。

**`partial-discard` 69/71，退出 1。** 延迟 `change` 回执时放弃并关闭分片，关闭阶段 35/35，索引恢复磁盘内容，无草稿残留。两项失败均发生在 `F12` 重开 `src/Product.More.zan` 后。直接提交旧版本 7 的 `wb_lsp_close` 仍返回 `sent:true`，误关版本 8 的语言服务文档，同版本引用查询从命中 1 处变为 `staleDocument:true`。全程未保存。见 `batch19-partial-discard-7AD79FAA-4167f326*/first.log` 和 `partial-discard/report.json`。

**另测 `target-switch`，208/237，退出 1。** 编辑器首开独立文件 `tests/App.zan`，同一语言服务已载入 `src/Run.zan`，首轮原生结果混入 `Stock` 和 `Pick(int)`。14 个阶段各错 1 项补全、1 项签名，旧服务另缺目标隔离声明。两次单存、一次混合批存均未重发，4 条 `didSave` 摘要匹配。退出后 `App.zan`、`Run.zan` 符合预期新内容，`tests/Other.zan` 和 `zan.proj` 字节未变。见 `batch19-target-switch-7AD79FAA-35e8162b*/`。

**第十九批前置对照。** 以下各轮使用第十八批宿主 `FC139FD7`、随包 SDK `0.2.22` 和 `-UseWebSource` 加载当时的网页源码。

- **标签。** `-TabsMany` 首轮中英文长标题和同名目录的区别被截断。按 `tabs-many.json` 的 `checks` 统计，`green1` 为 17/17。追加检查时，Server 和 Client 未能在 400 px 内同排，列表无障碍名称多出空格，模拟像素比也未生效。`green2` 为 **19/19**（原 14 项加窄栏、同排、固定未保存页、模拟 1.25 像素比和筛选 5 项）。退出后 120 + 8 份原件字节未变。另测 24 页通过。见 `tabs-titles-4addd7fb*/`。
- **分片与关闭。** `-Scenario partial` 的单文件和分片各 34/34，分片在第十八批内嵌版仅 22/34。`partial-close` 中按 `Ctrl+Z` 立即 `Ctrl+W`，旧索引仍保留草稿成员。两轮 `report.json` 检查项相同，首轮 **39/49**（`closed` 16/26），复验 **49/49**（`closed` 26/26）。关闭后均计入 1 项时序检查。见 `batch18-partial-source-df896cc5*/`、`batch19-partial-close-cd77cfa0*/`。
- **`partial-target` 打开后仍失败。** 编译器纳入 `src/domain/detail/` 和 `src/tests/` 的分片，工作台各 39/39。工程根 `tests/Product.More.zan` 在编译范围外，仅列出时 37/37，打开后 **29/37**。LSP 补全、签名、引用及 Monaco 引用出现越界结果，两边的 `Color` 和字符串重载 `Pick` 定义跳转均出错。见 `batch19-target-close-d35d454a*/`，含关闭复验。
- **`actions`。** 修正夹具点击超时后，Monaco 8/8。另一分片已在未保存内容中实现时，旧菜单拒绝重复生成。正常实现接口、生成方法及普通跨文件 `F2` 均可撤销。三例分片 `F2` 均安全拒绝。见 `batch19-actions-source-86b40840*/`。

**第十八批内嵌开发版（2026-12-19）即时签名已修复，跨文件 `partial` 验收失败。** `ZanAgent 1.0.0 windows-x64 development`，随包 SDK `0.2.22`，EXE 和 `web_assets.bin` 的 SHA-256 前缀分别为 `FC139FD7F8C5B38C`、`07E00E94683C74E1`。内嵌资源与两份资源包一致，76/76 项匹配原件。相较第十七批，网页仅 `editor.js` 和 `zan-tree-menu.js` 变化。Node 的 `editor.test.cjs`、`editor.qualified-types.test.cjs`、`editor.completion-sync.test.cjs` 分别通过 287、9、17 项，合计 313/313，零跳过。新增 6 项文件树保存保护、7 项签名同步检查。见 `batch18-build-389bb919*/integrity.json`、`batch18-node-FC139FD7-*/summary.json` 和 `vs17-cases.json`。

**编译器对照 25/25 符合预期。** 随包 `zanc --check-only` 在四个隔离工程中接受 11 个正例，拒绝 14 个反例。缺失成员报 `S0108`，重载返回值与接收变量类型不符报 `S0110`。下表将编译器结果和真实宿主回环页的检查项分开统计。

| 场景 | 编译器 | 工作台检查 | 结果 |
| --- | --- | --- | --- |
| `qualified` 同名类型 | 7/7 | 62/62 | 完整类型名与短名称的定义和引用归属正确。 |
| `hot` 未保存修改和撤销 | 8/8 | 183/183 | 首次签名请求顺序、调用文件版本、原生重载和参数窗口均通过。 |
| `partial-single` 单文件对照 | 5/5 | 34/34 | `Product.zan` 中两个 `Pick` 重载各确认 1 处引用，本地索引 10/10。 |
| `partial` 分片 | 5/5 | **22/34，失败** | RPC 8/8、LSP 8/8、Monaco 6/8、**本地索引 0/10**。两个重载各有 1 处引用待核对。 |

**即时签名。** `hot` 沿用第十七批源码样例。编辑和撤销后都在 `Factory` 变更回执前按下快捷键。第十七批首次请求分别早于回执 208、215 ms，返回旧重载。第十八批先收到变更回执 32、43，再发出签名请求 33、44。两次均在回执后 1 ms 发出，分别选中 `string Show(string s)`、`int Show(int n)`，活动参数均为第一个。首屏、保持打开和原位重开均与首次原生结果一致。

**保留分片失败。** 两个对照工程的 `Page.zan` 字节相同，均调用 `p.Pick(1)` 和 `p.Pick("x")`。把字符串重载及 `Color` 字段移到 `Product.More.zan` 后，界面补全、参数提示和 `F12` 仍通过。两个重载的本地补全、活动签名、唯一定义、调用绑定和引用归属均未通过。`Shift+F12` 分别列出 `Page.zan` 第 3 行第 22 列、第 4 行第 23 列，但两次计数都是 `?`，各显示“1 处位置待核对”。默认两组脚本退出 0，另跑 `-Scenario partial` 退出 1。四组交互期间原件字节未变，宿主和夹具已清理。见 `batch18-semantic-FC139FD7-*/verified.json`、`01.log`、`02.log`。

**文件树删除确认已在第十八批内嵌版复验。** 第十七批 `DB2808D8` 内嵌版 `-Workflow` 在 17 项通过后失败。延迟交付真实保存回执，保存成功且 `dirty=false` 后删除按钮仍禁用，等待 17 秒超时。相同宿主改用 `-Workflow -UseWebSource` 后 29 项通过，源码清单与第十八批构建的 76 项哈希一致。第十八批 `FC139FD7` 内嵌版独立运行 `-Workflow` 也通过 29 项。只读保存失败、保存期间继续输入均保持禁用。保存成功且无新输入时按钮恢复可用，焦点仍在“取消”，明确点击后才删除一次。旧版及源码对照见 `batch17-workflow-red-9f40661b*/04-Workflow/`、`batch18-workflow-source-8dab897d*/summary.json` 和 `source.json`。

**第十八批内嵌桌面七组最终均退出 0，保留一次首轮失败。** 七组分别运行，均未使用 `-UseWebSource`。按每组成功轮统计，共 **77 条 `PASS` 和两组双窗口 JSON `pass`**。源码对照和 SaveBatch 首轮的 5 条 `PASS` 均不重复计入。含复测共启动 20 次宿主，运行时和网页匹配，输入未变，隔离目录已清理，跟踪进程无残留。见 `batch18-desktop-1aa05aabdc144403b1a9e8c45ac7c02c/final.json`、`all-runs.json` 及各轮日志。

| 独立运行参数 | 成功轮结果 | 实测范围 |
| --- | --- | --- |
| `-Workflow` | 29 条 `PASS` | 包含上述保存期间删除保护及确认后的实际删除。 |
| `-EditLease` | JSON `pass` | 登记后重叠提交被拒，兄弟文件可提交。部分撤销仍拦截，完整撤销解除登记后提交成功，恢复空检查点未复活草稿。 |
| `-EditLeaseWorker` | JSON `pass` | 审查期间登记编辑后，Worker 未写入源码或新建测试，任务未标完成，输入、选区和恢复副本保留。 |
| `-AgentTask -Bundled` | 32 条 `PASS` | 本机回环任务、草稿和提交保护。 |
| `-SaveBatch` | 复测 12 条 `PASS` | 只读回滚、中断恢复、同配置下另一工程独立保存及记录隔离。最后两项使用模拟的 `probe`、`commit` 记录检查界面。 |
| `-Recovery` | 3 条 `PASS` | 强制退出时保留四份草稿，离线仅变 BOM 后重启恢复，再次打开核对磁盘。 |
| `-NativeTabs` | 1 条 `PASS` | WebView2 页面事件，24 份文件字节未变。`documentFocused=false`，未验证系统前台键鼠焦点。 |

**SaveBatch 首轮身份检查失败，原因未明。** `05-SaveBatch` 通过 5 项后，首次启动 `peer`（PID `53256`）时，`tests/editor.project.ps1:539` 报 `Unexpected fixture executable for peer`，退出 1。独立进程快照中的父 PID `56280` 与测试进程相符，`ExecutablePath` 与预期隔离路径一致。检查当时的 `$app.Path` 值及精确时刻均未记录，无法判定路径不符、进程提前退出或查询竞态。`05-SaveBatch-retry` 的输入哈希和参数与首轮一致，原样复测 12/12 通过。见 `05-SaveBatch/identity-check.json`、`processes.jsonl`、`stderr.log` 及两轮的 `inputs.json`、`stdout.log`。

**第十八批 SaveBatch 身份检查补测。** 继续使用 `FC139FD7` 内嵌版及随包 SDK。与首轮相比，共同记录的输入中仅 `tests/editor.project.ps1` 改动，新增逐次身份记录，并限定只有进程仍在运行且路径为空时才重查。三轮独立运行 `-SaveBatch` 均退出 0，标准错误为空，隔离目录和跟踪进程均已清理。补测单列，不累加到上述七组的 77 条 `PASS` 和 20 次宿主启动中。

| 补测轮次 | 保存检查 | 耗时 | `peer` PID | 首次身份核对匹配 |
| --- | --- | --- | --- | --- |
| `01-SaveBatch` | 12/12 | 22.719 秒 | `13824` | 7/7 |
| `02-SaveBatch` | 12/12 | 19.203 秒 | `60392` | 7/7 |
| `03-SaveBatch` | 12/12 | 17.531 秒 | `10124` | 7/7 |

21 次宿主启动均在第一次读取时取得预期路径，进程仍在运行。PID、父 PID 和可执行文件路径均与独立进程快照相符。三轮实测均未触发空路径重查。空路径后恢复、持续为空、路径不符和进程已退出等分支仅做了模拟，无法据此解释首轮 PID `53256` 的异常。见 `batch18-save-identity-3bd58058d7034426819ea953195ba5de/summary.json`、`simulated-guard.json` 和各轮 `identity.json`、`processes.jsonl`、`stdout.log`。

**第十七批内嵌开发版（2026-12-19）修复了两个编辑器反例，首次参数提示的原生回执仍有偏差。** `ZanAgent 1.0.0 windows-x64 development`，随包 SDK `0.2.22`。EXE 和 `web_assets.bin` 的 SHA-256 前缀分别为 `DB2808D865FC93D7`、`60AFE9F7EC5114D5`。内嵌资源与两份资源包一致，76/76 项匹配原件。相较第十六批，网页仅 `editor.js`、`zan-relations.js` 变化。Node 的 `editor.test.cjs`、`editor.qualified-types.test.cjs`、`editor.completion-sync.test.cjs` 分别通过 281、9、10 项，合计 300/300，零跳过。见 `batch17-build-aa86540b*/integrity.json`、`batch17-node-DB2808D8-*/summary.json`。

**编译器对照。** 第十五批 `73625E21` 和第十七批使用相同的 `zanc`（`CECD7272`）和 `zan-lsp`（`62B933DC`）。在隔离工程中先用 `zanc --check-only` 检查原件和变体，包括与未保存编辑内容相同的磁盘版本，再还原原件进行交互。第十七批 `qualified` 7 项、`hot` 8 项均符合预期。7 个正例退出 0，8 个反例退出 1。访问不存在的成员报 `S0108`，将重载返回值赋给错误类型的变量报 `S0110`，诊断均命中 `Page.zan` 的预期行。

**真实工作台复验。** 无头 Chromium 连接内嵌版宿主的本机回环页，核对加载脚本、Monaco、本地索引和真实 LSP 请求。两组均退出正常，交互期间工程原件字节未变，宿主和临时工程均已清理。下表按检查项计数。

| 场景 | 第十五批反例 | 第十七批实测 |
| --- | --- | --- |
| `qualified` 同名类型 | 62 项中 6 项失败。`Catalog.Item a` 和 `Item b` 的 `F12` 都跳到 `View.zan`，两处声明的引用数为 0 和 2。 | 62/62。分别跳到 `Catalog.zan` 和 `View.zan`，`Shift+F12` 各列出一处 `Page.zan` 引用，位于第 5 行第 29、37 列。 |
| `hot` 跨文件未保存修改和撤销 | 155 项中 4 项失败。改动 `Factory.Get()` 或撤销后，补全列表在同步后和原位重开时都混入 `Stock` 与 `Color`，`Key` 显示旧类型。 | 177/177，含新增 22 项。初始 29 项，编辑和撤销后补全各 39 项、参数提示各 35 项。调用文件和光标位置不变，首次显示、保持打开和原位重开的列表均只含 `Key`、`Save` 和当前类型的专有字段。编辑后为 `string`、`Color`，撤销后为 `int`、`Stock`。 |

**时序与未验范围。** 四次快捷键都早于 `Factory` 变更请求。两次补全请求和首屏均在变更回执之后。两次参数提示首屏在回执之前，界面正确选中 `Show(string)`、`Show(int)`，但编辑时首次 `wb_lsp_signature` 请求 32 仍选 `int`，撤销时请求 43 仍选 `string`。变更回执 34、45 后重开才分别得到正确的原生结果。该轮脚本 `C30CC405` 的 239 项检查未要求这两次首次原生重载正确。新增的首次回执顺序与重载断言尚未在此包复验。复杂泛型、导入歧义及同步失败重试等 Node 覆盖未在这两组真实交互中验证。原生 WebView2 键鼠操作及 `-Workflow` 也未在本批验证。

旧版见 `batch15-semantic-73625E21-*/semantic-parity-packaged-53f72a91*/`。新版见 `batch17-semantic-DB2808D8-*/comparison.json`、`released.json` 及 `semantic-parity-packaged-b621b97f*/` 下两组的 `compiler.json`、`report.json`，首次参数回执见 `hot/report.json` 的 `rpc`。

**第十六批内嵌开发版（2026-12-19）部分验收通过。** `ZanAgent 1.0.0 windows-x64 development`，随包 SDK `0.2.22`，EXE 和 `web_assets.bin` 的 SHA-256 前缀分别为 `534D0B4D8CBC04CE`、`83A63C7829EBF30F`。内嵌资源与两份资源包一致，76/76 项匹配构建时原件。`node --test tests/editor.test.cjs` 通过 281/281，零跳过，含登记重试、过期回执、切换工程、磁盘复核及设计器关联文件。见 `batch16-build-243f2838*/integrity.json`、`batch16-node-534D0B4D-*/summary.json`。

**第十六批桌面五组中四组通过。** `-AgentTask -Bundled` 32 项、`-SaveBatch` 12 项、`-Recovery` 3 项、`-NativeTabs` 1 项均退出 0。AgentTask 和 Workflow 使用无头 Chrome 连接真实宿主，其余三组使用隐藏 WebView2。SaveBatch 最后两项使用模拟日志，NativeTabs 检查页面事件，未验证系统前台焦点。运行时和网页均与包匹配，输入未变，隔离目录和跟踪进程均已清理。见 `batch16-desktop-ad3ebd98*/summary.json`、`notes.txt`。

**`-Workflow` 连续三轮失败。** 首轮、原脚本复跑和诊断轮均在 17 项通过后等待删除按钮 `#treeFileApply` 可用，17 秒超时，退出 1。诊断轮中，撤销 `src/Ui/Moved.txt` 的输入后按 `Ctrl+S`，451.5 ms 时保存仍在进行，打开的删除框禁用确认。1334 ms 时 `wb_lsp_save` 返回成功，1336.2 ms 时同一模型的未保存、待处理和保存中标记均已清除。到 17461.1 ms 弹窗仍未重算，保留未保存提示并禁用删除。见首轮及 `batch16-workflow-retry-00a1fb28*/04-Workflow/stderr.log`、`batch16-workflow-diag-da46d7c9*/04-Workflow/trace.json`。三轮均未完成整组验收。

**第十五批双窗口失败对照。** 在 `73625E21` 的两个原生进程中，A 的 `src/Invoice.zan` 有未保存输入及恢复副本。`01-EditLease` 中 B 仍正式写入两份文件，草稿从 2 份变为 0。`02-EditLeaseWorker` 中，A 在独立审查期间开始编辑，B 随后写入源码、新建测试并标记任务完成。两组退出码均为 1。A 的输入与选区仍在，两个场景的磁盘字节均已变成 Agent 版本。见 `batch15-edit-lease-red-73625E21-*/summary.json`。

**第十六批真实双窗口最终两组通过。** 两个 Windows 原生 WebView2 进程共用隔离工程，各用独立配置。A 通过 Monaco 键入，B 使用本机回环模型和真实宿主。两组都先确认目标路径 `seq=1`、`ok=true`、`registered=true` 且无冲突，再允许 B 提交或放行独立审查。见 `batch16-edit-lease-534D0B4D-*/` 的同名日志及 `summary.json`。

| 最终轮次 | 实际核对结果 |
| --- | --- |
| `07-EditLease` | B 整组提交被拒，写入 0 份。两份磁盘原件、草稿版本、差异和检查点均未变。单独提交 `src/Peer.zan` 成功。A 第二次键入后只撤销一个字符，仍保留第一笔输入、副本和登记，B 单独提交目标仍被拒。再撤销一次恢复原文，脏标记和副本清除。收到 `seq=2` 空路径回执后提交成功。原检查点的序号、标签和时间不变，仅 `dirtyCount` 变为 0。实际恢复该检查点后无草稿、无差异，两份已提交文件的 SHA-256 不变。 |
| `08-EditLeaseWorker` | 在独立审查等待期间让 A 编辑并完成登记，再批准审查。Worker 报 `WORKER_BLOCKED`，没有成功回执，原文件字节不变、测试文件未创建、任务未标完成。A 的正文、版本、选区、页面焦点和副本保留。 |

**首轮与诊断记录保留。** `01` 在撤销阶段失败，`02` Worker 通过。`03` 键盘命令和 `04` 的 `model.undo()` 都产生一次撤销事件，后者只删除偏移 12 的一个字符，原多字符输入仍有修改。改为两笔独立键入后，`05` 已恢复原文并清除脏标记，在副本核对阶段失败，空路径回执当时仍在等待。夹具改为在有修改时核对副本正文，完整撤销后核对清单无损坏且副本已移除，并等待解除回执。`06` 收到 `seq=2`，但夹具误要求删除整个检查点。按所选提交只移除对应路径的语义改为逐项比对并实际恢复。八轮隔离目录均已清理，16 个宿主均自然退出。双窗口实测未覆盖首次登记确认前抢先写入、意外重载或前台物理按键。

**离线 Worker 普通场景 33/33 通过。** 先在隔离副本运行 `recovery`、`quality`、`recheck`，保留原 255 个恢复子用例并新增 12 个编辑登记用例。正式轮使用包含 `src/WebBridge.EditorEdits.zan`（`C55E6B91`）的冻结输入，独立编译 Worker（`59972FD8`）。`recovery` 267/267 与专项轮同序，含多进程最后持有者退出或被终止、父子工程同一路径与同名兄弟文件、增删、手动保存后拒绝旧草稿、临时探针还原和 `TASKS.md` 同步重试。`solutionpoints` 3/3。正式轮退出码 0，标准错误为空，隔离副本及 SDK 校验一致，无跟踪进程残留。使用本机回环夹具，排除 `publish`，未测在线模型。见 `batch16-worker-b373faa1*/recovery-comparison.json`、`batch16-worker-33-080a811d16474425b9bc42779debb67a/summary.json`。

**第十五批内嵌开发版（2026-12-19）。** `ZanAgent 1.0.0 windows-x64 development`，EXE 和 `web_assets.bin` 的 SHA-256 前缀为 `73625E218ECDF4D1`、`2F738A522644FFAD`。随包 SDK `0.2.22` 编译零警告，完整性 11/11。EXE 内嵌资源与 `src/`、`bin/` 两份资源包一致，解包后 76/76 项与构建时 `web/` 原件逐字节一致。相较第十四批仅 `web/app.js` 变更。`node --test tests/editor.test.cjs` 通过 270/270，含随包编译器对照。见 `batch15-build-757ff527*/integrity.json`、`batch15-node-73625E21-*/summary.json`。

**桌面四组 76/76 通过。** `tests/editor.project.ps1` 分别运行 `-AgentTask -Bundled` 32 项、`-SaveBatch` 12 项、`-Recovery` 3 项和 `-Workflow` 29 项，均未加载网页源码。四组输入未变，夹具已清理，无跟踪进程残留。见 `batch15-desktop-7ad567bf*/summary.json` 及各组 `stdout.log`。

- 独立 Chromium 连接桌面服务，扣留 `/rollback` 回执后再次按回车，等待提示通过，仅发出一次请求。保存所选和 `/commit` 遇同窗口未保存编辑重叠均未写入。另验取消确认、延迟回执期间的新输入、选区和撤销。
- 任务验证 9 个场景实际执行 Node 命令 7 次。按钮、中文“运行测试”和 `/test` 通过后仍为 `READY`，草稿和检查点保留。命令失败未完成任务，取消和切换会话未执行命令。仅最后确认“验证并完成任务”并通过后保存、更新台账和 `TASKS.md`，转为 `COMPLETED`。
- 保存与恢复覆盖只读目标回滚、强杀后重开、损坏记录拒绝、四份 WebView2 草稿和外部仅改 BOM。`probe`、`commit` 的分类提示使用模拟记录。这四组未验真实文件权限拒绝、跨窗口未保存编辑保护或在线模型。后补的双窗口失败对照见上文。Worker 33/33 属第十四批，本批未复跑。

**标签另行复验，未计入上述 76 项。** 独立 Chromium 的 `-Tabs -TabsCompare` 对照第九批 24 页基线，8/8 通过。14 组完整可见标题数中 12 组增加、2 组持平，结果与下方第十三批表格一致。`-TabsMany` 打开 120 页，14/14 通过，退出后文件字节未变。`-NativeTabs` 两轮均通过，每轮在隐藏的真实 WebView2 中打开 24 页，用页面事件验证直接点击当前标签、命令搜索及 `Esc` 回焦。32 张截图均来自独立 Chromium，未测前台物理键鼠输入。见 `batch15-tabs-73625E21-*/verified.json`。

**第十四批开发版（2026-12-19）部分验收通过。** Windows x64，随包 SDK `0.2.22`，EXE 和 `web_assets.bin` 的 SHA-256 前缀为 `F1CC97B60B2939C5`、`B55C5FDD79AC6051`。构建零警告，完整性 11/11，内嵌资源与构建时网页原件逐字节一致（76/76）。`node --test tests/editor.test.cjs` 通过 270/270，含提交回执核对、编辑器及设计器冲突和同窗口请求顺序。见 `batch14-build-41a123e0*`、`batch14-node-F1CC97B6-*`。

**第十三批旧版反例。** `batch13-commit-red-A688D856-20261219-043936/04-AgentTask-slash` 中，`src/account.sql` 有未保存编辑，发送 `/commit` 未弹确认，1 次请求把该文件和 `web/bonus.js` 都写成了 Agent 版本，草稿从 2 份变为 0。编辑器正文和选区仍在。原多字符输入夹具在提交前的撤销、重做对照中也失败，改用单次按键后，对照和提交后撤销均恢复原手工输入。原撤销失败归于夹具，磁盘覆盖仍可复现。

**第十四批 `-AgentTask -Bundled` 内嵌版未通过，修正网页源码后同宿主通过 32 项。** 独立 Chromium 连接桌面服务。`01-AgentTask` 通过 11 项后，在夹具扣留 `/rollback` 回执、再次按回车时，等待“正在核对放弃结果”提示 15 秒超时，未跑到新增提交与任务验证。修正提示后，`02-AgentTask-source` 加 `-UseWebSource` 通过。76 份网页文件中仅 `web/app.js` 与包内不同（`A3459FDD` → `67F5ABEA`），测试脚本未变。两轮夹具均已清理，无跟踪进程残留。见 `batch14-agenttask-2475c6e8*`。

- 源码轮中，所选保存和 `/commit` 遇同窗口手工修改重叠均发出 0 次写请求。单独保存无冲突文件后，后台标签同步。取消全量保存不写入，确认后扣留真实回执，核对新输入、冲突路径、焦点、选区和两步撤销。未验证跨窗口未保存编辑保护。
- 任务验证 9 个场景实际运行 Node 命令 7 次。按钮、中文“运行测试”和 `/test` 成功后仍为 `READY`。命令失败、取消确认、确认期间切换会话和完成验证失败均保留草稿、检查点、任务台账与 `TASKS.md`，取消和切换均未执行命令。最后确认并通过才写入文件、更新台账和清单，状态变为 `COMPLETED`。

**保存恢复与 Worker。** `-SaveBatch` 12 项通过，使用包内脚本并注入测试入口，覆盖只读目标回滚、强杀恢复、损坏记录拒绝、保留磁盘版本及旧记录。`probe`、`commit` 分类和删除提示使用模拟记录。未实测文件权限拒绝，不能从只读属性推断访问被拒时的行为。见 `batch14-savebatch-F1CC97B6-*`。

- 早期隔离源码首编报 `E2083`，任务可能为空，实际执行 0 项。补空值检查后 `recovery` 255/255、`quality`、`recheck` 通过。旧版对照 254 项中 70 项失败，新夹具补了回执断言及 1 项删除清单检查，两轮用例并非完全相同。见 `batch14-worker-a28*`。
- 按冻结输入另编隔离 Worker，含 `EditorSaveBatch.zan`、`WorkbenchRouter.zan` 两处文件存在性判断修正。**普通场景 33/33 通过**，含 `quality`、`process`、`mergeconflict`、`recheck`。`recovery` 255/255 与前轮顺序一致，其中交互协议 91 项。随包 SDK 与隔离输入未变，工作树相对冻结版仅 `web/app.js` 提示变化。临时目录已清理，无跟踪进程残留。仅做离线功能验证，模型使用本机回环夹具，排除 `publish`。见 `batch14-worker-33-a578e4c95f3642d08f23cb7cfb479328/summary.json`。

**第十三批开发版（2026-12-19）多文件标签验收通过。** Windows x64，随包 SDK `0.2.22`，EXE 和 `web_assets.bin` 的 SHA-256 前缀为 `A688D856443D38F4`、`2536F479FB37397C`。构建零警告，完整性 11/11、Node 261/261 通过。EXE 内嵌资源与 `src/`、`bin/` 两份资源包一致，解码后 76/76 项与 `web/` 原件逐字节一致。相较第十二批仅 `web/editor.js` 变更。

**本批内嵌版桌面复测 62 项通过。** `-Workflow` 29 项、`-SaveBatch` 12 项、`-Recovery` 3 项、`-AgentTask -Bundled` 18 项。四组运行时的 EXE 和资源摘要均与本批一致，退出码均为 0，隔离工程已清理，跟踪进程无残留。详见 `batch13-desktop-A688D856-20261219-040819`。Worker 33 项仍属第十二批，本批未复跑。另用独立 Chromium 连接内嵌版桌面服务，`-Markdown` 预览与导航、`-Layout` 布局与 `Esc` 回焦、`-NamespaceReturn` 改名前、未保存改名后及撤销后的语义检查均通过，`zanc --check-only` 的 3 个正例和 2 个反例均符合预期（语义操作前显式聚焦 Monaco，Markdown 未截图，这三组未验证重复点击当前标签回焦、对话框打开时点击其背后的标签、前台 WebView2 或物理键盘输入）。

**完整可见标题数。** 独立 Chromium 连接内嵌版桌面服务，`-Tabs -TabsCompare` 对照第九批同视口、同工作台宽度的 24 文件基线，8/8 通过。14 组测量中 12 组增加、2 组持平。下表按激活第 1、12、24 页的顺序统计，截断或部分遮挡不计。

| 工作台宽度 | 第九批 | 第十三批 |
| --- | --- | --- |
| 1270 px | 4 / 4 / 4 | **18 / 18 / 13** |
| 830 px | 6 / 5 / 5 | **12 / 12 / 10** |
| 450 px | 2 / 3 / 3 | **6 / 6 / 5** |

`-TabsMany` 打开 120 页，**14/14 通过**，覆盖键盘导航、同名路径搜索、后台固定与关闭、草稿选区和独立撤销。退出后 120 份文件字节未变。

**真实 WebView2 隐藏窗口 `-NativeTabs` 连续两轮通过。** 每轮打开 24 页，用页面事件直接点击已激活的标签，焦点均从首个标签回到编辑器，解决第十二批的 `direct-active-focus` 失败。跨行导航、快捷键、命令搜索与 `Esc` 回焦均通过。两轮页面错误为零，文件字节未变，宿主和跟踪进程均退出。未测前台物理键鼠输入。两张原生窗口截图均为纯灰，无法据此判断渲染效果。

**离线升级、回退与会话续写通过（第十一批 → 第十三批 → 第十一批 → 第十三批）。** 两版各用独立的 SDK `0.2.22` 副本，6 次启动均正常退出。测试夹具负责切换安装目录，并在启动前拒绝许可缺失、组件损坏和新 EXE 混用旧资源。新版损坏时旧版仍能打开工程。此流程未使用或验证产品自动更新。

通过本机 RPC 核对两版保存均保留 BOM。新版恢复旧版保存记录，回退后旧版识别并保留新版记录，再切回新版完成恢复。4 次待恢复检查均拒绝重叠保存和追加消息，会话分页、索引及正文未变。保留的会话依次续写 A1、B1、A2、B2。新版清空和删除的另两个会话，回退后分别为空和已移除，临时会话未落盘。原件未变，隔离目录已清理。

复验时将 `$oldDir`、`$newDir` 分别设为第十一批和第十三批冻结副本的 `bin` 目录，在 Windows 工程根目录用 PowerShell 7.3+ 运行。

```powershell
pwsh -NoProfile -File tests/editor.upgrade.ps1 -OldDir $oldDir -NewDir $newDir -Sdk ./bin/sdk `
  -OldExeSha256 '584DBD42BC6A82ABE26000D6C55CB490C787D30DA75B8D78122C6C8B66151816' `
  -OldAssetsSha256 '150FF68030EF07B78AF97B9D2C2A39D848A9743482E3B0260C2C24C17E98FE9B' `
  -NewExeSha256 'A688D856443D38F4FE27CE3B9935E50EB16C4AFE8D2C66467504E0E6C02A60FB' `
  -NewAssetsSha256 '2536F479FB37397C3D2EF3DC41ED396F2B2BE29009CD78C4DEC2E10AB1622729' `
  -OldPreservesBom -NewPreservesBom -SessionHistory
```

**第十二批开发版（2026-12-19）部分验收通过。** Windows x64 使用随包 SDK `0.2.22` 构建，耗时 122.875 秒，零编译警告。`--version` 确认为 `development`，EXE 和 `web_assets.bin` 的 SHA-256 前缀分别为 `29936B76FCA6FA1B`、`B228FBD5177A5BE0`。完整性检查 10/10 通过，七份输出摘要相符，内嵌资源解码后 76/76 项与构建时原件逐字节一致。Node 单元测试 261/261 通过，零跳过。

**内嵌版标签、语义和布局验收 4/5 组通过。** 独立 Chromium 连接桌面服务，未加载网页源码。`-TabsMany` 打开 120 页，14/14 通过，覆盖键盘导航、列表搜索、长目录区分、后台固定与关闭、双草稿选区和独立撤销。退出后 120 份文件字节未变。`-Tabs -TabsCompare` 对照第九批基线，8/8 通过。工作台宽 1270、830、450 px 时，激活首、中、末页分别完整显示 18/18/13、12/12/10、6/6/5 个标题。`-NamespaceReturn` 编译器对照 5/5，改名前、未保存改名后、撤销后三阶段的补全、定义和重载引用均通过。`-Layout` 2/2 通过，覆盖 11 档宽度和面板焦点。

**会话确认实测。** 第十二批内嵌版另跑 `pwsh -NoProfile -File tests/editor.project.ps1 -AgentTask -Bundled`，**18/18 通过**（`batch12-history-29936B76-20261219-035858/01-AgentTask`）。新增两项验证清空当前记录和删除非当前会话。取消时零写入，同一宿主在确认期间追加消息后拒绝旧请求，含临时会话的内存追加。正常确认只清理目标，核对正文和索引原字节、引用、草稿、未发送输入、选区及焦点。共 19 条、当前页仅 16 条时按总数确认清空。受控延迟成功和拒绝回执，切换后未串入其他会话的内容或提示。运行文件与冻结版一致，隔离工程和跟踪进程均已清理。此轮用独立 Chromium 连接真实桌面服务，未测双窗口或原生 WebView2 的会话操作。

**原生 WebView2 的 `-NativeTabs` 未通过。** 隐藏窗口内用页面事件打开 24 页，跨行导航和 `Ctrl+Alt+T` 通过，首轮报 `command-list-focus`。拆分检查后确认 `Ctrl+Q` 搜索“所有打开的文件”、回车打开列表和 `Esc` 返回编辑器均成功。失败点为 `direct-active-focus`，即焦点留在其他标签上时，直接点击已激活的标签未让编辑器重新获得焦点。第十三批复验见上文。该结果限于隐藏文档，未验证前台窗口的物理点击。首轮五组隔离目录均已清理，宿主和跟踪的 6 个 WebView2 进程均已退出。

**Worker 普通场景 33/33 通过。** `tests/agent.worker.ps1` 用随包 SDK 从源码独立编译 Worker，覆盖 `sync`、`recheck`、`quality`、`process`、`mergeconflict`、`success`、`cancel` 等，`solutionpoints` 3/3、`recovery` 159/159。此前用同一编译器和测试对照两份仅有五个源码文件不同的快照，`recovery` 从 134/159 提升到 159/159。原有 112 项两版全过，新增的清空历史、删除会话、交叉删除和配额检查从 22/47 提升到 47/47。第十二批的 159 项与修复后快照逐项同序，175 份输入未变，临时目录已清理，跟踪的子进程均已退出。仅做本机功能验证，使用回环服务，排除 `publish`，未测真实模型成功率。

**第十一批开发版（2026-12-19）部分验收通过。** Windows x64 使用随包 SDK `0.2.22` 构建，耗时 104.921 秒，日志无编译警告。`--version` 确认为 `development`，EXE 和 `web_assets.bin` 的 SHA-256 前缀分别为 `584DBD42BC6A82AB`、`150FF68030EF07B7`。七个构建目标、加载器和两份许可核对通过，EXE 内嵌资源与两份资源包一致，解码后 76/76 项与构建时网页原件逐字节一致。构建缓存已清理，无事务残留。Node 单元测试 257/257 通过，零跳过。

**内嵌版标签和语义。** `-Tabs -TabsCompare` 对照第九批冻结基线，8/8 通过。工作台宽 1270、830、450 px 时，激活首、中、末页分别完整显示 18/18/13、12/12/10、6/6/5 个标题。`-NativeTabs` 在原生 WebView2 打开 24 页，关闭三页后剩 21 页，页面错误为零，文件字节未变，宿主和跟踪的 6 个 WebView2 进程均退出。`-NamespaceReturn` 的随包编译器对照 5/5 通过。改名前、未保存改名后和撤销后，原生 LSP、本地索引及界面均指向 `Catalog.Item`，补全有 `Stock` 无 `Color`，F12 跳到 `Catalog.zan`，两个 `Show` 重载的引用数为 1 和 0。

**120 页标签对照。** `-TabsMany` 使用同一冻结宿主、同一 Chromium 和相同的 120 份磁盘文件。第十一批内嵌版 **4/14** 通过，Tab 会进入关闭按钮，首尾及跨行导航、快捷键与命令搜索、单行滚轮、两处长目录区分、后台固定和关闭均未通过。加 `-UseWebSource` 加载构建后的网页源码，**14/14** 通过。源码版按一次 Tab 即跳过全部 120 个关闭按钮，到达数量按钮。固定后台标签后活动标题可见，关闭后台标签后仍可从活动标签打开键盘菜单。两轮均验证两份草稿、反向选区、独立撤销和多光标操作，退出后 120 份文件字节未变。这两轮新增操作均在独立 Chromium 上验证，第十二批内嵌版和原生 WebView2 结果见上文。

**第十一批内嵌版 Agent 桌面验收。** `-AgentTask -Bundled` 首轮通过 2 项后，夹具预期 `sessions.wal` 使用 LF，实际保留了原始 CRLF。改为逐字节核对切回会话、进入临时聊天、发送消息和退出临时聊天前后的索引，复跑 **16 项通过**。单文件、菜单和 `/rollback` 均验证取消、拒绝过期确认和正常操作。单删保留另一份草稿及历史，全部放弃清除草稿和检查点。受控延迟回执、重输同一命令、丢失回执和切换会话各只执行一次原生请求，输入、选区和焦点受保护。结果限于当时的夹具，未覆盖随后新增的历史操作检查。

`-AgentImpact -Bundled` 两轮各 14 项通过。等长外改 `TASKS.md` 并保留修改时间后，独立 Chromium 页面分别在 7.803、8.010 秒收到提示待同步的补读响应，均在 15 秒内。首轮期间唯一输入变化为 `editor.project.ps1` 增加独立的 `-TabsMany` 接线，在内存中移除该增量后摘要与启动时一致。第二轮输入未变。四轮 Agent 测试的隔离工程和跟踪进程均已清理。仅验证本机功能，未测真实模型服务或原生 WebView2 广播延迟。

**复验第十一批。** 在 Windows 工程根目录使用 PowerShell 7.4+，`bin/` 放置第十一批配套文件和 `sdk/`，配置 `NODE_PATH` 使 Node 能加载 `playwright-core`，`CHROME_PATH` 指向同一 Chromium。`$baseline` 指向第九批 `-Tabs -TabsBaseline` 生成的 `report.json`。各组独立运行，`-NativeTabs` 启动前需退出其他 ZanAgent 实例。首条 `-TabsMany` 用于复现内嵌版失败。源码对照和测试项数随工作区版本变化。

```powershell
$env:ZAN_EDITOR_SEMANTIC_COMPILER = (Resolve-Path 'bin/sdk/toolchain/zanc.exe').Path
node --test tests/editor.test.cjs
pwsh -NoProfile -File tests/editor.project.ps1 -TabsMany
pwsh -NoProfile -File tests/editor.project.ps1 -TabsMany -UseWebSource
pwsh -NoProfile -File tests/editor.project.ps1 -Tabs -TabsCompare $baseline
pwsh -NoProfile -File tests/editor.project.ps1 -NativeTabs
pwsh -NoProfile -File tests/editor.project.ps1 -NamespaceReturn
pwsh -NoProfile -File tests/editor.project.ps1 -AgentTask -Bundled
pwsh -NoProfile -File tests/editor.project.ps1 -AgentImpact -Bundled
```

**第十一批构建前对照（2026-12-19）。** 以下结果仅覆盖当时的网页源码和 Worker 快照。第十一批内嵌版的复验范围见上文。

**跨命名空间的返回类型。** `-NamespaceReturn` 用同一第十批冻结宿主 `D2CF6FB3`，分别加载内嵌资源 `A3A18BE6` 和 `-UseWebSource` 网页源码。随包 SDK `0.2.22` 的 `zanc --check-only` 两轮各 5/5 通过。原例和改名后均合法，`var a=f.Get()` 返回 `Catalog.Item`，`Key`、`Stock` 可赋给 `int`，访问 `a.Color` 报 `S0108`，将 `a.Key` 赋给 `string` 报 `S0110`。

独立 Chromium 连接真实桌面服务。将 `View.zan` 的 `Screen.Row` 改名为 `Item` 且不保存时，旧版本地索引和界面均出错。补全显示 `Color` 和 `Key: string`，F12 从 `a.Save()` 跳到 `View.zan`，Shift+F12 将唯一的 `Show(a.Key)` 归给 `Show(string)`。改名前和撤销后均正常。源码版三个阶段均显示 `Stock`、无 `Color`，`Key` 为 `int`，F12 跳到 `Catalog.zan`，`Show(int)` 和 `Show(string)` 的引用数分别为 1 和 0。两版原生 LSP 回包始终正确，六次补全均完整显示三项。未测原生 WebView2 交互。

**Agent 草稿放弃与恢复。** `recovery-401106d180a9` 用同一随包 SDK 和同一套扩展测试编译两个隔离 Worker。86 个输入仅 `AgentEngine`、`MemVfs`、`ProjectManager`、`TaskContext`、`TaskRecheck` 五份源码不同。`recovery` 从旧快照的 **44/76** 提升到新快照的 **76/76**。原有 32 项两边均通过，单文件放弃从 11/19 到 19/19，全部放弃并重置从 1/25 到 25/25。新快照另通过 `recheck`、`quality`，未跑全套 Worker。此结果仅对应这五份源码当时的版本。

**会话历史防护。** `history-worker-60d2fbe2b277` 使用随包 SDK `0.2.22` 和同一套测试，单独对照 `ProjectManager`、`TaskContext` 的修改及新增的 `SessionIndex`、`SessionTranscript`。原有 76 项两版全过，新增 36 项历史检查从 15/36 提升到 36/36，`recovery` 合计 **91/112 → 112/112**。新 Worker 另通过 `quality`、`recheck`。两轮输入摘要前后一致，临时目录无残留。

两个 Worker 进程在同一工程中验证跨实例操作。新快照保留另一实例新建的无关会话，目标会话被追加或删除后拒绝过期操作。对会话正文 `.jsonl` 和索引 `sessions.wal` 做等字节长度外改并恢复原修改时间后，全部放弃并重置、清空历史和删除会话均被拒绝，外部内容、草稿和检查点保留。另覆盖未打开会话、追加后正文被改、冲突时仅在内存追加并提示，以及索引写入失败、只读正文删除失败和 `sessions.lock` 被占用后的重试。强杀仅覆盖终止持锁子进程后重试重置，未验证历史写入中途强杀、桌面双窗口或整包。

**第十批桌面反例。** `batch10-draft-reset-red-D2CF6FB3-20261219-025803` 两轮 `-AgentTask -Bundled` 均通过原有 11 项后退出码为 1。首轮等待 `draft-v2` 消息 15 秒超时，尚未执行放弃。调整夹具定位后，第二轮单文件、菜单、`/rollback` 取消均无写入，单文件和菜单操作后输入框失焦。单文件确认期间草稿版本从 5 变为 6，页面未带确认版本，宿主仍接受过期请求，草稿从 2 份减至 1 份。随后菜单报告已全部放弃，草稿却从 1 份回到 2 份，检查点残留。磁盘源文件及手动未保存内容未变。菜单和命令过期、正常单删及命令成功分支在第十批未执行，第十一批复验通过。

**第十批开发版（2026-12-19）部分验收通过。** Windows x64 使用随包 SDK `0.2.22` 构建，耗时 102.7 秒，零警告。EXE 和 `web_assets.bin` 的 SHA-256 前缀分别为 `D2CF6FB3F688EEAD`、`A3A18BE68A3655D8`。`--version` 确认为 `development`。七个构建目标的摘要与构建记录一致，EXE 内嵌资源与 `src/`、`bin/` 两份资源包一致，解码后 76/76 项与 `web/` 原件逐字节一致。加载器和两份许可核对通过，无构建事务残留。Node.js `22.19.0` 单元测试 252/252 通过，零跳过，含随包编译器对照及标签跨行焦点与双向滚动检查。

**24 文件标签对照。** 第九批冻结版作为基线。首次用该宿主加载新网页源码（`-UseWebSource`）时，截图发现 `north/Order.zan` 和两处 `库存.zan` 被截断。收紧小数像素判定后，修复前宽屏中间位置仅 15 个标题完整，450 px 工作台单行仅 3 个。调整短标题空间并允许高窗窄面板使用双行后，源码复验和第十批内嵌版的读数一致。下表按激活第 1、12、24 个文件的顺序统计完整可见的文件名，截断、部分遮挡及隐藏均不计。两版使用同一 Chromium、同一批磁盘文件和相同工作台宽度，标签栏净宽另列。

| 视口（CSS px） | 工作台宽 | 标签栏净宽（九 → 十） | 第九批首 / 中 / 末 | 第十批首 / 中 / 末 | 第十批布局 |
| --- | ---: | ---: | --- | --- | --- |
| 1560 × 880 | 1270 | 472 → 1226 | 4 / 4 / 4 | 18 / 18 / 13 | 双行纵滚 |
| 1120 × 880 | 830 | 674 → 786 | 6 / 5 / 5 | 12 / 12 / 10 | 双行纵滚 |
| 740 × 880 | 450 | 294 → 406 | 2 / 3 / 3 | 6 / 6 / 5 | 双行纵滚 |
| 1120 × 560 | 830 | 674 → 786 | 6 / 5 / 5 | 7 / 5 / 5 | 单行横滚 |

**第十批三组均首次通过。** 独立 Chromium 页面连接隔离工程的真实桌面服务，使用内嵌资源。`-Tabs` 8 项通过，三组同名文件共 7 个，标题和目录提示均完整可读。核对深浅主题、模拟 125% 缩放、列表路径搜索、键盘焦点、切换及取消关闭后的未保存内容、反向选区和撤销，24 个文件的磁盘字节未变。`-Layout` 2 项通过，覆盖 11 种视口宽度和面板尺寸恢复。`-Workflow` 29 项通过，含暂停时重编译失败保留现场、重启命中断点、延迟创建与切换、批量关闭冲突及设计器 BOM 保护。宿主 `WM_NULL` 采样 1,411 次，最长 39 ms，无超时。三组留存 52 张截图，宿主和临时工程已清理。

**原生 WebView2 标签交互连续两轮通过。** `-NativeTabs` 在第十批开发版的隔离宿主内运行。两轮视口均为 1360 × 860 CSS px，设备像素比 1.5，标签栏可见区域 1016 × 56，内容高度 84。逐一打开 24 个文件，核对首、中、末标签可见性、同名目录提示、后台固定、列表筛选和键盘导航。切换及取消关闭后，未保存文本、模型、反向选区和编辑器焦点均保留。撤销后依次关闭末、中、首项，核对接替的活动标签，剩余 21 项。两轮页面错误均为 0，24 个源文件字节未变，宿主退出码均为 0，每轮跟踪的 6 个 WebView2 进程均已退出，临时工程已清理。

首轮在 `edit` 阶段失败，第二轮细分断言后定位到 `edit-focus`。固定后台标签后，夹具直接调用 `ed.focus()` 未将页面焦点移回编辑器。第三轮按 `-Tabs` 顺序固定当前标签再切换，通过诊断复跑。最终夹具保留后台固定及原有断言，改为在页面内依次点击首项和中间标签，走产品的标签激活路径，每次切换均核对焦点。上述两轮仅统计这一版夹具。隐藏窗口中 `document.hasFocus()` 为 `false`，验证范围限于页面内焦点与交互。前台窗口焦点、物理键鼠、输入法、系统级缩放及桌面全量尚未验收，开发版未正式发布。

**任务文档同步三轮通过。** `-AgentTask` 运行一次，11 项通过。外部等长修改 `TASKS.md` 并保留修改时间后，空闲轮询发现变化，界面撤下旧完成状态和手动门禁依据。任务台账 `tasks.wal` 未重写，输入草稿、焦点和选区均保留。恢复磁盘原文并同步后，完成状态和门禁依据恢复。本轮未单独计时被动等待。

`-AgentImpact` 连跑两次，每次 14 项通过。第九批等待“待同步”超过原定 15 秒，放宽至 23 秒的诊断复跑在 15.640 秒收到第二次响应，仍不计通过。第十批沿用原 **15 秒** 上限，两次均只收到一次普通轮询响应和一次同编号的缓存补读响应，未触发主动核验或 Worker 调度。下表从外改 `TASKS.md` 后开始计时。

| 第十批 `-AgentImpact` | 首次响应（核对中） | 补读响应（待同步） | 两次响应间隔 |
| --- | ---: | ---: | ---: |
| 第一轮 | 7.614 秒 | 7.799 秒 | 185 ms |
| 第二轮 | 7.644 秒 | 7.828 秒 | 184 ms |

两轮还核对了复测取消、失败定位、显式确认、需求变更预览、关联文档撤销与重做、保存和重新复测。三轮均使用冻结版内嵌资源，退出码均为 0，隔离工程和关联进程已清理。响应时间取自独立 Chromium 页面的本机 HTTP 请求，未测原生 WebView2 广播延迟、慢盘核对超过补读窗口或补读期间切换工程、会话及隐藏页面的行为。

**第九批到第十批离线升级、回退及再次切换通过。** 两版各用一套独立的随包 SDK `0.2.22`，每套核验 24,881 个文件。5 次启动均加载内嵌界面并正常退出。夹具在启动前拒绝了 4 例许可缺失、6 例组件损坏和 1 例第九批资源搭配第十批 EXE 的组合。第十批资源仍损坏时，第九批能重新打开工程，已保存内容和待恢复记录均未变。

两版保存均保留 UTF-8 BOM 和 CRLF，核对了含中文及 emoji 的源码原始字节、文本摘要和原始字节摘要。夹具分别捕获并回放两版的真实保存记录，每份 97 项（修改 1 个文件、新增 96 个文件）。第十批恢复第九批记录后继续保存，回退到第九批时能识别并保留第十批记录，再切到第十批完成恢复并再次保存。待恢复期间重叠保存均被拒绝。两版只读副本和原件未变，隔离目录及相关进程已清理。本次由夹具切换安装目录，通过本机 RPC 验证保存与恢复，未测试产品自动更新或强杀中断。

复验时将 `$oldDir`、`$newDir` 分别设为第九批和第十批只读快照的 `bin` 目录，各含 EXE、资源包、加载器和 `licenses/` 下的两份许可。在工程根目录用 PowerShell 7.4+ 运行，脚本从 `bin/sdk` 复制两套工具。

```powershell
pwsh -File tests/editor.upgrade.ps1 -OldDir $oldDir -NewDir $newDir -Sdk ./bin/sdk `
  -OldExeSha256 '96329AC57BD3F5B765BF0A38C3345C12F6365332C33B502FF363000D7949CE9F' `
  -OldAssetsSha256 'FC791CD928DCF2E512C03640C369E0D5379A34DDE44B8E749984F5F77A7FDE81' `
  -OldLoaderSha256 '462B36FD1BE6CA9F7563466A89E57C41EF4A4DEF3E0A84FA885D203AEA4A3AAF' `
  -NewExeSha256 'D2CF6FB3F688EEAD02575A0100A939CA209F9CD3F847A7D1A10A54297BCE07A6' `
  -NewAssetsSha256 'A3A18BE68A3655D846206972F906A21612D917407F969C5676F543178691A2FB' `
  -OldPreservesBom -NewPreservesBom
```

**复跑本批对照。** 在 Windows 工程根目录使用 PowerShell 7.4+，`bin/` 保留第十批，配置 `NODE_PATH` 使 Node 能加载 `playwright-core`，`CHROME_PATH` 指向同一 Chromium。将 `$oldExe` 设为第九批 EXE 的完整路径，同目录保留配套资源包和加载器。各组独立运行。

```powershell
$env:ZAN_HOME = (Resolve-Path 'bin/sdk').Path
$env:ZAN_AGENT_EXTERNAL_SDK = '1'
$env:GDB_PATH = "$env:ZAN_HOME/toolchain/debugger/bin/gdb.exe"
$env:ZAN_EDITOR_SEMANTIC_COMPILER = "$env:ZAN_HOME/toolchain/zanc.exe"
node --test tests/editor.test.cjs
pwsh -File tests/editor.project.ps1 -Tabs -TabsBaseline -Executable $oldExe
```

基线通过后，将 `$baseline` 设为输出的 `Tabs evidence` 目录下的 `report.json` 路径。以下命令使用第十批内嵌资源。若要单独排查当前网页源码，可运行 `pwsh -File tests/editor.project.ps1 -Tabs -Executable $oldExe -UseWebSource -TabsCompare $baseline`，结果单列。

```powershell
pwsh -File tests/editor.project.ps1 -Tabs -TabsCompare $baseline
pwsh -File tests/editor.project.ps1 -Layout
pwsh -File tests/editor.project.ps1 -Workflow
```

单独复验原生标签时，先确认没有其他 ZanAgent 实例运行。`-NativeTabs` 复用 `tests/editor.tabs.cjs --prepare` 准备文件，无需启动独立 Chromium 或设置 `CHROME_PATH`。以下为本机使用的依赖路径。

```powershell
$env:NODE_PATH = "$HOME/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules"
pwsh -NoProfile -File tests/editor.project.ps1 -NativeTabs
```

**第十批开发 Worker 33/33 个场景通过（2026-12-19）。** 使用随包 SDK `0.2.22` 编译临时 Worker（SHA-256 前缀 `0ADD08D61B15552A`），含编译共耗时 386.656 秒，整套退出码为 0，标准错误为空。`recovery` 32/32 个子用例通过，含真实跨进程占用和中断恢复。`solutionpoints` 3/3 个子用例及 `recheck`、`quality`、`process` 均通过。运行前后 131 个输入文件的摘要一致，临时目录和关联进程无残留。模拟模型和 HTTP 路由测试仅使用本机回环，未验证外部模型服务、桌面交互或发布版。`tests/agent.worker.cjs` 默认包含 `publish`，省略 `-Publish` 只影响编译模式。本轮按以下命令显式列出其余 33 个场景，排除 `publish`。

```powershell
$cases = @(
    'sync','stale','recheck','fields','resources','points','solutionpoints','quality','process','recovery',
    'parallel','mergeconflict','combined','incomplete','batch','testfix','reviewfix','gatefix','gatefail',
    'partial','newtest','success','noop','badpatch','failed','failedtest','invalid','external','pending',
    'rework','graph','suite','cancel'
)
./tests/agent.worker.ps1 -Sdk (Resolve-Path 'bin/sdk').Path -Scenarios $cases
```

**第九批开发版（2026-12-19）部分验收通过。** Windows x64 使用随包 SDK `0.2.22` 构建，耗时 88.5 秒，零警告。冻结 EXE 和 `web_assets.bin` 的 SHA-256 前缀分别为 `96329AC57BD3F5B7`、`FC791CD928DCF2E5`。嵌入资源与配套文件一致，加载器和两份许可核对通过。首次比对漏掉打包时的异或处理，按 `0xA5` 解码后，76/76 项与 `web/` 源文件逐字节一致。`tests/editor.test.cjs` 251/251 通过，含随包编译器对照。

**原生 LSP 工程隔离通过。** `tests/editor.lsp-isolation.ps1 -ReferenceProbe` 使用空白页，直接调用本机工作台 RPC。`rpc.jsonl` 记录 188 次调用。按总目录 → `server` → `server/nested` → 返回总目录的顺序，宿主发给随包语言服务的 `textDocument/*` 消息分别为 19、7、6、10 条，跨工程均为 0。跨工程搜索、单文件和混合批量保存仍可用，过期写入被拒绝。模拟占用、待恢复及记录路径异常时，14 次调用返回 `retry`。查询期间增删未打开目录的工程标记会使旧结果失效，边界不变时仍可取得当前草稿的符号。

真实语言服务返回 1 条本工程引用，越界查询被拒绝。另由夹具提供 1,002 条受控引用，原生端按原顺序保留 1,000 条，排除嵌套 Go 工程和 Zan 子工程各 1 条。该次 RPC 连同证据写入耗时 1,757 ms，不能据此推断真实千条引用的查找速度。上述通信限于本机，脚本直接调用的范围也不能等同于用户自然操作。

**多工程 `-Solution` 第四轮 30 项通过。** 四轮使用同一冻结版。首轮通过 11 项后，夹具无法通过 Monaco `getAction()` 取得 F12 命令，改用实际按键并等待“未找到定义”提示。第二、三轮各通过 12 项后停在保存字节断言。第三轮诊断确认单行文件 `RateTable.zan` 首次插入换行使用 CRLF，磁盘 75 字节与编辑器一致，夹具按 LF 预期 74 字节。更正夹具并显式核对 CRLF 后通过。

第八批出现的 `Ctrl+T` 子工程符号混入现象在本次对照中未复现。核对了同名泛型重载、双草稿下的补全、F12、引用及各自撤销，子工程文档未发给总目录 LSP。另覆盖子工程仅 BOM 冲突、丢失保存回执后的读回、文件清单失效时阻止批量保存、服务就绪后联调和整组停止，以及跨工程 HTTP、SQL 和文档复核。

| 冻结版验收范围 | 第九批实测结果 |
| --- | --- |
| 离线 `-Sdk`、`-Packages` | 分别通过 3 项、9 项。核对本机标准库及包源码、只读预览、补全、重载和回调引用、跳转及未保存内容保护。未验证在线下载。 |
| 完整 `-ExitGuard` | 两轮均通过。默认运行时缓存 48 个文件未变，`Retry` 在 826 ms 后进入 `running`。另用空运行时缓存并禁用构建缓存，生成 40 个文件，第 194 次轮询才读到 `running`，耗时 9,088 ms，接近 200 次上限。冷缓存轮关闭时 `wb_lsp_change`、`wb_lsp_save` 分别耗时 2,176、2,662 ms，最终保存并正常退出。两轮启动时均有外部编译进程，未确定此前超时原因。 |
| 独立 `-PreviewColdStart` | 通过。冷、热预览从请求到 `running` 分别为 9,070、759 ms。编译中取消耗时 57 ms，立即重试 816 ms 后进入 `running`。热启动和重试均未改写缓存。`Retry` 只休眠，未测预览窗口可用时间。 |
| 独立 `-ExitDuringPreview` | 通过。确认预览仍在编译后保存并关闭，附件、未发送消息、取消、选区和恢复草稿均核对通过。`Checkout.zan` 174 字节符合预期，保存 10 ms、清理草稿 3 ms，宿主启动后计时到 3,081 ms 时已自然退出，工具已清理。四轮预览及关闭检查的有效 `WM_NULL` 采样均无失败，各另计 1 次无效窗口样本。 |
| 默认组、`-SaveBatch` | 分别通过 16 项、12 项。核对仅改 BOM 的保存冲突、回执丢失后的读回、批量写入失败回滚、中断恢复及损坏记录保护。 |
| `-Recovery`、`-Changes` | 分别通过 3 项、1 项。强制退出后重开，核对 4 份草稿及磁盘原文。变化面板能识别仅改 BOM、等长修改正文和恢复原始字节。 |
| `-Workflow`、`-Execution` | 分别通过 29 项、8 项。覆盖写入顺序、调试、移动文件后的跳转、运行与发布取消及失败后保留旧产物。两组 `WM_NULL` 采样分别为 1,128 次、369 次，均无超时或达到 200 ms 的慢响应。 |
| `-AgentTask` | 11 项通过。手动门禁通过后，外部等长修改 `TASKS.md` 并保留修改时间，空闲轮询发现变化并撤下旧门禁证据，任务台账、草稿和焦点保留。另核对离线规划、任务依赖、差异复核和同步失败。 |

**`-AgentImpact` 按 15 秒标准未通过。** 首轮通过 5 项后，外改 `TASKS.md`，等待“待同步”超时。仅诊断复跑放宽至 23 秒，记录到两次面板响应，分别为 7.624 秒和 15.640 秒，随后完成 14 项。夹具已恢复 15 秒上限，本组不计通过。独立 Chromium 页面通过本机 HTTP 轮询，收不到 WebView2 的原生广播，不能据此推断宿主页面的通知延迟。首轮按 `-KeepOnFailure` 保留失败现场。

以上未覆盖第九批桌面全量、八到九离线升级回退或真实模型成功率，开发版未正式发布。

**第九批源码验收进度（2026-12-19，随包 SDK `0.2.22`）。** 以下时间对应各轮 `worker.log` 和 `inputs.csv` 的源码快照，仅验证当次编译的 Worker，未验证后续源码或桌面二进制。

| 开始时间 | `tests/agent.worker.ps1` 实测结果 |
| --- | --- |
| 00:14:51 | `recovery` 25/30 通过。普通写入占用（正常退出、强制退出）、另一个进程尝试恢复或保留、总目录访问子工程旧搜索结果共 5 项失败。调试或多工程启动入口把仍在运行的写入者误报为“未完成的保存”，提示按 `Ctrl+Q`。 |
| 00:23:45 | 修改占用判断后首次复跑，夹具 `WorkerRecovery.zan` 未检查 `GetActiveProject()` 的空返回值，编译报 3 处 `E2083`，未执行用例。 |
| 00:24:36 | 两轮复跑的输入清单中仅 `WorkerRecovery.zan` 改变。补上空值检查后，原 5 项及新增的 Windows 同名内核对象冲突、恢复记录路径被目录占用均通过。`recovery` 32/32，`recheck`、`quality` 均通过。三轮结束均无 Worker 或临时文件残留。 |

真实双进程验收中，普通写入者取得写权限但尚未生成恢复记录，正常或强制退出后另一进程均可继续读写。临时验证进程持有写权限时，另一进程分别尝试 `restore` 和 `keep` 均被拒绝，文件及记录未变。强制结束写入者后，同一观察进程识别待恢复记录，按版本执行 `restore`，核对原始字节并确认记录清除。占用检查使用不可启动的调试和多工程请求，未实际启动调试或联调。该轮只跑上述三组，未覆盖全套 Worker 或桌面操作。

**第八批开发版（2026-12-19）部分验收通过。** Windows x64，随包 SDK `0.2.22` 构建零警告。EXE 和 `web_assets.bin` 的 SHA-256 前缀分别为 `71FECE3845CC7C48`、`D62DAE0382B6A967`。嵌入资源与配套文件逐字节一致，索引核对 76/76，加载器及两份许可核对通过。

| 验收范围 | 第八批实测结果 |
| --- | --- |
| Node 与 Worker | `tests/editor.test.cjs` 239/239，含随包编译器对照。`tests/agent.worker.ps1` 普通场景 33/33，含 `quality`、`process` 和 `recovery`（28/28），排除 `publish`。本次 Worker 临时目录内无残留。 |
| 嵌入版 `-Workflow` | 修复同一窗口写请求乱序后 29 项通过。第七批在新增检查中共观察到 4 次后续写请求抢先发出。`tests/editor.workflow-writes.cjs` 在原生写入完成后受控扣留真实回执，再原样放行，生产代码未注入延时。核对单文件保存后复制、批量保存后重命名的请求顺序及磁盘快照，后续输入仍标为未保存，无重复请求。 |
| 完整 `-ExitGuard` | **空缓存首轮失败，部分复用缓存的第二轮通过。** 两轮均禁用构建缓存。首轮 `Retry` 轮询 200 次共 9,287 ms，仍为 `building`，单次 RPC 最长 13 ms，312 次 `WM_NULL` 采样无失败。第二轮沿用首轮生成的 30 个运行时缓存文件，结束时共 40 个，原 30 个未变。`Retry` 轮询 42 次、2,181 ms 后进入 `running`，取消、保存及自然退出通过。两轮负载不同，尚不能确定超时原因。 |
| 独立 `-PreviewColdStart` | 从空运行时缓存开始，冷、热预览从请求到首次读到 `running` 分别为 9,450 和 715 ms。编译中取消耗时 55 ms，立即重试 813 ms 后进入 `running`。旧停止请求被拒绝，进程和工具目录已释放。`Retry` 只休眠，未测预览窗口可用时间。 |
| 独立 `-ExitDuringPreview` | 另用空运行时缓存，确认预览编译器仍在运行时保存并关闭。附件、未发送消息、取消与选区保护通过。`Checkout.zan` 逐字节核对 174 字节，保存 9 ms，清理草稿 3 ms。宿主启动后计时到 3,503 ms 时已自然退出，工具已清理。 |

**嵌入版 `-Solution` 未通过。** 前 11 项通过。总目录下从搜索结果打开 `server/src/PointsBox.zan` 后，返回总目录标签按 `Ctrl+T`，两个 `Pick` 重载各多出一条子工程结果，并混入 `ServerRate()`。编辑子工程后还出现 `ServerDraft()`，刷新索引后仍存在。两边草稿、未保存标记和磁盘字节均保留。`tests/editor.solution-symbols.cjs` 在核对符号列表时失败，未验证双草稿下的补全、F12、引用及后续场景。

**原生 LSP 工程隔离未通过。** `tests/editor.lsp-isolation.ps1` 使用空白页，最终一轮直接向本机工作台发出 123 次 RPC，通过标准输入输出记录宿主发给随包真实 `zan-lsp.exe` 的消息。按总目录 → `server` → `server/nested` → 返回总目录的顺序，四次会话分别记录 55、14、8、13 帧，其中跨工程 `textDocument/*` 消息分别为 48、7、0、7 条，共 62 条。首次会话显式指定子工程文件预热，切换工程后也观察到自动预热越界。针对 `server/Child.zan` 的 14 类无版本查询均返回成功。跨工程搜索、带摘要的单文件与混合批量保存、拒绝过期写入均按预期执行。

脚本主动调用了编辑器可能跳过的接口。上述计数仅反映本机原生入口与语言服务的通信，不能推断用户自然操作会触发同样的请求，也不表示数据外发。首轮因夹具源文件路径错误未进入验收。第二轮因 WebView2 仍占用文件，夹具目录未清完。脚本增加清理重试后，第三轮清除了本轮目录，隔离断言仍失败，第二轮残留另计。

**`-AgentTask` 未通过。** 前 7 项通过。手动门禁通过后，夹具从外部把 `TASKS.md` 需求中的 `src/App.zan` 改为 `src/Api.zan`，原子替换后仍为 728 字节，修改时间与基线相同。任务面板在 23 秒内收到 2 次轮询响应，最后一次仍返回 `COMPLETED`，页面仍显示“手动门禁 1”，未出现“待同步”。本轮未验证后续手动同步及剩余用例。

**第七批到第八批离线升级与回退通过。** `tests/editor.upgrade.ps1 -OldPreservesBom -NewPreservesBom` 在 `F223DEF3` 和 `71FECE38` 的隔离副本间切换，每版独立使用随包 SDK `0.2.22`，5 次启动均加载嵌入资源并正常退出。脚本在启动前拒绝了 4 例许可缺失、6 例组件损坏和 1 例旧资源包搭配新 EXE 的组合。新版损坏时旧版仍能打开工程。两版保存均保留 BOM，两份真实保存记录各回放并核对 97 项，待恢复时拒绝重叠保存。新版恢复旧版记录，回退后旧版识别并保留新版记录，再切回新版完成恢复并继续保存。原件未变，隔离目录和进程已清理。本项未测试自动更新或强杀中断。

两项独立预览验收各记录 1 次无效窗口样本，有效采样均无失败。四轮预览及退出检查结束后跟踪进程和新增夹具目录均无残留。本批尚未完成桌面全量验收，未正式发布。

**第七批开发版验收进行中。** Windows x64 开发版使用随包 SDK `0.2.22` 构建，零警告。EXE 和 `web_assets.bin` 的 SHA-256 前缀分别为 `F223DEF3C32F3E72` 和 `49EE8FD5AF926230`。以下记录仅对应本批已验证范围，尚未完成桌面全量验收，未正式发布。

**新旧版对照**　第六批开发版按 `Ctrl+S` 保存带 UTF-8 BOM 的样本时，文件从 25 字节变为 22 字节。另一次本地工作流回放中，外部只改变 BOM，旧版仍报告回放完成。第七批分别用有、无 BOM 的文件连续执行两次 `Ctrl+S`，逐字节核对 BOM 状态和 CRLF。本地工作流样本保存后仍为 155 字节。外部仅移除 BOM 后，正文摘要不变，原始字节摘要改变，回放停止。恢复原始字节并刷新后可继续完成回放。

**协议边界**　`digest` 和 `expectedDigest` 对去掉文件头 BOM 后的 UTF-8 正文计算 SHA-256，换行符参与计算。`rawDigest` 和 `expectedRaw` 对包括 BOM 在内的原始字节计算 SHA-256，`bom` 标明有无文件头。新版编辑器保存时传回两个版本，新版原生端仍兼容只传 `expectedDigest` 的旧请求。仅有文本摘要时无法判断从读取到提交前是否只变更了 BOM。旧草稿缺少原始字节摘要时也不能补证当时的 BOM 状态。保存记录中的 `before` 和 `after` 仍按原始字节核对，文件不存在时记为 `missing`。

| 验收范围 | 第七批实测结果 |
| --- | --- |
| 编辑器 Node 测试 | `tests/editor.test.cjs` 通过 234/234。 |
| 原生 Worker | 随包 SDK 编译后 34/34 通过，含 `quality`、`sync`、`success`、`process` 和 `mergeconflict`。本轮 48 个运行时缓存文件随独占构建目录自动清理，未新增 Worker 临时目录残留。 |
| Worker `recovery` | 28/28 通过，含新增 9 项。逐字节核对有无 BOM、仅 BOM、中文与 emoji、CRLF、无末尾换行。临时暂存、选择提交及全部提交中途强制结束进程后均可恢复。另验证外部仅删除 BOM 时拒绝覆盖、保留草稿及文本和字节摘要的区分。 |
| 桌面默认组、`-SaveBatch` | 首轮均通过。覆盖单文件与整组保存、仅 BOM 变化、确认覆盖期间再次变更、回执丢失后的读回核对，以及含 NUL、无效 UTF-8 和正文开头 `U+FEFF` 的拒写。 |
| `-Recovery` | 首轮通过。四份本地代码草稿备份后强制结束进程，重启核对恢复和冲突处理，包括离线期间仅改变 BOM 的文件。 |
| `-Workflow` | 首轮 28 项通过。设计器关联的 HTML 和 Zan 源码分别只改变 BOM 时，预检能发现冲突。预检后、提交前再改动其中一份，原生端拒绝整组写入，草稿保留。 |
| `-Changes` | 首轮通过。变化面板识别仅 BOM 变化和等长正文修改，并核对恢复原始字节后的状态。 |

**第六批到第七批的离线升级与回退通过。** `tests/editor.upgrade.ps1 -NewPreservesBom` 在 `F6747F30` 与 `F223DEF3` 两份隔离副本间切换。每版独立使用同一份随包 SDK `0.2.22` 快照，各含 24,881 个文件。5 次真实启动均加载嵌入资源并正常退出。脚本在启动前拒绝了缺少任一许可、6 种组件损坏及旧资源包搭配新 EXE 的副本。新版仍损坏时，旧版能重新打开工程，已保存内容和待恢复记录均未改变。

两版分别保存含中文、emoji 和 CRLF 的 UTF-8 源文件。按预先指定的版本预期逐字节核对，第六批丢失 BOM，第七批保留 BOM，正文和原始字节的 SHA-256 均符合预期。正常退出后回放各版真实保存记录，每份逐项核对 97 项，待恢复期间拒绝重叠保存。第七批恢复第六批记录并再次保存，回退到第六批可识别并保留第七批记录，再切回第七批可恢复原始字节并继续保存。两版原件和受管 SDK 未变，隔离目录及进程无残留。本项由脚本切换版本并回放记录，未验证产品自动更新或强杀中断。

**`-ProjectMap` 首轮失败，修正夹具后两轮通过。** 首轮比预期多读取一次 `Checkout.zan`，读取次数断言失败。实测调用栈证实，第三次读取来自标签激活时 `activateTab` 触发的独立磁盘检查 `checkTabExternalChange`。夹具把这次读取计入工作流回放，还额外触发了一次撤销。

`tests/local-workflow.desktop.cjs` 现按 Chromium 调用栈中的函数名区分读取来源。工作流核验必须依次请求 `src/App.zan`、`src/Checkout.zan` 各一次，完成顺序相同，恰好撤销一次。独立检查只允许重叠读取一次 `src/Checkout.zan`，来源不明的读取仍会使测试失败。此判断依赖 Chromium 保留 `verifyWorkflowEdits` 和 `checkTabExternalChange` 的函数名。使用嵌入资源强制两种读取重叠、按正常时序运行各一轮，均通过。两轮保存后的样本均为 155 字节，各执行 4 次工程检查，工作流模型调用均为 0。

**原始 `-ExitGuard` 仍未通过，两种失败均未归因。** 已观察到预览状态轮询超时，另一次夹具写入 `done` 后宿主未在时限内退出。`done` 写在点击“保存并关闭”之前，无法据此判断保存或退出清理已完成。

新增诊断复现了第一种情况。等待 `Retry` 预览进入 `running` 时，200 次轮询共用 9,369 ms，最后一次状态仍为 `building`，单次 RPC 最长 15 ms。`WM_NULL` 采样 360 次，零超时，最长回复 11 ms。夹具发出清理请求后，宿主在 136 ms 后退出。这次诊断未到达 `done`，无法解释此前 `done` 后未退出的现象。

**`Retry` 命令行编译对照。** 同一份 83 字节源码在空缓存下编译耗时 20.593 s，其中链接耗时 18.629 s，重建了 17 个对象文件和 3 个归档库。热缓存下耗时 1.602 s。另做 3 对编译对照，`-O0` 和默认 `-O2` 的耗时中位数分别为 1.576 s 和 1.673 s。运行时负载不同，无法将差异归因于优化级别，也无法据此确定桌面预览超时的原因。

**独立 `-PreviewColdStart` 首次因夹具错误未启动，修正后通过。** PowerShell 不区分变量名大小写，`tests/editor.project.ps1` 中的路径变量 `$sdk` 与开关参数 `$Sdk` 重名，赋值时发生类型转换错误，宿主尚未启动。改用 `$previewSdk` 后，夹具禁用构建缓存，从空的隔离运行时缓存开始，在同一宿主内用相同的 `Retry.zan` 和 `Retry.html` 依次预览 4 次。

| 预览阶段 | 发起请求至首次读到 `running` | 请求停止至 `cancelled` |
| --- | ---: | ---: |
| 冷缓存 | 12,246 ms | 52 ms |
| 热缓存 | 1,280 ms | 48 ms |
| 编译中取消 | 在 `building` 时停止 | 54 ms |
| 取消后立即重试 | 1,338 ms | 53 ms |

冷启动生成 17 个对象文件、3 个归档库和 20 个标记文件。热启动和重试结束时，40 个文件的名称、大小、创建及修改时间、SHA-256 均与冷启动后相同。重试时，宿主拒绝了携带上次预览标识（`ticket`）的停止请求，新预览正常运行。逐轮核实编译器和运行进程归属，取消后相应进程已退出，工具目录已清理。`Retry` 只休眠，不创建预览窗口，`running` 只证明进程已运行，未测量界面可用时间。

**独立 `-ExitDuringPreview` 真实关闭验收通过。** 取消关闭后附件、未发送消息及选区均保留。丢弃确认期间消息变化会使原确认失效。文件关闭提示默认聚焦“取消”，取消后编辑器恢复焦点，草稿和选区保留，恢复副本与磁盘原文版本匹配。确认保存前，`Checkout.zan` 尚未写入，并核实同一预览会话的编译器 PID 属于本次宿主且仍在编译。点击“保存并关闭”后，`Checkout.zan` 的 174 字节与预期完全一致，`App.zan`、`Invoice.zan` 和 `zan.proj` 未变，未多写源文件。宿主自然退出，恢复草稿、临时文件、预览目录和本次工具进程均已清理。

独立关闭验收首次失败时，诊断写入与保存争用同一窗口的工程写入权限。改为先在内存暂存诊断后，保存耗时 37 ms，清理草稿耗时 24 ms，宿主计时到 6,825 ms 时已退出。换用新版采样器复测，保存耗时 15 ms，清理草稿耗时 9 ms，宿主计时到 4,438 ms 时已自然退出，退出码为 0。这两个宿主时间均从启动后开始计时，包含关闭前的操作。

**窗口采样与证据边界。** 新版采样器在独立预览和关闭两轮分别记录 373 和 88 次有效 `WM_NULL` 采样，最长回复分别为 4 和 39 ms，均无失败或慢回复（≥ 200 ms），另各有 1 次无效窗口样本。关闭复测中，发送前已确认窗口消失（`Gone`，错误码 `1400`）。旧采样器记录的 11 次无应答缺少同等证据，无法追溯分类。

两轮均使用第七批 `F223DEF3` 与配套资源 `49EE8FD5`，结束后无跟踪进程或新增夹具目录残留。两轮分别记录到 2 和 4 个外部 `zanc` 进程。独立预览给冷启动留出 60 秒，本次冷启动用时超过原轮询的 9,369 ms，但原场景的缓存状态和负载未证实相同。两项独立验收均未复跑完整 `-ExitGuard`，无法据此解释原始超时或 `done` 后未退出的原因。

以上本地夹具和模拟请求不能用于推断真实模型的任务成功率。

**第六批开发版验收记录。** 已核验 Windows x64 开发构建与编辑器 Node 测试。随包 SDK `0.2.22` 构建零警告，`bin/ZanAgent.exe` 的 SHA-256 前缀为 `F6747F3025E05EC7`。`src/web_assets.bin` 与 `bin/web_assets.bin` 逐字节一致，SHA-256 前缀均为 `ABE0F6C24C0F7DA4`，EXE 内含同一份资源包。

**真实编译器隔离对照**　在工程副本中运行旧版 `scripts/build.sh`（`044809EA`）和本批冻结的 `scripts/build.sh`（`AD869421`）及 `scripts/build_transaction.py`（`00F19ED6`）。每次以启动构建前的 SHA-256 为基准，失败后重新核对七项目标，包括主程序、WebView2 加载器、两份资源包、`src/WebAssets.zan` 和两份许可文件。

| 故障 | 旧脚本失败后 | 本批脚本失败后 |
| --- | --- | --- |
| `bin/licenses/monaco.txt` 与输入许可冲突 | 改写 4 项，涉及主程序、两份资源包和生成的资源索引 | 7 项摘要均不变 |
| Zan 源码语法错误 | 改写 2 项，涉及 `src/WebAssets.zan` 和 `src/web_assets.bin` | 7 项摘要均不变 |
| 应用编译期间删除一份网页输入 | 未做旧版对照 | 7 项摘要均不变 |

本批三组故障均按预期返回失败，排除故障后重新构建成功。新旧版各次 `--version` 检查均通过，返回 `windows-x64 development`，未在启动目录创建 `.zan`。旧版失败后仍能查询版本，判断产物是否配套还需核对文件摘要。

- **真实构建脚本与替身编译器**　验证了并发构建被拒绝、构建驱动退出而编译子进程仍存活时锁继续生效，以及 EXE 被占用时的保护。在替换 EXE 前后和提交标记写入后强制终止构建驱动，下次构建先撤回未提交的替换或保留已提交的版本。中断后若有外部改写，脚本停止恢复并保留改动和事务记录。清理时保留了同前缀的非自有目录。这些中断测试未模拟断电。
- **编辑器与资源一致性**　`node --test tests/editor.test.cjs` 通过 234/234，零跳过。资源检查已从手工列出的 44 项扩展到按打包规则扫描 `web`，本批覆盖全部 76 项。逐项核对索引路径、重复和缺失项、偏移连续性、长度边界及解码后的文件字节，并核对索引末端与资源包大小一致。

**第六批桌面与 Worker 回归**

- 冻结开发版 `F6747F30` 使用嵌入资源运行 `tests/editor.project.ps1` 的 `-Workflow`、`-Solution`、`-Markdown`、`-ProjectMap`、`-SaveBatch`、`-Execution`，六组均通过，退出码均为 0。新建类的请求延迟返回后，光标落在可输入位置。等待期间若已在文件树搜索框输入或切换标签，迟到的结果不会抢走焦点。跨工程恢复时，核对了 Markdown 预览、未保存内容、滚动位置及当前选择。
- 本地工作流回放两份文件的修改时，在读取第二份文件期间撤销第一份修改，工作流会阻止继续执行过期的工程检查。重做、保存并继续后可正常检查。本地工作流共执行 4 次工程检查，未调用模型。项目图测试另有 18 次请求，均发往本机模拟服务。
- 生成开发包前，用同批原生源码运行 Worker，34/34 通过，其中 `recovery` 19/19、`solutionpoints` 3/3。这组结果仅对应打包前的源码。

**第五批到第六批的离线升级与回退**　`tests/editor.upgrade.ps1` 在 `B6538AD4` 与 `F6747F30` 两份隔离副本间切换，5 次真实启动均加载嵌入资源并正常退出。两份独立的 SDK `0.2.22` 副本各有 24,881 个文件。测试脚本在启动前拒绝缺少许可、组件损坏及旧资源包配新 EXE 的副本。新版恢复旧版保存记录后再次保存，回退旧版可识别新版的记录，再切回新版完成恢复。两版产生的真实保存记录各回放并逐项核对 97 项，待恢复期间拒绝重叠保存。恢复后原文件字节一致，包括 UTF-8 BOM 和 CRLF。原件未变，隔离目录已清理。版本由脚本切换，未验证自动升级。

**正常保存丢失 UTF-8 BOM 的遗留问题**　第六批本地工作流中，带 BOM 的 155 字节文件正常保存后变为 152 字节，丢失开头的 3 字节 BOM。上述中断恢复会还原原始字节，无法据此判定正常保存也会保留 BOM。后续对照见第七批记录。

**同一进程连续交互对照**　同机先跑第五批，再跑第六批，各运行一次 `-SoakMinutes 10`，使用同一套测试脚本和各自配套的嵌入资源。每版预热两轮，每轮切换、预览并关闭 15 份 Markdown 文档，均遍历了全部 1,500 份文档。两版的编辑、清空与撤销、全文搜索、未保存文本及页面内焦点核对均通过，每轮结束均回到 1 个模型、1 个标签。两版均正常关闭，磁盘内容未变，各自跟踪的 6 个 WebView2 进程均已退出，隔离工程已删除。

| 完整长测 | 第五批 | 第六批 |
| --- | ---: | ---: |
| 命令总耗时 / 正式计时 | 615.015 / 601.882 s | 609.406 / 600.080 s |
| 完成正式轮数 | 247 | 208 |
| `WM_NULL` 样本数 / 最长回复 | 12,600 / 36 ms | 12,520 / 27 ms |
| 超时 / 达到 200 ms 的慢回复 | 0 / 0 | 0 / 0 |
| 页面定时器最大间隔（含预热） | 64.3 ms | 71.6 ms |
| 关闭耗时 | 67 ms | 105 ms |

**相同轮数下第六批交互变慢。** 排除预热，按两版前 208 轮相同的文档顺序对齐，每版共切换 3,120 次。完成同样负载的耗时增加 18.3%，主进程 CPU 用时增加 38.8%，每轮交互和全文搜索中位数分别增加 40.6% 和 67.0%。

| 前 208 轮 | 第五批 | 第六批 |
| --- | ---: | ---: |
| 从正式计时到第 208 轮检查点 | 507.285 s | 599.976 s |
| 主进程 CPU 增量 | 83.750 s | 116.234 s |
| 每轮交互中位数 / P95 | 1,400.2 / 1,990.7 ms | 1,968.6 / 2,359.9 ms |
| 全文搜索中位数 / P95 | 175.9 / 231.4 ms | 293.8 / 407.4 ms |
| 打开 / 预览 / 关闭单份文档中位数 | 27.6 / 39.8 / 13.8 ms | 41.4 / 44.1 / 19.6 ms |
| 主进程工作集 / 私有字节（MiB） | 58.66 → 66.47 / 37.45 → 45.19 | 58.65 → 66.77 / 36.88 → 45.15 |
| WebView2 工作集 / 私有字节合计（MiB） | 721.20 → 1,044.47 / 526.62 → 840.33 | 740.77 → 1,067.77 / 552.92 → 833.14 |
| 主进程 / WebView2 合计句柄数 | 300 → 301 / 3,191 → 3,307 | 303 → 301 / 3,170 → 3,318 |

箭头比较这 208 轮中首尾各 5 轮的中位数。两版 WebView2 私有字节合计均增长，工作集合计可能重复计算共享页。这组对照每版观察 10 分钟，未采集垃圾回收后的存活对象，无法判断是否泄漏或保证长期稳定。

**外部负载与归因限制**　两版启动时均未检出 `zanc`。运行期间约每秒采样一次，第五批有 110/600 个采样点检出外部编译进程，第六批有 168/595 个，整机 CPU 使用率中位数分别为 11.7% 和 18.2%。另取两版同轮及前后各 1.2 秒均未检出 `zanc` 的 132 对样本，第六批仍较慢，每轮交互中位数从 1,391.9 增至 1,959.35 ms，搜索从 176.45 增至 292.2 ms。采样可能漏掉短进程，运行顺序固定且后台负载不同，变慢原因尚未确定。

**反序复测（先第六批，后第五批）。** 使用 `-SoakRounds 200 -SoakMinutes 20 -SoakDiagnostics`，两版均按相同文档顺序完成 200 轮，遍历 1,500 份文档，正常退出且跟踪进程无残留。以下私有字节增量取末 5 轮与首 5 轮中位数之差，渲染进程已计入 WebView2 进程树合计。

| 反序复测 | 第六批 | 第五批 |
| --- | ---: | ---: |
| 每轮交互 / 全文搜索中位数（ms） | 2,763.20 / 614.75 | 2,606.25 / 567.85 |
| WebView2 进程树私有字节增量（MiB） | 333.47 | 334.53 |
| 其中渲染进程私有字节增量（MiB） | 287.84 | 291.58 |
| 检出外部 `zanc` 的采样点 / 总采样点 | 728 / 826 | 709 / 818 |

按同轮整机 CPU 使用率相差不超过 5 个百分点、外部 `zanc` 峰值进程数相同筛选，仅剩 14 对。逐对计算第五批减第六批的搜索耗时差，中位数为 −0.9 ms。外部负载高，采样可能漏掉短进程，尚不能把耗时差归因于版本或外部编译，也不能据私有字节增长判定内存泄漏。

**第六批冻结版小地图对照（`F6747F30`）。** A 组沿用上方第六批反序复测，B 组仅在隔离测试页用 `-SoakMinimapOff` 关闭小地图，产品仍默认开启。B 组首测在检查点 88 的 `settle/report` 阶段中断，仅通过 85 轮稳态检查。当时宿主仍在运行，窗口探测无超时，失败原因未确证。测试脚本改为先轮询父目录，待标记被完整报告替换后再读 `timing.json`，避免读文件干扰替换。

复验（`minimap-off-recheck-8706c8dcce`）与 A 组按相同文档顺序各完成 200 轮，窗口探测均零超时，磁盘核对通过并正常退出。按首尾各 5 轮中位数计算，A / B 组 WebView2 进程树私有字节分别增长 **333.47 / 297.37 MiB**，其中渲染进程增长 **287.84 / 254.30 MiB**。两组外部编译负载不同，无法将差异归因于小地图，也不能据此判定内存泄漏。

**第六批 Markdown 预览 Worker 复用对照（仅诊断）。** 以上述反序复测的第六批为基线，使用同一 EXE 和嵌入资源。`-SoakPreviewReuse` 只在隔离测试页注入复用逻辑，产品未启用。两组按相同文档顺序各完成 200 轮，每轮结束均为 1 个模型、1 个标签。计入两轮预热，基线创建 3,030 个预览 Worker，诊断组创建 1 个、复用 3,029 次。两组均通过磁盘核对并正常退出，跟踪的 WebView2 进程均已退出。

| 第六批同负载对照（不含预热） | 基线 | 复用诊断组 |
| --- | ---: | ---: |
| 单份文档打开 / 预览 / 关闭耗时中位数（ms） | 55.9 / 59.4 / 23.7 | 62.4 / 29.5 / 28.9 |
| WebView2 进程树私有字节增量（MiB） | 333.47 | 414.33 |
| 其中渲染进程私有字节增量（MiB） | 287.84 | 363.41 |

复用组的预览耗时较短，但打开和关闭耗时较长，渲染进程私有字节仍增长。两组各测一次，测试脚本和诊断脚本版本不同，运行期间整机 CPU 平均使用率分别为 45.09% 和 36.99%。本次对照未证实内存泄漏，也未证实复用能提升产品性能。

**第五批开发版已完成本批实测范围内的验收。** 使用随包 SDK `0.2.22` 构建，零警告。开发版 EXE 的 SHA-256 前缀为 `B6538AD46970BD4C`。第五批按请求复制并解码嵌入资源的对应片段。与第四批 `33B4217E75B96256` 相比，三个场景的主进程峰值工作集中位数均降低了约 19–21 MiB。

- **随包 Worker**　`B6538AD4` 本轮使用随包 SDK 运行 Worker，34/34 通过，其中 `recovery` 19/19、`solutionpoints` 3/3。
- **桌面回归**　五组均首次运行通过，共 53 项 PASS。`-Solution` 22 项、默认组 9 项、`-SaveBatch` 12 项、`-DebugTree` 9 项、`-Markdown` 1 项。
- **`-Solution` 请求异常**　运行到第 42.502 秒时，`markdown-it.min.js` 请求出现一次 `ERR_ABORTED`，未触发断言失败或页面异常，原因尚未确定。本轮未复现第四批的 `Failed to fetch`。`B6538AD4` 追加测试中，`-Solution`（23/23）和 `-Markdown`（1/1）均首次运行通过，跨工程恢复时预览启动 18 ms 后主动终止，回访同一文档 34 ms 后正文可读，忙碌状态已结束，磁盘内容和编辑器模型均未改变，未复现此前的 `ERR_ABORTED`，其原因仍未确定。
- **连续启动与端口冲突**　冻结嵌入版 `B6538AD4` 未启用 `-UseWebSource`。`-ColdStarts 10` 通过 10/10，整体就绪时间中位数为 1800 ms（1700–2036 ms），关闭中位数为 79 ms（40–122 ms）。另行运行 `-PortConflict` 通过 1/1，首选端口被占用时自动换端口，1818 ms 就绪，110 ms 关闭。11 次真实启动均打开 `src/App.zan`，文件树中的 `notes/doc1500.md` 可见且获得焦点，原生窗口状态查询成功，均通过标题栏正常退出，退出码为 0。共采集 415 次 `WM_NULL` 响应，最长 34 ms，零超时。两组结束后均无残留测试进程、关联 WebView2 进程或隔离工程，冲突测试占用的端口已释放。
- **启动测量边界**　十轮各启动一个新进程，复用同一份含 1,500 个 Markdown 文件的隔离工程和 WebView2 配置，未清理系统缓存。整体就绪计时包含定位文档后固定等待的 300 ms，并受约 100 ms 的轮询间隔影响。关闭从脚本发出关闭请求计至进程退出。本轮未验证长时间运行中的内存增长。
- **离线升级与回退**　`tests/editor.upgrade.ps1` 从 `33B4217E` 切换至 `B6538AD4`，回退旧版后再次切换至新版，五次真实桌面启动均正常退出。两版各用一份独立的 SDK 副本，每份 24,881 个文件。两版各自生成的批量保存记录均逐项核对了 97 项，恢复后原文件字节一致，含 UTF-8 BOM 和 CRLF。脚本在启动前拒绝了缺少任一许可文件或组件损坏的副本。两版资源包相同，本轮未测试不同版本的 EXE 与资源包混搭。版本切换由脚本执行，未验证自动升级。
- **编辑器与原生资源服务**　`tests/editor.test.cjs` 通过 234/234。`tests/editor.assets.ps1 -RunDesktop` 核对两版 EXE 内的资源包与配套 `web_assets.bin` 逐字节一致，均为 14,018,715 字节，SHA-256 前缀为 `85CB5707A8C93FF8`。两版原生服务各通过 76/76 项资源正文和 MIME 核对，覆盖逐项请求、每组最多 3 个并发请求和 3 个并发 `app.js` 请求。工程内同名文件未覆盖嵌入资源，未知资源即使在工程内存在也返回 HTTP 404。
- **同负载对照**　同机沿用第四批的 `tests/editor.project.ps1` 和三个负载。每项每版独立启动 4 次，交替先后顺序，24/24 轮通过。未启用 `-UseWebSource`，未清理系统缓存，保留全部慢样本。下表列出中位数，无改动索引刷新和全文搜索各按每版 12 次统计，万文件无改动刷新按每版 20 次统计。

| 场景 | 第四批累计 CPU | 第五批累计 CPU | 第四批峰值工作集 | 第五批峰值工作集 |
| --- | ---: | ---: | ---: | ---: |
| 索引 `-IndexPerformance` | 1195.32 ms | 1101.57 ms | 82.85 MiB | 62.23 MiB |
| 响应性 `-Responsiveness` | 1796.88 ms | 1781.25 ms | 191.60 MiB | 172.22 MiB |
| 万文件 `-DiskTreePerformance` | 796.88 ms | 757.82 ms | 82.01 MiB | 61.25 MiB |

12 对样本中，第五批主进程峰值工作集均较低。万文件首次清单发出前的最后一次采样，工作集从 77.01 MiB 降至 52.15 MiB。索引和响应性场景启动约 1 秒时的私有内存分别从 47.28 降至 33.88 MiB、从 46.98 降至 33.80 MiB。CPU 仅在万文件场景四对均下降。统计不含 WebView2 和 Chrome 子进程，索引和响应性采样至进程退出，万文件采样至生成报告。

| 耗时 | 第四批 `33B4217E` | 第五批 `B6538AD4` |
| --- | ---: | ---: |
| 增加 300 个 Zan 文件后首次建索引 | 534.5 ms | 467.5 ms |
| 无改动索引刷新 | 97.5 ms | 106 ms |
| 单文件等长修改后刷新索引 | 102 ms | 103.5 ms |
| 长行续读 | 117 ms | 120 ms |
| 1,500 个 Markdown 文件全文搜索 | 154.5 ms | 156.5 ms |
| 响应性场景从页面导航至打开文件 | 823.5 ms | 860.5 ms |
| 万文件启动至页面导航起点 | 517.55 ms | 480 ms |
| 启动至首次发出 `wb_list_files` | 1104.15 ms | 1073.15 ms |
| 首次清单 RPC | 169.60 ms | 161.85 ms |
| 启动至文件树首次布局完成 | 1309.60 ms | 1261.55 ms |
| 启动至 `src/App.zan` 成为活动文件 | 1479 ms | 1399.5 ms |
| 万文件无改动刷新 | 35.15 ms | 35.35 ms |
| 刷新中的清单 RPC | 32.40 ms | 32.55 ms |
| 新增文件后刷新 | 43.70 ms | 41.85 ms |
| 删除文件后刷新 | 44.05 ms | 45.10 ms |

- **首开与计时边界**　万文件首次布局四对均提前，首次清单 RPC 和活动文件就绪各有两对变慢。8 次首开中有 7 次清单请求与 79–96 ms 的页面主线程长任务重叠。启动分段依据进程和页面时间戳估算，未单独测量资源解码或后端目录扫描耗时。第五批仍观测到 445 ms 和 450 ms 的启动长任务。
- **变慢样本**　无改动索引刷新有三对变慢，每次仍请求 1 次清单和 10 次源码，返回 0 份正文。第五批响应性场景有一次打开文件耗时 1170 ms。万文件每轮第一次手动刷新有三对变慢，最慢一次为 65.6 ms，其中清单 RPC 占 61.3 ms。上述波动原因尚未确定。
- **交互与窗口响应**　每轮生成 100 个目录、每目录 100 个真实 Markdown 文件。筛选、焦点、滚动、增删和未保存输入检查通过。两版交互期间每轮最大页面间隔的中位数均为 19 ms，刷新期间最坏间隔均为 22.8 ms。三个场景共采集 2,657 次 `WM_NULL` 响应，最长从 62 ms 降至 28 ms，无超时或达到 200 ms 的响应。

**第四批开发版已完成本批实测范围内的验收。** 2026-12-18 20:30:04 使用随包 SDK `0.2.22` 构建，零警告。开发版 EXE 的 SHA-256 前缀为 `33B4217E75B96256`，嵌入资源的哈希前缀为 `85CB5707A8C93FF8`。

- **Worker 与跨工程恢复**　全量 Worker 34/34 通过，含 `recovery` 19/19。原生修复前的旧版在 18 项对照中有 4 项失败，均涉及从总目录复用旧搜索结果访问正在临时验证或中断待恢复的子工程。新版通过这 18 项，另通过总目录批量保存中断后保护已打开子工程的第 19 项。详见[恢复对照与复验记录](tests/worker/recovery.evidence.md)。
- **编译器、语言服务与桌面**　`editor.test.cjs` 启用随包编译器对照，234/234 通过。真实 LSP 测试 1/1 通过。桌面默认组、`-SaveBatch`、`-Recovery`、`-ExitGuard` 均通过。
- **首开清单失败后重试**　模拟首次 `wb_list_files` 失败，手动刷新文件树后恢复批量保存和草稿恢复功能。编辑两份文件后，从外部修改第二份，再执行“全部保存”。旧版在发现冲突前已将第一份文件从 14 字节改写为 31 字节。新版整批拒绝写入，第一份仍为原始 14 字节，第二份保留外部修改，编辑器保留两份未保存内容。
- **总目录 HTTP 复核**　从总目录全文搜索结果打开子工程的 JavaScript 文件后，HTTP 复核按未保存内容定位并标明状态，禁止勾选该项，保留原有 AI 草稿。Monaco `0.52.2` 的独立 TypeScript Worker 同步了未保存的 JavaScript 内容，属性补全、悬停类型提示和语法错误修正后的诊断恢复均通过。
- **`-Solution` 复测与异常**　首轮客户端命中断点并停止调试后，切回总目录时 `wb_workspace_info` 出现一次 `Failed to fetch`。随后连续两轮均为 22/22 通过。首轮异常原因尚未确定。
- **调试适配器异常退出**　第四批嵌入版 `-DebugTree` 两次通过。暂停时中断适配器，旧版在 6 秒后仍保留 2 个栈帧、4 个局部变量和临时构建目录，仍可访问旧帧。新版显示断连提示，GDB 和被调试程序退出，临时构建目录、栈帧和局部变量均已清理，旧帧请求被拒绝。编辑器保留未保存文本和修改标记，磁盘内容不变。保存后按 F5 重启，命中从第 21 行移至第 22 行的条件断点，继续运行输出 56。

**第四批同负载性能对照**　同机使用相同的 `tests/editor.project.ps1`，每版使用各自配套的程序与嵌入资源，未启用 `-UseWebSource`，未清理系统缓存。`-IndexPerformance`、`-Responsiveness`、`-DiskTreePerformance` 每项每版独立启动 3 次，交替先后顺序，18/18 轮通过。下表为中位数，无改动索引刷新和全文搜索各按每版 9 次统计，万文件无改动刷新按每版 15 次统计。

| 指标 | 第三批 `EC453D85` | 第四批 `33B4217E` |
| --- | ---: | ---: |
| 增加 300 个 Zan 文件后首次建索引 | 477 ms | 502 ms |
| 无改动索引刷新 | 123 ms | 95 ms |
| 单文件等长修改后刷新索引 | 122 ms | 97 ms |
| 长行续读 | 133 ms | 113 ms |
| 1,500 个 Markdown 文件全文搜索 | 369 ms | 142 ms |
| 万文件启动至 `src/App.zan` 成为活动文件 | 1372 ms | 1321 ms |
| 启动至文件树首次布局完成 | 1209.1 ms | 1249.4 ms |
| 首次 `wb_list_files` | 140 ms | 170.9 ms |
| 无改动刷新至文件树布局完成 | 38.6 ms | 36.0 ms |
| 刷新中的清单 RPC | 36.2 ms | 33.6 ms |
| 新增文件后刷新 | 43.0 ms | 43.4 ms |
| 删除文件后刷新 | 46.1 ms | 44.1 ms |

- **搜索与索引**　全文搜索用时从 340–407 ms 降至 136–165 ms。无改动索引刷新均请求 1 次清单和 10 次源码，返回 0 份正文，单文件修改仅返回 1 份正文。首次建索引从取得工作区信息后计时，三对结果快慢不一。本轮未发现跨工程保护拖慢搜索或增量索引，未测并发临时验证时的锁竞争。
- **万文件首开与刷新**　每轮在 100 个目录中各写入 100 个 Markdown 文件。两版首开均只请求 1 次清单，第四批三轮首次清单和文件树首次布局均较慢。重复刷新、真实增删、筛选、焦点、滚动位置和未保存输入检查均通过。页面定时器最坏间隔在启动期间从 438.1 ms 增至 455 ms，刷新期间从 22.7 ms 降至 22 ms。三个场景共采集 1,987 次 `WM_NULL` 响应，最长从 25 ms 增至 53 ms，无超时或达到 200 ms 的响应。

| 每轮主进程中位数 | 第三批累计 CPU | 第四批累计 CPU | 第三批峰值工作集 | 第四批峰值工作集 |
| --- | ---: | ---: | ---: | ---: |
| 索引 | 1171.88 ms | 984.38 ms | 71.75 MiB | 82.56 MiB |
| 响应性 | 2312.50 ms | 1703.13 ms | 181.44 MiB | 191.38 MiB |
| 万文件 | 718.75 ms | 750.00 ms | 70.75 MiB | 81.99 MiB |

三个场景的主进程峰值工作集均上升，增幅为 9.94–11.24 MiB。统计不含 WebView2 和 Chrome 子进程。索引和响应性采样至进程退出，万文件采样至生成报告，仅在同一场景内比较。两版还包含其他原生实现和嵌入资源变动，未单独开关跨工程保护，无法将搜索提速、首开变慢或内存上升归因于该项保护。

**第四批离线升级、回退与再次切换通过。** `tests/editor.upgrade.ps1` 在第三批 `EC453D85` 和第四批 `33B4217E` 两个独立目录间切换。两版各用一份 SDK `0.2.22`，每份 24,881 个文件。五次真实桌面启动均加载嵌入资源并正常退出。此次验证未涉及自动升级。

- **启动前校验**　新版的 `licenses/monaco.txt` 和 `licenses/ThirdPartyNotices.txt` 分别缺失或损坏时，脚本均拒绝启动。脚本也拒绝新版 EXE 混用旧版资源，以及 EXE、资源包、WebView2 加载器或 `sdk/VERSION` 损坏的副本。新版资源损坏时，旧版仍能重开工程并预览待恢复记录。
- **跨版本恢复**　脚本捕获并回放两版实际生成的批量保存记录。每份记录含 1 个原文件和 96 个新文件，逐项核对 97 项的路径、保存状态和新建标记，并核对跨版本的记录版本号。待恢复期间，重叠保存被拒绝。新版还原旧版记录并保存后，回退旧版可预览并保留新版记录。再次切回新版后，还原并再次保存成功，恢复记录已清除，原文件逐字节还原，含 UTF-8 BOM 和 CRLF。

**第三批开发版已完成本批实测范围内的验收。** 2026-12-18 19:26:39 使用随包 SDK `0.2.22` 构建，零警告。开发版 EXE 的 SHA-256 前缀为 `EC453D855217DC66`，嵌入资源的哈希前缀为 `E3157BCDBF21F261`。

- 桌面默认组和 `-SaveBatch` 通过。`editor.changes` 使用模拟桥，8/8 通过。`editor.test.cjs` 启用随包编译器对照，234/234 通过，零跳过。
- `solutionpoints` 单项复跑通过，完整 Worker 复跑 34/34 通过，含 `recovery` 13/13。将需求从「积分按原值返回」改成「最高返回 20」后，复测拒绝了仍声明旧需求的 `zan-accept`，任务保持待复核。
- **积分接口补验**　首轮由 Node 回放控制器响应。本轮用随包 `zan-mvc` 生成路由并注册到 Zan.Web，测试服务仅监听 `127.0.0.1` 的随机端口。Node 用 `fetch` 实际请求 `GET /api/points`，六次成功响应的正文均与直接调用控制器的输出逐字一致。字段从 `legacy_points` 改为 `reward_points` 后，针对 37、0、缺字段三种输入，旧前端读到 `[0, 0, 0]`，修正后读到 `[37, 0, 0]`。
- **身份与错误响应**　首次请求因缺少身份返回 401。测试保留 MVC 默认登录要求，用隔离夹具提供测试身份。未登录返回 401、未知路径返回 404、方法不匹配返回 405，均通过。未验证真实业务身份认证或真实模型。
- **复测积分接口**　在工程根目录用 PowerShell 7 运行 `./tests/agent.worker.ps1 -Sdk (Resolve-Path ./bin/sdk).Path -Scenarios solutionpoints`。单独运行 `node tests/worker/solutionpoints.cjs --http` 只回放样例响应，不经过 Zan 路由。
- 真实开发版桌面回归中，`-Solution`、`-AgentImpact`、`-AgentTask` 分别有 20、14、10 个 PASS 项。`-Solution` 覆盖跨项目调用和关联文档的新增与删除，包括文件等长、修改时间不变时新增调用。还核对了带 BOM 源码的摘要和分页字节数，以及目录变化后拒绝过期分页游标。

**万文件磁盘对照**　2026-12-18 在同一台机器上交替运行 5 对，每对先旧版再新版。每轮在 100 个目录中各写入 100 个 Markdown 文件，每版启动 5 次、无改动刷新 25 次。未清理系统缓存。下表列出中位数，刷新按每版全部 25 次统计。CPU 时间和峰值工作集只统计主进程，不含 WebView2 子进程。

| 指标 | 第二批 `29356507` | 第三批 `EC453D85` |
| --- | ---: | ---: |
| 启动至 `src/App.zan` 成为活动文件 | 1423 ms | 1337 ms |
| 启动至文件树首次可见 | 1250.2 ms | 1185.3 ms |
| 首开 `wb_list_files` 调用次数 | 2 | 1 |
| 点击刷新至文件树完成布局 | 49.3 ms | 34.6 ms |
| 刷新中的清单 RPC 耗时 | 46.4 ms | 31.8 ms |
| 新增文件后刷新 | 52.2 ms | 39.4 ms |
| 删除文件后刷新 | 56.1 ms | 41.0 ms |
| 每轮主进程累计 CPU 时间 | 625 ms | 453.1 ms |
| 每轮主进程峰值工作集 | 111.68 MiB | 70.21 MiB |

页面 16 ms 定时器在启动期间的最坏间隔从 424.2 ms 增至 453 ms，交互期间每轮最大间隔的中位数从 18 ms 增至 22 ms。原生窗口 `WM_NULL` 采样旧版 427 次、新版 414 次，均无超时。原始 453 ms 样本的原因尚未确定。

**独立启动诊断**　另用 `-DiskTreeDiagnostics` 提前采样，新旧版各启动 3 次。新版三轮分别记录到 419、428、425 ms 的页面长任务。旧版首轮未记录到长任务，后两轮分别记录到 462、429 ms。这五次长任务都在首次发出 `wb_list_files` 请求前结束。六轮共采集 201 次原生窗口 `WM_NULL` 响应，零超时。具体耗时的初始化步骤仍待排查，不能用这组独立样本给原始 453 ms 间隔归因。

**第三批字体对照**　在同一台机器上使用相同的万文件工程，分别在隔离页面中做两组单变量对照，每组各跑 4 对。以下时间为页面启动时首个主线程长任务的中位数，每组均与各自的默认配置比较。

- 预加载 Codicon 图标字体后，字体请求提前，长任务从 421 ms 变为 420.5 ms，未见明显改善。产品不采用这项预加载。
- 将 `--font-sans` 的首选字体改为本机已安装的 Microsoft YaHei UI 后，长任务从 420.5 ms 缩短到 376.5 ms。启动时仍有长任务，字体变更对排版的影响和跨机器表现尚未验证，默认字体保持不变。

**离线升级与回退通过。** 旧版 `29356507` 和新版 `EC453D85` 各用一份独立的 SDK `0.2.22`，每份 24,881 个文件。脚本首轮在 Windows 上过早读取了进程路径。修复这处竞态后完整复跑，五次真实桌面启动均加载嵌入资源并正常退出。

1. 旧版保存工程，脚本捕获并回放真实的关联保存记录。
2. 新版副本损坏，脚本在启动前拒绝使用它。旧版重新打开同一工程，仍能预览待恢复记录。
3. 修复新版副本后，新版还原旧版记录并保存。脚本捕获并回放新版记录。
4. 回退旧版，核对新版记录的清单和版本，保留记录。
5. 再进新版，还原并再次保存，确认恢复记录已清除。

待恢复期间重叠保存被拒绝，还原后原文件的字节（含 UTF-8 BOM 和 CRLF）完全一致。脚本负责切换目录、拒绝损坏文件及新版 EXE 与旧版资源混搭。此次验证使用真实记录回放，未强杀进程，也未验证自动更新。

**复测本批升级**　在已安装 WebView2 的 Windows 上使用 PowerShell 7.3 或更高版本，从工程根目录运行。将 `-OldDir` 换成第二批开发版所在的本地目录。新旧目录都需包含各自配套的 `ZanAgent.exe`、`web_assets.bin` 和 `WebView2Loader.dll`。示例使用第三批冻结的哈希前缀。

```powershell
./tests/editor.upgrade.ps1 -OldDir './baseline/29356507' -NewDir './bin' -Sdk './bin/sdk' `
    -NewExeSha256 'EC453D855217DC66' -NewAssetsSha256 'E3157BCDBF21F261'
```

**第二批开发版验收已完成。** 2026-12-18 18:52:03.755 冻结，使用随包 SDK `0.2.22` 构建，零警告。最终开发版 EXE 的 SHA-256 前缀为 `29356507ED2EA2DB`，嵌入资源的哈希前缀为 `E0728858A71C893C`。本记录仅对应开发版验收，不代表正式发布。

**嵌入资源桌面回归**　`-SaveBatch` 连续两轮均通过 12/12 项检查。`-Recovery`、`-ExitGuard`、`-Solution`、默认组、`-AgentTask` 和 `-AgentImpact` 也全部通过。

**并发预览修复**　旧版在预览保存记录（`inspect`）与读取源码或写入进度文件并发时，曾误报 `agentActive` 或 `pendingSave`。修复后，最终开发版两轮检查中的并发请求均在首次响应时成功，无需重试。Windows 真实双实例的写入、还原和清除互斥由 Worker `recovery` 第 12、13 项验证。

| 范围 | 第一批 | 第二批 |
| --- | --- | --- |
| Worker | 全量 33/33，含当时的 `recovery` 9/9 | 全量 33/33，扩充后的 `recovery` 13/13。下表第 10 至 13 项覆盖的三类缺陷在第一批均可复现，修复后全部通过 |
| 桌面与焦点 | 6 组通过。默认组首次失败，复跑通过。后续定位到首个文件加载与 `Esc` 关闭草稿恢复对话框的焦点竞态 | 修复后，源码版默认组连续 3 次通过，覆盖首个文件延迟加载和关闭后保留新焦点 |
| 前端与编译器 | 新增同名变量遮蔽与 `var` 延迟推断用例 | 单元测试 234/234 通过，随包编译器对照通过 |
| 交互回归 | — | `editor.changes` 8 组及 `browser`、`workspace`、`explorer` 通过。HTTP 复核覆盖读取失败、摘要变化、焦点保留和重试 |

`process` 核对命令超时、取消、进程清理、暂存还原和 UTF-8 输出。`mergeconflict` 核对重叠任务拒绝、过期进度、清单写入失败时的日志回滚和重载。`quality` 使用本地模拟模型核对 SDK 技能组合、上下文隔离和仅构建时的证据边界，无法据此推算真实任务成功率。

**第二批 `recovery` 的 13 个通过项**　测试在隔离工程和用户目录中核对文件字节、内存草稿与恢复记录。中断用例强制结束写入进程，再由新进程或已打开的另一实例检查同一工程。

| 子项 | 已核对的行为 |
| --- | --- |
| 1. 共享草稿 A/B/C | 用户保存 C 后，拒绝用 B 覆盖 C 或临时验证 B。仍可保存无冲突的其他文件，放弃冲突草稿后读到 C |
| 2. 正常临时验证 | 修改、新增、删除后还原原始字节和 BOM，清除记录，保留内存草稿 |
| 3. 验证期间手动修改 | 报告冲突并保留用户改动，还原其余文件 |
| 4. 临时验证中断 | 重启后区分新增、修改和删除，拒绝过期版本及外部改动，重新核对后恢复原件 |
| 5. 待恢复时拦截和保留 | 拒绝重复写入、任务验证、测试和启动托管。确认保留后磁盘内容不变，清除记录 |
| 6. 正式提交 | 一组完成新增、修改与删除，清空已提交草稿和记录 |
| 7. 提交失败后重试 | 只读文件导致提交失败，回滚并保留草稿，解除只读后重试成功 |
| 8. Agent 正式提交中断 | 在 180 个文件只写入一部分时终止进程，重启后区分已写入与未变更项，整组还原 |
| 9. 编辑器关联保存中断 | 通过原生保存接口中断同规模写入，核对待恢复保护、版本和还原后的文件清单 |
| 10. 读取后首次写入 | Agent 读 A 后用户保存 C，拒绝用 B 覆盖 C。重新读取 C 后可生成并提交新版本 |
| 11. 选择删除后撤回 | 只提交 X 的删除，撤回后 X 仍已删除且不再列入草稿，Y 恢复到第一次编辑并可独立提交 |
| 12. Windows 双进程还原保护 | 临时验证期间，另一实例不能写入或执行还原（`restore`）。强制结束占用进程后，另一实例可重新预览并还原 |
| 13. Windows 双进程清除保护 | 临时验证期间，另一实例的写入和“保留磁盘版本并清除记录”（`keep`）请求均被拒绝。强制结束占用进程后，原记录仍可用于还原 |

在 PowerShell 7 中用 `& ./tests/agent.worker.ps1` 复测完整 Worker 套件，追加 `-Scenarios recovery` 可单独复测上表。桌面 `-Recovery` 检查本地编辑器草稿副本，和这里的 Worker `recovery` 分开验收。

前端语义用例中，`var saved = lookup.Pick(saved)` 的右侧读取外层同名变量或字段，声明后的引用指向新局部变量。延迟推断需保留声明位置选中的重载，直接调用与回调引用分别统计。运行 `node --test tests/editor.test.cjs` 可检查前端行为。先将 `ZAN_EDITOR_SEMANTIC_COMPILER` 设为 `zanc.exe` 的绝对路径，才会额外运行 `shadowed initializer compiler controls`，对照两组有效代码和四组错误代码的编译结果、错误码与行号。

### 环境准备
在工程根目录用 Git Bash 执行 `bash scripts/build.sh` 构建开发版。即使已有 `bin/sdk`，也需要 **Python 3.11 或更高版本**。构建脚本依次检查 `python3`、`python`，在 Windows 上要求原生 Windows 解释器。`scripts/build_transaction.py` 只用 Python 标准库，无需安装第三方 Python 包。默认优先使用 `bin/sdk/toolchain` 中的编译器，再检查 `ZAN_HOME`、同级的 `../zan-lang` 和 `PATH`。可用 `ZANC` 指定编译器。

Windows 下使用 Python 3.11 及以上版本执行 `python scripts/stage_sdk.py --sdk ../zan-lang` 组装或更新随包工具，必要时用 `--gdb` 指定实际的 `gdb.exe`。退出使用该 SDK 的程序后再更新。脚本只替换含 `.zanagent-sdk` 标记的目录。组装 Windows x64 工具并保留 SDK 已提供的各目标平台库。跨平台签名和部署可能还需要相应厂商工具、证书及设备。

### 复测开发构建保护

在 Windows x64 工程根目录使用原生 Python 3.11+ 和 Git Bash（`%ProgramFiles%/Git/bin/bash.exe`）。系统临时目录须位于工程外。`tests/build.safety.py` 为每次调用创建独立的 `zan-build-check-*` 目录，在副本中注入故障并在退出时尝试清理。按需分别运行以下命令。

```powershell
python -B tests/build.safety.py
python -B tests/build.safety.py --real
```

- **默认模式**　用系统的 .NET Framework 64 位 `v4.0.30319/csc.exe` 编译 `tests/build.stub.cs`，配合真实构建脚本控制故障和中断时点。需要 `bin/sdk/VERSION` 和 `bin/sdk/toolchain/WebView2Loader.dll`。默认 `busy` 用例占用 `bin/web_assets.bin`，第六批的 EXE 占用检查另行执行。
- **`--real`**　复制当前工程的 `src`、`web` 和 `bin/sdk`，用真实编译器构建并执行 `--version`。请预留完整副本与编译所需空间。编译中删除输入的用例以 SDK `0.2.22` 生成的 `ZanAgent.exe.obj` 为触发信号，更换 SDK 后需核对这一时点。
- **旧版对照**　任一命令可追加 `--baseline 'D:\fixtures\old-project'`，将示例路径换成保留原目录结构的可信旧工程根目录。脚本要求旧 `scripts/build.sh` 的完整 SHA-256 与内置的 `044809EA` 基线一致。`--real --baseline` 仍用当前工程的源码和 SDK 副本，仅复现旧脚本的许可冲突和编译失败两组对照。该入口不接受只有 EXE 和资源文件的目录。

这些命令针对开发构建，不启动工作台窗口，也不验收发布包、桌面交互或运行性能。

### 开发构建失败或中断后怎么办

先保存工作，退出正在使用目标文件的工作台。同一工程的开发和发布构建共用一把锁。遇到 `Another process holds the build lock` 时，先确认其他构建及其编译、打包子进程是否仍在运行。即使启动构建的脚本已退出，子进程也可能仍持有锁。等它们结束再重试，无需删除文件解锁。

开发构建在 `bin/.zan-build-*` 独立目录中打包网页并编译，核对输入、嵌入资源和安装目标后才逐个替换文件，主程序最后替换。受保护的文件包括 `src/WebAssets.zan`、`src/web_assets.bin`、`bin` 下的主程序与 `web_assets.bin`、`bin/licenses` 下的 `monaco.txt` 和 `ThirdPartyNotices.txt`，Windows 还包括 `bin/WebView2Loader.dll`。替换期间其他程序可能看到新旧文件混用，请等构建成功退出再启动或复制产物。

- **正常报错退出**　打包或编译失败时，尚未安装本轮产物。安装途中失败时，脚本会尝试还原尚未提交的整组文件。先查看最后的报错，排除文件占用、空间不足或输入变化后再运行 `bash scripts/build.sh`。若提示恢复失败，请按下方冲突步骤处理。
- **进程被终止或断电**　保留 `bin/.zan-build-transaction` 和现场文件，确认没有其他写入后，在同一工程重跑 `bash scripts/build.sh`。脚本先核对记录与目标文件。`pending` 表示尝试撤回未提交的替换，`committed` 表示核对并保留已提交版本。恢复成功后会继续构建。看到 `Restored previous development build.` 仅表示已还原上一版，还要检查本轮退出码。断电后的数据完整性没有保证。
- **临时目录残留**　处理完事务记录后，脚本会尝试清理名称和 `.owner` 标记均与本工程、该目录匹配的构建临时目录。不要在里面存放手工备份。遇到 `Preserving unverified scratch` 时，保留现场并核对路径和归属，勿按通配符删除。
- **外部修改或记录冲突**　如果提示本地许可内容不同、目标被外部改写、记录损坏或备份缺失，先停用该目录的产物。将报错、现有文件和完整事务目录（如有）另存到工程外，逐项核对来源与 SHA-256。不要删记录、手改备份或用单件覆盖来绕过检查。无法确认时，保留现场，在新的独立工作目录用可信源码和配套 SDK 重建。

`bash scripts/build.sh --publish` 也会先检查并处理遗留的开发构建记录。发布时直接更新 `src` 下的两份生成文件和 `bin/publish` 中的发布产物，上述整组回滚保护不覆盖这些发布写入。发布失败后请排除问题并完整重建，再按下节打包验收。开发版桌面测试不能替代发布包验收。

### Windows x64 内部候选包

在 Git Bash 运行 `PACKAGE_DIR=artifacts bash scripts/publish_package.sh --zip`，得到 ZIP 和同名 `.sha256`。不传 `--zip` 保留 tar.gz 格式，默认目录为 `dist`。需要 Python 3.11 或更新版。用 PowerShell 的 `Get-FileHash -Algorithm SHA256 <压缩包路径>` 对照校验值，完整解压到可写的短路径，例如 `D:\Apps`。只复制程序文件会缺少网页资源和工具链。

开发构建保留在 `bin`，`bash scripts/build.sh --publish` 使用 `--publish -O2 --define PUBLISH` 和 Windows GUI 子系统，产物在 `bin/publish`。SDK 0.2.22 对可空字符串读取长度存在异常，当前仅此版本追加 `--no-strict-null`。升级时需重跑编译和 `tests/agent.worker.ps1 -Publish`，其中 `stale` 检查 SDK 包路径能否传给编译器。`--version` 用于脚本区分 `development` 与 `publish`。应用版本沿用 `WebUpdater.CURRENT_VERSION`，同版本候选包请用摘要区分。

打包脚本可加 `--no-build` 复用匹配的发布构建。脚本校验编译器、源码、网页、应用文件和 SDK 目录结构。变更 SDK 标准库或包后请完整重建。压缩包只带空的 `templates` 和 `packages` 扩展目录，排除个人模板、共享包、用户设置和运行时编译缓存。打包前请保持 `bin/sdk` 为干净的受管副本。当前用于内部验证，分发前请核对 SDK 及第三方许可。

在 Windows PowerShell 7 下运行 `./tests/editor.delivery.ps1 -Archive <ZIP 路径>`，验收本机生成的可信候选包。脚本隔离用户配置与 SDK 环境，在临时目录中解压，启动真实发布窗口并验证工程运行。需要可用的交互式桌面与 WebView2 Runtime。

### 开发模式桌面回归

**跨窗口编辑保护**　在 Windows 上保存工作并退出其他 ZanAgent 实例。从仓库根目录用 PowerShell 7、Node.js、WebView2 和 `bin/sdk` 依次运行以下命令。每组独占桌面，自动新建和清理独立工程。前两条只可另加 `-Executable` 指向配有同目录 `web_assets.bin`、`WebView2Loader.dll` 的开发版 EXE。不要混用 `-UseWebSource`、`-Bundled` 或其他模式。

```powershell
pwsh -NoProfile -File tests/editor.project.ps1 -EditLease
pwsh -NoProfile -File tests/editor.project.ps1 -EditLeaseWorker
node tests/editor.recovery-shared.cjs
```

第一组检查首次登记前的提交、保存所选、`/check`、兄弟文件、部分和完整撤销、恢复空检查点。第二组默认在 Worker 审查期间登记。仅运行第二组时可将环境变量 `ZAN_EDIT_LEASE_WORKER_EARLY` 设为 `first` 或 `auto`，分别在补丁前或语法检查后登记，测完取消设置。核对 `receipts` 和最终 `pass`，`ready` 只表明窗口就绪。

第三组用[共享草稿夹具](tests/editor.recovery-shared.cjs)隔离用户配置，强制结束本轮 A，检查 B 的恢复、输入和工程隔离。核对 `adopted`、`cleanup` 和 `pass`。三组均从随包资源提取入口页并加入测试探针，产品脚本从 EXE 加载。

桌面测试 `tests/editor.project.ps1 -Templates` 验证迁移后的 SDK 和模板，`-Layout` 检查窄窗口、面板拖动、尺寸恢复、键盘操作和焦点。`-Responsiveness` 在 Windows 隔离工程中对照 WebView2 和 Chrome 的文件刷新、删除和批量附件操作。它还会在 1,500 个文档中连续搜索三次，核对命中路径、原生窗口往返时间和页面定时器间隔，并验证超过 1 MiB 的文件写入顺序与中止通知。`-ChatPerformance`、`-TreePerformance`、`-IndexPerformance`、`-Responsiveness` 和 `-Workflow` 都会在测试进程外每隔约 40 毫秒向测试窗口发送一次 `WM_NULL`，分别报告成功回复的最大延迟、耗时达到 200 毫秒的成功回复数和系统调用失败次数。计时包含采样线程本身的调度延迟。连续两次达到 200 毫秒或调用失败，以及样本不足，都会让测试失败。`-ColdStarts 10` 在同一隔离工程中重新启动十次，逐次验证内嵌资源加载、编辑器打开源文件、文件树显示和窗口正常退出。加 `-PortConflict` 会由测试进程独占首选端口，检查应用能否自动换端口并打开同一个工程。仅开发模式可通过环境变量 `ZAN_DEV_PORT` 指定首选本地端口，范围为 45000 到 59999。默认随机选择，绑定失败会重试。测试结束后自动清理工程，日常运行不启用采样。

`tests/editor.project.ps1 -ChatPerformance` 在隔离工程写入 160 条含代码块的会话记录，用 WebView2 三次切换到长会话，记录末条消息可用时间、16 毫秒计时器的最大间隔、消息节点数和无变化刷新返回的 `context` JSON 字节数。字节数不含任务、日志等其他面板数据。脚本双向翻页并校验顺序、阅读位置、输入选区、翻页重试和过期响应，还会模拟流式事件检查回看行为，不调用模型。

`tests/editor.project.ps1 -TreePerformance` 在隔离的 WebView2 工程文件清单里追加 100 个目录下的 10,000 个内存条目。它记录从点击文件面板到当前文件行可用的时间、实际挂载行数、筛选和清空、折叠展开、连续 12 次方向键、滚动到中部的耗时，以及 16 毫秒页面定时器的最大间隔。交互检查覆盖键盘定位、离屏文件重名、菜单焦点、诊断和刷新时的未保存内容。该测试不测量一万个物理文件的磁盘枚举耗时。

**磁盘文件树复测**　在 Windows 上退出所有 ZanAgent 实例，从工程根目录用 PowerShell 7 分别运行以下命令。三项都使用开发版随附的资源，默认测试 `bin/ZanAgent.exe`。可单独加 `-Executable` 指向另一版 EXE，同目录须有配套的 `web_assets.bin` 和 `WebView2Loader.dll`。不要与 `-UseWebSource` 或其他测试开关合用。

- `./tests/editor.project.ps1 -DiskTreeCompatibility` 在独立工程中检查 `wb_list_files` 返回的工程根、中文及特殊字符路径、空目录、非空目录和子工程信息，不计时。
- `./tests/editor.project.ps1 -DiskTreePerformance` 用 Node 在隔离副本的入口页加入计时脚本。每轮在启动应用前生成 10,000 个磁盘 Markdown 文件，测量首开、5 次无改动刷新及新增和删除文件后的刷新，并检查焦点、滚动位置和未保存内容。脚本输出 JSON，含构建哈希、页面计时、主进程采样和窗口响应。
- `./tests/editor.project.ps1 -DiskTreeDiagnostics` 使用相同的万文件磁盘工程，只测启动。在隔离副本的页面头部开始采样，记录 16 ms 定时器与动画帧间隔、页面长任务、资源加载、首次清单请求及文件树首次显示的时间。每次命令启动一次，结果单独统计，不计入上面的性能对照。

`tests/editor.project.ps1 -IndexPerformance` 在隔离的 WebView2 工程中增加 300 个 Zan 源文件。它测量首轮建索引、三次无改动刷新和单文件等长修改，核对未保存内容、定义位置、移除符号、长注释和超出批次容量后的续读。`reads` 是源码请求数，`bodies` 是返回的源码份数。文件清单另计。每批最多核对 32 个文件，源码预算 384 KiB。刷新仍从磁盘读取文件并核对 SHA-256，编辑器复用内容相同的文本，摘要随内存索引一同清除。单个超出预算的文件单独读取。

#### 同一进程连续交互长测

在安装了 WebView2 Runtime、Node.js 和 PowerShell 7.4+ 的 Windows 上，先保存工作并退出所有 ZanAgent 实例，独占桌面。从工程根目录运行以下命令，示例使用随包 SDK 和默认的 `bin/ZanAgent.exe`。

```powershell
$env:ZAN_HOME = (Resolve-Path 'bin/sdk').Path
pwsh -NoProfile -File tests/editor.project.ps1 -SoakMinutes 15
```

`-SoakMinutes` 接受 0.1 至 1440 分钟，建议先用短时运行检查入口，再用 10 至 20 分钟或更长时间观察趋势。仅可另加 `-Executable` 指向另一份开发版 EXE，同目录须有配套的 `web_assets.bin` 和 `WebView2Loader.dll`。脚本核对 EXE 内含该资源包，只在隔离副本的入口页注入 `tests/editor.soak.js`。不能与 `-UseWebSource`、`-KeepOnFailure` 或其他测试模式合用。

- **负载与计时**　脚本先在临时工程生成 1,500 份 Markdown 文件，只启动一次工作台。预热两轮后开始计时，到时完成当前轮再关闭。每轮编辑 `App.zan`、清空并撤销，带着未保存修改筛选文件、全文搜索，依次打开、预览和关闭 15 份文档，核对正文、焦点和未保存内容，最后撤销回原文并等待 750 ms。连续 100 轮遍历全部文档，`documentsVisited` 包含预热轮。计时时长含轮间采样和等待，`workMs` 只计当轮交互。
- **对照与异常**　标准输出按行给出 JSON，比较时保留完整输出、错误和退出码。`checkpoint` 记录阶段、逐次响应、16 ms 页面定时器最大间隔、`WM_NULL`、主进程累计 CPU、峰值工作集，以及主进程和可识别的 WebView2 子进程的工作集、私有字节和句柄数。至少完成 10 轮正式交互才输出首尾各 5 轮的 `medians`。每个区间至少需要 10 个 `WM_NULL` 样本。调用失败或回复耗时达到 200 ms 记为一次异常，同一区间连续两次异常会使测试失败。单轮等待页面报告上限为 60 秒。
- **如何解读**　按相同机器、脚本、时长和负载阶段比较。窗口以隐藏方式启动，页面计时受调度影响，焦点检查限于页面内。WebView2 只在检查点采样，短命进程可能漏采，合计工作集可能重复计算共享页，`available=false` 表示无法取样。短测或首尾差值都不足以判定长期稳定性或内存泄漏。
- **退出与清理**　正常路径通过标题栏关闭，核对退出码、源文件和文档内容。检查 `closed` 及 `cleanup` 记录，确认主进程退出、隔离目录删除，并核对已跟踪的 WebView2 进程是否退出。未跟踪到进程时 `remainingWebViews` 为 `null`。失败也会尝试清理，强制终止脚本可能留下临时目录。请先核对具体路径和进程归属，勿批量删除临时目录或结束同名进程。

### 构建应用
```bash
bash scripts/build.sh
```

### 单文件快速语法检查
```bash
zanc src/App.zan --gen-meta /dev/null   # macOS / Linux
zanc src/App.zan --gen-meta nul         # Windows
```

### 开发模式前端热重载
非 `PUBLISH` 宏编译时自动启用开发模式，优先读取磁盘前端目录（可通过环境变量 `ZAN_WEBROOT` 指定），保存前端文件后自动刷新 WebView。
