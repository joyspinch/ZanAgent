/**
 * editor-publish.js
 * PublishStudio 发布中心与工程配置弹窗模块（从 editor.js 拆分）
 */
(function (global) {
  "use strict";

  function init(ctx) {
    const { state, el, escapeHtml, rpcInvoke, hasPendingEdits, prepareBuild, switchBottomTab, acceptRunStatus, startExecPoll } = ctx;

    // --- Publish Studio & Config Modal (ide_zan parity) ---
    function renderPublishStudioStatus() {
      const rs = state.runStatus || {};
      const fill = el("pubProgressFill");
      const txt = el("pubProgressText");
      const btnStart = el("btnPubStartNow");
      const btnStop = el("btnPubStop");
      const artBox = el("pubArtifactsBox");
      const artList = el("pubArtifactsList");

      const publishing = rs.mode==='publish';
      const progress = publishing ? Math.max(0,Math.min(100,rs.progress ?? rs.progressPct ?? 0)) : 0;
      const arts = publishing && Array.isArray(rs.outputs ?? rs.artifacts) ? rs.outputs ?? rs.artifacts : [];
      if (fill) fill.style.width = progress+'%';
      if (txt) {
        if (publishing && rs.stopping) txt.textContent = '正在停止发布…';
        else if (publishing && rs.cancelled) txt.textContent = arts.length ? `发布已停止 · 已生成 ${arts.length} 个产物` : '发布已停止';
        else if (rs.publishing) txt.textContent = `发布中 ${progress}%`;
        else if (publishing && (rs.lastError || rs.exitCode)) txt.textContent = '发布失败 · '+(rs.lastError || `退出码 ${rs.exitCode}`);
        else if (progress===100) txt.textContent = arts.length ? `发布完成 · ${arts.length} 个产物` : '未确认发布产物，请查看日志';
        else txt.textContent = '就绪';
      }
      if (btnStart) btnStart.style.display = rs.publishing ? "none" : "inline-flex";
      if (btnStop) {
        btnStop.style.display = rs.publishing ? "inline-flex" : "none";
        btnStop.disabled = !!rs.stopping;
      }

      if (artBox && artList) {
        if (arts.length > 0) {
          artBox.style.display = "block";
          artList.innerHTML = arts.map(p => `
            <div class="pub-artifact-row font-mono">
              <span>✓ ${escapeHtml(p)}</span>
              <button type="button" class="btn btn-xs btn-outline pub-reveal-btn" data-path="${escapeHtml(p)}">打开位置</button>
            </div>
          `).join("");
        } else {
          artBox.style.display = "none";
          artList.innerHTML = "";
        }
      }
    }

    function renderPublishTargets(cfg) {
      const grid = el("pubTargetsGrid");
      if (!grid || !cfg) return;
      const targets = Array.isArray(cfg.targets) ? cfg.targets : [];
      targets.forEach(t => {
        if (state.pubTargetSelections[t.id] === undefined) {
          state.pubTargetSelections[t.id] = !!t.selected;
        }
      });
      grid.innerHTML = targets.map(t => {
        const chk = state.pubTargetSelections[t.id] ? "checked" : "";
        return `<label class="pub-check-item"><input type="checkbox" class="pub-target-cb" data-tid="${escapeHtml(t.id)}" ${chk}> <span>${escapeHtml(t.label)}</span></label>`;
      }).join("");
    }

    function applyPublishConfigToStudio(cfg) {
      if (!cfg) return;
      state.pubConfig = cfg;
      state.pubTargetSelections = {};
      (cfg.targets || []).forEach(t => { state.pubTargetSelections[t.id] = !!t.selected; });

      const setTxt = (id, val) => { const n = el(id); if (n) n.textContent = val; };
      const setChk = (id, val) => { const n = el(id); if (n) n.checked = !!val; };
      setTxt("pubProjNameBadge", cfg.name || "-");
      setTxt("pubProjVersionBadge", "v" + (cfg.version || "1.0.0"));
      setTxt("pubEntryLabel", cfg.entry || "(auto)");
      setTxt("pubOutDirLabel", cfg.publishDir || "publish/");

      setChk("pubOptDebug", cfg.pubDebug);
      setChk("pubOptSingleFile", cfg.singleFile);
      setChk("pubOptPackAssets", cfg.packAssets);
      setChk("pubOptStrictMem", cfg.strictMemory);
      setChk("pubOptStripSymbols", cfg.secStripSymbols);
      setChk("pubOptHideDiags", cfg.secHideDiagnostics);
      setChk("pubOptObfStrings", cfg.secObfStrings);

      renderPublishTargets(cfg);

      const sumBox = el("pubSigningSummary");
      if (sumBox && cfg.signingSummaries) {
        const s = cfg.signingSummaries;
        sumBox.innerHTML = [
          `<span class="pub-sign-pill">Android: ${escapeHtml(s.android || "-")}</span>`,
          `<span class="pub-sign-pill">iOS: ${escapeHtml(s.ios || "-")}</span>`,
          `<span class="pub-sign-pill">鸿蒙: ${escapeHtml(s.ohos || "-")}</span>`,
          `<span class="pub-sign-pill">Windows: ${escapeHtml(s.windows || "-")}</span>`
        ].join("");
      }
      renderPublishStudioStatus();
    }

    async function openPublishStudio() {
      const modal = el("modalPublishStudio");
      if (!modal) return;
      modal.style.display = "flex";
      const root = state.workspaceRoot;
      el('btnPubStartNow').disabled=true;
      const cfg = await rpcInvoke("wb_publish_config_get", {});
      if (root!==state.workspaceRoot) return;
      if (cfg?.ok) {
        applyPublishConfigToStudio(cfg);
        el('btnPubStartNow').disabled=false;
      } else el('pubProgressText').textContent=cfg?.error || '无法读取发布配置';
    }

    async function startPublishFromStudio() {
      const selectedIds = Object.keys(state.pubTargetSelections).filter(k => state.pubTargetSelections[k]);
      if (selectedIds.length === 0) {
        if (typeof global.showToast === "function") global.showToast("请至少选择一个发布目标平台");
        return;
      }

      const patch = {
        pubDebug: !!(el("pubOptDebug") && el("pubOptDebug").checked),
        singleFile: !!(el("pubOptSingleFile") && el("pubOptSingleFile").checked),
        packAssets: !!(el("pubOptPackAssets") && el("pubOptPackAssets").checked),
        strictMemory: !!(el("pubOptStrictMem") && el("pubOptStrictMem").checked),
        secStripSymbols: !!(el("pubOptStripSymbols") && el("pubOptStripSymbols").checked),
        secHideDiagnostics: !!(el("pubOptHideDiags") && el("pubOptHideDiags").checked),
        secObfStrings: !!(el("pubOptObfStrings") && el("pubOptObfStrings").checked),
        publishPlatforms: selectedIds
      };
      const root = state.workspaceRoot;
      if (!await prepareBuild()) {
        el('pubProgressText').textContent=global.taskRecheckRunning?.()?'请先停止或等待任务复测结束':'存在未保存的修改，已取消发布，请查看输出';
        return;
      }
      if (root!==state.workspaceRoot) return;
      const config = await rpcInvoke('wb_publish_config_save', {...patch, expectedRoot:root});
      if (!config?.ok || root!==state.workspaceRoot || hasPendingEdits()) {
        el('pubProgressText').textContent = config?.error || '工程或发布配置已变化，请检查后重试';
        return;
      }

      const logBox = el("pubStudioLog");
      if (logBox) logBox.textContent = "";
      const outBox = el("editorRunOutput");
      if (outBox) outBox.innerHTML = "";
      switchBottomTab("output");

      const res = await rpcInvoke("wb_publish_start", {
        expectedRoot:root,
        entry: config.entry || "",
        targets: selectedIds
      });
      if (root!==state.workspaceRoot) return;
      if (!res || res.ok===false) {
        el('pubProgressText').textContent=res?.error || '未能启动发布';
      } else {
        acceptRunStatus(res);
        startExecPoll();
      }
    }

    function applyConfigToForm(cfg) {
      if (!cfg) return;
      state.pubConfig = cfg;
      const setVal = (id, v) => { const n = el(id); if (n) n.value = v || ""; };
      const setChk = (id, v) => { const n = el(id); if (n) n.checked = !!v; };
      const b = el("cfgProjNameBadge");
      if (b) b.textContent = cfg.name || "-";

      setVal("cfgName", cfg.name);
      setVal("cfgVersion", cfg.version || "1.0.0");
      setVal("cfgEntry", cfg.entry || "");
      setVal("cfgType", cfg.type || "console");
      setVal("cfgBundleId", cfg.bundleId || "");
      setVal("cfgIcon", cfg.icon || "");
      setChk("cfgSingleFile", cfg.singleFile);
      setChk("cfgPubDebug", cfg.pubDebug);
      setChk("cfgStrictMem", cfg.strictMemory);
      setChk("cfgDenyWarn", cfg.denyWarnings);
      setChk("cfgMacMulti", cfg.macMultiInstance);
      setChk("cfgStaticLib", cfg.staticLib);
      setVal("cfgPreBuild", cfg.preBuild || "");
      setVal("cfgPrePublish", cfg.prePublish || "");

      setChk("cfgPackAssets", cfg.packAssets);
      setChk("cfgSkinsEnabled", cfg.skins);
      const stats = el("cfgResourceStats");
      if (stats) stats.textContent = `资源文件 (assets/): ${cfg.resourceCount || 0} · 链接资源: ${cfg.linkedCount || 0}`;

      const skinsBox = el("cfgSkinsList");
      if (skinsBox) {
        const avail = Array.isArray(cfg.availableSkins) ? cfg.availableSkins : [];
        const chosen = new Set((cfg.selectedSkins || []).map(s => s.toLowerCase()));
        if (avail.length === 0) {
          skinsBox.innerHTML = '<span class="cfg-hint">未发现额外主题皮肤目录</span>';
        } else {
          skinsBox.innerHTML = avail.map(sk => {
            const chk = chosen.has(sk.toLowerCase()) ? "checked" : "";
            return `<label class="pub-check-item"><input type="checkbox" class="cfg-skin-cb" value="${escapeHtml(sk)}" ${chk}> <span>${escapeHtml(sk)}</span></label>`;
          }).join("");
        }
      }

      setChk("cfgSecStrip", cfg.secStripSymbols);
      setChk("cfgSecHide", cfg.secHideDiagnostics);
      setChk("cfgSecObf", cfg.secObfStrings);

      setVal("cfgAndroidKs", cfg.androidKeystore);
      setVal("cfgAndroidAlias", cfg.androidKeyAlias);
      setVal("cfgAndroidPass", cfg.androidKeyPass);
      setVal("cfgIosCert", cfg.iosCert);
      setVal("cfgIosProfile", cfg.iosProfile);
      setVal("cfgIosBundleId", cfg.iosBundleId);
      setVal("cfgIosName", cfg.iosName);
      setVal("cfgOhosCert", cfg.ohosCert);
      setVal("cfgOhosProfile", cfg.ohosProfile);
      setVal("cfgOhosAlias", cfg.ohosKeyAlias);
      setVal("cfgOhosPass", cfg.ohosKeyPass);
      setVal("cfgWinCert", cfg.windowsCert);
      setVal("cfgWinPass", cfg.windowsCertPass);
    }

    async function openProjectConfigModal() {
      const modal = el("modalProjectConfig");
      if (!modal) return;
      const msg = el("cfgSaveMsg");
      if (msg) msg.textContent = "";
      modal.style.display = "flex";
      const root = state.workspaceRoot;
      const cfg = await rpcInvoke("wb_publish_config_get", {});
      if (root===state.workspaceRoot && cfg?.ok) applyConfigToForm(cfg);
    }

    async function saveProjectConfigModal() {
      const selectedSkins = [];
      document.querySelectorAll(".cfg-skin-cb:checked").forEach(cb => selectedSkins.push(cb.value));

      const payload = {
        version: el("cfgVersion") ? el("cfgVersion").value.trim() : "",
        bundleId: el("cfgBundleId") ? el("cfgBundleId").value.trim() : "",
        icon: el("cfgIcon") ? el("cfgIcon").value.trim() : "",
        singleFile: !!(el("cfgSingleFile") && el("cfgSingleFile").checked),
        pubDebug: !!(el("cfgPubDebug") && el("cfgPubDebug").checked),
        strictMemory: !!(el("cfgStrictMem") && el("cfgStrictMem").checked),
        denyWarnings: !!(el("cfgDenyWarn") && el("cfgDenyWarn").checked),
        macMultiInstance: !!(el("cfgMacMulti") && el("cfgMacMulti").checked),
        staticLib: !!(el("cfgStaticLib") && el("cfgStaticLib").checked),
        preBuild: el("cfgPreBuild") ? el("cfgPreBuild").value.trim() : "",
        prePublish: el("cfgPrePublish") ? el("cfgPrePublish").value.trim() : "",
        packAssets: !!(el("cfgPackAssets") && el("cfgPackAssets").checked),
        skins: !!(el("cfgSkinsEnabled") && el("cfgSkinsEnabled").checked),
        selectedSkins: selectedSkins,
        secStripSymbols: !!(el("cfgSecStrip") && el("cfgSecStrip").checked),
        secHideDiagnostics: !!(el("cfgSecHide") && el("cfgSecHide").checked),
        secObfStrings: !!(el("cfgSecObf") && el("cfgSecObf").checked),
        androidKeystore: el("cfgAndroidKs") ? el("cfgAndroidKs").value.trim() : "",
        androidKeyAlias: el("cfgAndroidAlias") ? el("cfgAndroidAlias").value.trim() : "",
        androidKeyPass: el("cfgAndroidPass") ? el("cfgAndroidPass").value : "",
        iosCert: el("cfgIosCert") ? el("cfgIosCert").value.trim() : "",
        iosProfile: el("cfgIosProfile") ? el("cfgIosProfile").value.trim() : "",
        iosBundleId: el("cfgIosBundleId") ? el("cfgIosBundleId").value.trim() : "",
        iosName: el("cfgIosName") ? el("cfgIosName").value.trim() : "",
        ohosCert: el("cfgOhosCert") ? el("cfgOhosCert").value.trim() : "",
        ohosProfile: el("cfgOhosProfile") ? el("cfgOhosProfile").value.trim() : "",
        ohosKeyAlias: el("cfgOhosAlias") ? el("cfgOhosAlias").value.trim() : "",
        ohosKeyPass: el("cfgOhosPass") ? el("cfgOhosPass").value : "",
        windowsCert: el("cfgWinCert") ? el("cfgWinCert").value.trim() : "",
        windowsCertPass: el("cfgWinPass") ? el("cfgWinPass").value : ""
      };

      const root = state.workspaceRoot;
      const res = await rpcInvoke("wb_publish_config_save", {...payload, expectedRoot:root});
      if (root!==state.workspaceRoot) return;
      const msgEl = el("cfgSaveMsg");
      if (res && res.ok) {
        applyConfigToForm(res);
        if (el("modalPublishStudio") && el("modalPublishStudio").style.display !== "none") {
          applyPublishConfigToStudio(res);
        }
        if (msgEl) msgEl.textContent = "✓ 配置已写入 zan.proj" + (Array.isArray(res.messages) && res.messages.length ? (" (" + res.messages.join("; ") + ")") : "");
        if (typeof global.showToast === "function") global.showToast("✓ 工程与签名配置已保存");
      } else if (msgEl) {
        msgEl.textContent = "保存失败: " + ((res && res.error) || "未知错误");
      }
    }


    return { renderPublishStudioStatus, renderPublishTargets, openPublishStudio, startPublishFromStudio, openProjectConfigModal, saveProjectConfigModal };
  }

  global.ZanEditorPublish = { init };
})(window);
