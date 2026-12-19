/**
 * ZanAppTopology — Task DAG & Module Architecture Topology Graph Stage.
 * Extracted from web/app.js (T-24 Phase 3).
 */
(function (global) {
  "use strict";

  function init(ctx) {
    const {
      callNative,
      escapeHtml,
      fetchDiff,
      fetchState,
      formatTaskState,
      openCodePreview,
      switchMainMode,
      switchSidebarTab,
      taskMessageInput,
      topologyWorkbenchStage
    } = ctx;

  let topologyTicket=0, topologyEvents, topologyTasks='';
  function taskGraphKey(data) {
    return JSON.stringify([data.activeProjectId,data.taskSyncNotice,data.tasks?.map(t=>[
      t.id,t.title,t.priority,t.state,t.review,t.dependencies,t.phase,t.coverage,t.probeCommand
    ])]);
  }
  async function fetchTopology(refresh=false) {
    const ticket=++topologyTicket, project=ctx.getActiveProjectId();
    const tasks=topoGraphState.viewMode==='tasks';
    // Task status is already in the dashboard. Only the module view needs a source scan.
    if(tasks && ctx.getCachedDashboardData() && ctx.getCachedDashboardData().activeProjectId===project) {
      renderTopology(ctx.getCachedDashboardData());
      if(refresh) await fetchState('poll');
      return;
    }
    const data = await callNative("dispatchAction", "get_topology:");
    if(ticket!==topologyTicket || project!==ctx.getActiveProjectId()) return;
    if(!Array.isArray(data?.tasks) || !data.summary ||
       (ctx.getCachedDashboardData()?.activeProjectRoot && data.summary.rootPath!==ctx.getCachedDashboardData().activeProjectRoot)) {
      renderTopology({error:'未能读取当前项目，请刷新图谱'});
      return;
    }
    renderTopology(taskDisplay(data));
  }

  let topoCanvasAnimId = null;

  let topoGraphState = {
    viewMode: "tasks", // 默认优先展示任务流程 DAG 拓扑全景 ("tasks" | "modules")
    nodes: [],
    edges: [],
    particles: [],
    selectedNode: null,
    hoveredNode: null,
    offsetX: 60,
    offsetY: 60,
    zoom: 1.0,
    isDragging: false,
    dragStartX: 0,
    dragStartY: 0,
    showParticles: true
  };
  window.topoGraphState = topoGraphState;

  function drawSafeRoundRect(c, x, y, w, h, r) {
    if (typeof c.roundRect === "function") {
      c.roundRect(x, y, w, h, r);
    } else {
      if (w < 2 * r) r = w / 2;
      if (h < 2 * r) r = h / 2;
      c.moveTo(x + r, y);
      c.arcTo(x + w, y, x + w, y + h, r);
      c.arcTo(x + w, y + h, x, y + h, r);
      c.arcTo(x, y + h, x, y, r);
      c.arcTo(x, y, x + w, y, r);
      c.closePath();
    }
  }

  // View only. Keep the ledger states and evidence intact for synchronization previews.
  function taskDisplay(data) {
    if (!data.taskSyncNotice) return data;
    const pending=t=>t && formatTaskState(t.state)==='COMPLETED'
      ? {...t,state:'待同步',phase:'',coverage:'',progress:0,steps:[],impactRows:[]} : t;
    return {...data,tasks:data.tasks?.map(pending),activeTask:pending(data.activeTask)};
  }
  const taskStates=['PENDING','READY','RUNNING','COMPLETED','BLOCKED','FAILED','待同步'];
  const taskStateLabels=['排队等待','就绪','执行中','已完成','依赖阻塞','失败','待同步'];
  function renderTopology(data) {
    if (!data) return;
    if(topoGraphState.viewMode==='tasks') topologyTasks=taskGraphKey(data);
    renderTopologyMetrics(data.tasks);
    initInteractiveTopologyGraph(data);
  }

  function renderTopologyMetrics(rows) {
    const tTot = document.getElementById("topoMetricTotalTasks");
    const tCom = document.getElementById("topoMetricCompleted");
    const tRun = document.getElementById("topoMetricRunning");
    const tBlk = document.getElementById("topoMetricBlocked");
    if (tTot) tTot.textContent = rows?.length ?? '—';
    if (tCom) tCom.textContent = rows?.filter(t=>!t.review && formatTaskState(t.state)==='COMPLETED').length ?? '—';
    if (tRun) tRun.textContent = rows?.filter(t=>!t.review && formatTaskState(t.state)==='RUNNING').length ?? '—';
    if (tBlk) tBlk.textContent = rows?.filter(t=>t.review || formatTaskState(t.state)==='BLOCKED').length ?? '—';
  }

  function initInteractiveTopologyGraph(data) {
    const canvas = document.getElementById("topoCanvasFull") || document.getElementById("topoCanvas");
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    topologyEvents?.abort();
    topologyEvents = new AbortController();
    const {signal} = topologyEvents;
    topoGraphState.selectedNode = topoGraphState.hoveredNode = null;
    topoGraphState.isDragging = false;
    const previousInspector = document.getElementById('topoNodeInspector');
    if (previousInspector) previousInspector.style.display = 'none';

    if (topoCanvasAnimId) {
      cancelAnimationFrame(topoCanvasAnimId);
      topoCanvasAnimId = null;
    }

    const parent = canvas.parentElement || document.body;
    const rect = parent.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    const w = Math.round(rect.width > 100 ? rect.width : (parent.clientWidth || 960));
    const h = Math.round(rect.height > 100 ? rect.height : (parent.clientHeight || 560));

    // 显式锁定 CSS 显示尺寸，杜绝纵横比挤压变形
    canvas.style.width = w + "px";
    canvas.style.height = h + "px";
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);

    // 支持两种视图模式切换：任务流程 DAG 拓扑 (Task DAG) 与 架构模块调用 (Modules)
    const viewMode = topoGraphState.viewMode || "tasks";

    // 绑定顶部模式切换 Segmented 按钮
    const btnModeTasks = document.getElementById("btnTopoModeTasks");
    const btnModeModules = document.getElementById("btnTopoModeModules");
    const stageTitle = document.getElementById("topoStageTitle");
    const stageIcon = document.getElementById("topoStageIcon");

    if (btnModeTasks && !btnModeTasks._boundTopo) {
      btnModeTasks._boundTopo = true;
      btnModeTasks.addEventListener("click", () => {
        topoGraphState.viewMode = "tasks";
        btnModeTasks.classList.add("active");
        if (btnModeModules) btnModeModules.classList.remove("active");
        if (stageTitle) stageTitle.textContent = "任务进度与依赖";
        if (stageIcon) stageIcon.dataset.wbIcon = "list-tree";
        fetchTopology();
      });
    }
    if (btnModeModules && !btnModeModules._boundTopo) {
      btnModeModules._boundTopo = true;
      btnModeModules.addEventListener("click", () => {
        topoGraphState.viewMode = "modules";
        btnModeModules.classList.add("active");
        if (btnModeTasks) btnModeTasks.classList.remove("active");
        if (stageTitle) stageTitle.textContent = "源码模块依赖";
        if (stageIcon) stageIcon.dataset.wbIcon = "type-hierarchy";
        fetchTopology();
      });
    }

    if (btnModeTasks && btnModeModules) {
      if (viewMode === "tasks") {
        btnModeTasks.classList.add("active");
        btnModeModules.classList.remove("active");
        if (stageTitle) stageTitle.textContent = "任务进度与依赖";
        if (stageIcon) stageIcon.dataset.wbIcon = "list-tree";
      } else {
        btnModeModules.classList.add("active");
        btnModeTasks.classList.remove("active");
        if (stageTitle) stageTitle.textContent = "源码模块依赖";
        if (stageIcon) stageIcon.dataset.wbIcon = "type-hierarchy";
      }
    }

    const nodes = [];
    const edges = [];

    if (viewMode === "tasks") {
      const rawTasks = Array.isArray(data?.tasks) ? data.tasks : [];
      if (stageTitle && !rawTasks.length) stageTitle.textContent = data?.error || data?.taskSyncNotice || '暂无任务，可在任务清单中点击“+ 任务”';

      const cardW = 230;
      const cardH = 74;
      const colSpacingX = 280;
      const rowSpacingY = 96;

      // 统一提取任务数字序号辅助函数 (兼容 1, "1", "T-01", { id: "T-01", numericId: 1 })
      function getNumericTaskId(tOrId) {
        if (tOrId === null || tOrId === undefined) return 0;
        if (typeof tOrId === "number") return tOrId;
        if (typeof tOrId === "object") {
          if (typeof tOrId.numericId === "number" && tOrId.numericId > 0) return tOrId.numericId;
          if (typeof tOrId.id === "number") return tOrId.id;
          tOrId = tOrId.id;
        }
        const str = String(tOrId).trim();
        const digits = str.replace(/[^0-9]/g, "");
        const num = parseInt(digits, 10);
        return isNaN(num) ? 0 : num;
      }

      // 拓扑深度计算 (DAG 分列算法)
      const taskMap = {};
      rawTasks.forEach(t => {
        const nid = getNumericTaskId(t);
        if (nid > 0) taskMap[nid] = t;
        if (t.id) taskMap[t.id] = t;
        if (t.numericId) taskMap[t.numericId] = t;
      });

      const depthMap = {};
      function getTaskDepth(rawId, visited = new Set()) {
        const numId = getNumericTaskId(rawId);
        if (depthMap[numId] !== undefined) return depthMap[numId];
        if (visited.has(numId)) return 0;
        visited.add(numId);
        const t = taskMap[numId] || taskMap[rawId];
        if (!t || !t.dependencies || String(t.dependencies).trim().length === 0) {
          depthMap[numId] = 0;
          return 0;
        }
        const deps = String(t.dependencies).split(",").map(s => getNumericTaskId(s.trim())).filter(n => n > 0);
        if (deps.length === 0) {
          depthMap[numId] = 0;
          return 0;
        }
        let maxD = 0;
        deps.forEach(depId => {
          const d = getTaskDepth(depId, new Set(visited));
          if (d > maxD) maxD = d;
        });
        depthMap[numId] = maxD + 1;
        return depthMap[numId];
      }

      // 拓扑分列与自适应动态排版 (彻底废除硬编码泳道，杜绝卡片垂直重叠)
      const columns = {};
      let maxCol = 0;
      let maxColTasks = 1;
      rawTasks.forEach(t => {
        const numId = getNumericTaskId(t);
        const d = getTaskDepth(numId);
        if (d > maxCol) maxCol = d;
        if (!columns[d]) columns[d] = [];
        columns[d].push(t);
      });

      Object.keys(columns).forEach(colKey => {
        if (columns[colKey].length > maxColTasks) {
          maxColTasks = columns[colKey].length;
        }
      });

      function parsePriorityNum(p) {
        if (typeof p === "number" && !isNaN(p)) {
          return Math.min(2, Math.max(0, Math.floor(p)));
        }
        if (typeof p === "string") {
          const digits = p.replace(/[^0-9]/g, "");
          if (digits.length > 0) {
            const n = parseInt(digits, 10);
            return Math.min(2, Math.max(0, n));
          }
        }
        return 1;
      }

      // 布局每个 Task 卡片：确保同列各节点垂直间距恒定 >= 24px，绝对不重叠
      const verticalStepY = Math.max(98, cardH + 24);
      const totalMeshHeight = Math.max(maxColTasks * verticalStepY, 400);
      const baseTopY = 40;

      Object.keys(columns).forEach(colKey => {
        const colIdx = parseInt(colKey);
        const colTasks = columns[colKey];
        const colTasksCount = colTasks.length;
        const currentColHeight = colTasksCount * verticalStepY;
        const startY = baseTopY + Math.max(0, Math.round((totalMeshHeight - currentColHeight) / 2));

        colTasks.forEach((t, itemIdx) => {
          const numId = getNumericTaskId(t);
          const x = 50 + colIdx * colSpacingX;
          const y = startY + itemIdx * verticalStepY;

          const probeText = t.probeCommand || t.probeCmd || t.verifyCmd || "-";
          const stNum = t.review?4:taskStates.indexOf(formatTaskState(t.state));
          const priNum = parsePriorityNum(t.priority);

          nodes.push({
            id: "task_" + numId,
            taskId: numId,
            rawId: t.id,
            isTaskNode: true,
            label: t.title,
            priority: priNum,
            state: stNum,
            phase:t.phase, coverage:t.coverage, review:t.review, failed:stNum===5,
            probeCmd: probeText,
            dependencies: t.dependencies || "",
            role: `测试命令: ${probeText} | 依赖: #${t.dependencies || '无'}`,
            layer: `P${priNum}`,
            file: `Task #${numId}`,
            x: x,
            y: y,
            w: cardW,
            h: cardH,
            color: "accent",
            border: "rgba(88, 166, 255, 0.4)",
            bg: "var(--bg-surface)"
          });
        });
      });

      // 构建 DAG 依赖关系边
      rawTasks.forEach(t => {
        if (!t.dependencies || String(t.dependencies).trim().length === 0) return;
        const toNumId = getNumericTaskId(t);
        const deps = String(t.dependencies).split(",").map(s => getNumericTaskId(s.trim())).filter(n => n > 0);
        deps.forEach(depNumId => {
          const fromNode = nodes.find(n => n.taskId === depNumId);
          const toNode = nodes.find(n => n.taskId === toNumId);
          if (fromNode && toNode) {
            const isWorking = (fromNode.state === 2 || toNode.state === 2);
            edges.push({
              id: `edge_t${fromNode.taskId}_t${toNode.taskId}`,
              from: fromNode,
              to: toNode,
              type: "DAG Dependency",
              purpose: `前置任务 #${fromNode.taskId} 交付后解锁任务 #${toNode.taskId}`,
              risk: (toNode.state === 4 ? "High" : "Low"),
              color: isWorking ? "#58a6ff" : (toNode.state === 3 ? "#3fb950" : "rgba(88, 166, 255, 0.5)"),
              isWorking: isWorking
            });
          }
        });
      });
    } else {
      // ===== 模式 B: 底层工程架构模块调用 (Modules) =====
      const colSpacingX = 240;
      const nodeWidth = 200;
      const nodeHeight = 56;

      const rawModules = Array.isArray(data?.modules) ? data.modules : [];
      const rawCalls = Array.isArray(data?.callGraph) ? data.callGraph : [];
      if (!rawModules.length && stageTitle) stageTitle.textContent = data?.error || '暂无模块数据，请查看项目图谱';

      const layerDefs = {
        "接入层": { col: 0, color: "accent", border: "rgba(88, 166, 255, 0.4)", bg: "rgba(88, 166, 255, 0.08)" },
        "核心调度": { col: 1, color: "green", border: "rgba(63, 185, 80, 0.4)", bg: "rgba(63, 185, 80, 0.08)" },
        "任务拓扑": { col: 1, color: "green", border: "rgba(63, 185, 80, 0.4)", bg: "rgba(63, 185, 80, 0.08)" },
        "虚拟存储": { col: 2, color: "amber", border: "rgba(210, 153, 34, 0.4)", bg: "rgba(210, 153, 34, 0.08)" },
        "代码置换": { col: 2, color: "amber", border: "rgba(210, 153, 34, 0.4)", bg: "rgba(210, 153, 34, 0.08)" },
        "状态持久": { col: 2, color: "amber", border: "rgba(210, 153, 34, 0.4)", bg: "rgba(210, 153, 34, 0.08)" },
        "智能推理": { col: 3, color: "purple", border: "rgba(188, 140, 255, 0.4)", bg: "rgba(188, 140, 255, 0.08)" },
        "客观校验": { col: 3, color: "pink", border: "rgba(247, 120, 186, 0.4)", bg: "rgba(247, 120, 186, 0.08)" },
        "默认": { col: 1, color: "text-secondary", border: "rgba(139, 148, 158, 0.4)", bg: "rgba(139, 148, 158, 0.08)" }
      };

      const colYOffsets = [50, 50, 50, 50];

      rawModules.forEach(m => {
        const lDef = layerDefs[m.layer] || layerDefs["默认"];
        const col = lDef.col;
        const x = 50 + col * colSpacingX;
        const y = colYOffsets[col];
        colYOffsets[col] += 78;

        nodes.push({
          id: m.name,
          label: m.name,
          layer: m.layer,
          role: m.role,
          file: m.file,
          x: x,
          y: y,
          w: nodeWidth,
          h: nodeHeight,
          color: lDef.color,
          border: lDef.border,
          bg: lDef.bg
        });
      });

      // 解析边缘调用关系
      rawCalls.forEach((c, idx) => {
        const fromNode = nodes.find(n => n.id===c.from);
        const toNode = nodes.find(n => n.id===c.to);
        if (fromNode && toNode) {
          edges.push({
            id: "edge_" + idx,
            from: fromNode,
            to: toNode,
            type: c.type,
            purpose: c.purpose,
            risk: c.risk,
            color: c.risk === "High" ? "#f85149" : (c.risk === "Medium" ? "#d29922" : "#58a6ff")
          });
        }
      });
    }

    // 初始化粒子
    const particles = [];
    edges.forEach((e, idx) => {
      particles.push({
        edge: e,
        t: (idx * 0.25) % 1.0,
        speed: 0.006 + (idx % 3) * 0.002
      });
    });

    topoGraphState.nodes = nodes;
    topoGraphState.edges = edges;
    topoGraphState.particles = particles;

    // 自动解算拓扑内容包围盒并居中视口 (Auto-fit & Centering)
    let minX = nodes.length ? Infinity : 0, minY = minX, maxX = -Infinity, maxY = -Infinity;
    nodes.forEach(n => {
      if (n.x < minX) minX = n.x;
      if (n.y < minY) minY = n.y;
      if (n.x + n.w > maxX) maxX = n.x + n.w;
      if (n.y + n.h > maxY) maxY = n.y + n.h;
    });
    const contentW = (maxX > minX) ? (maxX - minX) : 800;
    const contentH = (maxY > minY) ? (maxY - minY) : 400;
    const fitZoom = Math.min(1.0, Math.max(0.25, Math.min((w - 80) / contentW, (h - 80) / contentH)));
    topoGraphState.zoom = fitZoom;
    topoGraphState.offsetX = Math.round((w - contentW * fitZoom) / 2 - minX * fitZoom);
    topoGraphState.offsetY = Math.round((h - contentH * fitZoom) / 2 - minY * fitZoom);

    // 建立空间哈希桶网格 (Spatial Hash Grid)，让万级节点碰撞检测降为 O(1)
    const SPATIAL_CELL = 240;
    const spatialGrid = new Map();
    function gridKey(gx, gy) { return `${gx}_${gy}`; }

    nodes.forEach(n => {
      const minGx = Math.floor(n.x / SPATIAL_CELL);
      const maxGx = Math.floor((n.x + n.w) / SPATIAL_CELL);
      const minGy = Math.floor(n.y / SPATIAL_CELL);
      const maxGy = Math.floor((n.y + n.h) / SPATIAL_CELL);
      for (let gx = minGx; gx <= maxGx; gx++) {
        for (let gy = minGy; gy <= maxGy; gy++) {
          const k = gridKey(gx, gy);
          let bucket = spatialGrid.get(k);
          if (!bucket) {
            bucket = [];
            spatialGrid.set(k, bucket);
          }
          bucket.push(n);
        }
      }
    });

    function querySpatialHit(worldX, worldY) {
      const gx = Math.floor(worldX / SPATIAL_CELL);
      const gy = Math.floor(worldY / SPATIAL_CELL);
      const bucket = spatialGrid.get(gridKey(gx, gy));
      if (!bucket) return null;
      for (let i = bucket.length - 1; i >= 0; i--) {
        const n = bucket[i];
        if (worldX >= n.x && worldX <= n.x + n.w && worldY >= n.y && worldY <= n.y + n.h) {
          return n;
        }
      }
      return null;
    }

    // 事件绑定与交互
    const inspector = document.getElementById("topoNodeInspector");
    const inspTitle = document.getElementById("inspectorNodeTitle");
    const inspLayer = document.getElementById("inspectorNodeLayer");
    const inspDesc = document.getElementById("inspectorNodeDesc");
    const inspDetails = document.getElementById("inspectorNodeDetails");
    const btnCloseTopoInspector = document.getElementById("btnCloseTopoInspector");

    if (btnCloseTopoInspector) {
      btnCloseTopoInspector.onclick = (e) => {
        if (e) e.stopPropagation();
        if (inspector) inspector.style.display = "none";
        topoGraphState.selectedNode = null;
      };
    }

    window.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        if (inspector) inspector.style.display = "none";
        topoGraphState.selectedNode = null;
      }
    }, {signal});

    const zoomTag = document.getElementById("topoZoomTag");
    const btnReset = document.getElementById("btnTopoResetView");
    const btnParticles = document.getElementById("btnTopoToggleParticles");

    if (zoomTag) zoomTag.textContent = Math.round(fitZoom * 100) + "%";

    if (btnReset) {
      btnReset.addEventListener("click", () => {
        topoGraphState.zoom = fitZoom;
        topoGraphState.offsetX = Math.round((w - contentW * fitZoom) / 2 - minX * fitZoom);
        topoGraphState.offsetY = Math.round((h - contentH * fitZoom) / 2 - minY * fitZoom);
        if (zoomTag) zoomTag.textContent = Math.round(fitZoom * 100) + "%";
      }, {signal});
    }

    if (btnParticles) {
      btnParticles.addEventListener("click", () => {
        topoGraphState.showParticles = !topoGraphState.showParticles;
        btnParticles.textContent = topoGraphState.showParticles ? "粒子: 开" : "粒子: 关";
        btnParticles.style.color = topoGraphState.showParticles ? "var(--accent)" : "var(--text-muted)";
      }, {signal});
    }

    function getMousePos(e) {
      const r = canvas.getBoundingClientRect();
      const clientX = e.clientX - r.left;
      const clientY = e.clientY - r.top;
      // 逆变换到图元坐标
      const worldX = (clientX - topoGraphState.offsetX) / topoGraphState.zoom;
      const worldY = (clientY - topoGraphState.offsetY) / topoGraphState.zoom;
      return { clientX, clientY, worldX, worldY };
    }

    canvas.onmousedown = (e) => {
      const pos = getMousePos(e);
      // O(1) 空间哈希瞬时拾取
      const hit = querySpatialHit(pos.worldX, pos.worldY);

      if (hit) {
        topoGraphState.selectedNode = hit;
        if (inspector) {
          if (hit.isTaskNode) {
            // Task 节点专属浮窗
            if (inspTitle) inspTitle.textContent = `#T-${hit.taskId < 10 ? '0' + hit.taskId : hit.taskId} ${hit.label}`;
            if (inspLayer) inspLayer.textContent = hit.review ? '待复核' :
              `${formatTaskState(hit.state)} · ${taskStateLabels[hit.state] || '状态未知'}`;
            if (inspDesc) inspDesc.textContent = `验收命令 ${hit.probeCmd} · P${hit.priority} · ${hit.review || hit.phase || (hit.failed?"失败":"")}${hit.coverage?" 已改 "+hit.coverage:""}`;
            const inspFile = document.getElementById("inspectorNodeFile");
            if (inspFile) inspFile.textContent = hit.dependencies ? (`前置依赖: 任务 #${hit.dependencies}`) : "前置依赖: 根节点基线任务 (无前置)";

            const inspEdges = document.getElementById("inspectorNodeEdges");
            if (inspEdges) {
              const related = edges.filter(e => e.from === hit || e.to === hit);
              if (related.length > 0) {
                inspEdges.innerHTML = related.map(e => {
                  const isOut = (e.from === hit);
                  const target = isOut ? e.to.label : e.from.label;
                  const dir = isOut ? "→ 解锁后续" : "← 依赖前置";
                  const targetId = isOut ? e.to.taskId : e.from.taskId;
                  return `<div style="display: flex; justify-content: space-between; padding: 2px 0;">
                    <span>${dir}: <strong>#T-${targetId < 10 ? '0' + targetId : targetId} ${escapeHtml(target)}</strong></span>
                    <span class="font-mono text-accent">[DAG]</span>
                  </div>`;
                }).join("");
              } else {
                inspEdges.innerHTML = '<div style="color: var(--text-muted); padding: 4px 0;">根任务节点 (无前置依赖)</div>';
              }
            }

            const btnInspJump = document.getElementById("btnInspJumpToChat");
            if (btnInspJump) {
              btnInspJump.textContent = "进入此任务专属会话攻坚";
              btnInspJump.onclick = async () => {
                await window.selectDagTask(hit.taskId);
                switchMainMode("workbench");
                switchSidebarTab("tasks");
              };
            }
          } else {
            // Modules 节点浮窗
            if (inspTitle) inspTitle.textContent = hit.label;
            if (inspLayer) inspLayer.textContent = hit.layer;
            if (inspDesc) inspDesc.textContent = hit.role;

            const inspFile = document.getElementById("inspectorNodeFile");
            if (inspFile) inspFile.textContent = "源文件: " + hit.file;

            const inspEdges = document.getElementById("inspectorNodeEdges");
            if (inspEdges) {
              const related = edges.filter(e => e.from === hit || e.to === hit);
              if (related.length > 0) {
                inspEdges.innerHTML = related.map(e => {
                  const isOut = (e.from === hit);
                  const target = isOut ? e.to.label : e.from.label;
                  const dir = isOut ? "→ 调用" : "← 被调用";
                  return `<div style="display: flex; justify-content: space-between; padding: 2px 0;">
                    <span>${dir}: <strong>${escapeHtml(target)}</strong></span>
                    <span class="font-mono risk-${(e.risk || 'low').toLowerCase()}">[${escapeHtml(e.risk)}]</span>
                  </div>`;
                }).join("");
              } else {
                inspEdges.innerHTML = '<div style="color: var(--text-muted); padding: 4px 0;">基础核心架构组件 (无高危跨层耦合)</div>';
              }
            }

            const btnInspJump = document.getElementById("btnInspJumpToChat");
            if (btnInspJump) {
              btnInspJump.textContent = "在工作台中攻坚此模块";
              btnInspJump.onclick = async () => {
                const sessTitle = "模块攻坚: " + hit.label;
                await callNative("dispatchAction", "create_session:" + sessTitle + "|0");
                switchMainMode("workbench");
                switchSidebarTab("sessions");
                if (taskMessageInput) {
                  taskMessageInput.value = `针对架构模块【${hit.label}】(分层: ${hit.layer}, 源码: ${hit.file}) 进行深入分析与功能优化：\n`;
                  taskMessageInput.focus();
                }
                await fetchState();
              };
            }
          }

          inspector.style.display = "block";
        }
      } else {
        if (inspector && inspector.style.display !== "none") {
          inspector.style.display = "none";
          topoGraphState.selectedNode = null;
        }
        topoGraphState.isDragging = true;
        topoGraphState.dragStartX = e.clientX - topoGraphState.offsetX;
        topoGraphState.dragStartY = e.clientY - topoGraphState.offsetY;
        canvas.style.cursor = "grabbing";
      }
    };

    window.addEventListener("mousemove", (e) => {
      if (topoGraphState.isDragging) {
        topoGraphState.offsetX = e.clientX - topoGraphState.dragStartX;
        topoGraphState.offsetY = e.clientY - topoGraphState.dragStartY;
      }
    }, {signal});

    window.addEventListener("mouseup", () => {
      if (topoGraphState.isDragging) {
        topoGraphState.isDragging = false;
        canvas.style.cursor = "grab";
      }
    }, {signal});

    canvas.onmousemove = (e) => {
      if (topoGraphState.isDragging) return;
      const pos = getMousePos(e);
      const hit = querySpatialHit(pos.worldX, pos.worldY);
      topoGraphState.hoveredNode = hit;
      canvas.style.cursor = hit ? "pointer" : "grab";
    };

    canvas.onwheel = (e) => {
      e.preventDefault();
      const zoomFactor = e.deltaY < 0 ? 1.1 : 0.9;
      const newZoom = Math.min(Math.max(topoGraphState.zoom * zoomFactor, 0.15), 3.0);
      topoGraphState.zoom = newZoom;
      if (zoomTag) zoomTag.textContent = Math.round(newZoom * 100) + "%";
    };

    // 双击节点：平滑居中聚焦并瞬间激活任务会话或打开源码抽屉；双击空白：自动全局全貌自适应居中
    canvas.ondblclick = (e) => {
      const pos = getMousePos(e);
      const hit = querySpatialHit(pos.worldX, pos.worldY);
      if (hit) {
        // 平滑中心聚焦
        const targetX = rect.width / (2 * topoGraphState.zoom) - (hit.x + hit.w / 2);
        const targetY = rect.height / (2 * topoGraphState.zoom) - (hit.y + hit.h / 2);
        topoGraphState.offsetX = targetX * topoGraphState.zoom;
        topoGraphState.offsetY = targetY * topoGraphState.zoom;
        if (hit.isTaskNode) {
          window.selectDagTask(hit.taskId);
          switchMainMode("workbench");
          switchSidebarTab("tasks");
        } else if (hit.file) {
          openCodePreview(hit.file);
        }
      } else {
        // 双击空白处：全貌自适应复位居中
        topoGraphState.zoom = fitZoom;
        topoGraphState.offsetX = Math.round((w - contentW * fitZoom) / 2 - minX * fitZoom);
        topoGraphState.offsetY = Math.round((h - contentH * fitZoom) / 2 - minY * fitZoom);
        if (zoomTag) zoomTag.textContent = Math.round(fitZoom * 100) + "%";
      }
    };

    let perfFrameCount = 0;
    let perfLastTime = performance.now();
    let perfAvgFps = 60;
    let perfVisibleCount = 0;

    // 动画主循环渲染 (配备炫酷赛博光晕与光子能量流)
    // Canvas needs resolved colors. Re-read only when the theme changes so
    // switching skins preserves the current viewport and animation state.
    let lastTheme, ink;
    function draw() {
      const theme = document.documentElement.dataset.theme || 'dark';
      if (theme !== lastTheme) {
        const style = getComputedStyle(document.documentElement);
        const names = ['text-primary','text-secondary','bg-sidebar','bg-surface','bg-card-hover','bg-selected',
          'font-sans','font-mono','border','accent','cyan','red','amber','green','purple','pink'];
        ink = Object.fromEntries(names.map(name => [name,style.getPropertyValue('--'+name).trim()]));
        lastTheme = theme;
      }
      const renderT0 = performance.now();
      perfVisibleCount = 0;
      try {
        const now = Date.now();
        // 1. 完全清除物理像素画布
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.clearRect(0, 0, canvas.width, canvas.height);

        // 2. 映射到 CSS 逻辑坐标空间 (DPR 统一缩放)
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

        // 3. 应用视口平移与用户缩放 (纯 CSS 逻辑像素，彻底脱离 dpr 乘除混乱)
        ctx.translate(topoGraphState.offsetX, topoGraphState.offsetY);
        ctx.scale(topoGraphState.zoom, topoGraphState.zoom);

        // 4. 计算当前可视区域在世界坐标系中的边界
        const worldLeft = -topoGraphState.offsetX / topoGraphState.zoom;
        const worldTop = -topoGraphState.offsetY / topoGraphState.zoom;
        const worldRight = worldLeft + w / topoGraphState.zoom;
        const worldBottom = worldTop + h / topoGraphState.zoom;

        // 5. 绘制背景微网格 (绝对与世界坐标锁定，无任何位移错位)
        const gridSize = 40;
        const gridStartX = Math.floor(worldLeft / gridSize) * gridSize;
        const gridStartY = Math.floor(worldTop / gridSize) * gridSize;

        ctx.strokeStyle = ink.border;
        ctx.lineWidth = 1 / (dpr * topoGraphState.zoom);

        ctx.beginPath();
        for (let gx = gridStartX; gx <= worldRight; gx += gridSize) {
          ctx.moveTo(gx, worldTop);
          ctx.lineTo(gx, worldBottom);
        }
        for (let gy = gridStartY; gy <= worldBottom; gy += gridSize) {
          ctx.moveTo(worldLeft, gy);
          ctx.lineTo(worldRight, gy);
        }
        ctx.stroke();

        // 赛博雷达自上而下慢速扫描光带 (紧密贴合世界可视区域)
        const scanPeriod = 8000;
        const scanProgress = (now % scanPeriod) / scanPeriod;
        const scanY = worldTop + (worldBottom - worldTop + 200) * scanProgress - 100;
        const scanGrad = ctx.createLinearGradient(0, scanY - 40, 0, scanY + 40);
        scanGrad.addColorStop(0, "rgba(56, 139, 253, 0)");
        scanGrad.addColorStop(0.5, "rgba(56, 139, 253, 0.05)");
        scanGrad.addColorStop(1, "rgba(56, 139, 253, 0)");
        ctx.fillStyle = scanGrad;
        ctx.fillRect(worldLeft, scanY - 40, worldRight - worldLeft, 80);

      // 2. 磁吸聚焦与正在执行链路解算
      const hovered = topoGraphState.hoveredNode;
      const connectedUpstream = new Set();
      const connectedDownstream = new Set();
      if (hovered) {
        edges.forEach(e => {
          if (e.from === hovered) connectedDownstream.add(e.to);
          if (e.to === hovered) connectedUpstream.add(e.from);
        });
      }

      // 获取当前内存中已修改的脏文件列表（用于状态呼吸灯联动）
      const dirtySet = new Set();
      if (Array.isArray(ctx.getCachedDirtyFiles())) {
        ctx.getCachedDirtyFiles().forEach(df => dirtySet.add((df.path || df).toLowerCase()));
      }

      // Highlight only the actual in-progress step or a matching workspace draft.
      const target = ctx.getCachedDashboardData()?.activeTask?.steps?.find(s=>s.status==='in_progress')?.targetFile;
      const workingNodeIds = new Set();
      nodes.forEach(n => {
        if (!n.isTaskNode && n.file && (dirtySet.has(n.file.toLowerCase()) ||
            (ctx.getCachedDashboardData()?.isTaskRunning && target && n.file.toLowerCase()===target.toLowerCase()))) {
          workingNodeIds.add(n.id.toLowerCase());
        }
      });

      // 3. 绘制调用链边 (箭头全量清晰展示架构流向，仅正在开发工作的链路激发动画与高亮)
      edges.forEach(e => {
        const isFromHover = (hovered === e.from);
        const isToHover = (hovered === e.to);
        const isFocused = isFromHover || isToHover;

        const isFromWorking = workingNodeIds.has(e.from.id.toLowerCase());
        const isToWorking = workingNodeIds.has(e.to.id.toLowerCase());
        const isEdgeWorking = (e.isWorking !== undefined) ? e.isWorking : (isFromWorking && isToWorking);

        ctx.save();

        const startX = e.from.x + e.from.w;
        const startY = e.from.y + e.from.h / 2;
        const endX = e.to.x;
        const endY = e.to.y + e.to.h / 2;

        // 视口视锥裁剪 (Frustum Culling): 彻底跳过屏幕视野外的边，支持万级节点极速流畅
        const minEdgeX = Math.min(startX, endX);
        const maxEdgeX = Math.max(startX, endX);
        const minEdgeY = Math.min(startY, endY);
        const maxEdgeY = Math.max(startY, endY);
        if (maxEdgeX < worldLeft - 60 || minEdgeX > worldRight + 60 || maxEdgeY < worldTop - 60 || minEdgeY > worldBottom + 60) {
          ctx.restore();
          return;
        }

        const dx = Math.max(40, Math.abs(endX - startX) * 0.45);

        let strokeColor = "rgba(88, 166, 255, 0.35)";
        let lineW = 1.1;

        if (isEdgeWorking) {
          // 正在开发工作的链路：高亮脉冲激活动态激光，一眼看出哪里在工作！
          const pulse = Math.sin(now / 150) * 0.3 + 0.7;
          strokeColor = ink["accent"];
          lineW = 2.4;
          ctx.globalAlpha = pulse;
          ctx.shadowColor = ink["accent"];
          ctx.shadowBlur = 10;
        } else if (hovered) {
          if (isFromHover) {
            strokeColor = ink["green"]; // 下游调用：翡翠绿
            lineW = 2.2;
            ctx.globalAlpha = 1.0;
            ctx.shadowColor = ink["green"];
            ctx.shadowBlur = 8;
          } else if (isToHover) {
            strokeColor = ink["accent"]; // 上游依赖：天空蓝
            lineW = 2.2;
            ctx.globalAlpha = 1.0;
            ctx.shadowColor = ink["accent"];
            ctx.shadowBlur = 8;
          } else {
            ctx.globalAlpha = 0.05; // 悬停其他节点时无关连线弱化
            strokeColor = "rgba(139, 148, 158, 0.2)";
            lineW = 0.8;
          }
        } else {
          // 常态静止状态：清晰雅致的半透明连线，稳定不闪烁
          ctx.globalAlpha = 0.35;
          strokeColor = "rgba(88, 166, 255, 0.38)";
          lineW = 1.1;
        }

        ctx.strokeStyle = strokeColor;
        ctx.lineWidth = lineW;
        ctx.beginPath();
        ctx.moveTo(startX, startY);
        ctx.bezierCurveTo(startX + dx, startY, endX - dx, endY, endX, endY);
        ctx.stroke();

        ctx.restore();
      });

      // 4. 绘制流式光子能量波 (核心规则：只有正在开发/工作的链路才有动画！常态保持静谧)
      if (topoGraphState.showParticles) {
        particles.forEach(p => {
          const e = p.edge;
          const isFromWorking = workingNodeIds.has(e.from.id.toLowerCase());
          const isToWorking = workingNodeIds.has(e.to.id.toLowerCase());
          const isEdgeWorking = (e.isWorking !== undefined) ? e.isWorking : (isFromWorking && isToWorking);
          const isHoverActive = hovered && (e.from === hovered || e.to === hovered);

          // 核心控制：只有真正正在开发/工作的链路（或鼠标主动悬停审查），才激活光子流动动画！
          if (!isEdgeWorking && !isHoverActive) return;

          p.t += p.speed;
          if (p.t > 1.0) p.t = 0;

          const startX = e.from.x + e.from.w;
          const startY = e.from.y + e.from.h / 2;
          const endX = e.to.x;
          const endY = e.to.y + e.to.h / 2;
          const dx = Math.max(40, Math.abs(endX - startX) * 0.45);
          const cp1x = startX + dx;
          const cp1y = startY;
          const cp2x = endX - dx;
          const cp2y = endY;

          // 绘制光子与微弱光晕
          const trT = p.t;
          const invT = 1 - trT;
          const px = invT * invT * invT * startX + 3 * invT * invT * trT * cp1x + 3 * invT * trT * trT * cp2x + trT * trT * trT * endX;
          const py = invT * invT * invT * startY + 3 * invT * invT * trT * cp1y + 3 * invT * trT * trT * cp2y + trT * trT * trT * endY;

          ctx.save();
          ctx.globalAlpha = 0.95;
          ctx.fillStyle = isEdgeWorking ? ink["accent"] : (hovered === e.from ? ink["green"] : ink["accent"]);
          ctx.shadowColor = ctx.fillStyle;
          ctx.shadowBlur = 8;
          ctx.beginPath();
          ctx.arc(px, py, 2.5, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
        });
      }

      // 5. 绘制拓扑节点 (支持万级节点视锥裁剪与 LOD 3级自适应分层渲染)
      const currentZoom = topoGraphState.zoom;
      const isLodFar = currentZoom < 0.35;   // 宏观概览视角 (星图矩阵)
      const isLodMid = currentZoom >= 0.35 && currentZoom < 0.75; // 中景轮廓视角
      const isLodNear = currentZoom >= 0.75; // 近景高清 HUD 视角

      nodes.forEach(n => {
        // 视口视锥裁剪 (Frustum Culling): 视野外的节点 0 消耗直接跳过！
        if (n.x + n.w < worldLeft - 40 || n.x > worldRight + 40 || n.y + n.h < worldTop - 40 || n.y > worldBottom + 40) {
          return;
        }
        perfVisibleCount++;

        const isHover = (hovered === n);
        const isSelected = (topoGraphState.selectedNode === n);
        const isUpstream = connectedUpstream.has(n);
        const isDownstream = connectedDownstream.has(n);
        const isDimmed = hovered && !isHover && !isUpstream && !isDownstream;

        ctx.save();
        ctx.globalAlpha = isDimmed ? 0.22 : 1.0;

        if (n.isTaskNode) {
          // ===== 模式 A 绘制: 任务流程 DAG 卡片 =====
          const isTaskRunning = (n.state === 2);
          const isTaskCompleted = (n.state === 3);
          const isTaskBlocked = n.state === 4 || n.failed;

          // 【LOD 0: 宏观星图点阵模式 (zoom < 0.35)】成千上万节点一眼看尽全局进度与阻塞点
          if (isLodFar) {
            const stateColor = isTaskRunning ? ink["accent"] : (isTaskCompleted ? ink["green"] : (isTaskBlocked ? ink["red"] : ink["text-secondary"]));
            ctx.fillStyle = isSelected ? ink["text-primary"] : stateColor;
            ctx.beginPath();
            drawSafeRoundRect(ctx, n.x, n.y + 10, n.w, n.h - 20, 4);
            ctx.fill();
            if (isSelected || isHover || isTaskRunning) {
              ctx.shadowColor = stateColor;
              ctx.shadowBlur = 10;
            }
            ctx.fillStyle = ink["bg-sidebar"];
            ctx.font = "bold 14px " + ink["font-mono"];
            ctx.fillText("#" + n.taskId, n.x + 8, n.y + n.h / 2 + 5);
            ctx.restore();
            return;
          }

          // 动态呼吸光环 (精炼微发光，避免大面积粗边框闪烁杂音)
          if (isSelected || isHover || isTaskRunning) {
            const pulse = Math.sin(now / (isTaskRunning ? 220 : 360)) * 0.5 + 0.5;
            const auraBase = isTaskRunning ? "88, 166, 255" : (isTaskCompleted ? "63, 185, 80" : (isTaskBlocked ? "248, 81, 73" : "56, 139, 253"));
            ctx.strokeStyle = `rgba(${auraBase}, ${0.22 + pulse * 0.3})`;
            ctx.lineWidth = 1 + pulse * (isTaskRunning ? 1.2 : 0.8);
            ctx.beginPath();
            drawSafeRoundRect(ctx, n.x - 1.5, n.y - 1.5, n.w + 3, n.h + 3, 7);
            ctx.stroke();
          }

          // 卡片底色
          ctx.fillStyle = isSelected ? ink["bg-selected"] : (isHover ? ink["bg-card-hover"] : ink["bg-surface"]);
          ctx.beginPath();
          drawSafeRoundRect(ctx, n.x, n.y, n.w, n.h, 6);
          ctx.fill();

          // 边框
          ctx.strokeStyle = isSelected ? ink["accent"] : (isTaskRunning ? ink["accent"] : (isHover ? ink["text-primary"] : (isTaskCompleted ? "rgba(63, 185, 80, 0.6)" : (isTaskBlocked ? "rgba(248, 81, 73, 0.4)" : "rgba(88, 166, 255, 0.35)"))));
          ctx.lineWidth = (isSelected || isTaskRunning) ? 1.5 : 1;
          ctx.stroke();

          // 顶部栏: 任务序号徽标 #T-01
          ctx.fillStyle = isTaskRunning ? "rgba(88, 166, 255, 0.25)" : (isTaskCompleted ? "rgba(63, 185, 80, 0.2)" : "rgba(110, 118, 129, 0.2)");
          ctx.beginPath();
          drawSafeRoundRect(ctx, n.x + 8, n.y + 8, 38, 16, 3);
          ctx.fill();
          ctx.strokeStyle = isTaskRunning ? "rgba(88, 166, 255, 0.6)" : (isTaskCompleted ? "rgba(63, 185, 80, 0.6)" : "rgba(110, 118, 129, 0.4)");
          ctx.lineWidth = 1;
          ctx.stroke();

          ctx.fillStyle = isTaskRunning ? ink["accent"] : (isTaskCompleted ? ink["green"] : ink["text-secondary"]);
          ctx.font = "bold 9px " + ink["font-mono"];
          const seqText = `#T-${n.taskId < 10 ? '0' + n.taskId : n.taskId}`;
          ctx.fillText(seqText, n.x + 12, n.y + 20);

          // 优先级 Pill (P0 / P1 / P2)
          const priLabels = ["P0", "P1", "P2"];
          const priColors = [ink["red"], ink["amber"], ink["text-secondary"]];
          const priBg = ["rgba(248, 81, 73, 0.2)", "rgba(210, 153, 34, 0.2)", "rgba(110, 118, 129, 0.2)"];
          let pIdx = 1;
          if (typeof n.priority === "number" && !isNaN(n.priority)) {
            pIdx = Math.min(2, Math.max(0, Math.floor(n.priority)));
          } else if (typeof n.priority === "string") {
            const digits = n.priority.replace(/[^0-9]/g, "");
            if (digits.length > 0) pIdx = Math.min(2, Math.max(0, parseInt(digits, 10)));
          }
          ctx.fillStyle = priBg[pIdx];
          ctx.beginPath();
          drawSafeRoundRect(ctx, n.x + 50, n.y + 8, 22, 16, 3);
          ctx.fill();
          ctx.fillStyle = priColors[pIdx];
          ctx.font = "bold 9px " + ink["font-mono"];
          ctx.fillText(priLabels[pIdx] || "P1", n.x + 54, n.y + 20);

          // 状态微标 (右对齐)
          let statusText = taskStateLabels[n.state] || "状态未知";
          let statusColor = n.state===1 ? ink["green"] : ink["text-secondary"];
          if (isTaskRunning) {
            statusText = n.phase||"执行中";
            statusColor = ink["cyan"];
          } else if (isTaskCompleted) {
            statusText = "✓ 已完成";
            statusColor = ink["green"];
          } else if (n.failed || isTaskBlocked || n.review) {
            statusText = n.review?"待复核":n.failed?"失败":"阻塞";
            statusColor = n.failed ? ink["red"] : ink["text-secondary"];
          }
          ctx.fillStyle = statusColor;
          ctx.font = "bold 9px " + ink["font-mono"];
          const textW = ctx.measureText(statusText).width;
          ctx.fillText(statusText, n.x + n.w - textW - 8, n.y + 20);

          // 中部: 任务标题
          ctx.fillStyle = ink["text-primary"];
          ctx.font = "bold 11px " + ink["font-sans"];
          const maxTitleChars = 17;
          const displayTitle = n.label.length > maxTitleChars ? (n.label.substring(0, maxTitleChars) + "…") : n.label;
          ctx.fillText(displayTitle, n.x + 8, n.y + 40);

          // 底部: 测试命令芯片与迷你进度条 (近景 LOD 2 渲染测试命令)
          if (!isLodMid) {
            ctx.fillStyle = ink["text-secondary"];
            ctx.font = "9px " + ink["font-mono"];
            const probeSummary = "测试: " + (n.probeCmd.length > 20 ? (n.probeCmd.substring(0, 19) + "…") : n.probeCmd);
            ctx.fillText(probeSummary, n.x + 8, n.y + 54);
          }

          // 进度条轨道
          const barX = n.x + 8;
          const barY = n.y + 61;
          const barW = n.w - 16;
          const barH = 3;
          ctx.fillStyle = "rgba(110, 118, 129, 0.25)";
          ctx.beginPath();
          drawSafeRoundRect(ctx, barX, barY, barW, barH, 1.5);
          ctx.fill();

          // 进度条填充
          const [changed,required]=(n.coverage||"").split("/").map(Number);
          const fillPercent = isTaskCompleted ? 1 : isTaskRunning && required ? changed/required : 0;
          if (fillPercent > 0) {
            ctx.fillStyle = isTaskCompleted ? ink["green"] : ink["accent"];
            ctx.beginPath();
            drawSafeRoundRect(ctx, barX, barY, Math.round(barW * fillPercent), barH, 1.5);
            ctx.fill();
          }

          ctx.restore();
          return;
        }

        // ===== 模式 B 绘制: 底层架构模块卡片 =====
        // 【LOD 0: 模块宏观视角】
        if (isLodFar) {
          ctx.fillStyle = isSelected ? ink["text-primary"] : ink[n.color];
          ctx.beginPath();
          drawSafeRoundRect(ctx, n.x, n.y + 10, n.w, n.h - 20, 4);
          ctx.fill();
          ctx.fillStyle = ink["bg-sidebar"];
          ctx.font = "bold 12px " + ink["font-mono"];
          ctx.fillText(n.id, n.x + 8, n.y + n.h / 2 + 4);
          ctx.restore();
          return;
        }

        const isDirty = n.file && dirtySet.has(n.file.toLowerCase());
        const isNodeWorking = workingNodeIds.has(n.id.toLowerCase());

        // 动态全息呼吸光环 (精炼微发光，紧致贴合卡片边缘)
        if (isSelected || isHover || isDirty || isNodeWorking) {
          const pulse = Math.sin(now / (isNodeWorking ? 220 : 360)) * 0.5 + 0.5;
          const auraBase = isNodeWorking ? "88, 166, 255" : (isDirty ? "210, 153, 34" : (isHover ? "56, 139, 253" : "63, 185, 80"));
          ctx.strokeStyle = `rgba(${auraBase}, ${0.22 + pulse * 0.3})`;
          ctx.lineWidth = 1 + pulse * (isNodeWorking ? 1.2 : 0.8);
          ctx.beginPath();
          drawSafeRoundRect(ctx, n.x - 1.5, n.y - 1.5, n.w + 3, n.h + 3, 7);
          ctx.stroke();
        }

        // 卡片底色
        ctx.fillStyle = isSelected ? ink["bg-selected"] : (isHover ? ink["bg-card-hover"] : n.bg);
        ctx.beginPath();
        drawSafeRoundRect(ctx, n.x, n.y, n.w, n.h, 6);
        ctx.fill();

        // 边框
        ctx.strokeStyle = isSelected ? ink["accent"] : (isHover ? ink["text-primary"] : (isNodeWorking ? ink["cyan"] : (isDirty ? ink["amber"] : n.border)));
        ctx.lineWidth = (isSelected || isNodeWorking) ? 1.5 : 1;
        ctx.stroke();

        // 标题与状态指示灯
        ctx.fillStyle = ink["text-primary"];
        ctx.font = "bold 12px " + ink["font-sans"];
        ctx.fillText(n.label, n.x + 10, n.y + 20);

        // 状态微角标 (DIRTY / WORKING / READY)
        let statusTag = isNodeWorking ? "WORKING" : (isDirty ? "DIRTY" : "READY");
        let statusColor = isNodeWorking ? ink["cyan"] : (isDirty ? ink["amber"] : ink["green"]);
        ctx.fillStyle = statusColor;
        ctx.font = "bold 9px " + ink["font-mono"];
        ctx.fillText(statusTag, n.x + n.w - 65, n.y + 20);

        // 分层 Chip
        ctx.fillStyle = ink[n.color];
        ctx.font = "9px " + ink["font-mono"];
        ctx.fillText(`[${n.layer}]`, n.x + 10, n.y + 36);

        // 角色概览
        ctx.fillStyle = ink["text-secondary"];
        ctx.font = "10px " + ink["font-sans"];
        const roleText = n.role.length > 13 ? (n.role.substring(0, 12) + "…") : n.role;
        ctx.fillText(roleText, n.x + 10, n.y + 48);

        ctx.restore();
      });

      // 6. 顶层叠加绘制：所有连线终点醒目发光箭头与端口端子 (浮于卡片之上，绝不被卡片背景遮挡)
      edges.forEach(e => {
        // 视口视锥裁剪 (Frustum Culling): 视野外的连线端子与箭头直接跳过
        const minEdgeX = Math.min(e.from.x, e.to.x);
        const maxEdgeX = Math.max(e.from.x + e.from.w, e.to.x + e.to.w);
        const minEdgeY = Math.min(e.from.y, e.to.y);
        const maxEdgeY = Math.max(e.from.y + e.from.h, e.to.y + e.to.h);
        if (maxEdgeX < worldLeft - 40 || minEdgeX > worldRight + 40 || maxEdgeY < worldTop - 40 || minEdgeY > worldBottom + 40) {
          return;
        }

        const isFromHover = (hovered === e.from);
        const isToHover = (hovered === e.to);
        const isFromWorking = workingNodeIds.has(e.from.id.toLowerCase());
        const isToWorking = workingNodeIds.has(e.to.id.toLowerCase());
        const isEdgeWorking = (e.isWorking !== undefined) ? e.isWorking : (isFromWorking && isToWorking);

        ctx.save();
        const startX = e.from.x + e.from.w;
        const startY = e.from.y + e.from.h / 2;
        const endX = e.to.x;
        const endY = e.to.y + e.to.h / 2;

        let strokeColor = "rgba(88, 166, 255, 0.75)";
        if (isEdgeWorking) {
          strokeColor = ink["accent"];
          ctx.shadowColor = ink["accent"];
          ctx.shadowBlur = 10;
        } else if (hovered) {
          if (isFromHover) {
            strokeColor = ink["green"];
            ctx.shadowColor = ink["green"];
            ctx.shadowBlur = 8;
          } else if (isToHover) {
            strokeColor = ink["accent"];
            ctx.shadowColor = ink["accent"];
            ctx.shadowBlur = 8;
          } else {
            strokeColor = "rgba(139, 148, 158, 0.25)";
          }
        }

        // 起点输出端口圆点
        ctx.fillStyle = strokeColor;
        ctx.beginPath();
        ctx.arc(startX, startY, 2.5, 0, Math.PI * 2);
        ctx.fill();

        // 终点输入端子环
        ctx.fillStyle = ink["bg-surface"];
        ctx.strokeStyle = strokeColor;
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(endX, endY, 3, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();

        // 终点方向箭头：饱满实心、带微内凹的战斗机形锐利箭头 (尖端顶在目标节点入口端子前)
        const arrowLen = 10;
        const arrowHalfW = 5;
        const arrowTipX = endX - 2;
        const arrowTipY = endY;

        ctx.fillStyle = strokeColor;
        ctx.beginPath();
        ctx.moveTo(arrowTipX, arrowTipY);
        ctx.lineTo(arrowTipX - arrowLen, arrowTipY - arrowHalfW);
        ctx.lineTo(arrowTipX - arrowLen + 2.5, arrowTipY);
        ctx.lineTo(arrowTipX - arrowLen, arrowTipY + arrowHalfW);
        ctx.closePath();
        ctx.fill();

        ctx.restore();
      });

      // 实时帧率与耗时统计监控 (每 400ms 统计一次，杜绝频繁 DOM 刷新消耗)
      const renderT1 = performance.now();
      const renderDuration = renderT1 - renderT0;
      perfFrameCount++;
      if (renderT1 - perfLastTime >= 400) {
        perfAvgFps = Math.round((perfFrameCount * 1000) / (renderT1 - perfLastTime));
        perfFrameCount = 0;
        perfLastTime = renderT1;
        const perfEl = document.getElementById("topoPerfStats");
        if (perfEl) {
          const fpsColor = perfAvgFps >= 50 ? ink["green"] : (perfAvgFps >= 30 ? ink["amber"] : ink["red"]);
          perfEl.style.color = fpsColor;
          perfEl.textContent = `${perfAvgFps} FPS · ${renderDuration.toFixed(1)}ms · 视口:${perfVisibleCount}/${nodes.length}`;
        }
      }
      } catch (err) {
        console.error("拓扑绘制渲染帧异常:", err);
      } finally {
        // 关键性能优化：仅在拓扑舞台实际展示时循环请求下一帧，后台切走时零消耗
        if (nodes.length && topologyWorkbenchStage && topologyWorkbenchStage.style.display !== "none") {
          topoCanvasAnimId = requestAnimationFrame(draw);
        } else {
          topoCanvasAnimId = null;
        }
      }
    }

    draw();
  }

  window.selectDagTask = async function(tid) {
    ctx.setActiveTaskId(tid);
    await callNative("dispatchAction", "select_task:" + tid);
    switchSidebarTab("tasks");
    fetchState();
    fetchDiff();
  };


    function leaveTopology() {
      topologyTicket++;
      topologyEvents?.abort();
      if (topoCanvasAnimId) {
        cancelAnimationFrame(topoCanvasAnimId);
        topoCanvasAnimId = null;
      }
    }

    function syncDashboardTopology(data, changedProject) {
      if (topologyWorkbenchStage?.style.display === 'flex') {
        if (changedProject) {
          topoGraphState.viewMode = 'tasks';
          fetchTopology();
        } else if (topoGraphState.viewMode === 'tasks') {
          if (topologyTasks !== taskGraphKey(data)) fetchTopology();
        } else {
          renderTopologyMetrics(data.tasks);
        }
      }
    }

    return {
      fetchTopology,
      renderTopology,
      renderTopologyMetrics,
      taskDisplay,
      taskGraphKey,
      taskStateLabels,
      taskStates,
      topoGraphState,
      leaveTopology,
      syncDashboardTopology
    };
  }

  global.ZanAppTopology = { init };
})(typeof window !== "undefined" ? window : globalThis);
