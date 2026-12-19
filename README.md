# ZanAgent (Zan Workbench)

基于自研 **Zan** 原生编译器与轻量 WebView 构建的本地 AI 编码工作台与多智能体自主研发引擎。

## 快速开始

### 构建开发版（Windows / macOS / Linux）

```bash
bash scripts/build.sh
./bin/ZanAgent --version
```

- 自动发现本地 `zanc` 编译器、标准库与拆包目录（支持 `ZANC`、`ZAN_HOME`、`ZAN_PACKAGES_PATH` 及相邻 `../zan-lang`、`../zan-packages-split`）。
- 开发模式默认支持前端热重载（`web/` 改动自动刷新）与事务化原子构建。

### 离线发布打包

```bash
# Windows (tar.gz / zip)
bash scripts/publish_package.sh --tar.gz
bash scripts/publish_package.sh --zip

# macOS (.tar.gz / .zip / .app / .dmg) & Linux (.tar.gz / .zip)
bash scripts/publish_package.sh --app
bash scripts/publish_package.sh --dmg
```

### 跨平台回归门禁

```bash
# 事务构建安全、并发锁与崩溃恢复门禁（Windows / macOS / Linux）
python3 -B tests/build.safety.py

# Worker 集成测试构建与运行（支持 --build-only / --publish / 场景名）
python3 -B tests/agent.worker.py --build-only
python3 -B tests/agent.worker.py recovery solutionpoints
```

## 核心能力

- **Agent Harness 事务化研发闭环 (`src/AgentEngine.zan`, `src/harness/`)**
  - **Agent 草稿与恢复（`MemVfs.zan`、`EditorSaveBatch.zan`）**　草稿支持内存快照与撤回。临时验证、选择提交和全量提交与编辑器关联保存共用工程级恢复记录。
  - **ChunkPatch 原子补丁引擎 (`ChunkPatch.zan`)**：支持精确匹配、缩进无关模糊匹配、行区间与大括号作用域置换，以及多文件原子批量提交。
  - **ZanLedger & TaskScheduler (`ZanLedger.zan`, `TaskScheduler.zan`)**：任务状态 WAL 持久化与无损冷重启恢复，DAG 拓扑依赖调度、文件级排他路径租约锁与严格行为验收门禁。
  - **多角色协同与熔断 (`RoleModelRouter.zan`, `WatchdogEngine.zan`, `CodeReviewer.zan`, `SelfHealingEngine.zan`)**：支持 Architect / Coder / Tester / Independent Auditor 分工路由、连续失败架构师升级会诊、独立审计返工闭环与异常熔断隔离。
  - **原生流式 LLM 驱动 (`LlmDriver.zan`)**：基于 `Zan.Net` 原生 HTTP/SSE 流式通信与工具调用循环，支持上下文自动压缩与真实 Token 计量。
- **原生 IDE 工作台 (`src/workbench/`, `web/`)**
  - **LSP / DAP 全真集成 (`LspClient.zan`, `DapClient.zan`)**：通过 stdio JSON-RPC 连接 `zan-lsp` 与 `zan-dap`，提供补全、悬停、跳转定义、引用、重命名、Code Action、断点与变量调试。
  - **离线 Monaco 编辑器与发布工作室 (`web/editor.js`, `PublishConfigService.zan`, `RunPublishService.zan`)**：内置 Monaco 编辑器、多平台发布打包（含 `.zrp` 资源归档）与项目脚手架创建（`ProjectScaffoldService.zan`）。
  - **离线符号与包知识库 (`KnowledgeIndex.zan`)**：索引 `symbols.json`、`gallery.json` 与官方包目录，为编辑器 AI 辅助提供零幻觉接地上下文。
- **本地安全网关 (`src/WebSecurity.zan`, `src/WebServer.zan`, `src/WebBridge.zan`)**
  - OS CSPRNG 128 位随机 Session Token 路由隔离（fail-closed）；
  - 本地 HTTP RPC 网关严格限制仅允许回环地址（`127.0.0.1` / `localhost`）CORS 访问；
  - 开发模式支持 `WebDevWatch` 前端热重载，发布模式物理禁用 DevTools 与右键菜单。

## 目录结构

```text
ZanAgent/
├── src/                    # Zan 原生后端（全部模块 ≤ 1,200 行）
│   ├── App.zan             # 应用入口、窗口宿主与布局持久化
│   ├── AgentEngine*.zan    # Agent 调度、Worker 池、草稿与动作分派
│   ├── WebBridge*.zan      # WebView IPC 桥接与全平台跨实例编辑同步
│   ├── WebServer.zan       # 本地 Token 隔离 HTTP/RPC 微服务
│   ├── harness/            # LLM 驱动、MemVfs、SafeExec、验收与调度核心
│   └── workbench/          # LSP/DAP、文件树、保存事务与构建发布服务
├── web/                    # 前端工作台界面、Monaco 编辑器与可视化设计器
├── docs/                   # 完整使用手册、编码导航规范与构建验证指南
├── scripts/                # 跨平台构建、事务驱动、SDK 装配与发布打包脚本
├── tests/                  # 跨平台构建安全、Worker 集成与编辑器回归测试
└── tools/                  # PackWeb 静态资源打包工具
```

## 详细文档

- [使用与托管开发手册](docs/user-guide.md) — 开始使用、模型与技能配置、记忆与磁盘占用、多项目协同、运行发布与托管开发工作流。
- [手动编码、冲突恢复与工程导航规范](docs/editor-and-navigation.md) — 编辑器保存锁与冲突恢复语义、LSP/DAP 集成、工程图谱与多实例协同规则。
- [构建、发布打包与验证手册](docs/build-and-verification.md) — 构建事务细节、Windows/macOS/Linux 发布规范、完整回归矩阵与验收记录。
- [任务台账](TASKS.md) — 当前活跃技术债与演进规划。
