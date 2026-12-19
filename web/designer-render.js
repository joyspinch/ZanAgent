/**
 * ZanDesignerRender — Canvas preview, widget palette, outline tree, inspector & scale helpers.
 * Extracted from web/designer.js (T-24).
 */
(function (global) {
  "use strict";

  function createRenderer(ctx) {
    const {
      WIDGET_CATEGORIES,
      WIDGET_MAP,
      collectAllIds,
      escHtml,
      findNodeAndParent,
      nodeInlineStyle,
      sanitizeIdent
    } = global.ZanDesignerCatalog;
    const {
      state,
      defaultEventMethodName,
      deleteNode,
      duplicateNode,
      insertWidgetIntoTarget,
      jumpOrCreateEventHandler,
      moveExistingNode,
      moveSibling,
      pushHistory,
      renderAll,
      renderCanvasAndCode,
      saveDocToStorage,
      wrapNodeInContainer
    } = ctx;

  // ==========================================================================
  // 9. WYSIWYG 控件预览渲染 (真实 Flex / Grid 流式排版)
  // ==========================================================================
  function renderLeafPreview(node) {
    const p = node.props || {};
    switch (node.type) {
      case "Spacer":
        return '<div class="ds-w-spacer"><span>Spacer (flex: 1)</span></div>';
      case "Heading":
        return '<div class="ds-w-heading">' + escHtml(p.text || "标题") + "</div>";
      case "Label":
        return '<div class="ds-w-label">' + escHtml(p.text || "说明文本") + "</div>";
      case "Button": {
        const v = p.variant || "primary";
        return '<div class="ds-w-btn ds-v-' + escHtml(v) + '">' + escHtml(p.text || "按钮") + "</div>";
      }
      case "Badge":
        return '<span class="ds-w-badge ds-v-' + escHtml(p.variant || "info") + '">' + escHtml(p.text || "状态") + "</span>";
      case "Tag":
        return '<span class="ds-w-tag">' + escHtml(p.text || "Tag") + "</span>";
      case "Avatar":
        return '<div class="ds-w-avatar">' + escHtml(p.text || "ZA") + "</div>";
      case "Divider":
        return '<div class="ds-w-divider"></div>';
      case "IconView":
        return '<div class="ds-w-icon">' + escHtml(p.text || "✦") + "</div>";
      case "Input":
      case "SearchInput":
        return '<div class="ds-w-input">' + (node.type === "SearchInput" ? '<span class="ds-w-input-ico">⌕</span>' : "") + '<span class="' + (p.value ? "" : "ds-placeholder") + '">' + escHtml(p.value || p.placeholder || "请输入...") + "</span></div>";
      case "PasswordInput":
        return '<div class="ds-w-input"><span class="ds-placeholder">' + (p.value ? "••••••••" : escHtml(p.placeholder || "请输入密码")) + "</span></div>";
      case "InputNumber":
        return '<div class="ds-w-input ds-w-num"><span>' + escHtml(p.value || "0") + '</span><span class="ds-spin">▲▼</span></div>';
      case "TextArea":
        return '<div class="ds-w-textarea"><span class="' + (p.value ? "" : "ds-placeholder") + '">' + escHtml(p.value || p.placeholder || "多行文本...") + "</span></div>";
      case "SelectBox": {
        const opts = String(p.options || "默认选项").split("|");
        const sel = opts[parseInt(p.selected, 10) || 0] || opts[0] || "";
        return '<div class="ds-w-select"><span>' + escHtml(sel) + '</span><span>▾</span></div>';
      }
      case "Checkbox":
        return '<div class="ds-w-check"><span class="ds-chk-box' + (p.checked ? " on" : "") + '">' + (p.checked ? "✓" : "") + "</span><span>" + escHtml(p.text || "复选框") + "</span></div>";
      case "Switch":
        return '<div class="ds-w-switch"><span class="ds-sw-track' + (p.checked ? " on" : "") + '"><span class="ds-sw-thumb"></span></span><span>' + escHtml(p.text || "开关") + "</span></div>";
      case "Radio": {
        const opts = String(p.options || "选项A|选项B").split("|").map(s => s.trim()).filter(Boolean);
        const sel = parseInt(p.selected, 10) || 0;
        return '<div class="ds-w-radio-grp">' + opts.map((o, i) => '<span class="ds-w-radio"><span class="ds-rad-dot' + (i === sel ? " on" : "") + '"></span>' + escHtml(o) + "</span>").join("") + "</div>";
      }
      case "Slider": {
        const val = Math.max(0, Math.min(100, Number(p.value) || 50));
        return '<div class="ds-w-slider"><div class="ds-sld-track"><div class="ds-sld-fill" style="width:' + val + '%"></div><div class="ds-sld-thumb" style="left:' + val + '%"></div></div></div>';
      }
      case "DatePicker":
        return '<div class="ds-w-select"><span>' + escHtml(p.value || "2026-12-12") + "</span><span>📅</span></div>";
      case "ColorPicker":
        return '<div class="ds-w-color"><span class="ds-clr-swatch" style="background:' + escHtml(p.value || "#3b82f6") + '"></span><span>' + escHtml(p.value || "#3b82f6") + "</span></div>";
      case "StatCard":
        return '<div class="ds-w-stat"><div class="ds-w-stat-t">' + escHtml(p.title || "指标") + '</div><div class="ds-w-stat-v">' + escHtml(p.value || "0") + '</div><div class="ds-w-stat-d">' + escHtml(p.delta || "") + "</div></div>";
      case "DataGrid": {
        const cols = String(p.columns || "名称|状态").split("|").map(s => s.trim()).filter(Boolean);
        const rows = String(p.rows || "").split("\n").map(r => r.trim()).filter(Boolean);
        const thead = "<tr>" + cols.map(c => "<th>" + escHtml(c) + "</th>").join("") + "</tr>";
        const tbody = rows.map(r => "<tr>" + r.split("|").map(cell => "<td>" + escHtml(cell.trim()) + "</td>").join("") + "</tr>").join("");
        return '<div class="ds-w-grid-wrap"><table class="ds-w-table"><thead>' + thead + "</thead><tbody>" + tbody + "</tbody></table></div>";
      }
      case "ChartHost": {
        const nums = String(p.data || "25,45,38,66,78,92").split(",").map(x => Math.max(5, Number(x.trim()) || 20));
        const maxV = Math.max.apply(null, nums.concat([100]));
        const bars = nums.map(v => '<div class="ds-chart-bar" style="height:' + Math.round((v / maxV) * 100) + '%"></div>').join("");
        return '<div class="ds-w-chart"><div class="ds-chart-hdr"><span>' + escHtml(p.title || "图表") + '</span><span class="ds-chart-tag">' + escHtml(p.chartType || "line") + '</span></div><div class="ds-chart-bars">' + bars + "</div></div>";
      }
      case "ListView": {
        const items = String(p.options || "条目 1|条目 2").split("|").map(s => s.trim()).filter(Boolean);
        return '<div class="ds-w-list">' + items.map(it => '<div class="ds-w-list-item">' + escHtml(it) + "</div>").join("") + "</div>";
      }
      case "TreeView": {
        const items = String(p.options || "根节点|  子节点").split("|").filter(Boolean);
        return '<div class="ds-w-tree">' + items.map(it => {
          const depth = (it.match(/^ +/) || [""])[0].length;
          return '<div class="ds-w-tree-item" style="padding-left:' + (8 + depth * 7) + 'px">' + (depth === 0 ? "▾ " : "• ") + escHtml(it.trim()) + "</div>";
        }).join("") + "</div>";
      }
      case "Progress": {
        const pct = Math.max(0, Math.min(100, Math.round(((Number(p.value) || 0) / (Number(p.max) || 100)) * 100)));
        return '<div class="ds-w-progress"><div class="ds-prog-track"><div class="ds-prog-fill" style="width:' + pct + '%"></div></div><span class="ds-prog-txt">' + escHtml(p.text || (pct + "%")) + "</span></div>";
      }
      case "Spinner":
        return '<div class="ds-w-spinner"><span class="ds-spin-ring"></span><span>' + escHtml(p.text || "加载中...") + "</span></div>";
      case "QrCode":
        return '<div class="ds-w-qr"><div class="ds-qr-grid"></div><span>QR</span></div>';
      case "Image":
        return '<div class="ds-w-img">' + (p.src ? '<img src="' + escHtml(p.src) + '" alt="" />' : "<span>🖼 " + escHtml(p.alt || "Image") + "</span>") + "</div>";
      case "AlertBox":
        return '<div class="ds-w-alert ds-v-' + escHtml(p.variant || "info") + '"><div class="ds-w-alert-t">' + escHtml(p.title || "提示") + '</div><div class="ds-w-alert-d">' + escHtml(p.text || "") + "</div></div>";
      case "Breadcrumb":
        return '<div class="ds-w-crumb">' + String(p.options || "首页|详情").split("|").map(s => "<span>" + escHtml(s.trim()) + "</span>").join('<span class="sep">/</span>') + "</div>";
      case "Pagination":
        return '<div class="ds-w-pager"><span>‹</span><span class="active">1</span><span>2</span><span>3</span><span>›</span></div>';
      case "Steps": {
        const steps = String(p.options || "步骤1|步骤2|步骤3").split("|").map(s => s.trim()).filter(Boolean);
        const cur = parseInt(p.current, 10) || 0;
        return '<div class="ds-w-steps">' + steps.map((s, i) => '<span class="ds-step' + (i <= cur ? " active" : "") + '"><b>' + (i + 1) + "</b>" + escHtml(s) + "</span>").join('<span class="ds-step-line"></span>') + "</div>";
      }
      case "Empty":
        return '<div class="ds-w-empty"><div>∅</div><div>' + escHtml(p.text || "暂无数据") + "</div></div>";
      case "Result":
        return '<div class="ds-w-result"><div class="ds-res-ico">✓</div><div class="ds-res-t">' + escHtml(p.title || "成功") + '</div><div class="ds-res-d">' + escHtml(p.text || "") + "</div></div>";
      case "Skeleton":
        return '<div class="ds-w-skeleton"><div class="skl-bar w60"></div><div class="skl-bar w100"></div><div class="skl-bar w80"></div></div>';
      default:
        return '<div class="ds-w-label">' + escHtml(p.text || node.type) + "</div>";
    }
  }

  function buildCanvasNodeEl(node, isRoot) {
    const el = document.createElement("div");
    el.dataset.nodeId = node.id;
    el.dataset.nodeType = node.type;
    const isSel = state.selectedId === node.id;

    if (isRoot) {
      el.className = "ds-canvas-root" + (state.showGuides ? " show-guides" : "") + (isSel ? " is-selected" : "");
    } else if (node.isContainer) {
      el.className = "ds-node ds-container ds-type-" + node.type.toLowerCase() + (isSel ? " is-selected" : "");
      el.draggable = true;
    } else {
      el.className = "ds-node ds-leaf ds-type-" + node.type.toLowerCase() + (isSel ? " is-selected" : "");
      el.draggable = true;
    }

    // 应用真实的 Flex / Grid 流式样式
    const styleText = nodeInlineStyle(node, isRoot);
    if (styleText) el.setAttribute("style", styleText);

    // 容器角标（仅选中或显示辅助线时可见）
    if (!isRoot && node.isContainer) {
      const badge = document.createElement("div");
      badge.className = "ds-container-tag";
      badge.textContent = node.type + (node.props && node.props.gridColumns ? " (" + node.props.gridColumns + "列)" : "");
      el.appendChild(badge);
    }

    // 容器内置标题 (Card / FormGroup / Tabs)
    if (node.type === "Card" && node.props && node.props.title) {
      const hdr = document.createElement("div");
      hdr.className = "ds-card-header";
      hdr.textContent = node.props.title;
      el.appendChild(hdr);
    } else if (node.type === "FormGroup" && node.props && node.props.title) {
      const hdr = document.createElement("div");
      hdr.className = "ds-group-header";
      hdr.textContent = node.props.title;
      el.appendChild(hdr);
    } else if (node.type === "Tabs") {
      const tabBar = document.createElement("div");
      tabBar.className = "ds-tabs-bar";
      const tabs = String((node.props && node.props.options) || "标签一|标签二").split("|").map(s => s.trim()).filter(Boolean);
      const activeIdx = parseInt(node.props && node.props.activeTab, 10) || 0;
      tabs.forEach((t, i) => {
        const sp = document.createElement("span");
        sp.className = "ds-tab-pill" + (i === activeIdx ? " active" : "");
        sp.textContent = t;
        tabBar.appendChild(sp);
      });
      el.appendChild(tabBar);
    }

    // 渲染子节点或叶子内容
    if (node.isContainer) {
      if (!node.children || node.children.length === 0) {
        const emptyHint = document.createElement("div");
        emptyHint.className = "ds-empty-drop";
        emptyHint.textContent = "拖入控件到 " + node.type;
        el.appendChild(emptyHint);
      } else {
        node.children.forEach(child => {
          el.appendChild(buildCanvasNodeEl(child, false));
        });
      }
    } else {
      const inner = document.createElement("div");
      inner.className = "ds-leaf-body";
      inner.innerHTML = renderLeafPreview(node);
      el.appendChild(inner);
    }

    // 选中节点时的快捷浮动操作条
    if (isSel && !isRoot) {
      const bar = document.createElement("div");
      bar.className = "ds-node-actions";
      const canBindEvent = !node.isContainer && node.type !== "Spacer" && node.type !== "Divider";
      const preferredEvt = ["Input", "Password", "TextArea", "Select", "CheckBox", "Toggle", "Slider", "DatePicker", "SearchBox", "SpinBox", "Radio"].includes(node.type) ? "change" : "click";
      bar.innerHTML = [
        canBindEvent ? '<button type="button" data-act="event" title="跳转或生成 .zan 事件处理方法 (@' + preferredEvt + ')">⚡</button>' : "",
        '<button type="button" data-act="up" title="前移">↑</button>',
        '<button type="button" data-act="down" title="后移">↓</button>',
        '<button type="button" data-act="parent" title="选中父容器">↖</button>',
        '<button type="button" data-act="wrap-row" title="用水平流 Row 包裹">↔</button>',
        '<button type="button" data-act="wrap-col" title="用垂直流 Column 包裹">↕</button>',
        '<button type="button" data-act="dup" title="复制一份">⧉</button>',
        '<button type="button" data-act="del" title="删除">✕</button>'
      ].join("");
      bar.addEventListener("click", (ev) => {
        ev.stopPropagation();
        const btn = ev.target.closest("button[data-act]");
        if (!btn) return;
        const act = btn.dataset.act;
        if (act === "event") jumpOrCreateEventHandler(node, preferredEvt);
        else if (act === "up") moveSibling(node.id, -1);
        else if (act === "down") moveSibling(node.id, 1);
        else if (act === "parent") {
          const info = findNodeAndParent(state.doc.root, node.id);
          if (info && info.parent) { state.selectedId = info.parent.id; renderAll(); }
        }
        else if (act === "wrap-row") wrapNodeInContainer(node.id, "Row");
        else if (act === "wrap-col") wrapNodeInContainer(node.id, "Column");
        else if (act === "dup") duplicateNode(node.id);
        else if (act === "del") deleteNode(node.id);
      });
      el.appendChild(bar);
    }

    // 点击选中
    el.addEventListener("click", (ev) => {
      ev.stopPropagation();
      if (state.selectedId !== node.id) {
        state.selectedId = node.id;
        renderAll();
      }
    });

    // 双击内联修改文本 / 卡片标题
    if (!isRoot && (node.type === "Heading" || node.type === "Label" || node.type === "Button" || node.type === "Card" || node.type === "FormGroup" || node.type === "Badge" || node.type === "Tag")) {
      el.addEventListener("dblclick", (ev) => {
        ev.stopPropagation();
        const key = (node.type === "Card" || node.type === "FormGroup") ? "title" : "text";
        const cur = (node.props && node.props[key]) || "";
        const next = global.prompt("编辑 " + node.type + " 文本:", cur);
        if (next !== null && next !== cur) {
          pushHistory();
          node.props[key] = next;
          saveDocToStorage();
          renderAll();
        }
      });
    }

    // 拖拽已有节点
    if (!isRoot) {
      el.addEventListener("dragstart", (ev) => {
        ev.stopPropagation();
        state.dragPayload = { kind: "move", nodeId: node.id };
        ev.dataTransfer.effectAllowed = "move";
        ev.dataTransfer.setData("text/plain", "move:" + node.id);
        el.classList.add("is-dragging");
      });
      el.addEventListener("dragend", () => {
        el.classList.remove("is-dragging");
        clearDropIndicators();
        state.dragPayload = null;
      });
    }

    // 放置目标 (流式容器内部 或 兄弟节点前/后)
    el.addEventListener("dragover", (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      clearDropIndicators();
      const rect = el.getBoundingClientRect();
      if (node.isContainer) {
        const edgeRatio = 0.18;
        const relY = (ev.clientY - rect.top) / Math.max(1, rect.height);
        if (!isRoot && relY < edgeRatio) {
          el.classList.add("drop-before");
          el.dataset.dropPos = "before";
        } else if (!isRoot && relY > (1 - edgeRatio)) {
          el.classList.add("drop-after");
          el.dataset.dropPos = "after";
        } else {
          el.classList.add("drop-inside");
          el.dataset.dropPos = "inside";
        }
      } else {
        const relY = (ev.clientY - rect.top) / Math.max(1, rect.height);
        if (relY < 0.5) {
          el.classList.add("drop-before");
          el.dataset.dropPos = "before";
        } else {
          el.classList.add("drop-after");
          el.dataset.dropPos = "after";
        }
      }
    });

    el.addEventListener("dragleave", (ev) => {
      if (!el.contains(ev.relatedTarget)) {
        el.classList.remove("drop-inside", "drop-before", "drop-after");
      }
    });

    el.addEventListener("drop", (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      const pos = el.dataset.dropPos || (node.isContainer ? "inside" : "after");
      clearDropIndicators();
      const payload = state.dragPayload;
      state.dragPayload = null;
      if (!payload) return;
      if (payload.kind === "palette") {
        insertWidgetIntoTarget(payload.widgetType, node.id, pos);
      } else if (payload.kind === "move") {
        moveExistingNode(payload.nodeId, node.id, pos);
      }
    });

    return el;
  }

  function clearDropIndicators() {
    const stage = document.getElementById("designerWorkbenchStage");
    if (!stage) return;
    stage.querySelectorAll(".drop-inside, .drop-before, .drop-after").forEach(n => {
      n.classList.remove("drop-inside", "drop-before", "drop-after");
    });
  }

  // ==========================================================================
  // 10. 左侧面板（控件库 + 层级大纲树）
  // ==========================================================================
  function renderPalette(container) {
    const filter = (state.paletteFilter || "").trim().toLowerCase();
    let html = "";
    WIDGET_CATEGORIES.forEach(cat => {
      const items = cat.items.filter(it => !filter || it.label.toLowerCase().includes(filter) || it.type.toLowerCase().includes(filter));
      if (!items.length) return;
      html += '<div class="ds-pal-cat"><div class="ds-pal-cat-title">' + escHtml(cat.name) + '</div><div class="ds-pal-grid">';
      items.forEach(it => {
        html += '<div class="ds-pal-item' + (it.isContainer ? " is-container" : "") + '" draggable="true" data-wtype="' + escHtml(it.type) + '" title="点击添加到当前容器，或拖拽到画布指定位置">'
          + '<span class="ds-pal-ico">' + escHtml(it.icon) + "</span>"
          + '<span class="ds-pal-lbl">' + escHtml(it.label) + "</span>"
          + "</div>";
      });
      html += "</div></div>";
    });
    container.innerHTML = html || '<div class="ds-empty-hint">未找到匹配控件</div>';

    container.querySelectorAll(".ds-pal-item").forEach(item => {
      item.addEventListener("click", () => {
        insertWidgetIntoTarget(item.dataset.wtype, state.selectedId, "inside");
      });
      item.addEventListener("dragstart", (ev) => {
        state.dragPayload = { kind: "palette", widgetType: item.dataset.wtype };
        ev.dataTransfer.effectAllowed = "copy";
        ev.dataTransfer.setData("text/plain", "palette:" + item.dataset.wtype);
      });
      item.addEventListener("dragend", () => {
        clearDropIndicators();
        state.dragPayload = null;
      });
    });
  }

  function countTreeNodes(node) {
    if (!node) return 0;
    let n = 1;
    if (Array.isArray(node.children)) node.children.forEach(c => { n += countTreeNodes(c); });
    return n;
  }

  function filterOutlineTree(node, query) {
    if (!node) return null;
    const q = String(query || "").trim().toLowerCase();
    const p = node.props || {};
    const hay = [node.id, node.type, p.text, p.title, p.onClick, p.onChange].filter(Boolean).join(" ").toLowerCase();
    const directMatch = !q || hay.includes(q);
    const filteredChildren = [];
    if (Array.isArray(node.children)) {
      node.children.forEach(c => {
        const fc = filterOutlineTree(c, q);
        if (fc) filteredChildren.push(fc);
      });
    }
    if (!directMatch && filteredChildren.length === 0) return null;
    return { node: node, directMatch: Boolean(q && directMatch), children: filteredChildren };
  }

  function renderOutline(container) {
    const q = (state.outlineFilter || "").trim();
    const totalCount = countTreeNodes(state.doc.root);
    const filtered = filterOutlineTree(state.doc.root, q);
    let matchCount = 0;
    function buildTreeHtml(entry, depth) {
      if (!entry) return "";
      const node = entry.node;
      if (entry.directMatch) matchCount++;
      const isSel = state.selectedId === node.id;
      const meta = WIDGET_MAP[node.type] || { icon: "•" };
      const p = node.props || {};
      const hasEvt = Boolean((p.onClick && String(p.onClick).trim()) || (p.onChange && String(p.onChange).trim()));
      let h = '<div class="ds-tree-row' + (isSel ? " is-selected" : "") + (node.isContainer ? " is-container" : "") + (entry.directMatch ? " is-match" : "") + '" style="padding-left:' + (10 + depth * 14) + 'px" data-oid="' + escHtml(node.id) + '" draggable="' + (node.id !== "root" ? "true" : "false") + '">'
        + '<span class="ds-tr-ico">' + escHtml(meta.icon) + "</span>"
        + '<span class="ds-tr-type">' + escHtml(node.type) + "</span>"
        + '<span class="ds-tr-id">#' + escHtml(node.id) + "</span>"
        + (hasEvt ? '<span class="ds-tr-evt" title="已绑定事件">⚡</span>' : "")
        + "</div>";
      entry.children.forEach(c => { h += buildTreeHtml(c, depth + 1); });
      return h;
    }
    container.innerHTML = filtered ? buildTreeHtml(filtered, 0) : '<div class="ds-empty-hint">未找到匹配节点</div>';
    const countEl = document.getElementById("dsOutlineCount");
    if (countEl) {
      countEl.textContent = q ? ("匹配 " + matchCount + " / " + totalCount + " 个节点") : ("共 " + totalCount + " 个节点");
    }
    container.querySelectorAll(".ds-tree-row").forEach(row => {
      const oid = row.dataset.oid;
      row.addEventListener("click", () => {
        state.selectedId = oid;
        renderAll();
      });
      if (oid !== "root") {
        row.addEventListener("dragstart", (ev) => {
          state.dragPayload = { kind: "move", nodeId: oid };
          ev.dataTransfer.effectAllowed = "move";
        });
      }
      row.addEventListener("dragover", (ev) => {
        ev.preventDefault();
        row.classList.add("drop-inside");
      });
      row.addEventListener("dragleave", () => row.classList.remove("drop-inside"));
      row.addEventListener("drop", (ev) => {
        ev.preventDefault();
        row.classList.remove("drop-inside");
        const payload = state.dragPayload;
        state.dragPayload = null;
        if (!payload) return;
        const found = findNodeAndParent(state.doc.root, oid);
        const pos = (found && found.node.isContainer) ? "inside" : "after";
        if (payload.kind === "palette") insertWidgetIntoTarget(payload.widgetType, oid, pos);
        else if (payload.kind === "move") moveExistingNode(payload.nodeId, oid, pos);
      });
    });
  }

  // ==========================================================================
  // 11. 右侧流式布局 & 控件属性检查器
  // ==========================================================================
  function applyLayoutPreset(node, presetKey) {
    if (!node || !node.isContainer) return false;
    if (!node.props) node.props = {};
    const p = node.props;
    if (presetKey === "grid2") { p.gridColumns = 2; p.gap = 12; return true; }
    if (presetKey === "grid3") { p.gridColumns = 3; p.gap = 12; return true; }
    if (presetKey === "grid4") { p.gridColumns = 4; p.gap = 10; return true; }
    if (presetKey === "vstack") { p.direction = "column"; p.wrap = "nowrap"; p.justifyContent = "flex-start"; p.alignItems = "stretch"; p.gap = 12; return true; }
    if (presetKey === "hbar") { p.direction = "row"; p.wrap = "nowrap"; p.justifyContent = "space-between"; p.alignItems = "center"; p.gap = 10; return true; }
    if (presetKey === "center") { p.justifyContent = "center"; p.alignItems = "center"; p.gap = 12; return true; }
    if (presetKey === "wrap") { p.direction = "row"; p.wrap = "wrap"; p.justifyContent = "flex-start"; p.alignItems = "center"; p.gap = 10; return true; }
    if (presetKey === "compact") { p.gap = 6; p.padding = 6; return true; }
    if (presetKey === "spacious") { p.gap = 16; p.padding = 16; return true; }
    return false;
  }

  function renderInspector(container) {
    const found = findNodeAndParent(state.doc.root, state.selectedId) || { node: state.doc.root, parent: null };
    const node = found.node;
    const isRoot = node.id === "root";
    const p = node.props || {};
    const win = state.doc.window;

    function fieldInput(label, key, value, type, placeholder, isWin) {
      return '<label class="ds-prop-row"><span>' + escHtml(label) + '</span><input class="ds-prop-input" type="' + (type || "text") + '" data-prop="' + escHtml(key) + '"' + (isWin ? ' data-win="1"' : "") + ' value="' + escHtml(value == null ? "" : value) + '" placeholder="' + escHtml(placeholder || "") + '" /></label>';
    }
    function fieldSelect(label, key, value, options, isWin) {
      const optsHtml = options.map(o => {
        const val = typeof o === "string" ? o : o.v;
        const txt = typeof o === "string" ? o : o.t;
        return '<option value="' + escHtml(val) + '"' + (String(value) === String(val) ? " selected" : "") + ">" + escHtml(txt) + "</option>";
      }).join("");
      return '<label class="ds-prop-row"><span>' + escHtml(label) + '</span><select class="ds-prop-select" data-prop="' + escHtml(key) + '"' + (isWin ? ' data-win="1"' : "") + ">" + optsHtml + "</select></label>";
    }
    function fieldCheckbox(label, key, checked) {
      return '<label class="ds-prop-row ds-prop-check"><span>' + escHtml(label) + '</span><input type="checkbox" data-prop="' + escHtml(key) + '"' + (checked ? " checked" : "") + " /></label>";
    }

    let html = "";

    // 1. 窗口全局属性 (始终可快速编辑或根节点优先显示)
    if (isRoot) {
      html += '<div class="ds-prop-section"><div class="ds-prop-sec-title">窗口属性 (Window)</div>';
      html += fieldInput("类名 (Class)", "className", win.className, "text", "MainForm", true);
      html += fieldInput("窗口标题", "title", win.title, "text", "Zan 窗口", true);
      html += '<div class="ds-prop-2col">' + fieldInput("初始宽", "width", win.width, "number", "960", true) + fieldInput("初始高", "height", win.height, "number", "640", true) + "</div>";
      html += fieldSelect("主题配色", "theme", win.theme || "dark", [{ v: "dark", t: "深色 (Dark)" }, { v: "light", t: "浅色 (Light)" }], true);
      html += "</div>";
    }

    // 2. 当前节点标识
    html += '<div class="ds-prop-section"><div class="ds-prop-sec-title">当前节点 · ' + escHtml(node.type) + "</div>";
    if (!isRoot) {
      html += fieldInput("控件 ID", "__id", node.id, "text", "btnSubmit", false);
    }

    // 3. 流式布局容器属性 (Flex / Grid)
    if (node.isContainer) {
      html += '<div class="ds-prop-sub">流式容器排版 (Flex / Grid)</div>';
      const presets = node.type === "Grid"
        ? [
            { k: "grid2", l: "2 列网格" },
            { k: "grid3", l: "3 列网格" },
            { k: "grid4", l: "4 列网格" },
            { k: "compact", l: "紧凑" },
            { k: "spacious", l: "宽松" }
          ]
        : [
            { k: "vstack", l: "↕ 垂直堆栈" },
            { k: "hbar", l: "↔ 两端对齐" },
            { k: "center", l: "⊕ 居中" },
            { k: "wrap", l: "⇶ 水平折行" },
            { k: "compact", l: "紧凑" },
            { k: "spacious", l: "宽松" }
          ];
      html += '<div class="ds-layout-presets">' + presets.map(pr =>
        '<button type="button" class="ds-preset-btn" data-layout-preset="' + pr.k + '">' + pr.l + "</button>"
      ).join("") + "</div>";
      if (node.type === "Grid") {
        html += fieldInput("网格列数", "gridColumns", p.gridColumns || 3, "number", "3");
      } else {
        html += fieldSelect("排列方向", "direction", p.direction || (node.type === "Row" || node.type === "SplitPanel" ? "row" : "column"), [
          { v: "column", t: "垂直流 (Column)" },
          { v: "row", t: "水平流 (Row)" }
        ]);
        html += fieldSelect("自动换行", "wrap", p.wrap || "nowrap", [
          { v: "nowrap", t: "不换行 (nowrap)" },
          { v: "wrap", t: "自动折行 (wrap)" }
        ]);
        html += fieldSelect("主轴对齐", "justifyContent", p.justifyContent || "flex-start", [
          { v: "flex-start", t: "起始对齐 (start)" },
          { v: "center", t: "居中对齐 (center)" },
          { v: "flex-end", t: "末尾对齐 (end)" },
          { v: "space-between", t: "两端分散 (between)" },
          { v: "space-around", t: "均匀分布 (around)" }
        ]);
      }
      html += fieldSelect("交叉轴对齐", "alignItems", p.alignItems || "stretch", [
        { v: "stretch", t: "拉伸铺满 (stretch)" },
        { v: "flex-start", t: "顶部/左侧 (start)" },
        { v: "center", t: "居中 (center)" },
        { v: "flex-end", t: "底部/右侧 (end)" }
      ]);
      html += '<div class="ds-prop-2col">' + fieldInput("子项间距 (px)", "gap", p.gap != null ? p.gap : 10, "number", "10") + fieldInput("内边距 (px)", "padding", p.padding != null ? p.padding : 10, "number", "10") + "</div>";
    }

    // 4. 弹性子项尺寸 (非根节点)
    if (!isRoot) {
      html += '<div class="ds-prop-sub">弹性子项尺寸 (Flex Item)</div>';
      html += '<div class="ds-prop-2col">' + fieldInput("宽度", "width", p.width || "auto", "text", "auto / 100% / 220px") + fieldInput("高度", "height", p.height || "auto", "text", "auto / 36px") + "</div>";
      html += '<div class="ds-prop-2col">' + fieldInput("弹性权重 (flex)", "flexGrow", p.flexGrow != null ? p.flexGrow : 0, "number", "0 / 1 / 2") + fieldSelect("自身对齐", "alignSelf", p.alignSelf || "auto", ["auto", "stretch", "flex-start", "center", "flex-end"]) + "</div>";
      html += '<div class="ds-prop-2col">' + fieldInput("最小宽", "minWidth", p.minWidth || "", "text", "如 160px") + fieldInput("最小高", "minHeight", p.minHeight || "", "text", "如 120px") + "</div>";
    }
    html += "</div>";

    // 5. 控件专属内容属性
    const contentFields = [];
    if ("title" in p) contentFields.push(fieldInput("标题", "title", p.title, "text", "输入标题"));
    if ("text" in p) contentFields.push(fieldInput("显示文本", "text", p.text, "text", "输入文本"));
    if ("placeholder" in p) contentFields.push(fieldInput("占位提示", "placeholder", p.placeholder, "text", "placeholder"));
    if ("value" in p) contentFields.push(fieldInput("当前值", "value", p.value, "text", "值"));
    if ("delta" in p) contentFields.push(fieldInput("趋势增量", "delta", p.delta, "text", "+12%"));
    if ("variant" in p) {
      contentFields.push(fieldSelect("样式变体", "variant", p.variant, [
        { v: "primary", t: "主色 (Primary)" },
        { v: "secondary", t: "次级 (Secondary)" },
        { v: "success", t: "成功 (Success)" },
        { v: "info", t: "信息 (Info)" },
        { v: "danger", t: "危险 (Danger)" },
        { v: "ghost", t: "透明 (Ghost)" }
      ]));
    }
    if ("checked" in p) contentFields.push(fieldCheckbox("默认勾选/开启", "checked", !!p.checked));
    if ("options" in p) contentFields.push(fieldInput("选项 (| 分隔)", "options", p.options, "text", "选项1|选项2|选项3"));
    if ("columns" in p) contentFields.push(fieldInput("表头列 (| 分隔)", "columns", p.columns, "text", "列1|列2|列3"));
    if ("rows" in p) {
      contentFields.push('<label class="ds-prop-row ds-prop-col"><span>示例数据行 (每行用 | 分列)</span><textarea class="ds-prop-textarea" data-prop="rows" rows="3">' + escHtml(p.rows || "") + "</textarea></label>");
    }
    if ("chartType" in p) {
      contentFields.push(fieldSelect("图表类型", "chartType", p.chartType, ["line", "bar", "pie", "area"]));
    }
    if ("data" in p) contentFields.push(fieldInput("数据序列 (, 分隔)", "data", p.data, "text", "20,45,60,88"));
    if ("fontSize" in p) contentFields.push(fieldInput("字号 (px)", "fontSize", p.fontSize, "number", "14"));

    if (contentFields.length) {
      html += '<div class="ds-prop-section"><div class="ds-prop-sec-title">控件内容</div>' + contentFields.join("") + "</div>";
    }

    // 6. 事件绑定 (双向跳转 & 自动生成 .zan 事件桩)
    if (!node.isContainer && node.type !== "Spacer" && node.type !== "Divider") {
      const renderEventField = (label, propKey, eventType, val, placeholder) => {
        return '<label class="ds-prop-row"><span>' + escHtml(label) + '</span>' +
          '<div class="ds-event-input-wrap">' +
          '<input class="ds-prop-input" type="text" data-prop="' + escHtml(propKey) + '" value="' + escHtml(val || "") + '" placeholder="' + escHtml(placeholder) + '" />' +
          '<button type="button" class="ds-event-jump-btn" data-event-jump="' + eventType + '" title="同步并跳转到 .zan 方法（不存在则自动插入事件桩）">⚡ 跳转</button>' +
          '</div></label>';
      };
      html += '<div class="ds-prop-section"><div class="ds-prop-sec-title">事件绑定 (.zan 双向跳转)</div>';
      html += renderEventField("@click 方法名", "onClick", "click", p.onClick || "", defaultEventMethodName(node, "click"));
      html += renderEventField("@change 方法名", "onChange", "change", p.onChange || "", defaultEventMethodName(node, "change"));
      html += "</div>";
    }

    container.innerHTML = html;

    // 绑定一键流式布局预设按钮
    container.querySelectorAll("[data-layout-preset]").forEach(btn => {
      btn.addEventListener("click", (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        pushHistory();
        if (applyLayoutPreset(node, btn.dataset.layoutPreset)) {
          saveDocToStorage();
          renderAll();
        }
      });
    });

    // 绑定事件快速跳转按钮
    container.querySelectorAll("[data-event-jump]").forEach(btn => {
      btn.addEventListener("click", (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        jumpOrCreateEventHandler(node, btn.dataset.eventJump || "click");
      });
    });

    // 绑定属性变更事件
    container.querySelectorAll("[data-prop]").forEach(el => {
      const handler = () => {
        const key = el.dataset.prop;
        const isWin = el.dataset.win === "1";
        const val = el.type === "checkbox" ? el.checked : (el.type === "number" ? (el.value === "" ? "" : Number(el.value)) : el.value);
        if (isWin) {
          state.doc.window[key] = val;
        } else if (key === "__id") {
          const clean = sanitizeIdent(val, node.id);
          if (clean && clean !== node.id) {
            const ids = collectAllIds(state.doc.root);
            if (!ids.has(clean)) {
              node.id = clean;
              state.selectedId = clean;
            }
          }
        } else {
          node.props[key] = val;
        }
        saveDocToStorage();
        renderCanvasAndCode();
        renderOutline(document.getElementById("dsOutlineBox"));
      };
      el.addEventListener(el.tagName === "SELECT" || el.type === "checkbox" ? "change" : "input", handler);
    });
  }

  // ==========================================================================
  // 12. 渲染画布、代码预览与原生预览状态栏
  // ==========================================================================
  function computeCanvasScale(winW, winH, stageW, stageH, zoomMode) {
    if (zoomMode !== "auto") {
      const n = parseFloat(zoomMode);
      return (isFinite(n) && n >= 0.4 && n <= 1.5) ? n : 1;
    }
    if (!stageW || !stageH) return 1;
    const availW = Math.max(320, stageW - 48);
    const availH = Math.max(240, stageH - 96);
    const fit = Math.min(1, availW / Math.max(1, winW), availH / Math.max(1, winH));
    return Math.max(0.45, Math.min(1, Math.round(fit * 100) / 100));
  }


    return {
      renderLeafPreview,
      buildCanvasNodeEl,
      clearDropIndicators,
      renderPalette,
      countTreeNodes,
      filterOutlineTree,
      renderOutline,
      applyLayoutPreset,
      renderInspector,
      computeCanvasScale
    };
  }

  global.ZanDesignerRender = { createRenderer };
})(typeof window !== "undefined" ? window : globalThis);
