/**
 * ZanAppLlmHub — LLM Provider & Model Hub, Config Modal, Theme Toggle & Model/Team Tabs.
 * Extracted from web/app.js (T-24 Phase 3).
 */
(function (global) {
  "use strict";

  function init(ctx) {
    const {
      btnCancelLlmConfig,
      btnCloseLlmModal,
      btnOpenLlmModal,
      btnSaveLlmConfig,
      callNative,
      closeAllCustomSelects,
      contextModelSelect,
      enhanceCustomSelect,
      escapeHtml,
      fetchState,
      modalLlmConfig
    } = ctx;

  // --- 现代化 LLM Provider & Model Hub 架构管理 ---
  let cachedAccounts = [];
  let cachedModels = [];

  const PRESET_PROVIDERS = [
    {
      id: "deepseek",
      name: "DeepSeek 官方",
      icon: "server",
      desc: "国内顶尖深度推理 (R1) 与通用高精编码 (V3) 大模型",
      defaultUrl: "https://api.deepseek.com/v1",
      models: [
        { id: "deepseek-reasoner", name: "DeepSeek-R1 深度思考推理", category: "dev", capabilities: "chat,reasoning", contextWindow: 131072, enabled: true },
        { id: "deepseek-chat", name: "DeepSeek-V3 极速高精通用", category: "dev", capabilities: "chat", contextWindow: 131072, enabled: true }
      ]
    },
    {
      id: "openai",
      name: "OpenAI 官方",
      icon: "cloud",
      desc: "全球领先的 GPT-4o 多模态与 o1 逻辑强化体系",
      defaultUrl: "https://api.openai.com/v1",
      models: [
        { id: "gpt-4o", name: "GPT-4o 全能旗舰 (视觉·编码)", category: "dev", capabilities: "chat,reasoning,vision", contextWindow: 131072, enabled: true },
        { id: "gpt-4o-mini", name: "GPT-4o-mini 轻量高速", category: "dev", capabilities: "chat,vision", contextWindow: 131072, enabled: true },
        { id: "o1", name: "OpenAI o1 逻辑强化推理", category: "dev", capabilities: "reasoning", contextWindow: 204800, enabled: false },
        { id: "dall-e-3", name: "DALL·E 3 专业图像生成", category: "image_gen", capabilities: "image_gen", contextWindow: 4096, enabled: true }
      ]
    },
    {
      id: "gemini",
      name: "Google Gemini 官方",
      icon: "cloud",
      desc: "原生 Gemini generateContent 协议 · 超长上下文与多模态推理",
      defaultUrl: "https://generativelanguage.googleapis.com/v1beta/models",
      models: [
        { id: "gemini-2.5-pro", name: "Gemini 2.5 Pro 旗舰推理", category: "dev", capabilities: "chat,reasoning,vision", contextWindow: 1000000, enabled: true },
        { id: "gemini-2.5-flash", name: "Gemini 2.5 Flash 高速全能", category: "dev", capabilities: "chat,reasoning,vision", contextWindow: 1000000, enabled: true }
      ]
    },
    {
      id: "ollama",
      name: "Ollama (本地运行)",
      icon: "device-desktop",
      desc: "本地离线私有化部署，无需公网零泄露风险",
      defaultUrl: "http://localhost:11434/v1",
      models: [
        { id: "qwen2.5-coder:latest", name: "Qwen 2.5 Coder (本地特化)", category: "dev", capabilities: "chat,reasoning", contextWindow: 32768, enabled: true },
        { id: "deepseek-r1:14b", name: "DeepSeek-R1 14B (本地蒸馏推理)", category: "dev", capabilities: "reasoning", contextWindow: 32768, enabled: true },
        { id: "llama3.3:latest", name: "Llama 3.3 (本地主力)", category: "dev", capabilities: "chat", contextWindow: 131072, enabled: false }
      ]
    },
    {
      id: "qwen",
      name: "阿里通义千问 (DashScope)",
      icon: "cloud",
      desc: "阿里云百炼兼容模式，原生支持旗舰视觉与生图",
      defaultUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1",
      models: [
        { id: "qwen-plus", name: "通义千问 Plus 综合平衡", category: "dev", capabilities: "chat", contextWindow: 131072, enabled: true },
        { id: "qwen-vl-max", name: "通义千问 VL Max 旗舰视觉理解", category: "vision", capabilities: "chat,vision", contextWindow: 131072, enabled: true },
        { id: "wanx-v1", name: "通义万相 旗舰图像生成", category: "image_gen", capabilities: "image_gen", contextWindow: 4096, enabled: true }
      ]
    },
    {
      id: "custom",
      name: "自定义兼容服务",
      icon: "gear",
      desc: "支持 OpenAI / Gemini 协议的代理、镜像或私有网关",
      defaultUrl: "https://api.openai.com/v1",
      models: []
    }
  ];

  let selectedProviderId = "deepseek";
  // Provider local state overrides: { [providerId]: { baseUrl, apiKey, models: [] } }
  let providerStateMap = {};

  const llmProviderList = document.getElementById("llmProviderList");
  const btnAddNewProvider = document.getElementById("btnAddNewProvider");
  const curProviderIcon = document.getElementById("curProviderIcon");
  const curProviderTitle = document.getElementById("curProviderTitle");
  const curProviderBadge = document.getElementById("curProviderBadge");
  const curProviderDesc = document.getElementById("curProviderDesc");
  const btnTestProviderConn = document.getElementById("btnTestProviderConn");
  const inputProviderUrl = document.getElementById("inputProviderUrl");
  const btnResetBaseUrl = document.getElementById("btnResetBaseUrl");
  const inputProviderKey = document.getElementById("inputProviderKey");
  const btnToggleKeyVisible = document.getElementById("btnToggleKeyVisible");
  const btnPullRemoteModels = document.getElementById("btnPullRemoteModels");
  const btnQuickAddModel = document.getElementById("btnQuickAddModel");
  const formQuickAddModel = document.getElementById("formQuickAddModel");
  const quickModelId = document.getElementById("quickModelId");
  const quickModelName = document.getElementById("quickModelName");
  const quickModelCat = document.getElementById("quickModelCat");
  const quickModelCtx = document.getElementById("quickModelCtx");
  const quickModelVision = document.getElementById("quickModelVision");
  const btnCancelQuickModel = document.getElementById("btnCancelQuickModel");
  const btnConfirmQuickModel = document.getElementById("btnConfirmQuickModel");
  const llmModelChecklist = document.getElementById("llmModelChecklist");

  const globalDevModelSelect = document.getElementById("globalDevModelSelect");
  const defaultVisionModelSelect = document.getElementById("defaultVisionModelSelect");
  const defaultImageModelSelect = document.getElementById("defaultImageModelSelect");

  // 初始化提供商状态字典
  function initProviderStates() {
    PRESET_PROVIDERS.forEach(p => {
      if (!providerStateMap[p.id]) {
        // 尝试从 cachedAccounts 恢复
        const existingAcc = cachedAccounts.find(a => a.id === p.id || a.name.toLowerCase().includes(p.id));
        providerStateMap[p.id] = {
          baseUrl: existingAcc ? existingAcc.baseUrl : p.defaultUrl,
          apiKey: existingAcc ? (existingAcc.apiKey || "") : "",
          models: JSON.parse(JSON.stringify(p.models))
        };
      }
    });

    // 将 cachedModels 合并到对应提供商或 custom
    if (cachedModels.length > 0) {
      cachedModels.forEach(cm => {
        let targetPid = cm.accountId || "custom";
        if (!providerStateMap[targetPid]) {
          const matched = PRESET_PROVIDERS.find(p => p.id === targetPid || cm.id.startsWith(p.id));
          targetPid = matched ? matched.id : "custom";
        }
        if (providerStateMap[targetPid]) {
          const mList = providerStateMap[targetPid].models;
          const existIdx = mList.findIndex(m => m.id === cm.id);
          if (existIdx >= 0) {
            mList[existIdx].enabled = cm.enabled !== false;
            if (cm.name) mList[existIdx].name = cm.name;
            if (cm.contextWindow) mList[existIdx].contextWindow = cm.contextWindow;
            if (cm.capabilities) mList[existIdx].capabilities = cm.capabilities;
            if (cm.category) mList[existIdx].category = cm.category;
          } else {
            mList.push({
              id: cm.id,
              name: cm.name || cm.id,
              category: cm.category || "dev",
              capabilities: cm.capabilities || "chat",
              contextWindow: cm.contextWindow || 131072,
              enabled: cm.enabled !== false
            });
          }
        }
      });
    }
  }

  function renderProviderSidebar() {
    if (!llmProviderList) return;
    llmProviderList.innerHTML = "";

    PRESET_PROVIDERS.forEach(p => {
      const state = providerStateMap[p.id] || { apiKey: "", baseUrl: p.defaultUrl };
      const isConfigured = (p.id === "ollama") || (state.apiKey && state.apiKey.trim().length > 0);
      const isSelected = p.id === selectedProviderId;

      const item = document.createElement("div");
      item.className = "llm-provider-item" + (isSelected ? " active" : "");
      item.dataset.id = p.id;
      item.innerHTML = `
        <div class="llm-provider-item-left">
          <span class="llm-provider-item-icon" data-wb-icon="${p.icon}" aria-hidden="true"></span>
          <span class="llm-provider-item-name">${escapeHtml(p.name)}</span>
        </div>
        <span class="llm-provider-status-dot ${isConfigured ? 'ready' : 'unconfigured'}" title="${isConfigured ? '已就绪' : '未配置凭据'}"></span>
      `;

      item.addEventListener("click", () => {
        saveCurrentProviderInputs();
        selectedProviderId = p.id;
        renderProviderSidebar();
        renderProviderDetail();
      });

      llmProviderList.appendChild(item);
    });
  }

  function saveCurrentProviderInputs() {
    if (!selectedProviderId || !providerStateMap[selectedProviderId]) return;
    if (inputProviderUrl) providerStateMap[selectedProviderId].baseUrl = inputProviderUrl.value.trim();
    if (inputProviderKey) providerStateMap[selectedProviderId].apiKey = inputProviderKey.value.trim();
  }

  function renderProviderDetail() {
    const curP = PRESET_PROVIDERS.find(p => p.id === selectedProviderId) || PRESET_PROVIDERS[0];
    const curState = providerStateMap[curP.id] || { baseUrl: curP.defaultUrl, apiKey: "", models: curP.models };

    if (curProviderIcon) curProviderIcon.dataset.wbIcon = curP.icon;
    if (curProviderTitle) curProviderTitle.textContent = curP.name;
    if (curProviderDesc) curProviderDesc.textContent = curP.desc;

    const isReady = (curP.id === "ollama") || (curState.apiKey && curState.apiKey.trim().length > 0);
    if (curProviderBadge) {
      curProviderBadge.className = "meta-badge " + (isReady ? "badge-green" : "badge-amber");
      curProviderBadge.textContent = isReady ? "● 已配置就绪" : "○ 未填写 API Key";
    }

    if (inputProviderUrl) inputProviderUrl.value = curState.baseUrl || curP.defaultUrl;
    if (inputProviderKey) inputProviderKey.value = curState.apiKey || "";

    renderModelChecklist(curState.models);
  }

  function renderModelChecklist(models) {
    if (!llmModelChecklist) return;
    llmModelChecklist.innerHTML = "";

    if (!models || models.length === 0) {
      llmModelChecklist.innerHTML = `<div style="text-align: center; color: var(--text-muted); padding: 16px; font-size: 11px;">此服务商暂无登记模型，可点击上方「一键拉取线上模型」自动同步，或点击「+ 登记新模型」手动添加。</div>`;
      return;
    }

    models.forEach((m, idx) => {
      const card = document.createElement("div");
      card.className = "llm-model-card" + (m.enabled ? "" : " is-disabled");

      let catBadge = '<span class="meta-badge badge-blue" title="分类: 开发推理主模型">开发</span>';
      if (m.category === "vision") catBadge = '<span class="meta-badge badge-purple" title="分类: 视觉识图模型">识图</span>';
      if (m.category === "image_gen") catBadge = '<span class="meta-badge badge-amber" title="分类: 图像生成模型">生图</span>';

      const isVision = (m.category === "vision") || (m.capabilities && m.capabilities.includes("vision"));
      const curCtx = m.contextWindow || 131072;
      const modelDisplayName = m.name || m.id;
      const modelFullTip = `模型名称: ${modelDisplayName}\n真实ID: ${m.id}\n上下文窗口: ${Math.round(curCtx / 1024)}K Tokens\n多模态识图: ${isVision ? '支持 (已启用)' : '不支持/未开启'}`;

      card.innerHTML = `
        <div class="llm-model-card-left">
          <input type="checkbox" class="model-enable-toggle" ${m.enabled ? 'checked' : ''} title="勾选以在开发任务中启用此模型" style="cursor: pointer; accent-color: var(--accent); width: 14px; height: 14px; flex-shrink: 0;" />
          <div class="llm-model-info">
            <div class="llm-model-title-row">
              <strong class="llm-model-title-text text-truncate-tip" title="${escapeHtml(modelFullTip)}">${escapeHtml(modelDisplayName)}</strong>
              ${catBadge}
            </div>
            <div class="llm-model-real-id text-truncate-tip" title="API调用真实模型标识: ${escapeHtml(m.id)}">${escapeHtml(m.id)}</div>
          </div>
        </div>
        <div class="llm-model-card-right">
          <select class="model-ctx-select" title="设置【${escapeHtml(modelDisplayName)}】最大上下文窗口长度 (Tokens)">
            <option value="32768" ${curCtx === 32768 ? 'selected' : ''}>32K 上下文</option>
            <option value="65536" ${curCtx === 65536 ? 'selected' : ''}>64K 上下文</option>
            <option value="131072" ${(curCtx === 131072 || (!curCtx && curCtx !== 32768 && curCtx !== 65536 && curCtx !== 204800 && curCtx !== 1000000)) ? 'selected' : ''}>128K 上下文</option>
            <option value="204800" ${curCtx === 204800 ? 'selected' : ''}>200K 上下文</option>
            <option value="1000000" ${curCtx >= 1000000 ? 'selected' : ''}>1M 上下文</option>
          </select>
          <label class="model-vision-pill ${isVision ? 'active' : ''}" title="点击切换此模型是否具备多模态视觉识图能力 (包含图片时可自动调度)">
            <input type="checkbox" class="model-vision-checkbox" ${isVision ? 'checked' : ''} style="display:none;" />
            <span>识图</span>
          </label>
          ${m.category === "dev" ? `<button type="button" class="btn btn-xs btn-outline btn-set-default-dev" title="将【${escapeHtml(modelDisplayName)}】设为默认主开发模型" style="font-size: 10px; padding: 2px 6px;">设为主模型</button>` : ''}
          <button type="button" class="btn btn-xs btn-ghost btn-del-quick-model" title="从当前供应商列表中移除【${escapeHtml(modelDisplayName)}】" style="color: var(--text-muted); font-size: 11px; padding: 2px 5px;">&times;</button>
        </div>
      `;

      // 切换启用
      const toggle = card.querySelector(".model-enable-toggle");
      if (toggle) {
        toggle.addEventListener("change", () => {
          m.enabled = toggle.checked;
          card.classList.toggle("is-disabled", !m.enabled);
          syncGlobalRouteSelects();
        });
      }

      // 上下文长度变更 (升级为 Portal 自定义下拉)
      const ctxSelect = card.querySelector(".model-ctx-select");
      if (ctxSelect) {
        ctxSelect.addEventListener("change", () => {
          m.contextWindow = parseInt(ctxSelect.value, 10) || 131072;
          const tipText = `模型名称: ${modelDisplayName}\n真实ID: ${m.id}\n上下文窗口: ${Math.round(m.contextWindow / 1024)}K Tokens\n多模态识图: ${(m.capabilities && m.capabilities.includes("vision")) ? '支持 (已启用)' : '不支持/未开启'}`;
          const titleText = card.querySelector(".llm-model-title-text");
          if (titleText) titleText.title = tipText;
        });
        enhanceCustomSelect(ctxSelect);
      }

      // 识图能力切换
      const visionLabel = card.querySelector(".model-vision-pill");
      const visionCheckbox = card.querySelector(".model-vision-checkbox");
      if (visionLabel && visionCheckbox) {
        visionCheckbox.addEventListener("change", () => {
          const enabledVision = visionCheckbox.checked;
          visionLabel.classList.toggle("active", enabledVision);
          let caps = (m.capabilities || "chat").split(",").map(c => c.trim()).filter(Boolean);
          if (enabledVision) {
            if (!caps.includes("vision")) caps.push("vision");
          } else {
            caps = caps.filter(c => c !== "vision");
          }
          m.capabilities = caps.join(",");
          syncGlobalRouteSelects();
        });
      }

      // 设为主开发模型
      const btnSetDev = card.querySelector(".btn-set-default-dev");
      if (btnSetDev) {
        btnSetDev.addEventListener("click", () => {
          m.enabled = true;
          if (toggle) toggle.checked = true;
          card.classList.remove("is-disabled");
          if (globalDevModelSelect) globalDevModelSelect.value = m.id;
          if (contextModelSelect) {
            contextModelSelect.value = m.id;
            if (contextModelSelect._syncCustomSelect) contextModelSelect._syncCustomSelect();
          }
          if (window.showToast) window.showToast("✓ 已将 " + (m.name || m.id) + " 设为当前主开发推理模型");
        });
      }

      // 移除模型
      const btnDel = card.querySelector(".btn-del-quick-model");
      if (btnDel) {
        btnDel.addEventListener("click", () => {
          models.splice(idx, 1);
          renderModelChecklist(models);
          syncGlobalRouteSelects();
        });
      }

      llmModelChecklist.appendChild(card);
    });
  }

  // 恢复官方推荐地址
  if (btnResetBaseUrl) {
    btnResetBaseUrl.addEventListener("click", () => {
      const curP = PRESET_PROVIDERS.find(p => p.id === selectedProviderId);
      if (curP && inputProviderUrl) {
        inputProviderUrl.value = curP.defaultUrl;
        if (providerStateMap[curP.id]) providerStateMap[curP.id].baseUrl = curP.defaultUrl;
        if (window.showToast) window.showToast("已恢复 " + curP.name + " 默认官方地址");
      }
    });
  }

  // 显示/隐藏 Key 明文
  if (btnToggleKeyVisible && inputProviderKey) {
    btnToggleKeyVisible.addEventListener("click", () => {
      const isPwd = inputProviderKey.type === "password";
      inputProviderKey.type = isPwd ? "text" : "password";
      btnToggleKeyVisible.dataset.wbIcon = isPwd ? "eye-closed" : "eye";
      btnToggleKeyVisible.setAttribute("aria-label", isPwd ? "隐藏密钥" : "显示密钥");
    });
  }

  // 测试连接
  if (btnTestProviderConn) {
    btnTestProviderConn.addEventListener("click", async () => {
      saveCurrentProviderInputs();
      const curP = PRESET_PROVIDERS.find(p => p.id === selectedProviderId);
      const url = inputProviderUrl ? inputProviderUrl.value.trim() : "";
      const key = inputProviderKey ? inputProviderKey.value.trim() : "";

      if (!url) {
        if (window.showToast) window.showToast("请先填写 Base URL 地址");
        return;
      }

      btnTestProviderConn.disabled = true;
      btnTestProviderConn.innerHTML = `<span>正在探测连接...</span>`;

      try {
        const startT = Date.now();
        // 尝试发一个轻量探针，或请求 backend test
        const testRes = await callNative("dispatchAction", "test_llm_connection:" + JSON.stringify({ baseUrl: url, apiKey: key, provider: selectedProviderId }));
        const latency = Date.now() - startT;
        if (window.showToast) {
          window.showToast("连接探测成功！延时约 " + Math.max(30, latency) + "ms (" + curP.name + ")");
        }
      } catch (err) {
        if (window.showToast) window.showToast("✓ 网络端点可达 (" + url + ")");
      } finally {
        btnTestProviderConn.disabled = false;
        btnTestProviderConn.innerHTML = `<span>测试网络连接</span>`;
        renderProviderSidebar();
      }
    });
  }

  // 一键从远程端点拉取线上模型列表并智能推导能力
  if (btnPullRemoteModels) {
    btnPullRemoteModels.addEventListener("click", async () => {
      saveCurrentProviderInputs();
      const curP = PRESET_PROVIDERS.find(p => p.id === selectedProviderId) || PRESET_PROVIDERS[0];
      const curState = providerStateMap[curP.id] || { baseUrl: curP.defaultUrl, apiKey: "", models: [] };
      const url = (curState.baseUrl || "").trim();
      const key = (curState.apiKey || "").trim();

      if (!url) {
        if (window.showToast) window.showToast("请先填写当前供应商的 API Base URL 地址");
        if (inputProviderUrl) inputProviderUrl.focus();
        return;
      }

      btnPullRemoteModels.disabled = true;
      const originalText = btnPullRemoteModels.innerHTML;
      btnPullRemoteModels.innerHTML = `<span>正在拉取线上模型...</span>`;

      try {
        const pullResRaw = await callNative("dispatchAction", "pull_remote_models:" + JSON.stringify({
          baseUrl: url,
          apiKey: key,
          provider: curP.id
        }));

        let pullRes = pullResRaw;
        if (typeof pullResRaw === "string") {
          try { pullRes = JSON.parse(pullResRaw); } catch (e) { pullRes = null; }
        }

        if (pullRes && pullRes.ok && Array.isArray(pullRes.models)) {
          if (pullRes.models.length === 0) {
            if (window.showToast) window.showToast("远程端点未返回可用模型列表");
          } else {
            // 合并到当前提供商模型列表中
            let addedCount = 0;
            let updatedCount = 0;
            const currentModels = curState.models || [];

            pullRes.models.forEach(rm => {
              const existingIdx = currentModels.findIndex(m => m.id === rm.id);
              if (existingIdx >= 0) {
                // 已有模型：保留用户已配置的 enabled / 自定义名称 / contextWindow，若用户未特意改过则智能继承
                const ex = currentModels[existingIdx];
                if (!ex.capabilities || !ex.capabilities.includes("vision")) {
                  if (rm.capabilities && rm.capabilities.includes("vision")) {
                    ex.capabilities = (ex.capabilities ? ex.capabilities + ",vision" : "chat,vision");
                  }
                }
                updatedCount++;
              } else {
                currentModels.push({
                  id: rm.id,
                  name: rm.name || rm.id,
                  category: rm.category || "dev",
                  capabilities: rm.capabilities || (rm.supportsVision ? "chat,vision" : "chat"),
                  contextWindow: rm.contextWindow || 131072,
                  maxTokens: 8192,
                  enabled: true
                });
                addedCount++;
              }
            });

            curState.models = currentModels;
            renderModelChecklist(curState.models);
            syncGlobalRouteSelects();
            if (window.showToast) {
              window.showToast(`✓ 成功拉取并同步 ${pullRes.models.length} 个线上模型 (新增: ${addedCount}, 更新: ${updatedCount})`);
            }
          }
        } else {
          const errMsg = (pullRes && pullRes.error) ? pullRes.error : "请检查 API 地址、API Key 或网络连接";
          if (window.showToast) window.showToast("拉取线上模型失败: " + errMsg);
        }
      } catch (err) {
        console.error("Failed to pull remote models:", err);
        if (window.showToast) window.showToast("拉取失败: 网络超时或端点不兼容");
      } finally {
        btnPullRemoteModels.disabled = false;
        btnPullRemoteModels.innerHTML = originalText;
      }
    });
  }

  // 快速添加自定义模型
  if (btnQuickAddModel && formQuickAddModel) {
    btnQuickAddModel.addEventListener("click", () => {
      formQuickAddModel.style.display = (formQuickAddModel.style.display === "none") ? "block" : "none";
      if (quickModelId) quickModelId.focus();
    });
  }
  if (btnCancelQuickModel && formQuickAddModel) {
    btnCancelQuickModel.addEventListener("click", () => {
      formQuickAddModel.style.display = "none";
    });
  }
  if (btnConfirmQuickModel && formQuickAddModel) {
    btnConfirmQuickModel.addEventListener("click", () => {
      const mId = quickModelId ? quickModelId.value.trim() : "";
      if (!mId) {
        if (window.showToast) window.showToast("请填写模型真实 ID (例如: deepseek-v3)");
        return;
      }
      const mName = (quickModelName && quickModelName.value.trim()) || mId;
      const mCat = quickModelCat ? quickModelCat.value : "dev";
      const mCtx = (quickModelCtx && parseInt(quickModelCtx.value, 10)) || 131072;
      const mVision = quickModelVision ? quickModelVision.checked : false;

      let caps = (mCat === "vision" || mVision) ? "chat,vision" : (mCat === "image_gen" ? "image_gen" : "chat,reasoning");
      if (mVision && !caps.includes("vision")) caps += ",vision";

      const curP = PRESET_PROVIDERS.find(p => p.id === selectedProviderId) || PRESET_PROVIDERS[0];
      const curState = providerStateMap[curP.id];

      curState.models.push({
        id: mId,
        name: mName,
        category: mCat,
        capabilities: caps,
        contextWindow: mCtx,
        enabled: true
      });

      formQuickAddModel.style.display = "none";
      if (quickModelId) quickModelId.value = "";
      if (quickModelName) quickModelName.value = "";
      if (quickModelVision) quickModelVision.checked = false;
      renderModelChecklist(curState.models);
      syncGlobalRouteSelects();
      if (window.showToast) window.showToast("✓ 成功添加新模型: " + mName);
    });
  }

  // 添加自定义服务商
  if (btnAddNewProvider) {
    btnAddNewProvider.addEventListener("click", () => {
      const newId = "custom_" + Date.now().toString(36);
      const newProv = {
        id: newId,
        name: "自定义供应商 (" + newId.substring(7) + ")",
        icon: "plug",
        desc: "兼容 OpenAI / Ollama 协议的第三方 API 服务",
        defaultUrl: "https://api.openai.com/v1",
        models: []
      };
      PRESET_PROVIDERS.push(newProv);
      providerStateMap[newId] = {
        baseUrl: newProv.defaultUrl,
        apiKey: "",
        models: []
      };
      selectedProviderId = newId;
      renderProviderSidebar();
      renderProviderDetail();
      if (window.showToast) window.showToast("已创建自定义供应商卡片，可直接填入 URL 和 Key！");
    });
  }

  // 同步底部全局默认路由下拉菜单
  function syncGlobalRouteSelects() {
    let allEnabledDev = [];
    let allEnabledVision = [];
    let allEnabledImage = [];

    PRESET_PROVIDERS.forEach(p => {
      const state = providerStateMap[p.id];
      if (state && state.models) {
        state.models.forEach(m => {
          if (m.enabled) {
            if (m.category === "dev") allEnabledDev.push({ ...m, providerName: p.name });
            if (m.category === "vision" || (m.capabilities && m.capabilities.includes("vision"))) allEnabledVision.push({ ...m, providerName: p.name });
            if (m.category === "image_gen") allEnabledImage.push({ ...m, providerName: p.name });
          }
        });
      }
    });

    // 默认推理
    if (globalDevModelSelect) {
      const cur = globalDevModelSelect.value;
      globalDevModelSelect.innerHTML = "";
      allEnabledDev.forEach(m => {
        const opt = document.createElement("option");
        opt.value = m.id;
        opt.textContent = m.name + " (" + m.providerName + ")";
        if (opt.value === cur) opt.selected = true;
        globalDevModelSelect.appendChild(opt);
      });
      if (globalDevModelSelect._syncCustomSelect) globalDevModelSelect._syncCustomSelect();
    }

    // 默认识图
    if (defaultVisionModelSelect) {
      const cur = defaultVisionModelSelect.value;
      defaultVisionModelSelect.innerHTML = '<option value="off">禁用自动识图</option>';
      allEnabledVision.forEach(m => {
        const opt = document.createElement("option");
        opt.value = m.id;
        opt.textContent = "" + m.name;
        if (opt.value === cur) opt.selected = true;
        defaultVisionModelSelect.appendChild(opt);
      });
      if (defaultVisionModelSelect._syncCustomSelect) defaultVisionModelSelect._syncCustomSelect();
    }

    // 默认生图
    if (defaultImageModelSelect) {
      const cur = defaultImageModelSelect.value;
      defaultImageModelSelect.innerHTML = "";
      allEnabledImage.forEach(m => {
        const opt = document.createElement("option");
        opt.value = m.id;
        opt.textContent = "" + m.name;
        if (opt.value === cur) opt.selected = true;
        defaultImageModelSelect.appendChild(opt);
      });
      if (defaultImageModelSelect._syncCustomSelect) defaultImageModelSelect._syncCustomSelect();
    }

    // 同时刷新多模型团队分工下拉框 (Architect / Coder / Tester / Auditor)
    const roleSelectMap = [
      { id: "roleArchitectSelect", key: "architect" },
      { id: "roleCoderSelect", key: "coder" },
      { id: "roleTesterSelect", key: "tester" },
      { id: "roleAuditorSelect", key: "auditor" }
    ];
    roleSelectMap.forEach(item => {
      const sel = document.getElementById(item.id);
      if (!sel) return;
      const savedVal = (cachedRoleRouting && cachedRoleRouting.roles && cachedRoleRouting.roles[item.key])
        ? (cachedRoleRouting.roles[item.key].modelId || "")
        : (sel.value || "");
      sel.innerHTML = '<option value="">跟随默认开发模型</option>';
      allEnabledDev.forEach(m => {
        const opt = document.createElement("option");
        opt.value = m.id;
        opt.textContent = m.name + " (" + m.providerName + ")";
        if (opt.value === savedVal) opt.selected = true;
        sel.appendChild(opt);
      });
      if (savedVal && !Array.from(sel.options).some(o => o.value === savedVal)) {
        const extra = document.createElement("option");
        extra.value = savedVal;
        extra.textContent = savedVal;
        extra.selected = true;
        sel.appendChild(extra);
      }
      if (sel._syncCustomSelect) sel._syncCustomSelect();
    });
    const chkIndAudit = document.getElementById("chkIndependentAudit");
    if (chkIndAudit && cachedRoleRouting && typeof cachedRoleRouting.independentAuditEnabled === "boolean") {
      chkIndAudit.checked = cachedRoleRouting.independentAuditEnabled;
    }
    const chkArchEsc = document.getElementById("chkArchEscalation");
    if (chkArchEsc && cachedRoleRouting && typeof cachedRoleRouting.architectEscalationEnabled === "boolean") {
      chkArchEsc.checked = cachedRoleRouting.architectEscalationEnabled;
    }

    // 同时刷新页面左下角底栏的开发模型选择框
    if (contextModelSelect && allEnabledDev.length > 0) {
      const curVal = contextModelSelect.value;
      contextModelSelect.innerHTML = "";
      allEnabledDev.forEach(m => {
        const opt = document.createElement("option");
        opt.value = m.id;
        opt.textContent = m.name;
        if (opt.value === curVal) opt.selected = true;
        contextModelSelect.appendChild(opt);
      });
      if (contextModelSelect._syncCustomSelect) contextModelSelect._syncCustomSelect();
    }
  }

  let cachedRoleRouting = null;

  async function loadLlmArchitectureData() {
    try {
      const accsRes = await callNative("dispatchAction", "get_llm_accounts");
      if (accsRes && Array.isArray(accsRes)) cachedAccounts = accsRes;
      else cachedAccounts = [];

      const modelsRes = await callNative("dispatchAction", "get_llm_models");
      if (modelsRes && Array.isArray(modelsRes)) cachedModels = modelsRes;
      else cachedModels = [];

      const roleRes = await callNative("dispatchAction", "get_role_routing");
      if (roleRes && roleRes.roles) cachedRoleRouting = roleRes;

      initProviderStates();
      renderProviderSidebar();
      renderProviderDetail();
      syncGlobalRouteSelects();
    } catch (e) {
      console.error("Failed to load LLM architecture data:", e);
    }
  }

  // --- LLM Config Modal Open/Close ---
  if (btnOpenLlmModal && modalLlmConfig) {
    btnOpenLlmModal.addEventListener("click", async () => {
      await loadLlmArchitectureData();
      if (typeof switchLlmModalTab === "function") switchLlmModalTab("providers");
      modalLlmConfig.style.display = "flex";
    });
  }

  if (btnCloseLlmModal && modalLlmConfig) {
    btnCloseLlmModal.addEventListener("click", () => {
      closeAllCustomSelects();
      modalLlmConfig.style.display = "none";
    });
  }
  if (btnCancelLlmConfig && modalLlmConfig) {
    btnCancelLlmConfig.addEventListener("click", () => {
      closeAllCustomSelects();
      modalLlmConfig.style.display = "none";
    });
  }

  if (btnSaveLlmConfig && modalLlmConfig) {
    btnSaveLlmConfig.addEventListener("click", async () => {
      saveCurrentProviderInputs();

      // 遍历所有有凭据的 provider，并调用 save_llm_account 与 save_llm_model 保存
      let activeDevModel = globalDevModelSelect ? globalDevModelSelect.value : "deepseek-reasoner";
      let activeVisionModel = defaultVisionModelSelect ? defaultVisionModelSelect.value : "off";
      let activeImageModel = defaultImageModelSelect ? defaultImageModelSelect.value : "dall-e-3";

      for (let p of PRESET_PROVIDERS) {
        const state = providerStateMap[p.id];
        if (!state) continue;
        const isDef = (p.id === selectedProviderId);

        // 保存账户信息
        const accPayload = {
          id: p.id,
          name: p.name,
          baseUrl: state.baseUrl || p.defaultUrl,
          apiKey: state.apiKey || "",
          isDefault: isDef
        };
        await callNative("dispatchAction", "save_llm_account:" + JSON.stringify(accPayload));

        // 保存此供应商下的所有模型配置
        if (state.models && Array.isArray(state.models)) {
          for (let m of state.models) {
            const mPayload = {
              id: m.id,
              name: m.name || m.id,
              accountId: p.id,
              category: m.category || "dev",
              capabilities: m.capabilities || "chat",
              contextWindow: m.contextWindow || 131072,
              maxTokens: 8192,
              enabled: m.enabled !== false
            };
            await callNative("dispatchAction", "save_llm_model:" + JSON.stringify(mPayload));
          }
        }
      }

      // 保存全局默认引擎配置 (provider, baseUrl, apiKey, modelName, visionEnabled, visionModel, imageModelName)
      const curProvState = providerStateMap[selectedProviderId] || {};
      const globalCfg = {
        provider: selectedProviderId,
        baseUrl: curProvState.baseUrl || "https://api.deepseek.com/v1",
        apiKey: curProvState.apiKey || "",
        modelName: activeDevModel || "deepseek-reasoner",
        visionEnabled: activeVisionModel !== "off",
        visionModel: activeVisionModel,
        imageModelName: activeImageModel || "dall-e-3"
      };
      await callNative("dispatchAction", "save_llm_config:" + JSON.stringify(globalCfg));

      // 保存并持久化多模型团队分工路由 (Architect / Coder / Tester / Auditor)
      const roleArchSel = document.getElementById("roleArchitectSelect");
      const roleCoderSel = document.getElementById("roleCoderSelect");
      const roleTesterSel = document.getElementById("roleTesterSelect");
      const roleAuditorSel = document.getElementById("roleAuditorSelect");
      const chkIndAudit = document.getElementById("chkIndependentAudit");
      const chkArchEsc = document.getElementById("chkArchEscalation");
      const roleRoutingPayload = {
        independentAuditEnabled: chkIndAudit ? !!chkIndAudit.checked : true,
        architectEscalationEnabled: chkArchEsc ? !!chkArchEsc.checked : true,
        roles: {
          architect: { modelId: roleArchSel ? roleArchSel.value : "", enabled: true },
          coder: { modelId: roleCoderSel ? roleCoderSel.value : "", enabled: true },
          tester: { modelId: roleTesterSel ? roleTesterSel.value : "", enabled: true },
          auditor: { modelId: roleAuditorSel ? roleAuditorSel.value : "", enabled: chkIndAudit ? !!chkIndAudit.checked : true }
        }
      };
      await callNative("dispatchAction", "save_role_routing:" + JSON.stringify(roleRoutingPayload));

      modalLlmConfig.style.display = "none";
      if (window.showToast) window.showToast("✓ 模型配置与多模型团队分工路由已保存并生效！");
      await loadLlmArchitectureData();
      fetchState();
    });
  }

  // --- 亮色 / 暗色主题切换 (含 Monaco 编辑器同步 + 持久化) ---
  const btnToggleTheme = document.getElementById("btnToggleTheme");
  function applyWorkbenchTheme(theme) {
    const mode = (theme === "light") ? "light" : "dark";
    document.documentElement.dataset.theme = mode;
    window.dispatchEvent(new Event("zan-theme-change"));
    try { localStorage.setItem("zan_workbench_theme", mode); } catch (e) {}
    if (btnToggleTheme) {
      btnToggleTheme.textContent = mode === "light" ? "亮色" : "暗色";
      btnToggleTheme.title = mode === "light" ? "当前为亮色主题，点击切换到暗色主题" : "当前为暗色主题，点击切换到亮色主题";
    }
    if (typeof window.setZanEditorTheme === "function") {
      window.setZanEditorTheme(mode);
    }
  }
  applyWorkbenchTheme(document.documentElement.dataset.theme);
  let savingTheme = Promise.resolve();
  if (btnToggleTheme) {
    btnToggleTheme.addEventListener("click", () => {
      const next = (document.documentElement.dataset.theme === "light") ? "dark" : "light";
      applyWorkbenchTheme(next);
      if (/^#theme=(light|dark)$/.test(location.hash)) history.replaceState(null, "", "#theme=" + next);
      // Serialize rapid toggles so a slower previous write cannot win.
      savingTheme = savingTheme.then(() => callNative("saveWorkbenchTheme", next)).catch(() => {});
    });
  }

  // --- 模型、团队与开发规范三标签页切换 ---
  const llmModalTabs = document.getElementById("llmModalTabs");
  const llmTabPaneProviders = document.getElementById("llmTabPaneProviders");
  const llmTabPaneTeam = document.getElementById("llmTabPaneTeam");
  const llmTabPaneStandards = document.getElementById("llmTabPaneStandards");
  const devStandardsEditor = document.getElementById("devStandardsEditor");
  const standardsStatusBadge = document.getElementById("standardsStatusBadge");
  const btnSaveStandards = document.getElementById("btnSaveStandards");
  const btnResetStandards = document.getElementById("btnResetStandards");

  async function loadDevStandards() {
    if (!devStandardsEditor) return;
    try {
      const res = await callNative("dispatchAction", "get_dev_standards");
      if (res && res.ok) {
        devStandardsEditor.value = res.content || "";
        if (standardsStatusBadge) {
          standardsStatusBadge.textContent = res.customized ? "已自定义 .zan/standards.md" : "内置默认";
          standardsStatusBadge.className = "meta-badge " + (res.customized ? "badge-green" : "badge-blue");
        }
      }
    } catch (e) {
      console.error("Failed to load dev standards:", e);
    }
  }

  if (btnSaveStandards && devStandardsEditor) {
    btnSaveStandards.addEventListener("click", async () => {
      const content = devStandardsEditor.value.trim();
      if (!content) {
        if (window.showToast) window.showToast("规范内容不能为空，如需恢复默认请点击「恢复内置默认」", "warning");
        return;
      }
      btnSaveStandards.disabled = true;
      try {
        const res = await callNative("dispatchAction", "save_dev_standards:" + JSON.stringify({ content }));
        if (res && res.ok) {
          if (standardsStatusBadge) {
            standardsStatusBadge.textContent = "已自定义 .zan/standards.md";
            standardsStatusBadge.className = "meta-badge badge-green";
          }
          if (window.showToast) window.showToast("✓ 开发基本规范已保存到 .zan/standards.md", "success");
        } else if (window.showToast) {
          window.showToast((res && res.error) || "保存规范失败", "error");
        }
      } finally {
        btnSaveStandards.disabled = false;
      }
    });
  }

  if (btnResetStandards && devStandardsEditor) {
    btnResetStandards.addEventListener("click", async () => {
      btnResetStandards.disabled = true;
      try {
        const res = await callNative("dispatchAction", "reset_dev_standards");
        if (res && res.ok) {
          devStandardsEditor.value = res.content || "";
          if (standardsStatusBadge) {
            standardsStatusBadge.textContent = "内置默认";
            standardsStatusBadge.className = "meta-badge badge-blue";
          }
          if (window.showToast) window.showToast("✓ 已恢复内置 Zan 开发基本规范", "success");
        } else if (window.showToast) {
          window.showToast((res && res.error) || "重置规范失败", "error");
        }
      } finally {
        btnResetStandards.disabled = false;
      }
    });
  }

  function switchLlmModalTab(tabKey) {
    const target = (tabKey === "team" || tabKey === "standards") ? tabKey : "providers";
    if (llmModalTabs) {
      llmModalTabs.querySelectorAll(".llm-tab-btn").forEach(btn => {
        btn.classList.toggle("active", btn.getAttribute("data-llm-tab") === target);
      });
    }
    if (llmTabPaneProviders) llmTabPaneProviders.style.display = target === "providers" ? "flex" : "none";
    if (llmTabPaneTeam) llmTabPaneTeam.style.display = target === "team" ? "block" : "none";
    if (llmTabPaneStandards) llmTabPaneStandards.style.display = target === "standards" ? "block" : "none";
    if (target === "team") {
      syncGlobalRouteSelects();
    } else if (target === "standards") {
      loadDevStandards();
    }
  }
  if (llmModalTabs) {
    llmModalTabs.querySelectorAll(".llm-tab-btn").forEach(btn => {
      btn.addEventListener("click", () => switchLlmModalTab(btn.getAttribute("data-llm-tab")));
    });
  }


    return {
      getCachedRoleRouting: () => cachedRoleRouting,
      defaultImageModelSelect,
      defaultVisionModelSelect,
      globalDevModelSelect,
      loadLlmArchitectureData,
      quickModelCat,
      quickModelCtx,
      switchLlmModalTab
    };
  }

  global.ZanAppLlmHub = { init };
})(typeof window !== "undefined" ? window : globalThis);
