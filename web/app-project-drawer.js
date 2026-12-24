/**
 * ZanAppProjectDrawer — Workspace Project Drawer & Quick Project Switcher Controller.
 * Extracted from web/app.js.
 */
(function (global) {
  "use strict";

  function init(ctx) {
    const {
      getActiveProjectId,
      getCachedProjects,
      projectDrawerPanel,
      drawerProjectList,
      projectSearchInput,
      projectDrawerTrigger,
      btnDrawerAddProj,
      projectSelect,
      modalAddProj,
      viewTopology,
      escapeHtml,
      callNative,
      changeProject,
      fetchState,
      fetchDiff,
      fetchTopology,
      switchInspectorToConsole
    } = ctx;

    let lastProjectDrawerSig = "";

    function renderProjectDrawerList(force = false) {
      if (!drawerProjectList) return;
      const activeProjectId = getActiveProjectId();
      const cachedProjects = getCachedProjects();
      const q = (projectSearchInput ? projectSearchInput.value.trim().toLowerCase() : "");
      const sig = q + "|" + activeProjectId + "|" + cachedProjects.map(p => `${p.id}:${p.name}:${p.rootPath}`).join("|");
      if (!force && sig === lastProjectDrawerSig && drawerProjectList.childElementCount > 0) return;
      lastProjectDrawerSig = sig;
      const filtered = cachedProjects.filter(p => {
        if (!q) return true;
        return (p.name && p.name.toLowerCase().includes(q)) || (p.rootPath && p.rootPath.toLowerCase().includes(q));
      });

      drawerProjectList.innerHTML = "";
      if (filtered.length === 0) {
        drawerProjectList.innerHTML = '<div style="color: var(--text-muted); font-size: 11px; text-align: center; padding: 12px;">未匹配到相关工程工作区</div>';
        return;
      }

      filtered.forEach(p => {
        const isActive = (p.id === activeProjectId);
        const card = document.createElement("div");
        card.className = "drawer-project-card" + (isActive ? " active" : "");
        card.innerHTML = `
        <div class="drawer-proj-info">
          <div class="drawer-proj-name">
            <span>${escapeHtml(p.name)}</span>
            ${isActive ? '<span class="meta-badge badge-green" style="font-size: 9px; padding: 1px 5px;">当前激活</span>' : ''}
          </div>
          <div class="drawer-proj-path" title="${escapeHtml(p.rootPath)}">${escapeHtml(p.rootPath)}</div>
        </div>
        <div class="drawer-proj-actions" data-no-drag>
          ${cachedProjects.length > 1 ? `<button class="btn-remove-proj" title="卸载并移除该工作区" data-proj-id="${escapeHtml(p.id)}">卸载</button>` : ''}
        </div>
      `;

        card.addEventListener("click", async (e) => {
          if (e.target.closest(".btn-remove-proj")) return;
          closeProjectDrawer();
          if (p.id !== getActiveProjectId()) {
            await changeProject('dispatchAction', 'switch_project:' + p.id);
          }
        });

        const btnRemove = card.querySelector(".btn-remove-proj");
        if (btnRemove) {
          btnRemove.addEventListener("click", async (e) => {
            e.stopPropagation();
            const targetId = btnRemove.getAttribute("data-proj-id");
            if (confirm(`确定要从工作区卸载工程 [${p.name}] 吗？\n(这仅从工作区移除引用，不会删除磁盘上的源码文件)`)) {
              if (targetId === getActiveProjectId()) {
                if (!await changeProject('dispatchAction', 'remove_project:' + targetId)) return;
              } else {
                const res = await callNative("dispatchAction", "remove_project:" + targetId);
                if (res && res.ok === false) {
                  window.showToast && window.showToast(res.error || "卸载工作区失败", "warning");
                  return;
                }
                await fetchState();
                await fetchDiff();
                if (viewTopology && viewTopology.style.display !== "none") fetchTopology();
              }
              window.showToast && window.showToast(`已卸载工程目录: ${p.name}`);
            }
          });
        }

        drawerProjectList.appendChild(card);
      });
    }

    function toggleProjectDrawer() {
      if (!projectDrawerPanel) return;
      const isVisible = (projectDrawerPanel.style.display !== "none");
      if (isVisible) {
        closeProjectDrawer();
      } else {
        openProjectDrawer();
      }
    }

    function openProjectDrawer() {
      if (!projectDrawerPanel) return;
      if (projectDrawerPanel.parentNode !== document.body) {
        document.body.appendChild(projectDrawerPanel);
      }
      if (projectDrawerTrigger) {
        const rect = projectDrawerTrigger.getBoundingClientRect();
        projectDrawerPanel.style.position = "fixed";
        projectDrawerPanel.style.top = Math.round(rect.bottom + 6) + "px";
        projectDrawerPanel.style.left = Math.max(8, Math.min(innerWidth - 368, Math.round(rect.left))) + "px";
        projectDrawerPanel.style.right = "auto";
      }
      projectDrawerPanel.style.display = "flex";
      if (projectDrawerTrigger) projectDrawerTrigger.classList.add("active");
      projectDrawerTrigger?.setAttribute('aria-expanded', 'true');
      if (projectSearchInput) {
        projectSearchInput.value = "";
        setTimeout(() => projectSearchInput.focus(), 50);
      }
      renderProjectDrawerList();
    }

    function closeProjectDrawer() {
      if (!projectDrawerPanel) return;
      projectDrawerPanel.style.display = "none";
      if (projectDrawerTrigger) projectDrawerTrigger.classList.remove("active");
      projectDrawerTrigger?.setAttribute('aria-expanded', 'false');
    }

    if (projectDrawerTrigger) {
      projectDrawerTrigger.addEventListener("click", (e) => {
        e.stopPropagation();
        toggleProjectDrawer();
      });
    }

    if (projectSearchInput) {
      projectSearchInput.addEventListener("input", () => renderProjectDrawerList());
      projectSearchInput.addEventListener("click", (e) => e.stopPropagation());
    }

    if (btnDrawerAddProj) {
      btnDrawerAddProj.addEventListener("click", async () => {
        closeProjectDrawer();
        if (modalAddProj) modalAddProj.style.display = "none";
        await callNative("browse_folder");
      });
    }

    projectDrawerPanel?.addEventListener('keydown', e => {
      if (e.key === 'Escape' && !e.isComposing) { e.stopPropagation(); closeProjectDrawer(); projectDrawerTrigger.focus(); }
    });

    window.addEventListener('resize', () => {
      if (projectDrawerTrigger?.getAttribute('aria-expanded') === 'true') closeProjectDrawer();
    });

    document.addEventListener("click", (e) => {
      if (projectDrawerPanel && projectDrawerPanel.style.display !== "none") {
        if (!e.target.closest(".project-drawer-panel") && !e.target.closest(".project-drawer-trigger")) {
          closeProjectDrawer();
        }
      }
    });

    if (projectSelect) {
      projectSelect.addEventListener("change", async () => {
        if (!await changeProject('dispatchAction', 'switch_project:' + projectSelect.value)) projectSelect.value = getActiveProjectId();
      });
    }

    const headerProjectSelect = document.getElementById("headerProjectSelect");
    if (headerProjectSelect) {
      headerProjectSelect.addEventListener("change", async () => {
        if (!await changeProject('dispatchAction', 'switch_project:' + headerProjectSelect.value)) headerProjectSelect.value = getActiveProjectId();
      });
    }

    const btnOpenProjectFolder = document.getElementById("btnOpenProjectFolder");
    if (btnOpenProjectFolder) {
      btnOpenProjectFolder.addEventListener("click", async () => {
        if (modalAddProj) modalAddProj.style.display = "none";
        await callNative("browse_folder");
      });
    }

    const btnZanApiSearch = document.getElementById("btnZanApiSearch");
    if (btnZanApiSearch) {
      btnZanApiSearch.addEventListener("click", async () => {
        const q = prompt("请输入要查阅的 Zan 官方标准库或 SDK 符号名称 (例如 File.ReadAllText、HttpRouter、DesignDoc、Form、Worker 等):", "File.ReadAllText");
        if (!q) return;
        btnZanApiSearch.textContent = "检索中...";
        btnZanApiSearch.disabled = true;
        try {
          const raw = await callNative("dispatchAction", "zan_api:" + q.trim());
          const res = typeof raw === "string" ? JSON.parse(raw) : raw;
          switchInspectorToConsole();
          if (res.ok) {
            showToast(`✓ 已在控制台输出符号 [${q}] 官方签名`, "success");
          } else {
            showToast(`未检索到符号: ${q}`, "warning");
          }
          await fetchState();
        } catch (err) {
          showToast("API 查阅失败: " + err.message, "error");
        } finally {
          btnZanApiSearch.textContent = "API 查阅";
          btnZanApiSearch.disabled = false;
        }
      });
    }

    return { renderProjectDrawerList, toggleProjectDrawer, openProjectDrawer, closeProjectDrawer };
  }

  global.ZanAppProjectDrawer = { init };
})(typeof window !== "undefined" ? window : globalThis);
