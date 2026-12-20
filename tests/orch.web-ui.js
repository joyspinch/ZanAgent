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
      print("PASS: orch.web-ui.js behavior assertions passed");
    })
    .catch(function (err) {
      failed = err;
      print("FAIL: " + (err && err.message ? err.message : err));
      if (typeof quit === "function") quit(1);
    });
})();
