# 任务台账 (TASKS.md)

> 本台账仅记录当前未完成项与待治理技术债；闭账即移出台账，摘要归档至 git 提交历史。
> 历史平账：早期基线 T-01~T-19 已全部完成并移出台账（详见 `c524c96`~`fe0e3bd`）；P1 跨平台与架构治理（macOS 拆包构建、安全启动、POSIX 跨进程锁、全平台 `EditorEdits`、全仓后端 `.zan` 拆分至 ≤ 1,200 行收口、macOS/Linux 发布打包 T-21、跨平台回归门禁 T-22）、前端超大单文件拆分（T-24：`style.css`/`designer.js`/`zan-intellisense.js`/`app.js`/`editor.js` 全部模块化）及跨仓库自主编排层（T-28：多仓 DAG 调度、本地 CLI/Git/MCP 联动）已全部闭账。
> 近期编排深化闭账（`d881c7b`~`a092504`）：
> - `CrossRepoOrchestrator` 拆分为 `CrossRepoPlan.zan` / `CrossRepoOrchestrator.zan` / `CrossRepoOrchestrator.Ops.zan`（`40d51d0`）；
> - `LlmDriver.Tools.zan` 编排/Git/MCP 分发拆分为 `LlmDriver.Tools.Orch.zan`（`192ab50`，主文件 898 行）；
> - 前端编排拆分为 `app-orchestrator.js`（1,187 行）/ `app-orchestrator-view.js`（439 行）/ `app-orchestrator-mcp.js`（214 行）（`1be5d2b`、`3fa860b`）；
> - 新增 `orch_plan_batch_state` / `orch_plan_batch_remove` 批量状态更新与批量删除（自动清理悬空依赖）及前端多选工具栏（`086c53f`、`e150074`、`5d44f54`）、危险操作二次确认（`f91f4a1`）、JSC 行为单测 `tests/orch.web-ui.js`（`d881c7b`、`a092504`）与门禁 5 异步 FAIL 阻断校验。

## 当前待办

（当前无未完成项，所有 P1/P2 深度治理与演进台账已全部清零。）
