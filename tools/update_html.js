const fs = require("fs");
let html = fs.readFileSync("web/index.html", "utf8");

// 1. Replace window controls with clean modern SVGs
const oldWinControls = `<div class="window-controls">
          <button class="win-btn" id="btnMin" title="最小化">-</button>
          <button class="win-btn" id="btnMax" title="最大化">[ ]</button>
          <button class="win-btn close" id="btnClose" title="关闭">&times;</button>
        </div>`;

const newWinControls = `<div class="window-controls">
          <button class="win-btn" id="btnMin" title="最小化">
            <svg width="10" height="10" viewBox="0 0 10 10"><path d="M1 5h8" stroke="currentColor" stroke-width="1.2" stroke-linecap="round"/></svg>
          </button>
          <button class="win-btn" id="btnMax" title="最大化/还原">
            <svg id="svgWinMax" width="10" height="10" viewBox="0 0 10 10"><rect x="1.5" y="1.5" width="7" height="7" stroke="currentColor" stroke-width="1.2" fill="none" rx="1"/></svg>
          </button>
          <button class="win-btn close" id="btnClose" title="关闭">
            <svg width="10" height="10" viewBox="0 0 10 10"><path d="M1.5 1.5l7 7M8.5 1.5l-7 7" stroke="currentColor" stroke-width="1.2" stroke-linecap="round"/></svg>
          </button>
        </div>`;

if (html.includes(oldWinControls)) {
  html = html.replace(oldWinControls, newWinControls);
}

// 2. Replace workspace selector with enhanced project drawer trigger
const oldWsSelector = `<div class="workspace-selector" data-no-drag>
          <span class="selector-label">工作区:</span>
          <div class="custom-select-wrapper">
            <select id="projectSelect" class="workspace-dropdown" title="切换当前聚焦的项目工作区"></select>
          </div>
          <button id="btnOpenAddProjModal" class="btn btn-xs btn-primary-soft" title="挂载本地工程目录">+ 挂载目录</button>
        </div>`;

const newWsSelector = `<div class="workspace-selector" data-no-drag>
          <span class="selector-label">工作区:</span>
          <div class="project-drawer-trigger" id="projectDrawerTrigger" title="点击管理与切换已挂载工程">
            <span class="proj-badge-icon">📦</span>
            <span class="proj-current-name" id="currentProjectBadge">主工程</span>
            <span class="proj-caret">▾</span>
          </div>
          <button id="btnOpenAddProjModal" class="btn btn-xs btn-primary-soft" title="挂载本地工程目录">+ 挂载</button>
          <select id="projectSelect" style="display: none;"></select>
          
          <!-- 精致工作区项目管理下拉面板 (Project Drawer) -->
          <div class="project-drawer-panel" id="projectDrawerPanel" style="display: none;">
            <div class="drawer-header">
              <span class="drawer-title">已装载工程工作区 (<span id="projectCountTag">1</span>)</span>
              <button class="btn btn-xs btn-outline" id="btnDrawerAddProj">+ 挂载新目录</button>
            </div>
            <div class="drawer-search-bar">
              <input type="text" id="projectSearchInput" class="drawer-search-input" placeholder="过滤项目名称或物理路径..." />
            </div>
            <div class="drawer-project-list" id="drawerProjectList">
              <!-- 动态渲染项目列表卡片 (包含当前选中高亮、物理路径、卸载按钮) -->
            </div>
          </div>
        </div>`;

if (html.includes(oldWsSelector)) {
  html = html.replace(oldWsSelector, newWsSelector);
}

// 3. Add context model switcher to composer
const oldComposerHints = `<div class="composer-footer-hints">
          <span>模式: <strong>自动闭环流水线</strong> (内存打补丁 &rarr; 门禁校验 &rarr; 通过自动落盘，失败自动回滚)</span>
          <span class="hint-shortcuts">Enter 发送 / Shift+Enter 换行</span>
        </div>`;

