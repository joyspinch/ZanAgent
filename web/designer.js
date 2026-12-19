/* ============================================================================
   Zan.Gui 流式布局窗口设计器 (Flow / Flex / Grid WYSIWYG Designer)
   - 基于真实嵌套容器树 (Column / Row / Grid / Card / Panel / SplitPanel / Tabs / FormGroup / ScrollArea)
   - 零绝对定位 (Zero position: absolute)，所见即所得流式/弹性/网格布局
   - 自动生成可被 zanc AOT [HtmlView] 零报错编译的 .html + .zan 代码
   - 支持一键“原生运行预览” (wb_designer_preview) 实时拉起原生 Zan.Gui 窗口
   ============================================================================ */
(function (global) {
  "use strict";

  const STORAGE_KEY = "zan_gui_flow_designer_v2";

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

  // ==========================================================================
  // 6. 原生 RPC 封装 (支持 WebView2 / macOS WKWebView / HTTP Fallback)
  // ==========================================================================
  async function invokeRpc(action, payloadObj) {
    if (global.zan && typeof global.zan.invoke === "function") {
      try {
        const res = await global.zan.invoke(action, payloadObj || {});
        return typeof res === "string" ? JSON.parse(res) : res;
      } catch (e) {
        return { ok: false, transportError: true, error: String(e) };
      }
    }
    try {
      const resp = await fetch("/api/rpc", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: action, payload: JSON.stringify(payloadObj || {}) })
      });
      if (!resp.ok) throw Error(`HTTP ${resp.status}`);
      return await resp.json();
    } catch (e) {
      return { ok: false, transportError: true, error: String(e) };
    }
  }

  // ==========================================================================
  // 7. 主设计器控制器
  // ==========================================================================
  const state = {
    mounted: false,
    doc: null,
    selectedId: "root",
    source: null,
    saving: false,
    zoomMode: "auto",
    showGuides: true,
    codeTab: "html",
    generatedHtml: "",
    showCodeDrawer: false,
    paletteFilter: "",
    outlineFilter: "",
    history: [],
    future: [],
    dragPayload: null,
    previewStatus: { phase: "idle", message: "", output: "" },
    nativePreview: null
  };

  const workspaceRoot = () => global.ZanEditor?.workspaceRoot?.() || "";
  const newSource = () => ({root: workspaceRoot(), htmlDigest: "missing", zanDigest: "missing"});
  // Undo entries share a source. Compare the actual canvas, including property
  // edits that do not push history. Keep the extra baseline in memory only.
  const cleanDesigns = new WeakMap();
  const uncertainDesigns = new WeakMap();
  let writingDesign = null;
  const diskWarnings = new Map();
  function renderDiskWarnings() {
    const note = document.getElementById("dsDiskWarning");
    if (!note) return;
    note.hidden = !diskWarnings.size;
    note.textContent = [...diskWarnings.values()].map(w=>w.message).join("；");
    note.title = note.textContent;
  }
  function notifyEdits() {
    if (diskWarnings.size) {
      const paths = getCompanionPaths(state.doc);
      const dirty = designChanged(state.doc, state.source);
      const count = diskWarnings.size;
      for (const [kind, warning] of diskWarnings) {
        if (!dirty || warning.doc !== state.doc || warning.source !== state.source ||
            warning.path !== paths[kind + "Path"]) diskWarnings.delete(kind);
      }
      if (count !== diskWarnings.size) renderDiskWarnings();
    }
    global.ZanEditor?.designerEditsChanged?.();
  }
  function designChanged(doc, source) {
    return doc.htmlDraft != null || JSON.stringify(doc) !== (cleanDesigns.get(source) ?? source.importedDoc);
  }

  function getPendingPaths(root, track) {
    const {doc, source} = state;
    const paths = writingDesign?.root === root ? [writingDesign.htmlPath, writingDesign.zanPath] : [];
    const uncertain = source?.root === root && uncertainDesigns.get(source);
    if (uncertain) paths.push(uncertain.htmlPath, uncertain.zanPath);
    if (doc && source?.root === root && designChanged(doc, source)) {
      const {htmlPath, zanPath} = getCompanionPaths(doc);
      paths.push(htmlPath, zanPath);
      if (!state.saving && track) {
        track(htmlPath, doc);
        track(zanPath, doc);
      }
    }
    return [...new Set(paths)];
  }

  // A writer may have finished before registration. Never advance the pair's
  // save baselines or replace the canvas with the result of a background read.
  function checkPendingDisk(root, path, disk) {
    const {doc, source} = state;
    if (!doc || source?.root !== root || !designChanged(doc, source)) return;
    const paths = getCompanionPaths(doc);
    const key = p => p.replace(/\\/g, "/").toLowerCase();
    const kind = ["html", "zan"].find(k => key(paths[k + "Path"]) === key(path));
    if (!kind) return;
    const digest = source[kind + "Digest"], raw = source[kind + "RawDigest"];
    const warning = {doc, source, path:paths[kind + "Path"]};
    if (disk === undefined || (disk && raw && raw !== "missing" && !disk.rawDigest)) {
      warning.message = "写入前请核对 " + path;
    } else if (!disk ? digest !== "missing" : disk.digest !== digest || (raw !== undefined && disk.rawDigest !== raw)) {
      warning.message = "磁盘已变化，请核对 " + path;
      global.showToast?.(`磁盘上的 ${path} 已变化，已保留画布，请核对设计文件`, "warning");
    }
    if (warning.message) diskWarnings.set(kind, warning);
    else diskWarnings.delete(kind);
    renderDiskWarnings();
  }

  function loadInitialDoc() {
    state.source = newSource();
    try {
      const raw = state.source.root && localStorage.getItem(STORAGE_KEY + ":" + state.source.root);
      if (raw) {
        const {doc, source, pending} = JSON.parse(raw);
        if (doc?.root && doc.window && source?.root === state.source.root) {
          state.source = source;
          if (!pending && !source.importedDoc) cleanDesigns.set(source, JSON.stringify(doc));
          return doc;
        }
      }
    } catch (_) {}
    const doc = buildTemplate("dashboard");
    cleanDesigns.set(state.source, JSON.stringify(doc));
    return doc;
  }

  function saveDocToStorage() {
    try {
      const {doc, source} = state;
      if (source?.root) localStorage.setItem(STORAGE_KEY + ":" + source.root, JSON.stringify({doc, source, pending:designChanged(doc, source)}));
    } catch (_) {}
  }

  function pushHistory() {
    // Edits to the same design share its last successful disk version, even after undo.
    state.history.push({doc: cloneDeep(state.doc), source: state.source});
    if (state.history.length > 40) state.history.shift();
    state.future = [];
    saveDocToStorage();
  }

  function undo() {
    if (!state.history.length) return;
    state.future.push({doc: state.doc, source: state.source});
    Object.assign(state, state.history.pop());
    if (!findNodeAndParent(state.doc.root, state.selectedId)) state.selectedId = "root";
    saveDocToStorage();
    renderAll();
  }

  function redo() {
    if (!state.future.length) return;
    state.history.push({doc: state.doc, source: state.source});
    Object.assign(state, state.future.pop());
    if (!findNodeAndParent(state.doc.root, state.selectedId)) state.selectedId = "root";
    saveDocToStorage();
    renderAll();
  }

  // ==========================================================================
  // 8. 节点增删改与容器包裹操作
  // ==========================================================================
  function insertWidgetIntoTarget(widgetType, targetId, position) {
    pushHistory();
    const existing = collectAllIds(state.doc.root);
    const newNode = createNode(widgetType);
    ensureUniqueIds(newNode, existing);

    const found = findNodeAndParent(state.doc.root, targetId || state.selectedId);
    if (!found) {
      state.doc.root.children.push(newNode);
    } else if (position === "before" && found.parent) {
      const idx = found.parent.children.indexOf(found.node);
      found.parent.children.splice(Math.max(0, idx), 0, newNode);
    } else if (position === "after" && found.parent) {
      const idx = found.parent.children.indexOf(found.node);
      found.parent.children.splice(idx + 1, 0, newNode);
    } else if (found.node.isContainer) {
      found.node.children.push(newNode);
    } else if (found.parent) {
      const idx = found.parent.children.indexOf(found.node);
      found.parent.children.splice(idx + 1, 0, newNode);
    } else {
      state.doc.root.children.push(newNode);
    }
    state.selectedId = newNode.id;
    renderAll();
  }

  function moveExistingNode(sourceId, targetId, position) {
    if (!sourceId || sourceId === "root" || sourceId === targetId) return;
    const srcInfo = findNodeAndParent(state.doc.root, sourceId);
    const dstInfo = findNodeAndParent(state.doc.root, targetId);
    if (!srcInfo || !srcInfo.parent || !dstInfo) return;
    if (isDescendant(srcInfo.node, targetId)) return;

    pushHistory();
    const oldIdx = srcInfo.parent.children.indexOf(srcInfo.node);
    if (oldIdx >= 0) srcInfo.parent.children.splice(oldIdx, 1);

    if (position === "inside" && dstInfo.node.isContainer) {
      dstInfo.node.children.push(srcInfo.node);
    } else if (dstInfo.parent) {
      const dstIdx = dstInfo.parent.children.indexOf(dstInfo.node);
      const insertAt = position === "before" ? dstIdx : dstIdx + 1;
      dstInfo.parent.children.splice(Math.max(0, insertAt), 0, srcInfo.node);
    } else {
      state.doc.root.children.push(srcInfo.node);
    }
    state.selectedId = sourceId;
    renderAll();
  }

  function moveSibling(nodeId, delta) {
    const info = findNodeAndParent(state.doc.root, nodeId);
    if (!info || !info.parent) return;
    const arr = info.parent.children;
    const idx = arr.indexOf(info.node);
    const next = idx + delta;
    if (next < 0 || next >= arr.length) return;
    pushHistory();
    arr.splice(idx, 1);
    arr.splice(next, 0, info.node);
    renderAll();
  }

  function wrapNodeInContainer(nodeId, containerType) {
    const info = findNodeAndParent(state.doc.root, nodeId);
    if (!info || !info.parent) return;
    pushHistory();
    const existing = collectAllIds(state.doc.root);
    const wrapper = createNode(containerType);
    ensureUniqueIds(wrapper, existing);
    const idx = info.parent.children.indexOf(info.node);
    info.parent.children.splice(idx, 1, wrapper);
    wrapper.children.push(info.node);
    state.selectedId = wrapper.id;
    renderAll();
  }

  function duplicateNode(nodeId) {
    const info = findNodeAndParent(state.doc.root, nodeId);
    if (!info || !info.parent) return;
    pushHistory();
    const existing = collectAllIds(state.doc.root);
    const copy = cloneDeep(info.node);
    ensureUniqueIds(copy, existing);
    const idx = info.parent.children.indexOf(info.node);
    info.parent.children.splice(idx + 1, 0, copy);
    state.selectedId = copy.id;
    renderAll();
  }

  function deleteNode(nodeId) {
    if (!nodeId || nodeId === "root") return;
    const info = findNodeAndParent(state.doc.root, nodeId);
    if (!info || !info.parent) return;
    pushHistory();
    const idx = info.parent.children.indexOf(info.node);
    info.parent.children.splice(idx, 1);
    state.selectedId = info.parent.id;
    renderAll();
  }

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

  function renderCanvasAndCode() {
    notifyEdits();
    const winFrame = document.getElementById("dsWinFrame");
    const winBody = document.getElementById("dsWinBody");
    const winTitle = document.getElementById("dsWinTitle");
    const winDim = document.getElementById("dsWinDim");
    const canvasStage = document.getElementById("dsCanvasStage");
    if (!winFrame || !winBody) return;

    const win = state.doc.window;
    const w = Math.max(360, parseInt(win.width, 10) || 960);
    const h = Math.max(260, parseInt(win.height, 10) || 640);
    const scale = computeCanvasScale(w, h, canvasStage ? canvasStage.clientWidth : 0, canvasStage ? canvasStage.clientHeight : 0, state.zoomMode);
    winFrame.style.width = w + "px";
    winFrame.style.height = h + "px";
    winFrame.style.transform = scale === 1 ? "" : ("scale(" + scale + ")");
    winFrame.style.marginBottom = scale < 1 ? (Math.round(h * (scale - 1)) + "px") : "";
    winFrame.classList.toggle("theme-light", win.theme === "light");
    const comp = getCompanionPaths(state.doc);
    if (winTitle) winTitle.textContent = (win.title || win.className) + " — " + comp.htmlPath;
    if (winDim) winDim.textContent = w + " × " + h + (scale !== 1 ? (" · " + Math.round(scale * 100) + "%") : "");

    const undoBtn = document.getElementById("dsBtnUndo");
    const redoBtn = document.getElementById("dsBtnRedo");
    if (undoBtn) {
      undoBtn.disabled = state.history.length === 0;
      undoBtn.title = state.history.length ? ("撤销 (" + state.history.length + " 步) (Cmd+Z)") : "无可撤销操作 (Cmd+Z)";
    }
    if (redoBtn) {
      redoBtn.disabled = state.future.length === 0;
      redoBtn.title = state.future.length ? ("重做 (" + state.future.length + " 步) (Cmd+Shift+Z)") : "无可重做操作 (Cmd+Shift+Z)";
    }

    winBody.innerHTML = "";
    winBody.appendChild(buildCanvasNodeEl(state.doc.root, true));

    // 更新容器层级面包屑导航 (root › parent › current)
    const crumbBar = document.getElementById("dsBreadcrumbBar");
    if (crumbBar) {
      const trail = [];
      function buildTrail(cur, targetId, acc) {
        if (!cur) return false;
        acc.push(cur);
        if (cur.id === targetId) return true;
        if (Array.isArray(cur.children)) {
          for (let i = 0; i < cur.children.length; i++) {
            if (buildTrail(cur.children[i], targetId, acc)) return true;
          }
        }
        acc.pop();
        return false;
      }
      buildTrail(state.doc.root, state.selectedId, trail);
      crumbBar.innerHTML = trail.map((n, idx) =>
        (idx > 0 ? '<span class="ds-cb-sep">›</span>' : "") +
        '<button type="button" class="ds-cb-item' + (idx === trail.length - 1 ? " active" : "") + '" data-cid="' + escHtml(n.id) + '">' + escHtml(n.type) + "#" + escHtml(n.id) + "</button>"
      ).join("");
      crumbBar.querySelectorAll(".ds-cb-item").forEach(btn => {
        btn.addEventListener("click", () => {
          state.selectedId = btn.dataset.cid;
          renderAll();
        });
      });
    }

    // 更新代码抽屉
    const codeArea = document.getElementById("dsCodeArea");
    const applyBtn = document.getElementById("dsBtnApplyCode");
    if (codeArea && state.showCodeDrawer) {
      const gen = generateCode(state.doc);
      state.generatedHtml = gen.html;
      const text = state.codeTab === "zan" ? gen.zan : state.doc.htmlDraft ?? gen.html;
      if (codeArea.value !== text) codeArea.value = text;
      codeArea.readOnly = state.codeTab !== "html";
      if (applyBtn) applyBtn.style.display = state.codeTab === "html" ? "inline-flex" : "none";
    }
  }

  function renderPreviewStatusBar() {
    const pill = document.getElementById("dsPreviewPill");
    const runBtn = document.getElementById("dsBtnRunPreview");
    const stopBtn = document.getElementById("dsBtnStopPreview");
    const logBox = document.getElementById("dsPreviewLogBox");
    const logPre = document.getElementById("dsPreviewLogPre");
    const current = state.nativePreview;
    const st = state.previewStatus.phase === "idle" && current ? current : state.previewStatus;

    if (pill) {
      if (st.phase === "idle") {
        pill.style.display = "none";
      } else {
        pill.style.display = "inline-flex";
        pill.className = "ds-preview-pill phase-" + st.phase;
        pill.textContent = st.message || st.phase;
        pill.title = pill.textContent;
      }
    }
    runBtn.disabled = !!current;
    runBtn.style.display = current ? "none" : "";
    stopBtn.style.display = current ? "inline-flex" : "none";
    stopBtn.disabled = current?.phase === "stopping";
    stopBtn.textContent = stopBtn.disabled ? "正在停止…" : "■ 停止预览";
    stopBtn.title = current?.message || "";
    if (logBox && logPre) {
      if (st.phase === "error" && st.output) {
        logBox.style.display = "flex";
        logPre.textContent = st.output;
      } else {
        logBox.style.display = "none";
      }
    }
  }

  function renderAll() {
    if (!state.mounted) return;
    renderCanvasAndCode();
    const outlineBox = document.getElementById("dsOutlineBox");
    if (outlineBox) renderOutline(outlineBox);
    const inspBox = document.getElementById("dsInspectorBody");
    if (inspBox) renderInspector(inspBox);
    renderPreviewStatusBar();
  }

  // ==========================================================================
  // 13. 原生运行预览 & 写入工作区
  // ==========================================================================
  let previewTimer, previewGeneration = 0;
  function updatePreview(evt) {
    const current = state.nativePreview;
    if (!current || evt?.ticket !== current.ticket || evt.root !== current.root || evt.root !== workspaceRoot()) return;
    const busy = ["building", "running", "stopping"].includes(evt.phase);
    if (busy && current.phase === "stopping" && evt.phase !== "stopping") return;
    if (evt.phase === "building" && current.phase === "running") return;
    state.nativePreview = busy ? evt : null;
    // A lost response can still be confirmed by a push or status poll. Keep
    // the retry warning if the host still reports an active, unstopped job.
    const shown = state.previewStatus;
    const confirmed = shown.ticket === evt.ticket && (shown.unconfirmed === "start" ||
      (shown.unconfirmed === "stop" && (!busy || evt.phase === "stopping")));
    if (shown === current || shown.phase === "idle" || evt.phase === "error" || confirmed) {
      state.previewStatus = evt;
    }
    clearTimeout(previewTimer);
    if (busy) previewTimer = setTimeout(refreshPreview, 3000);
    renderPreviewStatusBar();
  }

  // Reattach after WebView reload and recover a dropped terminal notification.
  async function refreshPreview() {
    const current = state.nativePreview, generation = previewGeneration;
    const evt = await invokeRpc("wb_designer_preview_status", {});
    if (generation !== previewGeneration || current !== state.nativePreview) return;
    if (evt?.phase === "idle" || (evt?.ticket && evt.root === workspaceRoot() &&
      ["building","running","stopping","cancelled","exited","error"].includes(evt.phase))) {
      if (current && current.ticket !== evt.ticket) {
        clearTimeout(previewTimer);
        state.nativePreview = null;
        if (state.previewStatus === current ||
          (state.previewStatus.unconfirmed && state.previewStatus.ticket === current.ticket)) {
          state.previewStatus = {phase:"idle"};
        }
        renderPreviewStatusBar();
      }
      // Unlike a delayed push, this poll was ordered after the stop request.
      if (current?.phase === "stopping" && current.ticket === evt.ticket && ["building","running"].includes(evt.phase)) {
        state.nativePreview = evt;
        if (state.previewStatus === current) {
          state.previewStatus = {ticket:evt.ticket,unconfirmed:"stop",phase:"error",message:"未确认停止，请重试"};
        }
      }
      if (!state.nativePreview && ["building","running","stopping"].includes(evt.phase)) state.nativePreview = evt;
      updatePreview(evt);
    } else if (current) {
      clearTimeout(previewTimer);
      previewTimer = setTimeout(refreshPreview, 3000);
    }
  }

  async function runNativePreview() {
    if (state.nativePreview) return;
    const root = workspaceRoot();
    if (state.doc.htmlDraft != null || state.source?.root !== root) {
      state.previewStatus = {phase:"error", message:"无法预览", output:state.doc.htmlDraft != null
        ? "HTML 修改尚未同步，请先点击“同步回画布”" : "工程已切换，请重新导入"};
      renderPreviewStatusBar();
      return;
    }
    const gen = generateCode(state.doc);
    const ticket = crypto.randomUUID();
    previewGeneration++;
    const pending = {ticket, root, phase:"building", message:"正在准备原生预览…"};
    state.nativePreview = state.previewStatus = pending;
    renderPreviewStatusBar();

    const res = await invokeRpc("wb_designer_preview", {
      ticket, expectedRoot:root,
      className: gen.className,
      html: gen.html,
      zan: gen.zan
    });
    if (state.nativePreview?.ticket !== ticket || workspaceRoot() !== root) return;
    if (res?.cancelled && res.ticket === ticket) {
      updatePreview({ticket, root, phase:"cancelled", message:"已取消预览启动"});
      return;
    }
    // A rejected start response does not prove the worker never started.
    // Once stop is pending, only its outcome or a host event can unlock retry.
    if (state.nativePreview !== pending) return;
    if (!res?.ok) {
      const rejected = res?.ok === false && !res.transportError;
      if (rejected) state.nativePreview = null;
      state.previewStatus = {
        phase: "error", ticket, unconfirmed:rejected ? null : "start",
        message: rejected ? "预览启动失败" : "未确认预览启动，正在核对状态…",
        output: (res && (res.error || res.message)) || "无法连接原生预览服务，请确认 ZanAgent 原生后端正在运行。"
      };
      renderPreviewStatusBar();
    }
    refreshPreview();
  }

  async function stopNativePreview() {
    const current = state.nativePreview;
    if (!current || current.phase === "stopping" || current.root !== workspaceRoot()) return;
    previewGeneration++;
    if (state.previewStatus.phase === "error" && state.previewStatus.ticket === current.ticket) {
      state.previewStatus = current;
    }
    updatePreview({...current, phase:"stopping", message:"正在停止原生预览…"});
    const res = await invokeRpc("wb_designer_preview_stop", {ticket:current.ticket, expectedRoot:current.root});
    if (state.nativePreview?.ticket !== current.ticket || workspaceRoot() !== current.root) return;
    if (res?.cancelled && res.ticket === current.ticket) {
      updatePreview({...current, phase:"cancelled", message:"已取消预览启动"});
    } else if (!res?.ok) {
      state.nativePreview = current;
      state.previewStatus = {ticket:current.ticket,unconfirmed:"stop",phase:"error",message:"未确认停止，请重试",output:res?.error};
      renderPreviewStatusBar();
      refreshPreview();
    }
  }

  // ==========================================================================
  // 13.5 伴生 .html/.zan 路径解析、非破坏性事件桩注入与双向跳转
  // ==========================================================================
  function defaultEventMethodName(node, eventType) {
    const rawId = sanitizeIdent(node && node.id ? node.id : (node && node.type ? node.type : "Control"), "Control");
    const pascal = rawId.charAt(0).toUpperCase() + rawId.slice(1);
    const suffix = eventType === "change" ? "Changed" : "Click";
    return "On" + pascal + suffix;
  }

  function deriveCompanionPaths(filePath, className) {
    const cleanCls = sanitizeIdent(className || "MainForm", "MainForm");
    const fp = String(filePath || "").trim();
    if (fp) {
      if (/\.html$/i.test(fp)) {
        return { htmlPath: fp, zanPath: fp.replace(/\.html$/i, ".zan") };
      }
      if (/\.zan$/i.test(fp)) {
        return { htmlPath: fp.replace(/\.zan$/i, ".html"), zanPath: fp };
      }
    }
    return { htmlPath: "src/" + cleanCls + ".html", zanPath: "src/" + cleanCls + ".zan" };
  }

  function getCompanionPaths(doc) {
    const cls = sanitizeIdent((doc && doc.window && doc.window.className) || "MainForm", "MainForm");
    const paths = state.source?.paths;
    if (!paths) return deriveCompanionPaths("", cls);
    const relative = global.ZanEditor?.relativePath;
    if (!relative || state.source.root !== workspaceRoot()) return paths;
    return {htmlPath:relative(paths.htmlPath), zanPath:relative(paths.zanPath)};
  }

  // collectEventHandlers 已在模块顶部统一定义为同时包含 { name, method, eventType, nodeId }

  function designClass(code, className) {
    const types = global.ZanRelations.parseDeclarations("", code).types.filter(t =>
      t.kind === "class" && (!className || t.name === className));
    return types.length === 1 && types[0].close ? types[0] : null;
  }

  function findHandlerLineInZan(code, methodName, className) {
    const type = designClass(code, className);
    const matches = type?.methods.filter(m => !m.ctor && m.name === methodName) || [];
    return matches.length === 1 ? matches[0].line : -1;
  }

  function injectEventStubsIntoZan(existingZan, className, handlers) {
    const src = String(existingZan || "");
    const list = Array.isArray(handlers) ? handlers : [];
    if (!list.length) return {code:src, added:[]};
    const type = designClass(src, className);
    if (!type) return {code:src, added:[], error:"无法唯一定位完整的 " + className + " 类，未生成事件方法"};
    const missing = [];
    for (const handler of list) {
      const matches = type.methods.filter(m => m.name === handler.name);
      if (matches.length > 1 || handler.name === className || type.fields.has(handler.name)) {
        return {code:src, added:[], error:"事件名 " + handler.name + " 存在歧义，请先核对代码"};
      }
      if (!matches.length) missing.push(handler);
    }
    if (!missing.length) return { code: src, added: [] };
    const insertAt = type.close.offset;
    const before = src.slice(0, insertAt);
    const after = src.slice(insertAt);
    const lineStart = before.lastIndexOf("\n") + 1;
    const closeIndent = before.slice(lineStart).match(/^[ \t]*$/)?.[0] || "";
    const memberIndent = closeIndent + "    ";
    const bodyIndent = memberIndent + "    ";
    const stubs = missing.map(h => {
      const tag = h.nodeId ? (h.nodeId + " @" + (h.eventType || "click")) : ("@" + (h.eventType || "click"));
      return memberIndent + "public void " + h.name + "()\n" +
        memberIndent + "{\n" +
        bodyIndent + "// TODO: handle " + tag + "\n" +
        memberIndent + "}";
    }).join("\n\n");
    const prefix = before.slice(0, before.length - closeIndent.length);
    const block = (prefix.endsWith("\n") ? "\n" : "\n\n") + stubs + "\n";
    const merged = prefix + (src.includes("\r\n") ? block.replaceAll("\n", "\r\n") : block) + closeIndent + after;
    return { code: merged, added: missing.map(h => h.name) };
  }

  function validDesignRead(result, path) {
    if (result?.ok !== true || (result.path !== undefined && result.path !== path) ||
        typeof result.content !== "string" || typeof result.digest !== "string" || !result.digest) return false;
    const {digest, rawDigest, bom} = result;
    if (rawDigest === undefined && bom === undefined) return true;
    const sha = /^[a-f0-9]{64}$/i;
    return typeof rawDigest === "string" && sha.test(digest) && sha.test(rawDigest) &&
      bom === (digest.toLowerCase() !== rawDigest.toLowerCase());
  }

  async function syncDesignFilesToWorkspace(extraHandler) {
    if (state.saving) return {ok:false, busy:true};
    const {source, doc} = state;
    const paths = getCompanionPaths(doc);
    const written = [];
    const validate = () => {
      if (!source.root || source.root !== workspaceRoot()) throw Error("工程已切换，请返回原工程或重新导入");
      if (source !== state.source || doc !== state.doc) throw Error("画布已切换，请核对当前设计");
      for (const path of [paths.htmlPath, paths.zanPath]) {
        if (global.ZanEditor.isFileUnsettled(path)) throw Error(path + " 有未保存编辑或磁盘冲突，请先处理");
      }
    };
    state.saving = true;
    writingDesign = {root:source.root, ...paths};
    notifyEdits();
    const buttons = ["dsBtnWrite","dsBtnOpenZan"].map(id => document.getElementById(id));
    buttons.forEach(btn => btn.disabled = true);
    state.previewStatus = {phase:"saving", message:"正在核对并保存设计文件…"};
    renderPreviewStatusBar();
    try {
      validate();
      const snapshot = JSON.stringify(doc);
      const gen = generateCode(doc);
      if (state.doc.htmlDraft != null) {
        throw Error("HTML 修改尚未同步，请先点击“同步回画布”");
      }
      const handlers = collectEventHandlers(doc.root);
      if (extraHandler && extraHandler.name && !handlers.some(h => h.name === extraHandler.name)) handlers.push(extraHandler);
      const read = async (path, expected, raw) => {
        const result = await invokeRpc("wb_read_file", {path, withDigest:true, expectedRoot:source.root});
        validate();
        if (result?.ok === false && result.missing === true) {
          if (expected === "missing" && (raw === undefined || raw === "missing")) return null;
          throw Error(path + " 已被删除，请核对后重新导入");
        }
        if (!validDesignRead(result, path)) {
          throw Error(path + " 读取失败，" + (result?.error || "无法确认文件版本"));
        }
        if (expected === "missing") throw Error(path + " 已存在，请先导入，或为新窗口更名");
        if (result.digest !== expected || (raw !== undefined && result.rawDigest !== raw))
          throw Error(path + " 已被外部修改，请核对后重新导入");
        return result;
      };
      const layout = await read(paths.htmlPath, source.htmlDigest, source.htmlRawDigest);
      const companion = await read(paths.zanPath, source.zanDigest, source.zanRawDigest);
      if (JSON.stringify(doc) !== snapshot) throw Error("核对期间画布有新编辑，请再次保存");
      // Upgrade a legacy canvas only after both originals match. Keep the pair pinned even on retry.
      if (layout?.rawDigest || companion?.rawDigest) {
        if ((layout && !layout.rawDigest) || (companion && !companion.rawDigest))
          throw Error("无法确认设计文件的原始版本，请重新导入");
        if (source.htmlRawDigest === undefined || source.zanRawDigest === undefined) {
          source.htmlRawDigest = layout?.rawDigest ?? "missing";
          source.zanRawDigest = companion?.rawDigest ?? "missing";
          saveDocToStorage();
        }
      }
      const html = layout?.content ?? null, zan = companion?.content ?? null;
      const merged = zan === null ? {code:gen.zan, added:[]} : injectEventStubsIntoZan(zan, gen.className, handlers);
      if (merged.error) throw Error(paths.zanPath + " " + merged.error);
      const changes = [];
      // A parsed layout may omit custom markup. Opening its code must not reserialize that markup.
      if (snapshot !== source.importedDoc && html !== gen.html)
        changes.push({path:paths.htmlPath, key:"htmlDigest", rawKey:"htmlRawDigest", content:gen.html});
      if (zan !== merged.code) changes.push({path:paths.zanPath, key:"zanDigest", rawKey:"zanRawDigest", content:merged.code});
      if (changes.length) {
        validate();
        const files = changes.map(({path,content,key,rawKey})=>({
          path, content, expectedDigest:source[key], ...(source[rawKey] !== undefined && {expectedRaw:source[rawKey]})
        }));
        const rows = await global.ZanEditor.commitFiles(source.root,files);
        for (const [i,{path,key,rawKey}] of changes.entries()) {
          written.push(path);
          source[key] = rows[i].digest;
          source[rawKey] = rows[i].rawDigest;
          if (key === "htmlDigest") delete source.importedDoc;
        }
        source.paths = paths;
      }
      uncertainDesigns.delete(source);
      cleanDesigns.set(source, snapshot);
      if (state.source === source) saveDocToStorage();
      validate();
      if (written.length) {
        try { await global.ZanEditor.checkExternalChanges(written); } catch (_) {}
        validate();
      }
      if (JSON.stringify(doc) !== snapshot) throw Error("保存期间画布有新编辑，请再次保存");
      return {ok:true, paths, written, className:gen.className, zanCode:merged.code, addedStubs:merged.added, createdZan:zan === null};
    } catch (error) {
      // Even an untouched template may have been written before losing its
      // receipt. Keep the submitted pair until verified or explicitly replaced.
      if (error.saveUncertain) uncertainDesigns.set(source, paths);
      if (written.length && source.root === workspaceRoot()) {
        try { await global.ZanEditor.checkExternalChanges(written); } catch (_) {}
      }
      return {ok:false, error:error.message, written, stale:source !== state.source};
    } finally {
      writingDesign = null;
      state.saving = false;
      notifyEdits();
      buttons.forEach(btn => btn.disabled = false);
    }
  }

  function showSaveFailure(sync) {
    if (sync.busy) return;
    const prefix = sync.written.length ? "已保存 " + sync.written.join("、") + "，" : "";
    if (sync.stale) return global.showToast?.(prefix + sync.error);
    state.previewStatus = {phase:"error", message:"同步未完成，画布已保留", output:prefix + sync.error};
    renderPreviewStatusBar();
  }

  async function jumpOrCreateEventHandler(node, eventType) {
    if (!node || state.saving) return;
    const propKey = eventType === "change" ? "onChange" : "onClick";
    if (!node.props) node.props = {};
    let methodName = String(node.props[propKey] || "").trim();
    if (methodName) methodName = sanitizeIdent(methodName, "");
    if (!methodName) {
      pushHistory();
      methodName = defaultEventMethodName(node, eventType);
      node.props[propKey] = methodName;
      saveDocToStorage();
      renderAll();
    }
    const sync = await syncDesignFilesToWorkspace({ name: methodName, eventType: eventType, nodeId: node.id || node.type });
    if (!sync.ok) return showSaveFailure(sync);
    const targetLine = findHandlerLineInZan(sync.zanCode, methodName, sync.className);
    if (targetLine < 1) return showSaveFailure({written:sync.written, error:"无法唯一定位事件方法 " + methodName});
    const msg = sync.addedStubs.length
      ? "已自动生成事件桩 " + methodName + "() 并跳转到 " + sync.paths.zanPath + ":" + targetLine
      : "已跳转到 " + sync.paths.zanPath + ":" + targetLine + " (" + methodName + ")";
    state.previewStatus = { phase: "saved", message: msg, output: "" };
    renderPreviewStatusBar();
    const btnEditor = document.getElementById("btnModeEditor");
    if (btnEditor) btnEditor.click();
    if (global.ZanEditor && typeof global.ZanEditor.openFile === "function") {
      await global.ZanEditor.openFile(sync.paths.zanPath, targetLine, 1);
    }
  }

  async function writeDesignToWorkspace() {
    const sync = await syncDesignFilesToWorkspace(null);
    if (sync.ok) {
      let msg = sync.written.includes(sync.paths.htmlPath) ? "已写入 " + sync.paths.htmlPath : "已保留 " + sync.paths.htmlPath;
      if (sync.createdZan) {
        msg += " 并新建 " + sync.paths.zanPath;
      } else if (sync.addedStubs.length > 0) {
        msg += "，并向 " + sync.paths.zanPath + " 增量补充 " + sync.addedStubs.length + " 个事件桩";
      } else {
        msg += "（已保留 " + sync.paths.zanPath + " 现有业务逻辑）";
      }
      state.previewStatus = { phase: "saved", message: msg, output: "" };
    } else {
      return showSaveFailure(sync);
    }
    renderPreviewStatusBar();
  }

  // ==========================================================================
  // 14. 主界面挂载 & 交互式窗口缩放手柄
  // ==========================================================================
  function editHtml(text) {
    if (state.codeTab !== "html") return;
    const pending = state.doc.htmlDraft != null;
    if (text === state.generatedHtml) delete state.doc.htmlDraft;
    else state.doc.htmlDraft = text;
    if (pending !== (state.doc.htmlDraft != null)) notifyEdits();
  }

  function mount() {
    const stage = document.getElementById("designerWorkbenchStage");
    if (!stage || state.mounted) return;
    state.mounted = true;
    state.doc = loadInitialDoc();

    stage.innerHTML = [
      '<div class="ds-shell">',
      '  <div class="ds-toolbar">',
      '    <div class="ds-tb-group">',
      '      <span class="ds-tb-brand">Zan.Gui 流式窗口设计器</span>',
      '      <select id="dsTplSelect" class="ds-tb-select" title="切换响应式流式模板">',
      '        <option value="">切换布局模板...</option>',
      '        <option value="dashboard">数据仪表盘 (Grid + Split)</option>',
      '        <option value="sidebar">侧边栏工作台 (Sidebar)</option>',
      '        <option value="login">居中登录框 (Flex Center)</option>',
      '        <option value="settings">分组设置页 (FormGroup)</option>',
      '        <option value="blank">空白流式画布 (Blank)</option>',
      '      </select>',
      '      <select id="dsViewportSelect" class="ds-tb-select" title="快速切换窗口视口尺寸测试流式响应">',
      '        <option value="">视口尺寸...</option>',
      '        <option value="1280x800">宽屏桌面 (1280×800)</option>',
      '        <option value="960x640">标准窗口 (960×640)</option>',
      '        <option value="720x520">紧凑面板 (720×520)</option>',
      '        <option value="480x420">小弹窗 (480×420)</option>',
      '      </select>',
      '      <select id="dsZoomSelect" class="ds-tb-select" title="画布缩放比例">',
      '        <option value="auto" selected>缩放: 自适应</option>',
      '        <option value="1">100%</option>',
      '        <option value="0.75">75%</option>',
      '        <option value="0.5">50%</option>',
      '        <option value="1.25">125%</option>',
      '      </select>',
      '      <button type="button" id="dsBtnUndo" class="ds-tb-btn" title="撤销 (Cmd+Z)">↶ 撤销</button>',
      '      <button type="button" id="dsBtnRedo" class="ds-tb-btn" title="重做 (Cmd+Shift+Z)">↷ 重做</button>',
      '      <button type="button" id="dsBtnGuides" class="ds-tb-btn active" title="显示/隐藏流式容器辅助框">⊞ 布局辅助线</button>',
      '    </div>',
      '    <div class="ds-tb-group">',
      '      <span id="dsPreviewPill" class="ds-preview-pill" role="status" style="display:none;"></span>',
      '      <span id="dsDiskWarning" class="ds-preview-pill phase-error" role="status" hidden></span>',
      '      <button type="button" id="dsBtnOpenZan" class="ds-tb-btn" title="打开伴生 .zan 逻辑代码">↗ 伴生 .zan</button>',
      '      <button type="button" id="dsBtnCode" class="ds-tb-btn">⟨/⟩ 查看代码</button>',
      '      <button type="button" id="dsBtnWrite" class="ds-tb-btn" title="同步写入 .html 并增量保留 .zan 业务代码 (Cmd+S)">💾 写入项目</button>',
      '      <button type="button" id="dsBtnStopPreview" class="ds-tb-btn ds-btn-danger" style="display:none;">■ 停止预览</button>',
      '      <button type="button" id="dsBtnRunPreview" class="ds-tb-btn ds-btn-primary">▶ 原生运行预览</button>',
      '    </div>',
      '  </div>',
      '  <div id="dsPreviewLogBox" class="ds-preview-log" style="display:none;">',
      '    <div class="ds-preview-log-hdr"><span>设计器消息</span><button type="button" id="dsBtnCloseLog">✕</button></div>',
      '    <pre id="dsPreviewLogPre"></pre>',
      '  </div>',
      '  <div class="ds-workspace">',
      '    <aside class="ds-left-pane">',
      '      <div class="ds-pane-tabs">',
      '        <button type="button" class="ds-pane-tab active" data-ltab="palette">控件库</button>',
      '        <button type="button" class="ds-pane-tab" data-ltab="outline">层级大纲</button>',
      '      </div>',
      '      <div id="dsPalettePane" class="ds-pane-body">',
      '        <input id="dsPalSearch" class="ds-pal-search" type="text" placeholder="搜索流式容器或 Zan.Gui 控件..." />',
      '        <div id="dsPaletteList" class="ds-pal-list"></div>',
      '      </div>',
      '      <div id="dsOutlinePane" class="ds-pane-body" style="display:none;">',
      '        <div class="ds-outline-head">',
      '          <input id="dsOutlineSearch" class="ds-pal-search" type="text" placeholder="过滤 ID / 类型 / 事件名..." />',
      '          <div id="dsOutlineCount" class="ds-outline-count"></div>',
      '        </div>',
      '        <div id="dsOutlineBox" class="ds-outline-tree"></div>',
      '      </div>',
      '    </aside>',
      '    <main class="ds-canvas-stage" id="dsCanvasStage">',
      '      <div class="ds-breadcrumb-bar" id="dsBreadcrumbBar"></div>',
      '      <div class="ds-win-frame" id="dsWinFrame">',
      '        <div class="ds-win-chrome">',
      '          <div class="ds-win-dots"><span class="d-r"></span><span class="d-y"></span><span class="d-g"></span></div>',
      '          <div class="ds-win-title" id="dsWinTitle">MainForm</div>',
      '          <div class="ds-win-dim" id="dsWinDim">960 × 640</div>',
      '        </div>',
      '        <div class="ds-win-body" id="dsWinBody"></div>',
      '        <div class="ds-win-resize-handle" id="dsWinResizeHandle" title="拖拽调整窗口尺寸，实时预览流式布局响应">◢</div>',
      '      </div>',
      '      <div class="ds-code-drawer" id="dsCodeDrawer" style="display:none;">',
      '        <div class="ds-code-hdr">',
      '          <div class="ds-code-tabs">',
      '            <button type="button" class="ds-code-tab active" data-ctab="html">.html (Zan.Gui.Markup)</button>',
      '            <button type="button" class="ds-code-tab" data-ctab="zan">.zan (Code-Behind)</button>',
      '          </div>',
      '          <div class="ds-tb-group">',
      '            <button type="button" id="dsBtnApplyCode" class="ds-tb-btn ds-btn-primary">↻ 同步回画布</button>',
      '            <button type="button" id="dsBtnCopyCode" class="ds-tb-btn">复制代码</button>',
      '          </div>',
      '        </div>',
      '        <textarea id="dsCodeArea" class="ds-code-pre" spellcheck="false"></textarea>',
      '      </div>',
      '    </main>',
      '    <aside class="ds-right-pane">',
      '      <div class="ds-right-hdr">流式布局 & 属性检查器</div>',
      '      <div id="dsInspectorBody" class="ds-inspector-body"></div>',
      '    </aside>',
      '  </div>',
      '</div>'
    ].join("\n");

    window.ZanLayout?.designer();
    // 绑定工具栏事件
    document.getElementById("dsTplSelect").addEventListener("change", (ev) => {
      const val = ev.target.value;
      if (!val) return;
      ev.target.value = "";
      global.ZanDesigner.loadTemplate(val);
    });
    document.getElementById("dsBtnUndo").addEventListener("click", undo);
    document.getElementById("dsBtnRedo").addEventListener("click", redo);
    document.getElementById("dsBtnGuides").addEventListener("click", (ev) => {
      state.showGuides = !state.showGuides;
      ev.currentTarget.classList.toggle("active", state.showGuides);
      renderCanvasAndCode();
    });
    document.getElementById("dsBtnCode").addEventListener("click", (ev) => {
      state.showCodeDrawer = !state.showCodeDrawer;
      ev.currentTarget.classList.toggle("active", state.showCodeDrawer);
      document.getElementById("dsCodeDrawer").style.display = state.showCodeDrawer ? "flex" : "none";
      renderCanvasAndCode();
    });
    document.getElementById("dsBtnOpenZan").addEventListener("click", async () => {
      const sync = await syncDesignFilesToWorkspace(null);
      if (!sync.ok) return showSaveFailure(sync);
      state.previewStatus = {phase:"idle"};
      renderPreviewStatusBar();
      const paths = sync.paths;
      const btnEditor = document.getElementById("btnModeEditor");
      if (btnEditor) btnEditor.click();
      if (global.ZanEditor && typeof global.ZanEditor.openFile === "function") {
        await global.ZanEditor.openFile(paths.zanPath, 1, 1);
      }
    });
    document.getElementById("dsBtnWrite").addEventListener("click", writeDesignToWorkspace);
    document.getElementById("dsBtnRunPreview").addEventListener("click", runNativePreview);
    document.getElementById("dsBtnStopPreview").addEventListener("click", stopNativePreview);
    document.getElementById("dsBtnCloseLog").addEventListener("click", () => {
      document.getElementById("dsPreviewLogBox").style.display = "none";
    });

    // 代码抽屉 Tab & 复制
    stage.querySelectorAll(".ds-code-tab").forEach(btn => {
      btn.addEventListener("click", () => {
        state.codeTab = btn.dataset.ctab;
        stage.querySelectorAll(".ds-code-tab").forEach(b => b.classList.toggle("active", b === btn));
        renderCanvasAndCode();
      });
    });
    document.getElementById("dsViewportSelect").addEventListener("change", (ev) => {
      const v = ev.target.value;
      if (!v) return;
      const parts = v.split("x");
      if (parts.length === 2) {
        pushHistory();
        state.doc.window.width = parseInt(parts[0], 10) || 960;
        state.doc.window.height = parseInt(parts[1], 10) || 640;
        saveDocToStorage();
        renderAll();
      }
      ev.target.value = "";
    });
    document.getElementById("dsZoomSelect").addEventListener("change", (ev) => {
      state.zoomMode = ev.target.value || "auto";
      renderCanvasAndCode();
    });
    window.addEventListener("resize", () => {
      if (state.mounted && state.zoomMode === "auto") renderCanvasAndCode();
    });
    document.getElementById("dsCodeArea").addEventListener("input", ev => editHtml(ev.target.value));
    window.addEventListener("pagehide", saveDocToStorage);
    document.getElementById("dsBtnApplyCode").addEventListener("click", () => {
      const area = document.getElementById("dsCodeArea");
      if (area && state.codeTab === "html") {
        const comp = getCompanionPaths(state.doc);
        const ok = importFromSource(area.value, comp.htmlPath, state.source);
        state.previewStatus = ok
          ? { phase: "saved", message: "已将 HTML 修改同步回流式画布", output: "" }
          : { phase: "error", message: "HTML 解析失败，请检查标签闭合", output: "" };
        renderPreviewStatusBar();
      }
    });
    document.getElementById("dsBtnCopyCode").addEventListener("click", () => {
      const area = document.getElementById("dsCodeArea");
      if (area && navigator.clipboard) {
        navigator.clipboard.writeText(area.value || "").catch(() => {});
      }
    });

    // 左侧 Tab 切换 (控件库 / 层级大纲)
    stage.querySelectorAll(".ds-pane-tab").forEach(tab => {
      tab.addEventListener("click", () => {
        const target = tab.dataset.ltab;
        stage.querySelectorAll(".ds-pane-tab").forEach(t => t.classList.toggle("active", t === tab));
        document.getElementById("dsPalettePane").style.display = target === "palette" ? "flex" : "none";
        document.getElementById("dsOutlinePane").style.display = target === "outline" ? "flex" : "none";
      });
    });

    // 控件库搜索
    document.getElementById("dsPalSearch").addEventListener("input", (ev) => {
      state.paletteFilter = ev.target.value || "";
      renderPalette(document.getElementById("dsPaletteList"));
    });

    // 层级大纲实时过滤
    const outlineSearch = document.getElementById("dsOutlineSearch");
    if (outlineSearch) {
      outlineSearch.addEventListener("input", (ev) => {
        state.outlineFilter = ev.target.value || "";
        renderOutline(document.getElementById("dsOutlineBox"));
      });
    }

    // 点击画布空白处选中根节点
    document.getElementById("dsCanvasStage").addEventListener("click", (ev) => {
      if (ev.target.id === "dsCanvasStage") {
        state.selectedId = "root";
        renderAll();
      }
    });

    // 窗口右下角拖拽缩放（实时验证流式布局自适应）
    const resizeHandle = document.getElementById("dsWinResizeHandle");
    if (resizeHandle) {
      resizeHandle.addEventListener("mousedown", (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        const startX = ev.clientX;
        const startY = ev.clientY;
        const startW = parseInt(state.doc.window.width, 10) || 960;
        const startH = parseInt(state.doc.window.height, 10) || 640;
        const onMove = (mv) => {
          state.doc.window.width = Math.max(380, Math.min(1600, Math.round(startW + (mv.clientX - startX))));
          state.doc.window.height = Math.max(280, Math.min(1100, Math.round(startH + (mv.clientY - startY))));
          renderCanvasAndCode();
        };
        const onUp = () => {
          document.removeEventListener("mousemove", onMove);
          document.removeEventListener("mouseup", onUp);
          saveDocToStorage();
          if (state.selectedId === "root") renderInspector(document.getElementById("dsInspectorBody"));
        };
        document.addEventListener("mousemove", onMove);
        document.addEventListener("mouseup", onUp);
      });
    }

    // 键盘快捷键 (仅当设计器可见时生效)
    document.addEventListener("keydown", (ev) => {
      const stg = document.getElementById("designerWorkbenchStage");
      if (!stg || stg.style.display === "none") return;
      const mod = ev.metaKey || ev.ctrlKey;
      const keyLower = (ev.key || "").toLowerCase();
      if (mod && keyLower === "s") {
        ev.preventDefault();
        writeDesignToWorkspace();
        return;
      }
      const tag = (document.activeElement && document.activeElement.tagName || "").toUpperCase();
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      if (mod && keyLower === "z") {
        ev.preventDefault();
        if (ev.shiftKey) redo(); else undo();
      } else if (mod && keyLower === "d") {
        if (state.selectedId && state.selectedId !== "root") {
          ev.preventDefault();
          duplicateNode(state.selectedId);
        }
      } else if (ev.key === "Escape") {
        if (state.selectedId && state.selectedId !== "root") {
          const info = findNodeAndParent(state.doc.root, state.selectedId);
          state.selectedId = (info && info.parent) ? info.parent.id : "root";
          renderAll();
        }
      } else if (ev.altKey && (ev.key === "ArrowUp" || ev.key === "ArrowDown")) {
        if (state.selectedId && state.selectedId !== "root") {
          ev.preventDefault();
          moveSibling(state.selectedId, ev.key === "ArrowUp" ? -1 : 1);
        }
      } else if (ev.key === "Delete" || ev.key === "Backspace") {
        if (state.selectedId && state.selectedId !== "root") {
          ev.preventDefault();
          deleteNode(state.selectedId);
        }
      }
    });

    // 订阅后端推送的原生预览状态事件
    if (global.zan && typeof global.zan.on === "function") {
      global.zan.on("designer_preview_status", updatePreview);
    }

    renderPalette(document.getElementById("dsPaletteList"));
    renderAll();
    refreshPreview();
  }

  // ==========================================================================
  // 15. 从现有 .html / .zan 源码导入到流式树
  // ==========================================================================
  function importFromSource(code, filePath, source) {
    if (!state.mounted) mount();
    const raw = String(code || "");
    if (!raw.trim()) return false;
    const baseName = filePath ? String(filePath).split(/[\\/]/).pop().replace(/\.(html?|zan)$/i, "") : "ImportedForm";
    if (!/<body|<div|<card|<button|<label|<input|<table|<chart/i.test(raw)) {
      return false;
    }
    try {
      const parser = new DOMParser();
      const dom = parser.parseFromString(raw, "text/html");
      const body = dom.body;
      if (!body) return false;
      const title = body.getAttribute("data-win-title") || baseName;
      const w = parseInt(body.getAttribute("data-win-w"), 10) || 960;
      const h = parseInt(body.getAttribute("data-win-h"), 10) || 640;

      // 解析 <style> 中的类规则，便于准确还原外部 HTML 的 Flex / Grid / 按钮变体等样式
      const classCssMap = {};
      const styleBlocks = raw.match(/<style[^>]*>([\s\S]*?)<\/style>/gi) || [];
      styleBlocks.forEach(blk => {
        const inner = blk.replace(/<\/?style[^>]*>/gi, "");
        const ruleRe = /([^{}]+)\{([^{}]+)\}/g;
        let rm;
        while ((rm = ruleRe.exec(inner)) !== null) {
          const selectors = rm[1].split(",");
          const decls = rm[2].trim();
          selectors.forEach(sel => {
            const cm = sel.trim().match(/\.([A-Za-z0-9_-]+)$/);
            if (cm) {
              classCssMap[cm[1]] = (classCssMap[cm[1]] ? classCssMap[cm[1]] + "; " : "") + decls;
            }
          });
        }
      });

      function mergedStyleFor(el) {
        const clsList = String(el.getAttribute("class") || "").split(/\s+/).filter(Boolean);
        let merged = "";
        clsList.forEach(c => {
          if (classCssMap[c]) merged += classCssMap[c] + "; ";
        });
        const inline = el.getAttribute("style") || "";
        if (inline) merged += inline;
        return merged;
      }

      function cssNum(st, prop) {
        const m = st.match(new RegExp(prop + "\\s*:\\s*([0-9]+(?:\\.[0-9]+)?)", "i"));
        return m ? Number(m[1]) : undefined;
      }
      function cssVal(st, prop) {
        const m = st.match(new RegExp(prop + "\\s*:\\s*([^;]+)", "i"));
        return m ? m[1].trim() : undefined;
      }

      function domToNode(el) {
        const tag = (el.tagName || "").toLowerCase();
        const id = el.getAttribute("id") || undefined;
        const cls = String(el.getAttribute("class") || "");
        const st = mergedStyleFor(el);
        const isRow = /flex-direction\s*:\s*row/i.test(st);
        const isGrid = /display\s*:\s*grid/i.test(st);
        const gridColsMatch = st.match(/grid-template-columns\s*:\s*repeat\(\s*(\d+)/i);
        const gridCols = gridColsMatch ? parseInt(gridColsMatch[1], 10) : undefined;
        const gap = cssNum(st, "gap");
        const padding = cssNum(st, "padding");
        const flexGrow = cssNum(st, "flex-grow");
        const alignItems = cssVal(st, "align-items");
        const justifyContent = cssVal(st, "justify-content");
        const fontSize = cssNum(st, "font-size");
        const fontWeight = cssVal(st, "font-weight");
        const click = el.getAttribute("@click") || el.getAttribute("data-on-click") || "";
        const change = el.getAttribute("@change") || el.getAttribute("data-on-change") || "";

        const layoutProps = { id: id };
        if (gap !== undefined) layoutProps.gap = gap;
        if (padding !== undefined) layoutProps.padding = padding;
        if (flexGrow !== undefined && flexGrow > 0) layoutProps.flexGrow = flexGrow;
        if (alignItems) layoutProps.alignItems = alignItems;
        if (justifyContent) layoutProps.justifyContent = justifyContent;

        if (tag === "card") {
          const kids = Array.from(el.children).map(domToNode).filter(Boolean);
          layoutProps.title = el.getAttribute("title") || "";
          return createNode("Card", layoutProps, kids);
        }
        if (tag === "tabs") {
          const tabTitles = Array.from(el.children).map(c => c.getAttribute("title") || "Tab").join("|");
          return createNode("Tabs", { id: id, options: tabTitles || "标签一|标签二" }, []);
        }
        if (tag === "div" || tag === "section" || tag === "main" || tag === "header") {
          const kids = Array.from(el.children).map(domToNode).filter(Boolean);
          if (!kids.length && !el.textContent.trim()) return createNode("Spacer", { id: id });
          if (isGrid) {
            layoutProps.gridColumns = gridCols || Math.max(2, Math.min(4, kids.length || 3));
            return createNode("Grid", layoutProps, kids);
          }
          const ctype = isRow ? "Row" : "Column";
          layoutProps.direction = isRow ? "row" : "column";
          return createNode(ctype, layoutProps, kids);
        }
        if (tag === "button") {
          const variant = /danger/i.test(cls) ? "danger" : /secondary/i.test(cls) ? "secondary" : /ghost/i.test(cls) ? "ghost" : "primary";
          return createNode("Button", { id: id, text: el.textContent.trim() || "按钮", variant: variant, onClick: click });
        }
        if (tag === "label" || tag === "span" || tag === "p") {
          const isHeading = (fontSize && fontSize >= 16) || /title|heading/i.test(cls);
          const lblProps = { id: id, text: el.textContent.trim() || "文本" };
          if (fontSize) lblProps.fontSize = fontSize;
          if (fontWeight) lblProps.fontWeight = fontWeight;
          return createNode(isHeading ? "Heading" : "Label", lblProps);
        }
        if (tag === "h1" || tag === "h2" || tag === "h3") return createNode("Heading", { id: id, text: el.textContent.trim() || "标题" });
        if (tag === "input") {
          const tp = (el.getAttribute("type") || "text").toLowerCase();
          const inProps = { id: id, placeholder: el.getAttribute("placeholder") || "", value: el.getAttribute("value") || "", onChange: change };
          if (flexGrow !== undefined && flexGrow > 0) inProps.flexGrow = flexGrow;
          if (tp === "password") return createNode("PasswordInput", inProps);
          if (tp === "checkbox") return createNode("Checkbox", { id: id, text: el.getAttribute("data-label") || "复选框", checked: el.hasAttribute("checked") });
          if (tp === "range") return createNode("Slider", { id: id, value: el.getAttribute("value") || "50" });
          if (tp === "number") return createNode("InputNumber", { id: id, value: el.getAttribute("value") || "0" });
          return createNode("Input", inProps);
        }
        if (tag === "textarea") return createNode("TextArea", { id: id, value: el.textContent || "", placeholder: el.getAttribute("placeholder") || "" });
        if (tag === "select") {
          const opts = Array.from(el.querySelectorAll("option")).map(o => o.textContent.trim()).join("|");
          return createNode("SelectBox", { id: id, options: opts || "选项一|选项二", onChange: change });
        }
        if (tag === "switch") return createNode("Switch", { id: id, text: el.getAttribute("data-label") || "开关", checked: el.getAttribute("checked") !== "false", onChange: change });
        if (tag === "progress") return createNode("Progress", { id: id, value: el.getAttribute("value") || "50", max: el.getAttribute("max") || 100 });
        if (tag === "table") return createNode("DataGrid", { id: id });
        if (tag === "chart") return createNode("ChartHost", { id: id, chartType: el.getAttribute("type") || "line", title: el.getAttribute("title") || "图表" });
        if (tag === "qrcode") return createNode("QrCode", { id: id, value: el.getAttribute("value") || "Zan.Gui" });
        if (tag === "img") return createNode("Image", { id: id, src: el.getAttribute("src") || "", alt: el.getAttribute("alt") || "图片" });
        if (tag === "datepicker") return createNode("DatePicker", { id: id, value: el.getAttribute("value") || "2026-12-12" });
        return null;
      }

      const rootChildren = Array.from(body.children).map(domToNode).filter(Boolean);
      const rootSt = mergedStyleFor(body);
      const rootGap = cssNum(rootSt, "gap");
      const rootPad = cssNum(rootSt, "padding");
      pushHistory();
      const clsName = sanitizeIdent(source?.className || baseName, "MainForm");
      const fromDisk = source?.paths && source !== state.source;
      state.source = source || newSource();
      state.previewStatus = {phase:"idle"};
      state.doc = {
        window: { className: clsName, title: title, width: w, height: h, theme: "dark" },
        root: createNode("Column", { id: "root", direction: "column", gap: rootGap != null ? rootGap : 12, padding: rootPad != null ? rootPad : 16, alignItems: "stretch" }, rootChildren)
      };
      const ids = new Set();
      ensureUniqueIds(state.doc.root, ids);
      state.doc.root.id = "root";
      if (fromDisk) state.source.importedDoc = JSON.stringify(state.doc);
      state.selectedId = "root";
      saveDocToStorage();
      renderAll();
      return true;
    } catch (_) {
      return false;
    }
  }

  function findNodeByEventOrId(root, targetName) {
    const target = String(targetName || "").trim();
    if (!root || !target) return null;
    const lower = target.toLowerCase();
    let byEventExact = null;
    let byEventCi = null;
    let byIdExact = null;
    let byIdCi = null;
    function walk(n) {
      if (!n) return;
      const p = n.props || {};
      const oc = String(p.onClick || "").trim();
      const ch = String(p.onChange || "").trim();
      if (!byEventExact && (oc === target || ch === target)) byEventExact = n;
      if (!byEventCi && (oc.toLowerCase() === lower || ch.toLowerCase() === lower)) byEventCi = n;
      if (!byIdExact && n.id === target) byIdExact = n;
      if (!byIdCi && n.id && n.id.toLowerCase() === lower) byIdCi = n;
      if (Array.isArray(n.children)) n.children.forEach(walk);
    }
    walk(root);
    return byEventExact || byIdExact || byEventCi || byIdCi || null;
  }

  function focusNodeByEventOrId(targetName) {
    if (!state.mounted) mount();
    if (!state.doc || !state.doc.root) return { ok: false };
    const match = findNodeByEventOrId(state.doc.root, targetName);
    if (!match) return { ok: false };
    state.selectedId = match.id;
    renderAll();
    const winBody = document.getElementById("dsWinBody");
    if (winBody) {
      const nodes = winBody.querySelectorAll("[data-node-id]");
      for (let i = 0; i < nodes.length; i++) {
        if (nodes[i].dataset.nodeId === match.id) {
          const domNode = nodes[i];
          if (typeof domNode.scrollIntoView === "function") {
            domNode.scrollIntoView({ behavior: "smooth", block: "center", inline: "center" });
          }
          domNode.classList.remove("ds-node-flash");
          void domNode.offsetWidth;
          domNode.classList.add("ds-node-flash");
          setTimeout(() => domNode.classList.remove("ds-node-flash"), 1400);
          break;
        }
      }
    }
    state.previewStatus = { phase: "saved", message: "已定位控件 #" + match.id + " (" + match.type + ")", output: "" };
    renderPreviewStatusBar();
    return { ok: true, id: match.id, type: match.type };
  }

  // 暴露全局接口供 app.js / editor.js 调用
  global.ZanDesigner = {
    onWorkspaceChanged() {
      if (!state.doc || state.source?.root === workspaceRoot()) return;
      previewGeneration++;
      clearTimeout(previewTimer);
      state.nativePreview = null;
      saveDocToStorage();
      state.history = [];
      state.future = [];
      state.selectedId = "root";
      state.previewStatus = {phase:"idle"};
      state.doc = loadInitialDoc();
      if (!state.mounted) return notifyEdits();
      renderAll();
      refreshPreview();
    },
    onShow: function () {
      if (!state.mounted) mount();
      else renderAll();
    },
    importFromSource: importFromSource,
    getPendingPaths,
    checkPendingDisk,
    isSaving: () => state.saving,
    focusNodeByEventOrId: focusNodeByEventOrId,
    getGeneratedCode: function () {
      if (!state.doc) {
        state.doc = loadInitialDoc();
        notifyEdits();
      }
      return generateCode(state.doc);
    },
    loadTemplate: function (name) {
      if (!state.mounted) mount();
      pushHistory();
      state.doc = buildTemplate(name);
      state.selectedId = "root";
      state.source = newSource();
      cleanDesigns.set(state.source, JSON.stringify(state.doc));
      state.previewStatus = {phase:"idle"};
      saveDocToStorage();
      renderAll();
    },
    _testHelpers: {
      defaultEventMethodName: defaultEventMethodName,
      deriveCompanionPaths: deriveCompanionPaths,
      findHandlerLineInZan: findHandlerLineInZan,
      findClassClosingBraceOffset: (code, name) => designClass(code, name)?.close.offset ?? -1,
      injectEventStubsIntoZan: injectEventStubsIntoZan,
      findNodeByEventOrId: findNodeByEventOrId,
      computeCanvasScale: computeCanvasScale,
      applyLayoutPreset: applyLayoutPreset,
      filterOutlineTree: filterOutlineTree
    }
  };
})(window);
