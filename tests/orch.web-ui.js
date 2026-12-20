// Standalone JSC-compatible unit test for web/app-orchestrator.js
// Covers: renderStatus, setPlanFilter, setPlanQuery, cloneNode, openEditNode,
//         closeEditNode, downloadOutput (JSON / MD / TXT), loadImportFile,
//         editEdges / applyEditEdges, inspectDiffReport(staged).

(function () {
  "use strict";

  function assert(cond, msg) {
    if (!cond) {
      if (typeof print === "function") print("FAIL: " + msg);
      throw new Error("FAIL: " + msg);
    }
  }

  function makeEl(id) {
    return {
      id: id || "",
      value: "",
      checked: false,
      textContent: "",
      innerHTML: "",
      style: { display: "", color: "" },
      focused: false,
      clicked: false,
      dataset: {},
      classList: { toggle: function () {} },
      setAttribute: function () {},
      addEventListener: function () {},
      focus: function () { this.focused = true; },
      click: function () { this.clicked = true; },
      parentNode: { removeChild: function () {} }
    };
  }

  var elements = {};
  function getEl(id) {
    if (!elements[id]) elements[id] = makeEl(id);
    return elements[id];
  }

  var lastDownload = null;
  var lastInvoke = null;
  var invokedList = [];
  var mockResponses = {};

  globalThis.window = globalThis;
  globalThis.document = {
    readyState: "complete",
    body: { appendChild: function () {} },
    createElement: function (tag) {
      var el = makeEl(tag);
      if (tag === "a") {
        el.click = function () {
          lastDownload = { href: el.href || "", download: el.download || "" };
        };
      }
      return el;
    },
    getElementById: function (id) { return getEl(id); },
    querySelector: function () { return null; },
    querySelectorAll: function () { return []; },
    addEventListener: function () {}
  };
  globalThis.Blob = function (parts, opts) {
    this.parts = parts;
    this.type = (opts && opts.type) || "";
  };
  globalThis.URL = {
    createObjectURL: function (blob) { return "blob:mock/" + (blob.type || "raw"); },
    revokeObjectURL: function () {}
  };
  globalThis.showToast = function () {};
  globalThis.zan = {
    on: function () {},
    invoke: function (method, param) {
      lastInvoke = { method: method, param: param };
      invokedList.push(param);
      var action = String(param || "").split(":")[0];
      if (mockResponses[action]) return Promise.resolve(mockResponses[action]);
      return Promise.resolve(JSON.stringify({ ok: true }));
    }
  };

  load("web/app-orchestrator-view.js");
  load("web/app-orchestrator-mcp.js");
  load("web/app-orchestrator.js");
  var orch = globalThis.ZanOrchestrator;
  assert(orch && typeof orch.renderStatus === "function", "ZanOrchestrator exported");

  // 1. Seed status with 2 nodes
  var sampleStatus = {
    ok: true,
    repoCount: 2,
    dirtyGitRepos: 1,
    totalTasks: 2,
    readyTasks: 1,
    repos: [
      { id: "api", name: "API", rootPath: "/tmp/api", active: true, git: { isRepo: true, dirty: true, branch: "main", head: "abc1234", staged: 1, unstaged: 0, untracked: 0 } },
      { id: "web", name: "Web", rootPath: "/tmp/web", active: false, git: { isRepo: true, dirty: false, branch: "main", head: "def5678" } }
    ],
    mcpServers: [],
    plan: {
      totalNodes: 2,
      completedNodes: 1,
      readyCount: 1,
      failedNodes: 0,
      waves: [["n1"], ["n2"]],
      nodes: [
        {
          id: "n1",
          repoId: "api",
          title: "Build API",
          dependsOn: [],
          state: "COMPLETED",
          probeCommand: "echo api-ok",
          workingSubdir: "services/api",
          timeoutMs: 5000,
          maxRetries: 2,
          requireCleanGit: true,
          continueOnError: false
        },
        {
          id: "n2",
          repoId: "web",
          title: "Build Web",
          dependsOn: ["n1"],
          state: "READY",
          probeCommand: "echo web-ok",
          workingSubdir: "",
          timeoutMs: 0,
          maxRetries: 0,
          requireCleanGit: false,
          continueOnError: true
        }
      ]
    }
  };

  orch.renderStatus(sampleStatus);
  assert(getEl("orchPlanNodes").innerHTML.indexOf("n1") >= 0, "n1 rendered");
  assert(getEl("orchPlanNodes").innerHTML.indexOf("n2") >= 0, "n2 rendered");

  // 2. Filter & Query
  orch.setPlanFilter("COMPLETED");
  assert(getEl("orchPlanNodes").innerHTML.indexOf("n1") >= 0, "filter COMPLETED keeps n1");
  assert(getEl("orchPlanNodes").innerHTML.indexOf("Build Web") < 0, "filter COMPLETED hides n2");

  orch.setPlanFilter("ALL");
  orch.setPlanQuery("web-ok");
  assert(getEl("orchPlanNodes").innerHTML.indexOf("n2") >= 0, "query matches n2 probeCommand");
  assert(getEl("orchPlanNodes").innerHTML.indexOf("Build API") < 0, "query hides n1");
  orch.setPlanQuery("");

  // 3. Clone node prefills add form with non-colliding id
  assert(orch.cloneNode("n1") === true, "cloneNode n1 succeeded");
  assert(getEl("orchNodeId").value === "n1-copy", "cloned id is n1-copy");
  assert(getEl("orchNodeRepoId").value === "api", "cloned repoId matches");
  assert(getEl("orchNodeProbe").value === "echo api-ok", "cloned probeCommand matches");
  assert(getEl("orchNodeSubdir").value === "services/api", "cloned workingSubdir matches");
  assert(getEl("orchNodeTimeoutMs").value === "5000", "cloned timeoutMs matches");
  assert(getEl("orchNodeRetries").value === "2", "cloned maxRetries matches");
  assert(getEl("orchNodeCleanGit").checked === true, "cloned requireCleanGit matches");
  assert(getEl("orchNodeContinueErr").checked === false, "cloned continueOnError matches");

  // 4. Open/close edit box clears edge inputs
  getEl("orchEdgeAddInput").value = "oldAdd";
  getEl("orchEdgeRemoveInput").value = "oldRem";
  assert(orch.openEditNode("n2") === true, "openEditNode n2 succeeded");
  assert(getEl("orchNodeEditBox").style.display === "flex", "edit box shown");
  assert(getEl("orchEditNodeId").value === "n2", "edit id is n2");
  assert(getEl("orchEditNodeDeps").value === "n1", "edit deps is n1");
  assert(getEl("orchEdgeAddInput").value === "", "edge add input cleared on open");
  assert(getEl("orchEdgeRemoveInput").value === "", "edge remove input cleared on open");
  orch.closeEditNode();
  assert(getEl("orchNodeEditBox").style.display === "none", "edit box hidden on close");

  // 5. Smart downloadOutput extension detection
  getEl("orchOutputTitle").textContent = "跨仓 DAG 计划模板 JSON";
  getEl("orchOutputPre").textContent = '{"version":1,"nodes":[]}';
  assert(orch.downloadOutput() === true, "downloadOutput json succeeded");
  assert(lastDownload && lastDownload.download.slice(-5) === ".json", "json extension detected");

  getEl("orchOutputTitle").textContent = "跨仓 DAG 执行摘要报告";
  getEl("orchOutputPre").textContent = "# Summary\n- OK";
  assert(orch.downloadOutput() === true, "downloadOutput md succeeded");
  assert(lastDownload && lastDownload.download.slice(-3) === ".md", "md extension detected");

  getEl("orchOutputTitle").textContent = "Git Diff — api";
  getEl("orchOutputPre").textContent = "diff --git a/x b/x";
  assert(orch.downloadOutput() === true, "downloadOutput txt succeeded");
  assert(lastDownload && lastDownload.download.slice(-4) === ".txt", "txt extension detected");

  // 6. Async checks: loadImportFile, applyEditEdges, inspectDiffReport(staged)
  mockResponses.orch_plan_edges = JSON.stringify({ ok: true, id: "n2", dependsOn: ["n1", "n3"] });
  mockResponses.orch_diff_report = JSON.stringify({ ok: true, staged: true, totalRepos: 2, gitRepos: 2, dirtyRepos: 1, totalChangedFiles: 1, repos: [] });
  mockResponses.orch_status = JSON.stringify(sampleStatus);

  var failed = null;
  Promise.resolve()
    .then(function () {
      return orch.loadImportFile({
        name: "tpl.json",
        text: function () { return Promise.resolve('{"nodes":[{"id":"a"}]}'); }
      });
    })
    .then(function (ok) {
      assert(ok === true, "loadImportFile succeeded");
      assert(getEl("orchPlanImportInput").value === '{"nodes":[{"id":"a"}]}', "import input filled");

      getEl("orchEditNodeId").value = "n2";
      getEl("orchEdgeAddInput").value = "n3";
      getEl("orchEdgeRemoveInput").value = "";
      return orch.applyEditEdges();
    })
    .then(function (res) {
      assert(res && res.ok === true, "applyEditEdges succeeded");
      assert(getEl("orchEdgeAddInput").value === "", "orchEdgeAddInput cleared after apply");
      assert(getEl("orchEditNodeDeps").value === "n1, n3", "orchEditNodeDeps synced");

      return orch.inspectDiffReport(true);
    })
    .then(function (res) {
      assert(res && res.ok === true && res.staged === true, "inspectDiffReport staged succeeded");
      var found = invokedList.some(function (p) { return p === 'orch_diff_report:{"staged":true}'; });
      assert(found, "orch_diff_report received staged:true");

      // 7. Confirmation guardrails: cancel blocks destructive RPCs
      var beforeCancelLen = invokedList.length;
      globalThis.confirm = function () { return false; };
      return orch.removeNode("n2");
    })
    .then(function (res) {
      assert(res === false, "removeNode cancelled returns false");
      return orch.clearPlan();
    })
    .then(function (res) {
      assert(res === false, "clearPlan cancelled returns false");
      return orch.clearHistory();
    })
    .then(function (res) {
      assert(res === false, "clearHistory cancelled returns false");
      var hadDestructive = invokedList.some(function (p) {
        return p.indexOf("orch_plan_remove") === 0 || p.indexOf("orch_plan_clear") === 0 || p.indexOf("orch_plan_history_clear") === 0;
      });
      assert(!hadDestructive, "cancelled confirm sent no destructive RPC");

      // Confirm allows destructive RPCs
      globalThis.confirm = function () { return true; };
      mockResponses.orch_plan_remove = JSON.stringify({ ok: true, id: "n2" });
      mockResponses.orch_plan_clear = JSON.stringify({ ok: true });
      mockResponses.orch_plan_history_clear = JSON.stringify({ ok: true });
      return orch.removeNode("n2");
    })
    .then(function () {
      assert(invokedList.some(function (p) { return p.indexOf("orch_plan_remove") === 0; }), "removeNode allowed after confirm");
      return orch.clearPlan();
    })
    .then(function () {
      assert(invokedList.some(function (p) { return p === "orch_plan_clear"; }), "clearPlan allowed after confirm");
      return orch.clearHistory();
    })
    .then(function () {
      assert(invokedList.some(function (p) { return p === "orch_plan_history_clear"; }), "clearHistory allowed after confirm");

      // 8. Wave / Rerun / Resume / Target / Summary / History / Compare RPC flows
      mockResponses.orch_run = JSON.stringify({ ok: true, wavesExecuted: 1, parallelWaves: true, maxWaveConcurrency: 2, totalDurationMs: 15, executedCount: 1, succeededCount: 1, failedCount: 0, results: [{ wave: 1, id: "n2", repoId: "web", state: "COMPLETED", exitCode: 0, durationMs: 15, output: "ok" }] });
      mockResponses.orch_plan_rerun = JSON.stringify({ ok: true, runId: "r2", result: { id: "n2", repoId: "web", state: "COMPLETED", exitCode: 0, durationMs: 10, attempts: 1, output: "rerun-ok" } });
      mockResponses.orch_plan_resume = JSON.stringify({ ok: true, runId: "r3", resumedCount: 1, resumedNodeIds: ["n2"], wavesExecuted: 1, succeededCount: 1, failedCount: 0, totalDurationMs: 12, results: [{ wave: 1, id: "n2", repoId: "web", state: "COMPLETED", exitCode: 0, durationMs: 12 }] });
      mockResponses.orch_plan_run_target = JSON.stringify({ ok: true, runId: "r4", targetNodeId: "n2", closureNodeIds: ["n1", "n2"], wavesExecuted: 2, succeededCount: 2, failedCount: 0, totalDurationMs: 20, results: [{ wave: 1, id: "n1", repoId: "api", state: "COMPLETED", exitCode: 0, durationMs: 10 }] });
      mockResponses.orch_plan_summary = JSON.stringify({ ok: true, completedNodes: 2, totalNodes: 2, markdown: "# Summary\nAll green" });
      mockResponses.orch_plan_history = JSON.stringify({ ok: true, returnedCount: 2, totalCount: 2, runs: [{ runId: "r2", ok: true, wavesExecuted: 1, succeededCount: 2, failedCount: 0, totalDurationMs: 20 }, { runId: "r1", ok: false, wavesExecuted: 1, succeededCount: 1, failedCount: 1, totalDurationMs: 18 }] });
      mockResponses.orch_plan_compare = JSON.stringify({ ok: true, runIdA: "r1", runIdB: "r2", durationDeltaMs: 2, changedCount: 1, regressedCount: 0, recoveredCount: 1, diffs: [{ change: "RECOVERED", id: "n2", stateA: "FAILED", stateB: "COMPLETED", durationDeltaMs: 2 }] });

      return orch.runWave(false);
    })
    .then(function () { return orch.rerunNode("n2"); })
    .then(function () { return orch.resumePlan(true); })
    .then(function () { return orch.batchSetNodeState(["n1", "n2"], "READY"); })
    .then(function (bsRes) {
      assert(bsRes && bsRes.ok === true, "batchSetNodeState succeeded");
      orch.selectAllVisibleNodes();
      assert(orch.getSelectedNodeIds().length === 2, "selectAllVisibleNodes selected 2 nodes");
      assert(getEl("orchPlanNodes").innerHTML.indexOf("data-orch-batch-state=\"COMPLETED\"") >= 0, "batch toolbar rendered");
      orch.toggleNodeSelection("n2", false);
      assert(orch.getSelectedNodeIds().length === 1 && orch.getSelectedNodeIds()[0] === "n1", "toggleNodeSelection unchecked n2");
      return orch.applyBatchState("COMPLETED");
    })
    .then(function (abRes) {
      assert(abRes && abRes.ok === true, "applyBatchState succeeded");
      assert(orch.getSelectedNodeIds().length === 0, "applyBatchState cleared selection");
      globalThis.confirm = function () { return false; };
      return orch.batchRemoveNodes(["n1"]);
    })
    .then(function (brCancel) {
      assert(brCancel && brCancel.cancelled === true, "batchRemoveNodes respects confirm cancel");
      globalThis.confirm = function () { return true; };
      mockResponses["orch_plan_batch_remove"] = JSON.stringify({ ok: true, removedCount: 1, remainingNodes: 1 });
      return orch.batchRemoveNodes(["n1"]);
    })
    .then(function (brOk) {
      assert(brOk && brOk.ok === true && brOk.removedCount === 1, "batchRemoveNodes succeeded");
      orch.clearNodeSelection();
      return orch.runTarget("n2");
    })
    .then(function () { return orch.loadSummary(); })
    .then(function () {
      assert(getEl("orchOutputPre").textContent.indexOf("# Summary") >= 0, "loadSummary rendered markdown");
      return orch.loadHistory(10);
    })
    .then(function () {
      assert(getEl("orchPlanHistoryList").innerHTML.indexOf("r2") >= 0, "loadHistory rendered r2");
      return orch.compareRuns("r1", "r2");
    })
    .then(function () {
      assert(getEl("orchOutputPre").textContent.indexOf("RECOVERED") >= 0, "compareRuns rendered diff");

      // 9. MCP view helpers
      var view = globalThis.ZanOrchestratorView;
      view.renderMcpTools("srv1", [{ name: "ping", description: "Health check" }]);
      assert(getEl("orchMcpToolsBox").innerHTML.indexOf("ping") >= 0, "renderMcpTools rendered ping");
      view.renderMcpResources("srv1", [{ uri: "file:///a.zan", name: "a.zan", mimeType: "text/plain" }]);
      assert(getEl("orchMcpToolsBox").innerHTML.indexOf("file:///a.zan") >= 0, "renderMcpResources rendered uri");
      view.renderMcpPrompts("srv1", [{ name: "review", description: "Code review" }]);
      assert(getEl("orchMcpToolsBox").innerHTML.indexOf("review") >= 0, "renderMcpPrompts rendered prompt");

      // 10. ZanOrchestratorMcp operations (export/import/MCP tools/resources/prompts)
      mockResponses["orch_plan_export"] = JSON.stringify({ ok: true, totalNodes: 2, nodes: [{ id: "n1" }, { id: "n2" }] });
      mockResponses["orch_plan_import"] = JSON.stringify({ ok: true, importedCount: 2, skippedCount: 0 });
      mockResponses["orch_mcp_tools"] = JSON.stringify({ ok: true, result: { tools: [{ name: "echo", description: "Echo tool" }] } });
      mockResponses["orch_mcp_call"] = JSON.stringify({ ok: true, result: { content: [{ type: "text", text: "pong" }] } });
      mockResponses["orch_mcp_resources"] = JSON.stringify({ ok: true, result: { resources: [{ uri: "file:///r.zan", name: "r.zan", mimeType: "text/plain" }] } });
      mockResponses["orch_mcp_read"] = JSON.stringify({ ok: true, result: { contents: [{ uri: "file:///r.zan", text: "hello" }] } });
      mockResponses["orch_mcp_prompts"] = JSON.stringify({ ok: true, result: { prompts: [{ name: "summarize", description: "Summarize" }] } });
      mockResponses["orch_mcp_prompt"] = JSON.stringify({ ok: true, result: { messages: [{ role: "user", content: { text: "ok" } }] } });

      var mcpMod = globalThis.ZanOrchestratorMcp;
      var mcpStatus = "";
      var mcpOut = "";
      var mcpToolsRendered = "";
      var mcpResRendered = "";
      var mcpPromptsRendered = "";
      var mcpState = { selectedMcpServer: "", lastStatus: sampleStatus, mcpToolsCache: new Map() };
      var mcpOps = mcpMod.createOps({
        $: getEl,
        state: mcpState,
        invokeOrch: function (action, payload) {
          var raw = mockResponses[action] || JSON.stringify({ ok: true });
          return Promise.resolve(JSON.parse(raw));
        },
        setStatusHint: function (msg) { mcpStatus = msg; },
        setOutput: function (title, body) { mcpOut = title + "\n" + body; },
        toast: function () {},
        refresh: function () { return Promise.resolve(); },
        renderMcp: function () {},
        renderMcpTools: function (srv, list) { mcpToolsRendered = srv + ":" + list[0].name; },
        renderMcpResources: function (srv, list) { mcpResRendered = srv + ":" + list[0].uri; },
        renderMcpPrompts: function (srv, list) { mcpPromptsRendered = srv + ":" + list[0].name; }
      });

      getEl("orchPlanImportInput").value = "";
      return mcpOps.exportPlan(false)
        .then(function (exRes) {
          assert(exRes && exRes.ok === true && exRes.totalNodes === 2, "exportPlan ok");
          assert(getEl("orchPlanImportInput").value.indexOf('"totalNodes": 2') >= 0, "exportPlan prefilled import box");
          return mcpOps.importPlan();
        })
        .then(function (imRes) {
          assert(imRes && imRes.ok === true && imRes.importedCount === 2, "importPlan ok");
          return mcpOps.inspectMcpTools("srv1");
        })
        .then(function () {
          assert(mcpToolsRendered === "srv1:echo", "inspectMcpTools rendered echo");
          assert(mcpState.mcpToolsCache.get("srv1").length === 1, "inspectMcpTools cached tools");
          getEl("orchMcpToolSelect").value = "echo";
          getEl("orchMcpArgsInput").value = "{bad-json";
          return mcpOps.callMcpTool();
        })
        .then(function () {
          assert(mcpStatus.indexOf("JSON") >= 0, "callMcpTool rejects invalid JSON args");
          getEl("orchMcpArgsInput").value = '{"msg":"hi"}';
          return mcpOps.callMcpTool();
        })
        .then(function () {
          assert(mcpOut.indexOf("pong") >= 0, "callMcpTool rendered response");
          return mcpOps.inspectMcpResources("srv1");
        })
        .then(function () {
          assert(mcpResRendered === "srv1:file:///r.zan", "inspectMcpResources rendered uri");
          return mcpOps.readMcpResource("srv1", "file:///r.zan");
        })
        .then(function () {
          assert(mcpOut.indexOf("hello") >= 0, "readMcpResource rendered content");
          return mcpOps.inspectMcpPrompts("srv1");
        })
        .then(function () {
          assert(mcpPromptsRendered === "srv1:summarize", "inspectMcpPrompts rendered prompt");
          return mcpOps.getMcpPrompt("srv1", "summarize", {});
        })
        .then(function (prRes) {
          assert(prRes && prRes.ok === true && mcpOut.indexOf("summarize") >= 0, "getMcpPrompt ok");
          print("PASS: orch.web-ui.js behavior assertions passed");
        });
    })
    .catch(function (err) {
      failed = err;
      print("FAIL: " + (err && err.message ? err.message : err));
      if (typeof quit === "function") quit(1);
    });
})();
