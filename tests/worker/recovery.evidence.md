# 总目录旧搜索结果跨工程访问验收

2026-12-18，Windows，随包 Zan SDK 0.2.22，开发版 Worker。旧版取自原生修复前的隔离源码快照。新版取自冻结后的工作区源码。两次使用相同的 `recovery` 测试和入口。

| recovery 子项 | 旧版 | 新版 |
| --- | --- | --- |
| `solution old hits live` | 失败 | 通过 |
| `solution old hits live without manifest` | 失败 | 通过 |
| `solution old hits pending` | 失败 | 通过 |
| `solution old hits pending without manifest` | 失败 | 通过 |
| `solution sibling writes and retry after restore` | 通过 | 通过 |
| 原有 13 项 | 13 通过 | 13 通过 |
| 合计 | 14 通过，4 失败 | 18 通过，0 失败 |

## 触发条件与观察

总目录 Worker 先执行全文搜索，保留 `server` 和 `frontend` 的真实命中路径。另一 Worker 在同一隔离用户目录下，用 `StageToDiskForProbe()` 暂存 `server` 的修改、新增、删除。分别在持有进程仍活动、强制结束持有进程后存在待恢复记录时，复用原窗口的命中路径。每种状态各测一次保留和暂存删除 `server/zan.proj`。

旧版四项的首个失败断言均为 `read must reject the active child probe` 或 `read must reject the interrupted child probe`。夹具在断言前收集了各原生处理函数的返回值和实际文件内容。下表中的文本均为测试数据。

| 操作 | 旧版实测 | 新版通过的断言 |
| --- | --- | --- |
| 打开旧命中、查询状态 | 返回 `agent` 与摘要，文件大小为 5 | 拒绝，未返回正文、摘要或文件状态 |
| 打开暂存新增、删除项 | 新文件返回 `new`，删除项报 `missing` | 均拒绝，未误报文件丢失 |
| 使用旧摘要保存 | 返回冲突并披露暂存摘要 | 拒绝，未返回冲突或暂存摘要 |
| 使用匹配摘要单写 | `wb_write_file` 写入 `single`，`wb_lsp_save` 写入 `editor` | 两个入口都拒绝，暂存字节不变 |
| 兄弟文件排在首位的混合批保存 | `frontend` 写入 `partial`，`server` 写入 `batch` | 整批拒绝，两个工程均无部分写入 |
| 跨根复制 | 文件和目录副本均含 `agent`，反向复制重建了暂存删除项 | 三项均拒绝，无目标副本或复制残留 |
| 重新搜索 `agent` | 清单存在时返回 `retry`，清单暂存删除时命中暂存正文 | 两种状态均未返回受保护的命中 |

新版四项还核对了子工程恢复记录逐字节不变、兄弟单写和总目录独立批保存可用。正常回滚或按版本恢复后，同一总目录进程能重新打开原文件、搜索、跨根复制、单写和混合批保存。独立正向对照在强制结束持有进程后、恢复之前只操作无关文件，恢复清单与源文件后再验证上述正常操作。

测试直接调用编辑器和文件树对应的原生处理函数，覆盖磁盘效果与返回协议。未操作桌面界面。旧版只执行了 `recovery`，退出码 1。两版的原生输入在 `WorkbenchRouter`、`EditorSaveBatch`、`EditorSaveOwner`、`DapClient`、`LspClient` 和 `RpcStdioTransport` 六个文件上有差异，未单独拆分各文件的影响。

## 新版完整回归

开发版单次构建，默认 34 组全部通过，0 失败，退出码 0。将 `recovery` 提到首位，其余组保持默认顺序。以下各组均已按运行日志与默认名单逐项核对。

| 执行顺序 | 通过的场景 |
| --- | --- |
| 1–9 | `recovery`、`publish`、`sync`、`stale`、`recheck`、`fields`、`resources`、`points`、`solutionpoints` |
| 10–18 | `quality`、`process`、`parallel`、`mergeconflict`、`combined`、`incomplete`、`batch`、`testfix`、`reviewfix` |
| 19–26 | `gatefix`、`gatefail`、`partial`、`newtest`、`success`、`noop`、`badpatch`、`failed` |
| 27–34 | `failedtest`、`invalid`、`external`、`pending`、`rework`、`graph`、`suite`、`cancel` |

## 复验

在工作区根目录使用 PowerShell 7 执行。以下命令按本次顺序运行当前版本。仅复验恢复行为时将 `-Scenarios` 的值改为 `recovery`。

```powershell
$env:ZAN_HOME = (Resolve-Path 'bin/sdk').Path
./tests/agent.worker.ps1 -Scenarios recovery,publish,sync,stale,recheck,fields,resources,points,solutionpoints,quality,process,parallel,mergeconflict,combined,incomplete,batch,testfix,reviewfix,gatefix,gatefail,partial,newtest,success,noop,badpatch,failed,failedtest,invalid,external,pending,rework,graph,suite,cancel
```

## 输入校验