const newComposerHints = `<div class="composer-footer-hints">
          <div class="composer-model-switch-bar">
            <span class="model-switch-label">当前模型:</span>
            <div class="custom-select-wrapper">
              <select id="contextModelSelect" class="context-model-dropdown" title="上下文无缝实时切模型">
                <option value="deepseek-reasoner">deepseek-reasoner (深度推理)</option>
                <option value="deepseek-chat">deepseek-chat (通用快速)</option>
                <option value="gpt-4o">gpt-4o (全能多模态)</option>
                <option value="claude-3-5-sonnet">claude-3-5-sonnet (编码专家)</option>
              </select>
            </div>
            <span class="vision-indicator-pill" id="visionStatusPill" title="多模态识图状态">📷 识图: 关</span>
          </div>
          <span class="hint-shortcuts">Enter 发送 / Shift+Enter 换行</span>
        </div>`;

if (html.includes(oldComposerHints)) {
  html = html.replace(oldComposerHints, newComposerHints);
}

// 4. Enhance File Tree and Session Views with search filter inputs
const oldViewFilesSub = `<div class="sub-bar">
          <span class="view-title">工作区源码文件</span>
          <button id="btnRefreshFiles" class="btn btn-xs btn-outline">刷新文件</button>
        </div>`;

const newViewFilesSub = `<div class="sub-bar">
          <span class="view-title">工作区文件</span>
          <button id="btnRefreshFiles" class="btn btn-xs btn-outline">刷新</button>
        </div>
        <div class="sidebar-search-box">
          <input type="text" id="fileTreeSearch" class="sidebar-search-input" placeholder="输入关键字过滤工作区文件..." />
        </div>`;

if (html.includes(oldViewFilesSub)) {
  html = html.replace(oldViewFilesSub, newViewFilesSub);
}

// 5. Enhance Topology View to contain interactive Canvas & Stats
const oldViewTopology = `<div class="sidebar-view" id="viewTopology" style="display: none;">
        <div class="sub-bar">
          <span class="view-title">项目全貌与调用图谱</span>
          <button id="btnRefreshTopology" class="btn btn-xs btn-outline">刷新图谱</button>
        </div>
        <div class="task-items-scroll" id="topologyContainer" style="padding: 10px;">
          <!-- 动态渲染项目健康指标、任务 DAG 流、功能点调用拓扑 -->
        </div>
      </div>`;

const newViewTopology = `<div class="sidebar-view" id="viewTopology" style="display: none;">
        <div class="sub-bar">
          <div style="display: flex; align-items: center; gap: 8px;">
            <span class="view-title">全貌拓扑与调用链</span>
            <div class="topo-mode-tabs">
              <button class="topo-mode-btn active" id="btnTopoModeArch" data-mode="arch">系统全貌</button>
              <button class="topo-mode-btn" id="btnTopoModeDag" data-mode="dag">任务流</button>
            </div>
          </div>
          <div style="display: flex; gap: 4px;">
            <button id="btnResetTopoZoom" class="btn btn-xs btn-outline" title="重置拓扑缩放与视角">复位</button>
            <button id="btnRefreshTopology" class="btn btn-xs btn-outline">刷新</button>
          </div>
        </div>
        <div class="topology-canvas-container" id="topologyContainer">
          <canvas id="topologyCanvas"></canvas>
          <div class="topo-overlay-info" id="topoOverlayInfo" style="display: none;">
            <div class="overlay-header">
              <span class="overlay-title" id="topoDetailTitle">节点详情</span>
              <button class="overlay-close" id="btnCloseTopoOverlay">&times;</button>
            </div>
            <div class="overlay-body" id="topoDetailBody"></div>
          </div>
          <div class="topo-legend-bar">
            <span class="legend-item"><span class="legend-dot" style="background: #58a6ff;"></span> 接入/UI</span>
            <span class="legend-item"><span class="legend-dot" style="background: #3fb950;"></span> 调度/核心</span>
            <span class="legend-item"><span class="legend-dot" style="background: #d29922;"></span> 内存/存储</span>
            <span class="legend-item"><span class="legend-dot" style="background: #bc8cff;"></span> 智能/模型</span>
            <span class="legend-item"><span class="legend-dot" style="background: #39c5bb;"></span> 源码工作区</span>
          </div>
        </div>
      </div>`;

if (html.includes(oldViewTopology)) {
  html = html.replace(oldViewTopology, newViewTopology);
}

