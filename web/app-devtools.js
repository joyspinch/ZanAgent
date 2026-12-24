/**
 * ZanAppDevtools — Code Preview Drawer, Zan Toolchain Buttons (LSP/GDB/Leaks/IR), and Live Pipeline Flow Bar.
 * Extracted from web/app.js.
 */
(function (global) {
  "use strict";

  const FLOW_STAGES_ORDER = ["architect", "coding", "testing", "auditing", "committing"];
  const FLOW_ROLE_LABELS = {
    architect: "架构师",
    coder: "开发员",
    tester: "测试员",
    auditor: "独立审计官",
    watchdog: "Watchdog",
    idle: "团队就绪"
  };

  function init(ctx) {
    const {
      codeViewerFilePath,
      codeViewerBadge,
      codeViewerLoading,
      codeGutter,
      codeText,
      inspectorTabs,
      paneDiff,
      paneConsole,
      paneCode,
      btnCopyCode,
      btnQuoteToChat,
      btnClearConsole,
      kernelLogsList,
      taskMessageInput,
      modalLlmConfig,
      callNative,
      switchInspectorToConsole,
      fetchState,
      switchMainMode,
      loadLlmArchitectureData,
      switchLlmModalTab
    } = ctx;

    let currentViewingFile = "";

    async function openCodePreview(filePath) {
      if (!filePath) return;
      if (window.ZanEditor && typeof window.ZanEditor.openFile === "function") {
        await window.ZanEditor.openFile(filePath);
        return;
      }
      currentViewingFile = filePath;
      if (codeViewerFilePath) codeViewerFilePath.textContent = filePath;
      if (codeViewerBadge) {
        const extMatch = filePath.match(/\.([a-zA-Z0-9]+)$/);
        const ext = extMatch ? extMatch[1].toLowerCase() : "";
        codeViewerBadge.textContent = ext ? ext.toUpperCase() : "FILE";
      }

      inspectorTabs.forEach(t => t.classList.remove("active"));
      const codeTab = document.querySelector('.inspector-tab[data-pane="code"]');
      if (codeTab) codeTab.classList.add("active");
      if (paneDiff) paneDiff.style.display = "none";
      if (paneConsole) paneConsole.style.display = "none";
      if (paneCode) paneCode.style.display = "flex";

      if (codeViewerLoading) codeViewerLoading.style.display = "block";
      if (codeGutter) codeGutter.innerHTML = "";
      if (codeText) codeText.textContent = "";

      try {
        const res = await callNative("dispatchAction", "read_file_content:" + filePath);
        if (codeViewerLoading) codeViewerLoading.style.display = "none";
        if (res && res.ok && res.content !== undefined) {
          const lines = res.content.split("\n");
          if (codeGutter) {
            codeGutter.innerHTML = lines.map((_, i) => `<span>${i + 1}</span>`).join("");
          }
          if (codeText) {
            codeText.textContent = res.content;
          }
        } else {
          if (codeText) codeText.textContent = `// 无法读取源码: ${res ? (res.error || "文件不存在") : "未知错误"}`;
        }
      } catch (err) {
        if (codeViewerLoading) codeViewerLoading.style.display = "none";
        if (codeText) codeText.textContent = `// 读取发生异常: ${err.message || err}`;
      }
    }

    if (btnCopyCode) {
      btnCopyCode.addEventListener("click", () => {
        if (codeText && codeText.textContent) {
          navigator.clipboard.writeText(codeText.textContent).then(() => {
            const orig = btnCopyCode.textContent;
            btnCopyCode.textContent = "✓ 已复制";
            setTimeout(() => { btnCopyCode.textContent = orig; }, 1500);
          });
        }
      });
    }

    if (btnQuoteToChat) {
      btnQuoteToChat.addEventListener("click", () => {
        if (currentViewingFile && taskMessageInput) {
          const cur = taskMessageInput.value;
          taskMessageInput.value = (cur ? (cur + " @" + currentViewingFile) : ("@" + currentViewingFile + " "));
          taskMessageInput.focus();
        }
      });
    }

    if (btnClearConsole) {
      btnClearConsole.addEventListener("click", () => {
        kernelLogsList.innerHTML = "";
      });
    }

    // --- Zan 语言服务 (LSP)、原生调试 (DAP/GDB) 与编译器深度工具链 ---
    const btnZanLsp = document.getElementById("btnZanLsp");
    if (btnZanLsp) {
      btnZanLsp.addEventListener("click", async () => {
        const sym = prompt("请输入要查阅的 Zan 官方标准库或工程符号名 (例如: Form.Create / SafeExec / MemVfs):", "Form.Create");
        if (!sym || !sym.trim()) return;
        btnZanLsp.textContent = "查询中...";
        btnZanLsp.disabled = true;
        try {
          const raw = await callNative("dispatchAction", "zan_lsp_hover:" + sym.trim());
          const res = typeof raw === "string" ? JSON.parse(raw) : raw;
          switchInspectorToConsole();
          if (res.ok) {
            showToast(`✓ LSP 符号查阅成功: ${res.symbol}`, "success");
          } else {
            showToast(`LSP: ${res.error || "未找到符号定义"}`, "warning");
          }
          await fetchState();
        } catch (err) {
          showToast("LSP 查询异常: " + err.message, "error");
        } finally {
          btnZanLsp.textContent = "LSP 符号";
          btnZanLsp.disabled = false;
        }
      });
    }

    const btnZanDebug = document.getElementById("btnZanDebug");
    if (btnZanDebug) {
      btnZanDebug.addEventListener("click", async () => {
        const exe = prompt("请输入要运行 GDB 源级回溯与调试分析的可执行文件路径:", "bin/test_runner.exe");
        if (!exe || !exe.trim()) return;
        btnZanDebug.textContent = "调试中...";
        btnZanDebug.disabled = true;
        try {
          const raw = await callNative("dispatchAction", "zan_gdb_bt:" + exe.trim());
          const res = typeof raw === "string" ? JSON.parse(raw) : raw;
          switchInspectorToConsole();
          if (res.ok) {
            const crashed = res.crashed ? "检测到崩溃信标并捕获栈帧" : "✓ 目标正常运行退出，无段错误";
            showToast(crashed + ` (捕获 ${res.frames ? res.frames.length : 0} 层栈帧)`, res.crashed ? "warning" : "success");
          } else {
            showToast("调试执行失败: " + (res.error || "未知原因"), "error");
          }
          await fetchState();
        } catch (err) {
          showToast("调试调用异常: " + err.message, "error");
        } finally {
          btnZanDebug.textContent = "GDB/DAP 调试";
          btnZanDebug.disabled = false;
        }
      });
    }

    const btnZanLeaks = document.getElementById("btnZanLeaks");
    if (btnZanLeaks) {
      btnZanLeaks.addEventListener("click", async () => {
        const entry = prompt("请输入要扫描 ARC 内存/对象泄漏的入口源码文件路径:", "tests/verify_harness.zan");
        if (!entry || !entry.trim()) return;
        btnZanLeaks.textContent = "检漏中...";
        btnZanLeaks.disabled = true;
        try {
          const raw = await callNative("dispatchAction", "zan_check_leaks:" + entry.trim());
          const res = typeof raw === "string" ? JSON.parse(raw) : raw;
          switchInspectorToConsole();
          if (res.ok) {
            if (res.hasLeak) {
              showToast("编译器检漏探针发现未释放对象，请在控制台查看 allocation 源码行号", "warning");
            } else {
              showToast("✓ ARC 内存健康：零泄漏 (0 unreleased objects)", "success");
            }
          } else {
            showToast("检漏执行失败: " + (res.error || "编译错误"), "error");
          }
          await fetchState();
        } catch (err) {
          showToast("检漏调用异常: " + err.message, "error");
        } finally {
          btnZanLeaks.textContent = "内存检漏";
          btnZanLeaks.disabled = false;
        }
      });
    }

    const btnZanIr = document.getElementById("btnZanIr");
    if (btnZanIr) {
      btnZanIr.addEventListener("click", async () => {
        const file = prompt("请输入要导出 LLVM IR 的 Zan 源文件路径:", "src/App.zan");
        if (!file || !file.trim()) return;
        btnZanIr.textContent = "生成 IR...";
        btnZanIr.disabled = true;
        try {
          const raw = await callNative("dispatchAction", "zan_emit_ir:" + file.trim());
          const res = typeof raw === "string" ? JSON.parse(raw) : raw;
          switchInspectorToConsole();
          if (res.ok) {
            showToast("✓ LLVM IR 导出完成，已输出至微内核终端", "success");
          } else {
            showToast("IR 导出未通过: " + (res.error || "语法错误"), "warning");
          }
          await fetchState();
        } catch (err) {
          showToast("IR 导出异常: " + err.message, "error");
        } finally {
          btnZanIr.textContent = "LLVM IR";
          btnZanIr.disabled = false;
        }
      });
    }

    // --- 实时流动的 Agent 研发流水线渲染 ---
    let lastFlowStage = "idle";
    let lastFlowRunning = false;

    function syncFlowBarVisibility(mode) {
      const bar = document.getElementById("agentFlowBar");
      if (!bar) return;
      const isEditor = mode ? mode === "editor" : !!document.getElementById("btnModeEditor")?.classList.contains("active");
      const isDesigner = mode ? mode === "designer" : !!document.getElementById("btnModeDesigner")?.classList.contains("active");
      const idle = lastFlowStage === "idle" && !lastFlowRunning;
      bar.hidden = idle && (isEditor || isDesigner);
    }

    function renderLiveFlowBar(flow, teamRoles, isRunning) {
      const bar = document.getElementById("agentFlowBar");
      const pill = document.getElementById("flowRolePill");
      const detail = document.getElementById("flowDetailText");
      if (!bar) return;

      const stage = (flow && flow.stage) ? flow.stage : (isRunning ? "coding" : "idle");
      lastFlowStage = stage;
      lastFlowRunning = !!isRunning;
      const role = (flow && flow.role) ? flow.role : "idle";
      const model = (flow && flow.model) ? flow.model : "";
      const taskTitle = (flow && flow.taskTitle) ? flow.taskTitle : "";
      const detailMsg = (flow && flow.detail) ? flow.detail : "";
      bar.setAttribute("data-stage", stage);

      const activeIdx = FLOW_STAGES_ORDER.indexOf(stage);
      const steps = bar.querySelectorAll(".flow-step");
      steps.forEach((el, idx) => {
        el.classList.remove("done", "active", "blocked");
        if (stage === "blocked") {
          if (idx === 2) el.classList.add("blocked");
          else if (idx < 2) el.classList.add("done");
        } else if (activeIdx >= 0) {
          if (idx < activeIdx) el.classList.add("done");
          else if (idx === activeIdx) el.classList.add("active");
        }
      });

      const conns = bar.querySelectorAll(".flow-connector");
      conns.forEach((c, idx) => {
        c.classList.remove("done", "flowing");
        if (activeIdx > idx) c.classList.add("done");
        else if (activeIdx >= 0 && idx === activeIdx) c.classList.add("flowing");
        if (activeIdx === idx + 1) c.classList.add("flowing");
      });

      if (pill) {
        const rLabel = FLOW_ROLE_LABELS[role] || ("" + role);
        if (stage === "idle") {
          pill.textContent = "团队就绪";
        } else if (stage === "blocked") {
          pill.textContent = "阻断/待确认" + (model ? (" · " + model) : "");
        } else {
          pill.textContent = rLabel + (model ? (" · " + model) : "");
        }
      }

      if (pill) pill.title = pill.textContent;
      if (detail) {
        if (stage !== "idle" && (taskTitle || detailMsg)) {
          const prefix = taskTitle ? ("[" + taskTitle + "] ") : "";
          detail.textContent = prefix + detailMsg;
          detail.title = detail.textContent;
        } else if (teamRoles && teamRoles.roles) {
          const archM = teamRoles.roles.architect ? teamRoles.roles.architect.effectiveModel : "";
          const coderM = teamRoles.roles.coder ? teamRoles.roles.coder.effectiveModel : "";
          const auditOn = teamRoles.independentAuditEnabled !== false;
          const tail = detailMsg && detailMsg !== "研发团队待命中" ? (" · 最近: " + detailMsg) : "";
          detail.textContent = "架构师:" + (archM || "-") + " · 开发:" + (coderM || "-") + " · 独立审计:" + (auditOn ? "开启" : "关闭") + tail;
          detail.title = detail.textContent;
        }
      }
      syncFlowBarVisibility();
    }

    const flowStepsWrap = document.getElementById("flowPipelineSteps");
    if (flowStepsWrap) {
      flowStepsWrap.addEventListener("click", () => {
        if (typeof switchMainMode === "function") switchMainMode("topology");
      });
    }
    const btnFlowOpenTeam = document.getElementById("btnFlowOpenTeam");
    if (btnFlowOpenTeam && modalLlmConfig) {
      btnFlowOpenTeam.addEventListener("click", async () => {
        await loadLlmArchitectureData();
        switchLlmModalTab("team");
        modalLlmConfig.style.display = "flex";
      });
    }

    return { openCodePreview, renderLiveFlowBar, syncFlowBarVisibility };
  }

  global.ZanAppDevtools = { init };
})(typeof window !== "undefined" ? window : globalThis);
