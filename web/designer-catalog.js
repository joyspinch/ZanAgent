/**
 * ZanDesignerCatalog — Widget catalog, templates, tree helpers & HTML/Zan code generator.
 * Extracted from web/designer.js (T-24).
 */
(function (global) {
  "use strict";

  // ==========================================================================
  // 1. 控件目录定义 (10 种流式容器 + 36 种真实 Zan.Gui 控件)
  // ==========================================================================
  const WIDGET_CATEGORIES = [
    {
      id: "layout",
      name: "流式布局容器",
      items: [
        { type: "Row", label: "水平流 (Row)", icon: "↔", isContainer: true, tag: "div", defaults: { direction: "row", gap: 10, padding: 8, alignItems: "center", justifyContent: "flex-start", wrap: "nowrap", width: "100%", height: "auto" } },
        { type: "Column", label: "垂直流 (Column)", icon: "↕", isContainer: true, tag: "div", defaults: { direction: "column", gap: 10, padding: 8, alignItems: "stretch", justifyContent: "flex-start", wrap: "nowrap", width: "100%", height: "auto" } },
        { type: "Grid", label: "网格容器 (Grid)", icon: "⊞", isContainer: true, tag: "div", defaults: { gridColumns: 3, gap: 12, padding: 8, alignItems: "stretch", width: "100%", height: "auto" } },
        { type: "Card", label: "卡片 (Card)", icon: "▢", isContainer: true, tag: "card", defaults: { title: "信息卡片", direction: "column", gap: 10, padding: 14, alignItems: "stretch", width: "100%", height: "auto" } },
        { type: "Panel", label: "面板 (Panel)", icon: "▭", isContainer: true, tag: "div", defaults: { direction: "column", gap: 10, padding: 12, alignItems: "stretch", width: "100%", height: "auto" } },
        { type: "SplitPanel", label: "左右分栏 (Split)", icon: "◫", isContainer: true, tag: "div", defaults: { direction: "row", gap: 14, padding: 0, alignItems: "stretch", width: "100%", height: "auto", flexGrow: 1 } },
        { type: "FormGroup", label: "表单分组 (Form)", icon: "☰", isContainer: true, tag: "div", defaults: { title: "基础设置", direction: "column", gap: 10, padding: 12, alignItems: "stretch", width: "100%", height: "auto" } },
        { type: "ScrollArea", label: "滚动区 (Scroll)", icon: "⇳", isContainer: true, tag: "div", defaults: { direction: "column", gap: 8, padding: 10, alignItems: "stretch", width: "100%", height: "220px", flexGrow: 1 } },
        { type: "Tabs", label: "标签页 (Tabs)", icon: "⊟", isContainer: true, tag: "tabs", defaults: { options: "概览|数据|设置", activeTab: 0, direction: "column", gap: 10, padding: 12, width: "100%", height: "auto" } },
        { type: "Spacer", label: "弹性占位 (Spacer)", icon: "⋯", isContainer: false, tag: "div", defaults: { flexGrow: 1, width: "auto", height: "auto", minWidth: "8px", minHeight: "8px" } }
      ]
    },
    {
      id: "basic",
      name: "基础与排版",
      items: [
        { type: "Heading", label: "标题 (Heading)", icon: "H", tag: "label", defaults: { text: "窗口标题", fontSize: 18, fontWeight: "700", width: "auto", height: "auto" } },
        { type: "Label", label: "文本 (Label)", icon: "T", tag: "label", defaults: { text: "这是一段说明文本", fontSize: 13, color: "", width: "auto", height: "auto" } },
        { type: "Button", label: "按钮 (Button)", icon: "⬭", tag: "button", defaults: { text: "确认提交", variant: "primary", width: "auto", height: "34px", onClick: "" } },
        { type: "Badge", label: "徽章 (Badge)", icon: "●", tag: "badge", defaults: { text: "运行中", variant: "success", width: "auto", height: "auto" } },
        { type: "Tag", label: "标签 (Tag)", icon: "🏷", tag: "tag", defaults: { text: "Zan.Gui", variant: "info", width: "auto", height: "auto" } },
        { type: "Avatar", label: "头像 (Avatar)", icon: "◯", tag: "avatar", defaults: { text: "ZA", width: "36px", height: "36px" } },
        { type: "Divider", label: "分割线 (Divider)", icon: "―", tag: "divider", defaults: { width: "100%", height: "1px" } },
        { type: "IconView", label: "图标 (IconView)", icon: "✦", tag: "icon", defaults: { text: "⚡", fontSize: 18, width: "28px", height: "28px" } }
      ]
    },
    {
      id: "form",
      name: "表单输入",
      items: [
        { type: "Input", label: "输入框 (Input)", icon: "▯", tag: "input", defaults: { placeholder: "请输入内容...", value: "", width: "100%", height: "34px", onChange: "" } },
        { type: "PasswordInput", label: "密码框 (Password)", icon: "•••", tag: "input", defaults: { placeholder: "请输入密码", value: "", inputType: "password", width: "100%", height: "34px" } },
        { type: "SearchInput", label: "搜索框 (Search)", icon: "⌕", tag: "input", defaults: { placeholder: "搜索关键字...", value: "", width: "220px", height: "34px" } },
        { type: "TextArea", label: "多行文本 (TextArea)", icon: "▤", tag: "textarea", defaults: { placeholder: "输入详细描述...", value: "", width: "100%", height: "88px" } },
        { type: "InputNumber", label: "数字输入 (Number)", icon: "#", tag: "input", defaults: { value: "42", inputType: "number", width: "120px", height: "34px" } },
        { type: "SelectBox", label: "下拉选择 (Select)", icon: "▾", tag: "select", defaults: { options: "默认配置|高性能模式|节能模式", selected: 0, width: "180px", height: "34px", onChange: "" } },
        { type: "Checkbox", label: "复选框 (Checkbox)", icon: "☑", tag: "input", defaults: { text: "记住本次配置", checked: true, width: "auto", height: "auto" } },
        { type: "Switch", label: "开关 (Switch)", icon: "⏻", tag: "switch", defaults: { text: "启用自动同步", checked: true, width: "auto", height: "auto", onChange: "" } },
        { type: "Radio", label: "单选组 (Radio)", icon: "◉", tag: "input", defaults: { options: "浅色主题|深色主题|跟随系统", selected: 1, width: "auto", height: "auto" } },
        { type: "Slider", label: "滑块 (Slider)", icon: "━●", tag: "input", defaults: { value: "65", min: 0, max: 100, width: "100%", height: "28px" } },
        { type: "DatePicker", label: "日期选择 (Date)", icon: "📅", tag: "datepicker", defaults: { value: "2026-12-12", width: "160px", height: "34px" } },
        { type: "ColorPicker", label: "颜色选择 (Color)", icon: "🎨", tag: "input", defaults: { value: "#3b82f6", width: "110px", height: "34px" } }
      ]
    },
    {
      id: "data",
      name: "数据与可视化",
      items: [
        { type: "StatCard", label: "指标卡 (StatCard)", icon: "📊", tag: "card", defaults: { title: "活跃用户", value: "12,840", delta: "+14.2%", width: "100%", height: "auto" } },
        { type: "DataGrid", label: "数据表 (DataGrid)", icon: "▦", tag: "table", requiresPkg: "Zan.Gui.DataTable", defaults: { columns: "名称|状态|耗时|更新时间", rows: "编译服务|运行中|42ms|刚刚\n语言服务|运行中|18ms|1分钟前\n热重载引擎|就绪|6ms|3分钟前", width: "100%", height: "180px", flexGrow: 1 } },
        { type: "ChartHost", label: "图表 (ChartHost)", icon: "📈", tag: "chart", requiresPkg: "Zan.Gui.Charts", defaults: { chartType: "line", title: "近 7 日吞吐量", data: "32,48,45,68,74,89,96", width: "100%", height: "200px", flexGrow: 1 } },
        { type: "ListView", label: "列表 (ListView)", icon: "☰", tag: "listview", defaults: { options: "项目构建完成 (0.8s)|已连接 Zan LSP|桌面设计器就绪|自动保存已启用", width: "100%", height: "150px" } },
        { type: "TreeView", label: "树形导航 (TreeView)", icon: "⑂", tag: "treeview", defaults: { options: "src/|  MainForm.zan|  MainForm.html|packages/|  Zan.Gui", width: "100%", height: "170px" } },
        { type: "Progress", label: "进度条 (Progress)", icon: "▰", tag: "progress", defaults: { value: "72", max: 100, text: "72%", width: "100%", height: "20px" } },
        { type: "Spinner", label: "加载中 (Spinner)", icon: "◌", tag: "spinner", defaults: { text: "正在同步...", width: "auto", height: "auto" } },
        { type: "QrCode", label: "二维码 (QrCode)", icon: "▣", tag: "qrcode", requiresPkg: "Zan.Gui.Barcode", defaults: { value: "Zan.Gui-Flow-Designer", width: "96px", height: "96px" } },
        { type: "Image", label: "图片 (Image)", icon: "🖼", tag: "img", defaults: { src: "", alt: "预览图片", width: "100%", height: "120px" } }
      ]
    },
    {
      id: "feedback",
      name: "反馈与导航",
      items: [
        { type: "AlertBox", label: "提示条 (Alert)", icon: "ℹ", tag: "alert", defaults: { title: "提示", text: "当前窗口使用响应式 Flex/Grid 流式布局，拖拽窗口右下角可实时测试缩放。", variant: "info", width: "100%", height: "auto" } },
        { type: "Breadcrumb", label: "面包屑 (Breadcrumb)", icon: "›", tag: "breadcrumb", defaults: { options: "工作台|窗口设计|主窗体", width: "auto", height: "auto" } },
        { type: "Pagination", label: "分页 (Pagination)", icon: "‹›", tag: "pagination", defaults: { total: 5, current: 1, width: "auto", height: "auto" } },
        { type: "Steps", label: "步骤条 (Steps)", icon: "①②", tag: "steps", defaults: { options: "设计界面|生成代码|原生预览", current: 1, width: "100%", height: "auto" } },
        { type: "Empty", label: "空状态 (Empty)", icon: "∅", tag: "empty", defaults: { text: "暂无数据记录", width: "100%", height: "120px" } },
        { type: "Result", label: "结果页 (Result)", icon: "✓", tag: "result", defaults: { title: "构建成功", text: "所有控件已绑定并完成校验", variant: "success", width: "100%", height: "auto" } },
        { type: "Skeleton", label: "骨架屏 (Skeleton)", icon: "░", tag: "skeleton", defaults: { lines: 3, width: "100%", height: "76px" } }
      ]
    }
  ];

  const WIDGET_MAP = {};
  WIDGET_CATEGORIES.forEach(cat => {
    cat.items.forEach(item => { WIDGET_MAP[item.type] = item; });
  });

  // ==========================================================================
  // 2. 状态管理与辅助工具
  // ==========================================================================
  let uidCounter = 1;
  function nextId(prefix) {
    const clean = (prefix || "ctrl").replace(/[^a-zA-Z0-9_]/g, "");
    const base = clean.charAt(0).toLowerCase() + clean.slice(1);
    return base + (uidCounter++);
  }

  function cloneDeep(obj) {
    return JSON.parse(JSON.stringify(obj));
  }

  function escHtml(s) {
    return String(s == null ? "" : s)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function sanitizeIdent(name, fallback) {
    let s = String(name || "").replace(/[^a-zA-Z0-9_]/g, "");
    if (!s || /^[0-9]/.test(s)) s = (fallback || "MainForm") + s;
    return s;
  }

  function createNode(type, overrides, children) {
    const meta = WIDGET_MAP[type] || WIDGET_MAP.Label;
    const node = {
      id: (overrides && overrides.id) ? overrides.id : nextId(type),
      type: meta.type,
      isContainer: !!meta.isContainer,
      props: Object.assign({}, cloneDeep(meta.defaults || {}), overrides && overrides.props ? overrides.props : {}),
      children: meta.isContainer ? (children || []) : []
    };
    if (overrides) {
      Object.keys(overrides).forEach(k => {
        if (k !== "id" && k !== "props" && k !== "children" && k !== "type") {
          node.props[k] = overrides[k];
        }
      });
    }
    return node;
  }

  // ==========================================================================
  // 3. 响应式流式布局模板 (Dashboard / Sidebar / Login / Settings / Blank)
  // ==========================================================================
  function buildTemplate(key) {
    uidCounter = 1;
    if (key === "sidebar") {
      return {
        window: { className: "WorkspaceForm", title: "Zan 侧边栏工作台", width: 960, height: 620, theme: "dark" },
        root: createNode("Column", { id: "root", direction: "column", gap: 0, padding: 0, alignItems: "stretch" }, [
          createNode("Row", { id: "topBar", direction: "row", gap: 12, padding: 12, alignItems: "center", justifyContent: "space-between", width: "100%", height: "auto" }, [
            createNode("Row", { id: "brandRow", direction: "row", gap: 8, padding: 0, alignItems: "center", width: "auto" }, [
              createNode("Avatar", { id: "brandAvatar", text: "ZN", width: "30px", height: "30px" }),
              createNode("Heading", { id: "brandTitle", text: "Zan 工作台", fontSize: 16 })
            ]),
            createNode("Row", { id: "topActions", direction: "row", gap: 8, padding: 0, alignItems: "center", width: "auto" }, [
              createNode("SearchInput", { id: "globalSearch", placeholder: "搜索文件或命令...", width: "220px" }),
              createNode("Button", { id: "btnNew", text: "新建任务", variant: "primary", onClick: "OnNewTask" })
            ])
          ]),
          createNode("Divider", { id: "topDivider" }),
          createNode("SplitPanel", { id: "mainSplit", direction: "row", gap: 12, padding: 12, alignItems: "stretch", flexGrow: 1 }, [
            createNode("Card", { id: "navCard", title: "导航目录", width: "220px", minWidth: "180px", padding: 12, gap: 8 }, [
              createNode("TreeView", { id: "navTree", options: "项目概览|  运行监控|  节点配置|构件中心|  发布历史", height: "240px", flexGrow: 1 }),
              createNode("Switch", { id: "swAutoRefresh", text: "自动刷新", checked: true })
            ]),
            createNode("Column", { id: "contentCol", direction: "column", gap: 12, padding: 0, flexGrow: 1 }, [
              createNode("Breadcrumb", { id: "crumb", options: "工作台|项目概览|实时状态" }),
              createNode("Grid", { id: "kpiGrid", gridColumns: 3, gap: 12, padding: 0 }, [
                createNode("StatCard", { id: "statNodes", title: "在线节点", value: "24 / 24", delta: "100% 正常" }),
                createNode("StatCard", { id: "statLatency", title: "平均响应", value: "18 ms", delta: "-4.2 ms" }),
                createNode("StatCard", { id: "statTasks", title: "今日构建", value: "136", delta: "+12%" })
              ]),
              createNode("Card", { id: "tableCard", title: "服务列表", flexGrow: 1, padding: 12, gap: 8 }, [
                createNode("DataGrid", { id: "svcTable", columns: "服务名|状态|响应时间|版本", rows: "Zan.Compiler|运行中|12ms|v1.8\nZan.LspServer|运行中|8ms|v1.8\nZan.GuiPreview|就绪|4ms|v1.8", flexGrow: 1 })
              ])
            ])
          ])
        ])
      };
    }
    if (key === "login") {
      return {
        window: { className: "LoginForm", title: "登录 Zan 账号", width: 520, height: 480, theme: "dark" },
        root: createNode("Column", { id: "root", direction: "column", gap: 16, padding: 32, alignItems: "center", justifyContent: "center" }, [
          createNode("Card", { id: "loginCard", title: "欢迎回来", width: "360px", padding: 24, gap: 14 }, [
            createNode("Label", { id: "subTitle", text: "使用账号登录以同步您的 Zan 工作区配置" }),
            createNode("Label", { id: "lblUser", text: "用户名 / 邮箱", fontWeight: "600" }),
            createNode("Input", { id: "txtUser", placeholder: "name@example.com" }),
            createNode("Label", { id: "lblPass", text: "密码", fontWeight: "600" }),
            createNode("PasswordInput", { id: "txtPass", placeholder: "输入密码" }),
            createNode("Row", { id: "optRow", direction: "row", gap: 8, padding: 0, justifyContent: "space-between", alignItems: "center" }, [
              createNode("Checkbox", { id: "chkRemember", text: "7 天内免登录", checked: true }),
              createNode("Badge", { id: "secBadge", text: "TLS 加密", variant: "success" })
            ]),
            createNode("Button", { id: "btnLogin", text: "立即登录", variant: "primary", width: "100%", height: "38px", onClick: "OnLogin" })
          ])
        ])
      };
    }
    if (key === "settings") {
      return {
        window: { className: "SettingsForm", title: "系统偏好设置", width: 760, height: 560, theme: "dark" },
        root: createNode("Column", { id: "root", direction: "column", gap: 14, padding: 18, alignItems: "stretch" }, [
          createNode("Row", { id: "headerRow", direction: "row", justifyContent: "space-between", alignItems: "center", padding: 0, gap: 10 }, [
            createNode("Heading", { id: "pageTitle", text: "偏好设置", fontSize: 18 }),
            createNode("Row", { id: "headerBtns", direction: "row", gap: 8, padding: 0, width: "auto" }, [
              createNode("Button", { id: "btnReset", text: "恢复默认", variant: "secondary", onClick: "OnReset" }),
              createNode("Button", { id: "btnSave", text: "保存配置", variant: "primary", onClick: "OnSaveSettings" })
            ])
          ]),
          createNode("Divider", { id: "divTop" }),
          createNode("FormGroup", { id: "grpGeneral", title: "常规与外观", gap: 10, padding: 14 }, [
            createNode("Row", { id: "rowTheme", direction: "row", justifyContent: "space-between", alignItems: "center", padding: 0 }, [
              createNode("Label", { id: "lblTheme", text: "界面主题模式" }),
              createNode("SelectBox", { id: "selTheme", options: "深色模式 (Dark)|浅色模式 (Light)|跟随系统", width: "200px" })
            ]),
            createNode("Row", { id: "rowFont", direction: "row", justifyContent: "space-between", alignItems: "center", padding: 0 }, [
              createNode("Label", { id: "lblFont", text: "代码编辑字号" }),
              createNode("InputNumber", { id: "numFont", value: "14", width: "120px" })
            ]),
            createNode("Switch", { id: "swAutoSave", text: "失去焦点时自动保存文件", checked: true })
          ]),
          createNode("FormGroup", { id: "grpBuild", title: "编译与预览", gap: 10, padding: 14 }, [
            createNode("Label", { id: "lblOutDir", text: "默认构建输出目录" }),
            createNode("Input", { id: "txtOutDir", value: "bin/Release", placeholder: "输出路径" }),
            createNode("Label", { id: "lblConc", text: "并行编译线程占比" }),
            createNode("Slider", { id: "sldThreads", value: "75", min: 10, max: 100 })
          ])
        ])
      };
    }
    if (key === "blank") {
      return {
        window: { className: "MainForm", title: "新建 Zan 窗口", width: 800, height: 540, theme: "dark" },
        root: createNode("Column", { id: "root", direction: "column", gap: 12, padding: 16, alignItems: "stretch" }, [
          createNode("Heading", { id: "titleLbl", text: "新建流式布局窗口", fontSize: 18 }),
          createNode("Label", { id: "hintLbl", text: "从左侧控件库点击或拖拽容器（Row / Column / Grid / Card）与控件到此处。" })
        ])
      };
    }
    // 默认: dashboard
    return {
      window: { className: "DashboardForm", title: "Zan.Gui 数据仪表盘", width: 980, height: 640, theme: "dark" },
      root: createNode("Column", { id: "root", direction: "column", gap: 14, padding: 16, alignItems: "stretch" }, [
        createNode("Row", { id: "headerBar", direction: "row", gap: 12, padding: 0, alignItems: "center", justifyContent: "space-between" }, [
          createNode("Column", { id: "titleCol", direction: "column", gap: 2, padding: 0, width: "auto" }, [
            createNode("Heading", { id: "lblTitle", text: "Zan 实时运行概览", fontSize: 18 }),
            createNode("Label", { id: "lblSub", text: "全响应式 Flex / Grid 流式布局 · 原生 Zan.Gui.Markup 驱动" })
          ]),
          createNode("Row", { id: "actionRow", direction: "row", gap: 8, padding: 0, width: "auto", alignItems: "center" }, [
            createNode("SelectBox", { id: "selRange", options: "最近 24 小时|最近 7 天|最近 30 天", width: "140px" }),
            createNode("Button", { id: "btnRefresh", text: "刷新数据", variant: "secondary", onClick: "OnRefresh" }),
            createNode("Button", { id: "btnExport", text: "导出报告", variant: "primary", onClick: "OnExport" })
          ])
        ]),
        createNode("Grid", { id: "kpiRow", gridColumns: 4, gap: 12, padding: 0 }, [
          createNode("StatCard", { id: "kpi1", title: "吞吐量 (QPS)", value: "48,920", delta: "+18.4%" }),
          createNode("StatCard", { id: "kpi2", title: "平均延迟", value: "11.6 ms", delta: "-2.1 ms" }),
          createNode("StatCard", { id: "kpi3", title: "编译命中率", value: "96.8%", delta: "+3.5%" }),
          createNode("StatCard", { id: "kpi4", title: "活跃会话", value: "312", delta: "+24" })
        ]),
        createNode("SplitPanel", { id: "bodySplit", direction: "row", gap: 14, padding: 0, alignItems: "stretch", flexGrow: 1 }, [
          createNode("Card", { id: "chartCard", title: "趋势分析 (ChartHost)", flexGrow: 2, padding: 14, gap: 10 }, [
            createNode("ChartHost", { id: "mainChart", chartType: "line", title: "吞吐量趋势", data: "30,44,41,62,75,86,94", flexGrow: 1, height: "220px" }),
            createNode("Progress", { id: "cpuProgress", value: "68", max: 100, text: "节点负载 68%" })
          ]),
          createNode("Card", { id: "rightCard", title: "任务队列", flexGrow: 1, padding: 14, gap: 10 }, [
            createNode("ListView", { id: "taskList", options: "AOT 编译任务 #1042 · 完成|UI 热更新校验 · 通过|性能基线采样 · 运行中|远端同步 · 等待中", flexGrow: 1, height: "160px" }),
            createNode("AlertBox", { id: "statusAlert", title: "系统健康", text: "所有原生组件运行稳定", variant: "success" })
          ])
        ])
      ])
    };
  }

  // ==========================================================================
  // 4. 树操作工具函数
  // ==========================================================================
  function findNodeAndParent(root, id, parent) {
    if (!root) return null;
    if (root.id === id) return { node: root, parent: parent || null };
    if (Array.isArray(root.children)) {
      for (let i = 0; i < root.children.length; i++) {
        const res = findNodeAndParent(root.children[i], id, root);
        if (res) return res;
      }
    }
    return null;
  }

  function isDescendant(ancestor, targetId) {
    if (!ancestor) return false;
    if (ancestor.id === targetId) return true;
    if (!Array.isArray(ancestor.children)) return false;
    for (let i = 0; i < ancestor.children.length; i++) {
      if (isDescendant(ancestor.children[i], targetId)) return true;
    }
    return false;
  }

  function collectAllIds(node, set) {
    set = set || new Set();
    if (!node) return set;
    set.add(node.id);
    if (Array.isArray(node.children)) {
      node.children.forEach(c => collectAllIds(c, set));
    }
    return set;
  }

  function ensureUniqueIds(node, existingSet) {
    let base = sanitizeIdent(node.id || node.type, "ctrl");
    let candidate = base;
    let idx = 2;
    while (existingSet.has(candidate)) {
      candidate = base + idx;
      idx++;
    }
    node.id = candidate;
    existingSet.add(candidate);
    if (Array.isArray(node.children)) {
      node.children.forEach(c => ensureUniqueIds(c, existingSet));
    }
  }

  function collectUsedPackages(node, pkgs) {
    pkgs = pkgs || new Set();
    if (!node) return pkgs;
    const meta = WIDGET_MAP[node.type];
    if (meta && meta.requiresPkg) pkgs.add(meta.requiresPkg);
    if (Array.isArray(node.children)) {
      node.children.forEach(c => collectUsedPackages(c, pkgs));
    }
    return pkgs;
  }

  function collectEventHandlers(root) {
    const list = [];
    const seen = new Set();
    function walk(n) {
      if (!n) return;
      const p = n.props || {};
      if (p.onClick && String(p.onClick).trim()) {
        const name = sanitizeIdent(String(p.onClick).trim(), "");
        if (name && !seen.has(name)) {
          seen.add(name);
          list.push({ id: n.id, nodeId: n.id || n.type, event: "click", eventType: "click", name: name, method: name });
        }
      }
      if (p.onChange && String(p.onChange).trim()) {
        const name = sanitizeIdent(String(p.onChange).trim(), "");
        if (name && !seen.has(name)) {
          seen.add(name);
          list.push({ id: n.id, nodeId: n.id || n.type, event: "change", eventType: "change", name: name, method: name });
        }
      }
      if (Array.isArray(n.children)) n.children.forEach(walk);
    }
    walk(root);
    return list;
  }

  // ==========================================================================
  // 5. 生成真实可编译的 Zan.Gui.Markup (.html + .zan) — 零绝对定位
  // ==========================================================================
  function nodeInlineStyle(node, isRoot) {
    const p = node.props || {};
    const parts = [];
    if (node.type === "Grid") {
      const cols = Math.max(1, Math.min(12, parseInt(p.gridColumns, 10) || 2));
      parts.push("display: grid");
      parts.push("grid-template-columns: repeat(" + cols + ", minmax(0, 1fr))");
      if (p.gap !== undefined && p.gap !== "") parts.push("gap: " + p.gap + "px");
      if (p.padding !== undefined && p.padding !== "" && Number(p.padding) > 0) parts.push("padding: " + p.padding + "px");
      if (p.alignItems) parts.push("align-items: " + p.alignItems);
    } else if (node.isContainer) {
      parts.push("display: flex");
      const dir = p.direction || (node.type === "Row" || node.type === "SplitPanel" ? "row" : "column");
      parts.push("flex-direction: " + dir);
      if (p.wrap && p.wrap !== "nowrap") parts.push("flex-wrap: " + p.wrap);
      if (p.gap !== undefined && p.gap !== "") parts.push("gap: " + p.gap + "px");
      if (p.padding !== undefined && p.padding !== "" && Number(p.padding) > 0) parts.push("padding: " + p.padding + "px");
      if (p.alignItems) parts.push("align-items: " + p.alignItems);
      if (p.justifyContent) parts.push("justify-content: " + p.justifyContent);
    }
    if (!isRoot) {
      if (p.flexGrow !== undefined && p.flexGrow !== "" && Number(p.flexGrow) > 0) {
        parts.push("flex-grow: " + Number(p.flexGrow));
        parts.push("min-width: 0");
        parts.push("min-height: 0");
      }
      if (p.alignSelf && p.alignSelf !== "auto") parts.push("align-self: " + p.alignSelf);
      if (p.width && p.width !== "auto") parts.push("width: " + p.width);
      if (p.height && p.height !== "auto") parts.push("height: " + p.height);
      if (p.minWidth && p.minWidth !== "auto") parts.push("min-width: " + p.minWidth);
      if (p.minHeight && p.minHeight !== "auto") parts.push("min-height: " + p.minHeight);
    }
    if (p.fontSize) parts.push("font-size: " + p.fontSize + "px");
    if (p.fontWeight) parts.push("font-weight: " + p.fontWeight);
    if (p.color) parts.push("color: " + p.color);
    return parts.join("; ");
  }

  function renderHtmlNode(node, indent) {
    const pad = "  ".repeat(indent);
    const p = node.props || {};
    const idAttr = ' id="' + escHtml(sanitizeIdent(node.id, "ctrl")) + '"';
    const styleStr = nodeInlineStyle(node, false);
    const styleAttr = styleStr ? ' style="' + escHtml(styleStr) + '"' : "";
    const clickAttr = (p.onClick && p.onClick.trim()) ? ' @click="' + escHtml(sanitizeIdent(p.onClick.trim(), "OnClick")) + '"' : "";
    const changeAttr = (p.onChange && p.onChange.trim()) ? ' @change="' + escHtml(sanitizeIdent(p.onChange.trim(), "OnChange")) + '"' : "";

    if (node.isContainer) {
      const inner = (node.children || []).map(c => renderHtmlNode(c, indent + 1)).join("\n");
      if (node.type === "Tabs") {
        const tabNames = String(p.options || "标签一|标签二").split("|").map(s => s.trim()).filter(Boolean);
        const tabsMarkup = tabNames.map((t, idx) => {
          if (idx === 0 && inner) {
            return pad + '  <tab title="' + escHtml(t) + '">\n' + inner + "\n" + pad + "  </tab>";
          }
          return pad + '  <tab title="' + escHtml(t) + '"><label>' + escHtml(t) + " 内容区</label></tab>";
        }).join("\n");
        return pad + "<tabs" + idAttr + styleAttr + ">\n" + tabsMarkup + "\n" + pad + "</tabs>";
      }
      if (node.type === "Card") {
        const titleLine = p.title ? (pad + '  <label class="zg-card-title">' + escHtml(p.title) + "</label>\n") : "";
        return pad + '<card' + idAttr + ' class="zg-card"' + styleAttr + ">\n" + titleLine + (inner ? inner + "\n" : "") + pad + "</card>";
      }
      if (node.type === "FormGroup") {
        const titleLine = p.title ? (pad + '  <label class="zg-group-title">' + escHtml(p.title) + "</label>\n") : "";
        return pad + '<div' + idAttr + ' class="zg-form-group"' + styleAttr + ">\n" + titleLine + (inner ? inner + "\n" : "") + pad + "</div>";
      }
      const cls = node.type === "Panel" ? ' class="zg-panel"'
        : node.type === "ScrollArea" ? ' class="zg-scroll"'
        : node.type === "SplitPanel" ? ' class="zg-split"'
        : node.type === "Grid" ? ' class="zg-grid"'
        : node.type === "Row" ? ' class="zg-row"'
        : ' class="zg-col"';
      if (!inner) return pad + "<div" + idAttr + cls + styleAttr + "></div>";
      return pad + "<div" + idAttr + cls + styleAttr + ">\n" + inner + "\n" + pad + "</div>";
    }

    // 叶子控件
    switch (node.type) {
      case "Spacer":
        return pad + '<div' + idAttr + ' class="zg-spacer"' + styleAttr + "></div>";
      case "Heading":
        return pad + '<label' + idAttr + ' class="zg-heading"' + styleAttr + ">" + escHtml(p.text || "标题") + "</label>";
      case "Label":
        return pad + '<label' + idAttr + ' class="zg-label"' + styleAttr + ">" + escHtml(p.text || "文本") + "</label>";
      case "Button": {
        const vCls = p.variant === "secondary" ? "zg-btn-secondary" : p.variant === "danger" ? "zg-btn-danger" : p.variant === "ghost" ? "zg-btn-ghost" : "zg-btn-primary";
        return pad + '<button' + idAttr + ' class="zg-btn ' + vCls + '"' + styleAttr + clickAttr + ">" + escHtml(p.text || "按钮") + "</button>";
      }
      case "Badge":
        return pad + '<label' + idAttr + ' class="zg-badge zg-v-' + escHtml(p.variant || "info") + '"' + styleAttr + ">" + escHtml(p.text || "状态") + "</label>";
      case "Tag":
        return pad + '<label' + idAttr + ' class="zg-tag"' + styleAttr + ">" + escHtml(p.text || "Tag") + "</label>";
      case "Avatar":
        return pad + '<label' + idAttr + ' class="zg-avatar"' + styleAttr + ">" + escHtml(p.text || "U") + "</label>";
      case "Divider":
        return pad + '<div' + idAttr + ' class="zg-divider"' + styleAttr + "></div>";
      case "IconView":
        return pad + '<label' + idAttr + ' class="zg-icon"' + styleAttr + ">" + escHtml(p.text || "✦") + "</label>";
      case "Input":
      case "SearchInput":
        return pad + '<input' + idAttr + ' type="text" placeholder="' + escHtml(p.placeholder || "") + '" value="' + escHtml(p.value || "") + '"' + styleAttr + changeAttr + " />";
      case "PasswordInput":
        return pad + '<input' + idAttr + ' type="password" placeholder="' + escHtml(p.placeholder || "") + '" value="' + escHtml(p.value || "") + '"' + styleAttr + changeAttr + " />";
      case "InputNumber":
        return pad + '<input' + idAttr + ' type="number" value="' + escHtml(p.value || "0") + '"' + styleAttr + changeAttr + " />";
      case "TextArea":
        return pad + '<textarea' + idAttr + ' placeholder="' + escHtml(p.placeholder || "") + '"' + styleAttr + changeAttr + ">" + escHtml(p.value || "") + "</textarea>";
      case "SelectBox": {
        const opts = String(p.options || "选项一|选项二").split("|").map(s => s.trim()).filter(Boolean);
        const selIdx = parseInt(p.selected, 10) || 0;
        const optHtml = opts.map((o, i) => pad + "  <option" + (i === selIdx ? " selected" : "") + ">" + escHtml(o) + "</option>").join("\n");
        return pad + "<select" + idAttr + styleAttr + changeAttr + ">\n" + optHtml + "\n" + pad + "</select>";
      }
      case "Checkbox":
        return pad + '<input' + idAttr + ' type="checkbox"' + (p.checked ? " checked" : "") + ' data-label="' + escHtml(p.text || "复选框") + '"' + styleAttr + changeAttr + " />";
      case "Switch":
        return pad + '<switch' + idAttr + (p.checked ? ' checked="true"' : "") + ' data-label="' + escHtml(p.text || "开关") + '"' + styleAttr + changeAttr + " />";
      case "Radio":
        return pad + '<input' + idAttr + ' type="radio" checked data-label="' + escHtml(String(p.options || "选项").split("|")[0]) + '"' + styleAttr + changeAttr + " />";
      case "Slider":
        return pad + '<input' + idAttr + ' type="range" value="' + escHtml(p.value || "50") + '" min="' + escHtml(p.min || 0) + '" max="' + escHtml(p.max || 100) + '"' + styleAttr + changeAttr + " />";
      case "DatePicker":
        return pad + '<datepicker' + idAttr + ' value="' + escHtml(p.value || "2026-12-12") + '"' + styleAttr + changeAttr + " />";
      case "ColorPicker":
        return pad + '<input' + idAttr + ' type="color" value="' + escHtml(p.value || "#3b82f6") + '"' + styleAttr + changeAttr + " />";
      case "StatCard":
        return pad + '<card' + idAttr + ' class="zg-stat-card"' + styleAttr + ">\n"
          + pad + '  <label class="zg-stat-title">' + escHtml(p.title || "指标") + "</label>\n"
          + pad + '  <label class="zg-stat-value">' + escHtml(p.value || "0") + "</label>\n"
          + pad + '  <label class="zg-stat-delta">' + escHtml(p.delta || "") + "</label>\n"
          + pad + "</card>";
      case "DataGrid": {
        const cols = String(p.columns || "列1|列2").split("|").map(s => s.trim()).filter(Boolean);
        const rows = String(p.rows || "").split("\n").map(r => r.trim()).filter(Boolean);
        const ths = cols.map(c => "<th>" + escHtml(c) + "</th>").join("");
        const trs = rows.map(r => {
          const cells = r.split("|").map(cell => "<td>" + escHtml(cell.trim()) + "</td>").join("");
          return pad + "  <tr>" + cells + "</tr>";
        }).join("\n");
        return pad + '<table' + idAttr + ' class="zg-table"' + styleAttr + ">\n"
          + pad + "  <tr>" + ths + "</tr>\n"
          + (trs ? trs + "\n" : "")
          + pad + "</table>";
      }
      case "ChartHost":
        return pad + '<chart' + idAttr + ' type="' + escHtml(p.chartType || "line") + '" title="' + escHtml(p.title || "图表") + '" data="' + escHtml(p.data || "20,40,60,80") + '"' + styleAttr + "></chart>";
      case "ListView": {
        const items = String(p.options || "条目 1|条目 2").split("|").map(s => s.trim()).filter(Boolean);
        return pad + '<div' + idAttr + ' class="zg-list"' + styleAttr + ">\n"
          + items.map(it => pad + '  <label class="zg-list-item">' + escHtml(it) + "</label>").join("\n")
          + "\n" + pad + "</div>";
      }
      case "TreeView": {
        const items = String(p.options || "节点 1|  子节点").split("|").filter(Boolean);
        return pad + '<div' + idAttr + ' class="zg-tree"' + styleAttr + ">\n"
          + items.map(it => pad + '  <label class="zg-tree-item">' + escHtml(it) + "</label>").join("\n")
          + "\n" + pad + "</div>";
      }
      case "Progress":
        return pad + '<progress' + idAttr + ' value="' + escHtml(p.value || "50") + '" max="' + escHtml(p.max || 100) + '"' + styleAttr + "></progress>";
      case "Spinner":
        return pad + '<label' + idAttr + ' class="zg-spinner"' + styleAttr + ">" + escHtml(p.text || "加载中...") + "</label>";
      case "QrCode":
        return pad + '<qrcode' + idAttr + ' value="' + escHtml(p.value || "Zan.Gui") + '"' + styleAttr + "></qrcode>";
      case "Image":
        return pad + '<img' + idAttr + ' src="' + escHtml(p.src || "") + '" alt="' + escHtml(p.alt || "图片") + '"' + styleAttr + " />";
      case "AlertBox":
        return pad + '<div' + idAttr + ' class="zg-alert zg-v-' + escHtml(p.variant || "info") + '"' + styleAttr + ">\n"
          + pad + '  <label class="zg-alert-title">' + escHtml(p.title || "提示") + "</label>\n"
          + pad + '  <label class="zg-alert-desc">' + escHtml(p.text || "") + "</label>\n"
          + pad + "</div>";
      case "Breadcrumb":
        return pad + '<label' + idAttr + ' class="zg-breadcrumb"' + styleAttr + ">" + escHtml(String(p.options || "首页|详情").split("|").join(" / ")) + "</label>";
      case "Pagination":
        return pad + '<label' + idAttr + ' class="zg-pagination"' + styleAttr + ">‹ 1 / " + escHtml(p.total || 5) + " ›</label>";
      case "Steps":
        return pad + '<label' + idAttr + ' class="zg-steps"' + styleAttr + ">" + escHtml(String(p.options || "步骤1|步骤2|步骤3").split("|").map((s, i) => (i + 1) + ". " + s).join("  →  ")) + "</label>";
      case "Empty":
        return pad + '<div' + idAttr + ' class="zg-empty"' + styleAttr + '><label>' + escHtml(p.text || "暂无数据") + "</label></div>";
      case "Result":
        return pad + '<div' + idAttr + ' class="zg-result"' + styleAttr + ">\n"
          + pad + '  <label class="zg-result-title">' + escHtml(p.title || "操作成功") + "</label>\n"
          + pad + '  <label class="zg-result-desc">' + escHtml(p.text || "") + "</label>\n"
          + pad + "</div>";
      case "Skeleton":
        return pad + '<div' + idAttr + ' class="zg-skeleton"' + styleAttr + '><label>加载骨架占位...</label></div>';
      default:
        return pad + "<label" + idAttr + styleAttr + ">" + escHtml(p.text || node.type) + "</label>";
    }
  }

  function generateCode(doc) {
    const win = doc.window || { className: "MainForm", title: "Zan 窗口", width: 960, height: 640, theme: "dark" };
    const cls = sanitizeIdent(win.className || "MainForm", "MainForm");
    const isLight = win.theme === "light";
    const bgBase = isLight ? "#f8fafc" : "#0f172a";
    const bgCard = isLight ? "#ffffff" : "#1e293b";
    const borderCol = isLight ? "#cbd5e1" : "#334155";
    const textMain = isLight ? "#0f172a" : "#f1f5f9";
    const textMuted = isLight ? "#475569" : "#94a3b8";

    const rootStyle = nodeInlineStyle(doc.root, true);
    const bodyChildren = (doc.root.children || []).map(c => renderHtmlNode(c, 1)).join("\n");

    const htmlCode = [
      "<style>",
      "body.zg-root {",
      "  background-color: " + bgBase + ";",
      "  color: " + textMain + ";",
      "  " + rootStyle + ";",
      "}",
      ".zg-card, .zg-stat-card, .zg-form-group, .zg-panel {",
      "  background-color: " + bgCard + ";",
      "  border: 1px solid " + borderCol + ";",
      "  border-radius: 8px;",
      "}",
      ".zg-card-title, .zg-group-title { font-size: 14px; font-weight: 700; color: " + textMain + "; }",
      ".zg-heading { color: " + textMain + "; }",
      ".zg-label { color: " + textMuted + "; }",
      ".zg-btn-primary { background-color: #2563eb; color: #ffffff; border-radius: 6px; padding: 6px 14px; }",
      ".zg-btn-secondary { background-color: " + bgCard + "; color: " + textMain + "; border: 1px solid " + borderCol + "; border-radius: 6px; padding: 6px 14px; }",
      ".zg-btn-danger { background-color: #dc2626; color: #ffffff; border-radius: 6px; padding: 6px 14px; }",
      ".zg-btn-ghost { background-color: transparent; color: " + textMain + "; padding: 6px 12px; }",
      ".zg-divider { background-color: " + borderCol + "; height: 1px; }",
      ".zg-stat-card { padding: 14px; display: flex; flex-direction: column; gap: 4px; }",
      ".zg-stat-title { font-size: 12px; color: " + textMuted + "; }",
      ".zg-stat-value { font-size: 22px; font-weight: 700; color: " + textMain + "; }",
      ".zg-stat-delta { font-size: 12px; color: #22c55e; }",
      ".zg-alert { padding: 10px 12px; border-radius: 6px; background-color: " + bgCard + "; border: 1px solid #3b82f6; display: flex; flex-direction: column; gap: 4px; }",
      ".zg-alert-title { font-weight: 700; color: " + textMain + "; }",
      ".zg-alert-desc { font-size: 12px; color: " + textMuted + "; }",
      ".zg-list, .zg-tree { display: flex; flex-direction: column; gap: 6px; }",
      ".zg-list-item, .zg-tree-item { padding: 6px 8px; border-radius: 4px; background-color: " + bgBase + "; color: " + textMain + "; }",
      ".zg-badge { padding: 2px 8px; border-radius: 10px; background-color: #1d4ed8; color: #ffffff; font-size: 11px; }",
      ".zg-tag { padding: 2px 8px; border-radius: 4px; background-color: " + bgCard + "; border: 1px solid " + borderCol + "; color: " + textMain + "; font-size: 11px; }",
      ".zg-avatar { background-color: #2563eb; color: #ffffff; border-radius: 18px; text-align: center; font-weight: 700; }",
      "</style>",
      '<body class="zg-root" data-win-title="' + escHtml(win.title || cls) + '" data-win-w="' + (parseInt(win.width, 10) || 960) + '" data-win-h="' + (parseInt(win.height, 10) || 640) + '">',
      bodyChildren,
      "</body>"
    ].join("\n");

    const pkgs = collectUsedPackages(doc.root);
    const usings = [
      "using System;",
      "using Zan.Gui;",
      "using Zan.Gui.Markup;",
      "using Zan.Gui.Markup.Forms;"
    ];
    const anchors = [];
    if (pkgs.has("Zan.Gui.DataTable")) {
      usings.push("using Zan.Gui.DataTable;");
      anchors.push("    static DataGrid<object> _dataGridPkgAnchor;");
    }
    if (pkgs.has("Zan.Gui.Charts")) {
      usings.push("using Zan.Gui.Charts;");
      anchors.push("    static ChartHost _chartPkgAnchor;");
    }
    if (pkgs.has("Zan.Gui.Barcode")) {
      usings.push("using Zan.Gui.Barcode;");
      anchors.push("    static QrCode _qrCodePkgAnchor;");
    }

    const handlers = collectEventHandlers(doc.root);
    const seenMethods = new Set();
    const methodBlocks = [];
    handlers.forEach(h => {
      if (seenMethods.has(h.method)) return;
      seenMethods.add(h.method);
      methodBlocks.push(
        "    public void " + h.method + "() {\n" +
        '        Console.WriteLine("[' + cls + '] ' + h.method + ' triggered");\n' +
        "    }"
      );
    });

    const zanCode = [
      usings.join("\n"),
      "",
      "namespace ZanApp;",
      "",
      '[HtmlView("' + cls + '.html")]',
      "public partial class " + cls + " : Form {",
      anchors.length ? anchors.join("\n") + "\n" : "",
      "    public void OnLoad(Form form) {",
      '        Console.WriteLine("[' + cls + '] loaded");',
      "    }",
      methodBlocks.length ? "\n" + methodBlocks.join("\n\n") : "",
      "}",
      "",
      "class Program {",
      "    public static void Main() {",
      "        " + cls + " form = new " + cls + "();",
      "        form.Show();",
      "    }",
      "}",
      ""
    ].join("\n").replace(/\n{3,}/g, "\n\n");

    return { className: cls, html: htmlCode, zan: zanCode };
  }


  global.ZanDesignerCatalog = {
    WIDGET_CATEGORIES,
    WIDGET_MAP,
    nextId,
    cloneDeep,
    escHtml,
    sanitizeIdent,
    createNode,
    buildTemplate,
    findNodeAndParent,
    isDescendant,
    collectAllIds,
    ensureUniqueIds,
    collectUsedPackages,
    collectEventHandlers,
    nodeInlineStyle,
    renderHtmlNode,
    generateCode
  };
})(typeof window !== "undefined" ? window : globalThis);