两版各有 73 个参与编译的 `src` 下的 `.zan` 文件，排除 `App.zan`。将相对 `src` 的路径统一为 `/` 分隔，拼接一个空格和小写文件 SHA-256，用 `StringComparer.Ordinal` 排序，以 LF 连接且结尾无换行，再对 UTF-8 字节取 SHA-256。

| 输入 | SHA-256 |
| --- | --- |
| 旧版原生源码集合 | `DEB45DD6DA09762AAEFEA6D6B7B8334FFC1D491D2E76AA80797C6749F1ECB824` |
| 新版原生源码集合 | `EA97F04CEF68F065EE69E4CA48511735CBA93F505D2CCF92F7FDB8DD2E942D57` |
| `WorkerRecovery.zan` | `7A6A92252945B4C2479064F24CFF5C07D13848580D3820E426539DD07F139CEC` |
| `recovery.cjs` | `9127D7499E9D9D8DE0DB85350FB91D3B5B476251CA6BC96CE1088A8287D1B553` |
| `verify_agent_worker.zan` | `BD3AF7FBFCF507474BB9D46DA222A6A7988D2B6EB9437B1D1CDEE43C14557FF6` |
| `WorkerIntegration.SolutionPoints.zan` | `F17832979F2FB3E2DA22F01AA526B780E1F1148B6516C7B09E8C92A84DE43653` |
| `agent.worker.cjs` | `ECEC8B5D9D2E7033F6759CF01E02F5CD47C7B55EF2AA786D98819930294D750D` |

## 反向补验　总目录批保存中断，子工程窗口仍打开

2026-12-18，随包 SDK 0.2.22，开发版 Worker。上面的 18 项对照保留原始结果。本次在含 `EditorSaveBatch.ParentPending` 的版本上新增 `solution interrupted parent save protects open child`，未在旧快照运行这一项。

同一隔离用户目录内，两个 Worker 分别打开 `server`、`frontend`，用原生入口读出各自 `src/change.txt` 的原文和摘要。第三个 Worker 从总目录调用 `WorkbenchRouter.HandleSaveBatch`，依次修改 `notes.txt`、`server` 的 3 个已有文件，再新增 180 个文件。Node 观察到新增文件落盘后，仅通过本次创建的保存进程句柄强制结束它。要求保存未返回、4 个修改均已落盘、新增项落盘数介于 1 和 179 之间，且只留下总目录的恢复记录。

| 检查点 | 本次实测 |
| --- | --- |
| 保存进程退出后，原 `server` 窗口 | 重读原文件、查状态、全文搜索、读已落盘新增文件、旧摘要编辑器保存、匹配摘要直接写和编辑器保存、双文件批保存共 8 项均返回 `ok:false` 和 `pendingSave:true`。未返回正文、摘要、文件状态、命中或批保存明细，未报冲突或丢失。 |
| 同一时段，原 `frontend` 窗口 | 读、查状态、搜索、编辑器保存和双文件批保存均成功。两个文件的最终内容分别为 `sibling saved`、`also saved`。 |
| 恢复前 | 子工程批保存中排首位的无关文件保持原值。总目录及 `server` 的中断现场和唯一恢复记录不变。重启总目录 Worker 后 `inspect` 返回 `editor`，184 项逐一符合实际落盘状态。 |
| 按版本 `restore` 后 | `notes.txt` 原文及 `server/src` 文件清单、原始字节还原，记录清除。原 `server` 窗口重读、查状态、搜索、直接写、编辑器保存和双文件批保存成功，逐文件核对最终字节。原 `frontend` 窗口仍可读取保存结果，`frontend` 两个文件的修改均保留。 |

本次使用同一份临时编译的 Worker。独立 `recovery` 通过 19 项，失败 0 项，退出码 0。随后按默认顺序运行全量，逐组核对日志，34 组全部通过，失败 0 组，退出码 0。全量中 `recovery` 的 19 项与独立运行一致。窗口由持续运行的独立 Worker 调用原生处理函数，未操作桌面 UI，未调用外部模型。以下命令可在工程根目录分别复验，两条脚本命令各自编译一次。

```powershell
$env:ZAN_HOME = (Resolve-Path 'bin/sdk').Path
./tests/agent.worker.ps1 -Scenarios recovery
./tests/agent.worker.ps1
```

本轮 73 个原生源码输入沿用上文集合校验算法。`verify_agent_worker.zan`、`WorkerIntegration.SolutionPoints.zan`、`agent.worker.cjs` 指纹与上表一致。

| 输入 | SHA-256 |
| --- | --- |
| 反向补验原生源码集合 | `3720D5B319AAB77F63B6948CB0A184B1956917371800BFF7CAE64978B08E600D` |
| `WorkerRecovery.zan` | `B9D66A0ADFE452661D28E099D0A8C62DCFA9EFBEFA3078462B251F2BB98FDC56` |
| `recovery.cjs` | `BAB4BCED9B6FDBFD9F33AF67529885CF218C8A7151D06F0B75A97E0212EE4E88` |