// 6. Upgrade LLM Modal with Model Fetching & Vision Configuration
const oldLlmModalBody = `<div class="form-group">
          <label>模型提供方 / 端点类型:</label>
          <select id="llmProviderSelect" class="form-control">
            <option value="deepseek">DeepSeek 官方 API (推荐)</option>
            <option value="openai">OpenAI 兼容接口</option>
            <option value="ollama">Ollama 本地大模型</option>
            <option value="custom">自定义 Endpoint</option>
          </select>
        </div>
        <div class="form-group">
          <label>API Base URL (接口基地址):</label>
          <input type="text" id="llmBaseUrl" class="form-control" value="https://api.deepseek.com/v1" placeholder="https://api.deepseek.com/v1" />
        </div>
        <div class="form-group">
          <label>API Key (密钥，本地内存保护):</label>
          <input type="password" id="llmApiKey" class="form-control" placeholder="sk-..." />
        </div>
        <div class="form-group">
          <label>模型标识 (Model Identifier):</label>
          <input type="text" id="llmModelName" class="form-control" value="deepseek-reasoner" placeholder="deepseek-reasoner / deepseek-chat" />
        </div>`;

const newLlmModalBody = `<div class="form-group">
          <label>模型提供方 / 端点类型:</label>
          <select id="llmProviderSelect" class="form-control">
            <option value="deepseek">DeepSeek 官方 API (推荐)</option>
            <option value="openai">OpenAI 兼容接口</option>
            <option value="ollama">Ollama 本地模型</option>
            <option value="anthropic">Anthropic Claude</option>
            <option value="custom">自定义 Endpoint</option>
          </select>
        </div>
        <div class="form-group">
          <label>API Base URL (接口基地址):</label>
          <input type="text" id="llmBaseUrl" class="form-control" value="https://api.deepseek.com/v1" placeholder="https://api.deepseek.com/v1" />
        </div>
        <div class="form-group">
          <label>API Key (密钥，仅内存保护，零落盘泄露):</label>
          <div style="display: flex; gap: 8px;">
            <input type="password" id="llmApiKey" class="form-control" placeholder="sk-..." style="flex: 1;" />
            <button type="button" id="btnFetchModels" class="btn btn-outline" style="white-space: nowrap;" title="基于当前 Base URL 与 Key 自动探测拉取可用模型列表">⚡ 一键获取模型</button>
          </div>
        </div>
        <div class="form-group">
          <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 4px;">
            <label style="margin: 0;">主攻坚推理模型 (Reasoning / Code):</label>
            <span id="fetchModelsStatus" style="font-size: 11px; color: var(--accent);"></span>
          </div>
          <div style="display: flex; gap: 6px;">
            <select id="llmModelDropdown" class="form-control" style="display: none; flex: 1;"></select>
            <input type="text" id="llmModelName" class="form-control" value="deepseek-reasoner" placeholder="如 deepseek-reasoner, gpt-4o" style="flex: 1;" />
          </div>
        </div>
        <div class="form-group vision-config-group">
          <div style="display: flex; justify-content: space-between; align-items: center;">
            <label style="margin: 0; display: flex; align-items: center; gap: 6px; cursor: pointer;">
              <input type="checkbox" id="llmVisionEnabled" style="accent-color: var(--accent);" />
              <span>开启多模态/识图能力 (Vision / Multimodal)</span>
            </label>
            <span class="meta-badge badge-blue">支持图片附件</span>
          </div>
          <div id="visionModelInputRow" style="margin-top: 8px; display: none;">
            <label style="font-size: 11px; color: var(--text-secondary);">独立识图/视觉模型 (Vision Model):</label>
            <input type="text" id="llmVisionModel" class="form-control" value="gpt-4o" placeholder="如 gpt-4o, claude-3-5-sonnet, qwen-vl-max" />
            <div style="font-size: 10px; color: var(--text-muted); margin-top: 3px;">
              * 当对话中发送图片、截图或UI设计稿时，系统自动调度此视觉模型进行解析。
            </div>
          </div>
        </div>`;

if (html.includes(oldLlmModalBody)) {
  html = html.replace(oldLlmModalBody, newLlmModalBody);
}

fs.writeFileSync("web/index.html", html, "utf8");
console.log("Successfully updated web/index.html");
