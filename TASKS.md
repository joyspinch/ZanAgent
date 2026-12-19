# 任务台账 (TASKS.md)

> 本台账仅记录当前未完成项与待治理技术债；闭账即移出台账，摘要归档至 git 提交历史。
> 历史平账：早期基线 T-01~T-19 已全部完成并移出台账（详见 `c524c96`~`fe0e3bd`）；本轮 P1 跨平台与架构治理（macOS 拆包构建、安全启动、POSIX 跨进程锁、全平台 `EditorEdits`、后端核心单文件拆分、macOS/Linux 发布打包 T-21 与跨平台回归门禁 T-22）已全部闭账。

## 架构治理与单文件瘦身

- [ ] T-24 (P2): 拆分前端超大单文件：`web/editor.js`（9,483 行）、`web/style.css`（8,916 行）、`web/app.js`（7,407 行）、`web/zan-intellisense.js`（2,705 行）、`web/designer.js`（2,705 行）
- [ ] T-25 (P2): 精简 422 KB 的 `README.md` 为入口文档，将详细操作手册与冲突恢复规范拆入 `docs/`；评估裁剪 `web/assets/monaco/vs/language/typescript/tsWorker.js`（5.7 MB）
- [ ] T-29 (P2): 拆分剩余 3 个略超 1,200 行的工作台后端文件：`src/workbench/RunPublishService.zan`（1,550 行）、`src/workbench/LspClient.zan`（1,457 行）、`src/workbench/PublishConfigService.zan`（1,236 行）

## 产品能力演进

- [ ] T-26 (P2): 接通 `WebUpdater` 远程更新闭环（manifest 拉取、SHA-256/签名校验、安装包下载与 `App.zan` `checkUpdate` 实装）
- [ ] T-27 (P2): 放开 `web/zan-workspace.js:338` 方法级语义操作对重载、泛型、继承契约及委托绑定的支持
- [ ] T-28 (P2): 演进跨仓库自主编排层（多仓任务调度、本地 CLI/Git/MCP 联动）
