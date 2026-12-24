/**
 * ZanAppProjects — Genesis guide, project mounting, new project wizard & project file tree.
 * Extracted from web/app.js (T-24 Phase 3).
 */
(function (global) {
  "use strict";

  function init(ctx) {
    let openFilesView = null, openFilesQuery = '', treeQuery = '', treeScrollTop = 0;
    const {
      btnCancelAddProj,
      btnCancelNewTask,
      btnCloseAddProjModal,
      btnCloseNewTaskModal,
      btnOpenNewTaskModal,
      btnRefreshFiles,
      btnSubmitAddProj,
      btnSubmitNewTask,
      btnToggleLeftSidebar,
      callNative,
      cancelDocumentRead,
      closeProjectDrawer,
      editorWorkbenchStage,
      escapeHtml,
      fetchDiff,
      fetchState,
      fetchTopology,
      fileTreeSearch,
      hideMentionPopup,
      modalAddProj,
      modalNewTask,
      newProjName,
      newProjPath,
      newTaskDeps,
      newTaskPri,
      newTaskProbe,
      openCodePreview,
      projectDrawerTrigger,
      projectFilesList,
      sidebarLeft,
      switchSidebarTab,
      tabNavFiles,
      taskMessageInput,
      viewFiles,
      viewTopology
    } = ctx;

  // --- 需求澄清与项目立项向导 (Requirement Genesis Guide) ---
  const btnAiPlanSteps = document.getElementById("btnAiPlanSteps");
  const wizardStepsPreview = document.getElementById("wizardStepsPreview");
  const wizardPlanMetaTag = document.getElementById("wizardPlanMetaTag");
  const wizardCritiqueBox = document.getElementById("wizardCritiqueBox");
  const wizardCritiqueDomainBadge = document.getElementById("wizardCritiqueDomainBadge");
  const wizardRisksList = document.getElementById("wizardRisksList");
  const wizardAdvisoryList = document.getElementById("wizardAdvisoryList");
  const wizardDataContract = document.getElementById("wizardDataContract");
  const reqGoal = document.getElementById("reqGoal");
  const reqFeatures = document.getElementById("reqFeatures");
  const reqAcceptance = document.getElementById("reqAcceptance");
  const taskWriteFiles = document.getElementById("taskWriteFiles");
  const taskCombined = document.getElementById("taskCombined");

  const domainTemplates = {
    gui: {
      goal: "开发一个带有本地播放列表、音频波形动画与暗色界面的桌面音乐播放器",
      features: "1. 原生 Zan.Gui 视窗容器，组件响应式弹性排版\n2. 播放列表拖拽添加音频，支持上一曲/下一曲/播放暂停\n3. 内存波形渲染或频谱跳动动画\n4. 快捷键（空格暂停，左右键快进）",
      acceptance: "具备 UiDriver 无头仿真脚本，自动化验证窗口创建、点击播放与布局无溢出",
      pri: "1"
    },
    server: {
      goal: "开发高性能 JWT 鉴权拦截器与领域数据存取微服务 API",
      features: "1. 规范三层架构：参数路由 -> 控制器 -> 领域数据访问\n2. 密码 Argon2/SHA256 哈希加盐，Token 自动刷新\n3. 关键接口参数严格校验，全局统一异常拦截与预写账本",
      acceptance: "编写 HTTP 自动化冒烟验证探针，模拟 POST /auth/login 返回 200 与有效 Token",
      pri: "0"
    },
    game: {
      goal: "开发一个 60FPS 像素跳跃与轨迹碰撞的微内核游戏原型",
      features: "1. 60FPS 恒定帧循环，无 GC 抖动的纯值对象热路径\n2. 重力加速度与跳跃抛物线轨迹仿真\n3. 碰撞体判定、金币拾取与实时得分计分板",
      acceptance: "离线轨迹模拟探针（simulate_trajectory）验证滞空时间与零堆内存泄漏",
      pri: "1"
    },
    cli: {
      goal: "开发跨平台静态代码 AST 检查与安全审计命令行工具",
      features: "1. 命令行参数解析（--check, --fix, --json）\n2. 递归扫描指定目录源码并输出高亮诊断清单\n3. ExitCode 规范（无错误返回 0，发现代码隐患返回 1）",
      acceptance: "自动化回归测试用例验证 CLI 输出内容与退出码",
      pri: "1"
    }
  };

  // 领域预设芯片点击事件
  const domainChips = document.querySelectorAll(".domain-chip");
  domainChips.forEach(chip => {
    chip.addEventListener("click", () => {
      domainChips.forEach(c => c.classList.remove("active"));
      chip.classList.add("active");
      const dom = chip.dataset.domain || "gui";
      const tmpl = domainTemplates[dom];
      if (tmpl && reqGoal && reqFeatures && reqAcceptance) {
        reqGoal.value = tmpl.goal;
        reqFeatures.value = tmpl.features;
        reqAcceptance.value = tmpl.acceptance;
        newTaskProbe.value = "";
        newTaskPri.value = tmpl.pri;
        planWizardSteps();
      }
    });
  });

  function renderWizardSteps(steps) {
    if (!wizardStepsPreview) return;
    let html = "";
    steps.forEach((s, idx) => {
      const badgeClass = "badge-" + (s.actionType || "explore");
      html += `
        <div class="wizard-step-row">
          <span class="wizard-step-badge ${badgeClass}">${(s.actionType || "STEP").toUpperCase()}</span>
          <span class="wizard-step-title">${idx + 1}. ${escapeHtml(s.title)}</span>
          ${s.targetFile ? `<span class="wizard-step-target">${escapeHtml(s.targetFile)}</span>` : ''}
        </div>
      `;
    });
    wizardStepsPreview.innerHTML = html;
  }

  async function planWizardSteps() {
    const goalText = reqGoal.value.trim();
    if (!goalText) { reqGoal.focus(); return; }
    const featText = (reqFeatures && reqFeatures.value.trim()) ? reqFeatures.value.trim() : "";
    const accText = (reqAcceptance && reqAcceptance.value.trim()) ? reqAcceptance.value.trim() : "";

    if (btnAiPlanSteps) {
      btnAiPlanSteps.innerHTML = "<span>生成预览中…</span>";
      btnAiPlanSteps.disabled = true;
    }
    if (wizardPlanMetaTag) wizardPlanMetaTag.textContent = "正在生成预览…";

    try {
      const combinedPayload = goalText + "§" + featText + "§" + accText;
      const resRaw = await callNative("dispatchAction", "plan_task_steps:" + combinedPayload);
      const resObj = typeof resRaw === "string" ? JSON.parse(resRaw) : resRaw;

      // 渲染首席架构师评注卡片
      if (resObj && resObj.risks && resObj.risks.length > 0 && wizardCritiqueBox) {
        wizardCritiqueBox.style.display = "block";
        if (wizardCritiqueDomainBadge) {
          wizardCritiqueDomainBadge.textContent = resObj.domainName || (resObj.domain ? resObj.domain.toUpperCase() : "系统规范");
        }
        if (wizardRisksList) {
          wizardRisksList.innerHTML = resObj.risks.map(r => `<li>${escapeHtml(r)}</li>`).join("");
        }
        if (wizardAdvisoryList && resObj.advisory) {
          wizardAdvisoryList.innerHTML = resObj.advisory.map(a => `<li>${escapeHtml(a)}</li>`).join("");
        }
        if (wizardDataContract && resObj.dataContract) {
          wizardDataContract.textContent = resObj.dataContract;
        }
      }

      const steps = (resObj && resObj.steps && resObj.steps.length > 0) ? resObj.steps : [
        { stepId: 1, title: "契约分析: 定位 " + (goalText.length > 18 ? goalText.substring(0, 18) + '...' : goalText) + " 接口与数据流", actionType: "explore", targetFile: "src/App.zan" },
        { stepId: 2, title: "测试套件: 编写自动化回归测试用例", actionType: "verify", targetFile: "tests/verify.zan" },
        { stepId: 3, title: "业务实施: 代码沙箱隔离实施与逻辑编写", actionType: "patch", targetFile: "src/modules/task.zan" },
        { stepId: 4, title: "验证交付: 自动化测试全绿并落盘持久化", actionType: "commit", targetFile: "" }
      ];

      renderWizardSteps(steps);
      if (wizardPlanMetaTag) wizardPlanMetaTag.textContent = "建议步骤已生成";
    } finally {
      if (btnAiPlanSteps) {
        btnAiPlanSteps.innerHTML = "<span>预览计划</span>";
        btnAiPlanSteps.disabled = false;
      }
    }
  }

  if (btnAiPlanSteps) {
    btnAiPlanSteps.addEventListener("click", planWizardSteps);
  }

  let changeDraft=null;
  function showTaskWizard() {
    modalNewTask.style.display = "flex";
    reqGoal.focus();
  }
  btnOpenNewTaskModal.addEventListener("click",showTaskWizard);
  function closeTaskWizard() {
    modalNewTask.style.display = "none";
    if (!changeDraft) return;
    for (const [field,value] of changeDraft.previous) field.value=value;
    wizardStepsPreview?.replaceChildren();
    if (wizardCritiqueBox) wizardCritiqueBox.style.display='none';
    if (wizardPlanMetaTag) wizardPlanMetaTag.textContent='';
    taskCombined.checked=changeDraft.combined;
    domainChips.forEach((chip,i)=>chip.classList.toggle('active',changeDraft.chips[i]));
    changeDraft=null;
  }
  window.openChangeTask = ({root,goal,features,writeFiles,acceptance='',combined=false})=>{
    if (changeDraft || btnSubmitNewTask.disabled || !root || root!==window.ZanEditor.workspaceRoot()) return;
    const fields=[reqGoal,reqFeatures,reqAcceptance,taskWriteFiles,newTaskProbe,newTaskDeps,newTaskPri];
    changeDraft={root,previous:fields.map(field=>[field,field.value]),combined:taskCombined.checked,
      chips:Array.from(domainChips,chip=>chip.classList.contains('active'))};
    domainChips.forEach(chip=>chip.classList.remove('active'));
    reqGoal.value=goal; reqFeatures.value=features; taskWriteFiles.value=writeFiles;
    reqAcceptance.value=acceptance; newTaskProbe.value=newTaskDeps.value=''; newTaskPri.value='1'; taskCombined.checked=combined;
    wizardStepsPreview?.replaceChildren();
    if (wizardCritiqueBox) wizardCritiqueBox.style.display='none';
    if (wizardPlanMetaTag) wizardPlanMetaTag.textContent='';
    showTaskWizard();
    return true;
  };
  btnCloseNewTaskModal.addEventListener("click", closeTaskWizard);
  btnCancelNewTask.addEventListener("click", closeTaskWizard);

  btnSubmitNewTask.addEventListener("click", async () => {
    if (window.ZanEditor?.isFileUnsettled('TASKS.md')) return showToast('请先保存或处理 TASKS.md 的外部修改','warning');
    const title = reqGoal.value.trim();
    if (!title) {
      reqGoal.focus();
      window.showToast?.("请填写任务目标", "warning");
      return;
    }
    const task = {
      priority: Number(newTaskPri.value || 1), title, features: reqFeatures.value.trim(),
      acceptance: reqAcceptance.value.trim(), combined: taskCombined.checked,
      writeFiles: taskWriteFiles.value.trim().replaceAll("，", ","),
      probe: newTaskProbe.value.trim(), dependencies: newTaskDeps.value.trim()
    };
    if (changeDraft) {
      if (changeDraft.root!==window.ZanEditor.workspaceRoot()) return window.showToast?.('已切换工程，请重新选择改动范围','warning');
      if (!task.writeFiles) return window.showToast?.('请保留至少一个必改文件','warning');
      task.expectedRoot=changeDraft.root;
      if (task.writeFiles.split(',').some(path=>window.ZanEditor.isFileUnsettled(path.trim()))) return window.showToast?.('请先保存必改文件并处理磁盘冲突','warning');
    }
    if (task.dependencies) {
      const deps = task.dependencies.split(/[,，]/).map(d=>d.trim().replace(/^T-/i, ""));
      const invalid = deps.findIndex(id=>!/^\d+$/.test(id) || !ctx.getCachedTasks().some(t=>t.numericId === Number(id)));
      if (invalid >= 0) {
        newTaskDeps.focus();
        window.showToast?.("请填写已有任务编号，多个编号用逗号分隔", "warning");
        return;
      }
      task.dependencies = [...new Set(deps.map(Number))].join(",");
    }
    btnSubmitNewTask.disabled = btnCancelNewTask.disabled = btnCloseNewTaskModal.disabled = true;
    try {
      const raw = await callNative("dispatchAction", "create_task:" + JSON.stringify(task));
      const result = typeof raw === "string" ? JSON.parse(raw) : raw;
      if (!result?.ok) throw new Error(result?.error || "任务未创建，请检查工作台连接");
      if (result.synced===false) {
        closeTaskWizard();
        window.showToast?.(result.warning,'warning');
        fetchState();
        return;
      }
      newTaskProbe.value = "";
      taskCombined.checked = false;
      taskWriteFiles.value = "";
      reqGoal.value = reqFeatures.value = reqAcceptance.value = newTaskDeps.value = "";
      newTaskPri.value = "1";
      domainChips.forEach(chip=>chip.classList.remove("active"));
      if (wizardCritiqueBox) wizardCritiqueBox.style.display = "none";
      if (wizardStepsPreview) wizardStepsPreview.replaceChildren();
      if (wizardPlanMetaTag) wizardPlanMetaTag.textContent = "";
      closeTaskWizard();
      window.showToast?.(`已创建任务 #${result.taskId}`, "success");
      fetchState();
    } catch (error) {
      window.showToast?.(error.message, "error");
    } finally {
      btnSubmitNewTask.disabled = btnCancelNewTask.disabled = btnCloseNewTaskModal.disabled = false;
    }
  });

  const renderTracking=window.ZanTaskTracking.create(callNative,fetchState);
  window.addEventListener('zan-tasks-saved',()=>fetchState('poll'));
  let deliveryCheck;
  const deliveryPaths=new Set();
  window.addEventListener('zan-delivery-saved',event=>{
    deliveryPaths.add(event.detail||'');
    const root=window.ZanEditor?.workspaceRoot();
    clearTimeout(deliveryCheck);
    deliveryCheck=setTimeout(()=>{
      const paths=deliveryPaths.has('')?'':[...deliveryPaths].join('\n');
      deliveryPaths.clear();
      if(root&&root===window.ZanEditor?.workspaceRoot())callNative('dispatchAction','check_task_evidence:'+JSON.stringify({root,paths}));
    },250);
  });

  const planDialog=document.getElementById('taskPlanDialog');
  const planGoal=document.getElementById('taskPlanGoal'), planRows=document.getElementById('taskPlanRows');
  const planClarify=document.getElementById('taskPlanClarify'), planClarifyBox=document.getElementById('taskPlanClarifyBox');
  const planClarifySummary=document.getElementById('taskPlanClarifySummary'), planQuestions=document.getElementById('taskPlanQuestions');
  const planAnswers=document.getElementById('taskPlanAnswers'), planClarifyDetails=document.getElementById('taskPlanClarifyDetails');
  const planSaveSpec=document.getElementById('taskPlanSaveSpec');
  const planGenerate=document.getElementById('taskPlanGenerate'), planApply=document.getElementById('taskPlanApply');
  const planClose=document.getElementById('taskPlanClose'), planNotice=document.getElementById('taskPlanNotice');
  let planning=null;
  function resetPlanPreview() {
    planning.token='';
    planRows.replaceChildren();
    planApply.hidden=true;
    planGenerate.textContent='生成预览';
    planNotice.textContent='建议先点击「需求澄清反问」对齐细节与验收标准，再生成任务预览。确认应用前，任务清单保持不变。';
  }
  function resetPlanClarify() {
    if (planning) planning.refinedRequirement='';
    if (planClarifyBox) planClarifyBox.hidden=true;
    if (planClarifySummary) planClarifySummary.textContent='';
    if (planQuestions) planQuestions.replaceChildren();
    if (planAnswers) planAnswers.value='';
    if (planClarifyDetails) planClarifyDetails.textContent='';
    if (planSaveSpec) planSaveSpec.hidden=true;
  }
  function openTaskPlan(goal='',draft=null) {
    if (!ctx.getCachedDashboardData() || planDialog.open) return;
    if (window.ZanEditor?.isFileUnsettled('TASKS.md')) return showToast('请先保存或处理 TASKS.md 的外部修改','warning');
    planning={project:ctx.getActiveProjectId(),root:ctx.getCachedDashboardData().activeProjectRoot,session:ctx.getCurrentActiveSessionId(),draft,refinedRequirement:''};
    planGoal.value=goal;
    planGenerate.disabled=planClose.disabled=planGoal.disabled=planApply.disabled=false;
    if (planClarify) planClarify.disabled=false;
    resetPlanClarify();
    resetPlanPreview();
    planDialog.showModal();
    if (goal) planGenerate.click();
  }
  document.getElementById('btnAiPlanDag').onclick=()=>openTaskPlan();
  planClose.onclick=()=>planDialog.close();
  planDialog.oncancel=e=>{if(planClose.disabled)e.preventDefault()};
  planDialog.onclose=()=>{planning=null;planGoal.value='';planRows.replaceChildren();resetPlanClarify();};
  planGoal.oninput=()=>{resetPlanPreview();};
  async function requestClarify() {
    const scope=planning, requirement=planGoal.value.trim();
    if (!scope || !planDialog.open || planGenerate.disabled || (planClarify && planClarify.disabled)) return;
    if (!requirement) {planGoal.focus();return;}
    const current=()=>scope.project===ctx.getActiveProjectId() && scope.root===ctx.getCachedDashboardData()?.activeProjectRoot && scope.session===ctx.getCurrentActiveSessionId();
    if (!current()) {planNotice.textContent='工程或会话已切换，请关闭后重新规划。';return;}
    const answers=planAnswers ? planAnswers.value.trim() : '';
    planGenerate.disabled=planApply.disabled=planGoal.disabled=true;
    if (planClarify) planClarify.disabled=true;
    planNotice.textContent='正在由架构师梳理需求细节、反问盲区与验收标准…';
    try {
      const response=await callNative('dispatchAction','clarify_project_requirement:'+JSON.stringify({project:scope.project,root:scope.root,requirement,answers}));
      if (scope!==planning || !planDialog.open) return;
      if (!response?.ok) {
        planNotice.textContent=response?.error || '需求澄清失败，请检查模型配置后重试。';
        return;
      }
      if (planClarifyBox) planClarifyBox.hidden=false;
      if (planClarifySummary) planClarifySummary.textContent=(response.ready?'✓ 需求已清晰：':'? 待确认细节：')+(response.summary || '');
      if (planQuestions) {
        planQuestions.replaceChildren();
        const qs=Array.isArray(response.questions)?response.questions:[];
        for (const q of qs) {
          const li=document.createElement('li');
          li.textContent=String(q);
          planQuestions.append(li);
        }
      }
      const sections=[];
      if (Array.isArray(response.features) && response.features.length) sections.push('【详细功能清单】\n- '+response.features.join('\n- '));
      if (Array.isArray(response.acceptanceCriteria) && response.acceptanceCriteria.length) sections.push('【验收标准】\n- '+response.acceptanceCriteria.join('\n- '));
      if (Array.isArray(response.architectureNotes) && response.architectureNotes.length) sections.push('【架构与规范要点】\n- '+response.architectureNotes.join('\n- '));
      if (planClarifyDetails) planClarifyDetails.textContent=sections.join('\n\n');
      if (response.refinedRequirement) scope.refinedRequirement=response.refinedRequirement;
      if (planSaveSpec) planSaveSpec.hidden=!(scope.refinedRequirement || sections.length);
      planNotice.textContent=response.ready ? '需求与验收标准已对齐，可保存规格到 .zan/spec.md 或直接点击「生成预览」。' : '请针对上方反问在补充栏回复，再点「需求澄清反问」复核或直接「生成预览」。';
    } finally {
      if (scope===planning) {
        planGenerate.disabled=planApply.disabled=planGoal.disabled=false;
        if (planClarify) planClarify.disabled=false;
      }
    }
  }
  if (planClarify) planClarify.onclick=requestClarify;
  if (planSaveSpec) {
    planSaveSpec.onclick=async()=>{
      const scope=planning;
      if (!scope) return;
      const rawGoal=planGoal.value.trim();
      const answers=planAnswers ? planAnswers.value.trim() : '';
      const details=planClarifyDetails ? planClarifyDetails.textContent.trim() : '';
      const parts=['# 项目需求与验收规格', '', scope.refinedRequirement || rawGoal];
      if (answers) parts.push('', '## 补充确认', answers);
      if (details) parts.push('', details);
      planSaveSpec.disabled=true;
      try {
        const res=await callNative('dispatchAction','save_project_spec:'+JSON.stringify({content:parts.join('\n')}));
        if (res?.ok) showToast('已保存需求与验收规格到 .zan/spec.md','success');
        else showToast(res?.error || '保存规格失败','error');
      } finally {
        planSaveSpec.disabled=false;
      }
    };
  }
  async function requestPlan(apply) {
    const scope=planning;
    const rawGoal=planGoal.value.trim();
    const answers=planAnswers ? planAnswers.value.trim() : '';
    const requirement=(scope && scope.refinedRequirement) ? (answers ? scope.refinedRequirement+'\n【补充确认】\n'+answers : scope.refinedRequirement) : (answers ? rawGoal+'\n【补充确认】\n'+answers : rawGoal);
    if (!scope || !planDialog.open || planGenerate.disabled || (apply&&!scope.token)) return;
    if (!requirement) {planGoal.focus();return;}
    const current=()=>scope.project===ctx.getActiveProjectId() && scope.root===ctx.getCachedDashboardData()?.activeProjectRoot && scope.session===ctx.getCurrentActiveSessionId();
    if (!current()) {planNotice.textContent='工程或会话已切换，请关闭后重新规划。';return;}
    if (window.ZanEditor?.isFileUnsettled('TASKS.md')) {planNotice.textContent='请先保存或处理 TASKS.md 的外部修改';return;}
    if (!apply) resetPlanPreview();
    planGenerate.disabled=planApply.disabled=planGoal.disabled=true;
    if (planClarify) planClarify.disabled=true;
    planClose.disabled=apply;
    planNotice.textContent=apply?'正在更新任务清单…':'正在生成预览，关闭后会忽略本次结果…';
    const action=apply?'apply_project_dag':'preview_project_dag';
    try {
      const response=await callNative('dispatchAction',action+':'+JSON.stringify({project:scope.project,root:scope.root,...(apply?{token:scope.token}:{requirement})}));
      if (scope!==planning || !planDialog.open) return;
      if (!current()) {planNotice.textContent='工程或会话已切换，请重新核对清单。';return;}
      if (!response?.ok) {
        resetPlanPreview();
        planNotice.textContent=response?.error || '未收到有效响应，请核对任务清单。';
        if (apply) fetchState();
        return;
      }
      if (apply) {
        if (scope.draft!==null && scope.draft===taskMessageInput.value) {
          taskMessageInput.value='';taskMessageInput.dispatchEvent(new Event('input'));
        }
        planDialog.close();showToast(response.msg,'success');fetchState();return;
      }
      if (!response.token || !response.rows?.length) {planNotice.textContent='没有可确认的任务。';return;}
      scope.token=response.token;
      for(const item of response.rows) {
        const row=document.createElement('li');
        const details=item.requirements.startsWith(requirement)?item.requirements.slice(requirement.length).trim():item.requirements;
        row.textContent=[`#${item.id} · P${item.priority} · ${item.title}`,item.deps&&`前置任务 ${item.deps}`,item.writeFiles&&`必改文件 ${item.writeFiles}`,details].filter(Boolean).join('\n');
        planRows.append(row);
      }
      planNotice.textContent=response.previous?`应用后将替换原有 ${response.previous} 项任务和进度。请先核对以下 ${response.rows.length} 项。`:`将创建 ${response.rows.length} 项任务。请核对依赖和验收条件。`;
      planGenerate.textContent='重新生成';
      planApply.textContent=response.previous?'确认替换清单和进度':'确认创建任务';
      planApply.hidden=false;
    } finally {
      if(scope===planning) {
        planGenerate.disabled=planApply.disabled=planGoal.disabled=planClose.disabled=false;
        if (planClarify) planClarify.disabled=false;
      }
    }
  }
  planGenerate.onclick=()=>requestPlan(false);
  planApply.onclick=()=>requestPlan(true);

  // --- Project Mounting Modal & Folder Drop Zone ---
  const dropZoneAddProj = document.getElementById("dropZoneAddProj");
  const folderPickerInput = document.getElementById("folderPickerInput");
  const dropSuccessInfo = document.getElementById("dropSuccessInfo");
  const dropDetectedName = document.getElementById("dropDetectedName");
  const dropDetectedPath = document.getElementById("dropDetectedPath");

  async function setDetectedProject(fullPath, folderName) {
    if (!fullPath) return;
    fullPath = fullPath.replace(/\\/g, "/");

    // 自动物理路径解析：如果是文件夹名或相对名，由后端解析完整绝对路径
    if (!fullPath.includes("/") && fullPath !== ".") {
      try {
        const res = await callNative("dispatchAction", "resolve_folder_path:" + fullPath);
        if (res && res.ok && res.path) {
          fullPath = res.path;
          if (res.name) folderName = res.name;
        }
      } catch (e) {}
    }

    if (!folderName) {
      const parts = fullPath.split("/").filter(p => p.length > 0);
      folderName = parts.length > 0 ? parts[parts.length - 1] : "Project";
    }
    newProjPath.value = fullPath;
    newProjName.value = folderName;

    if (dropSuccessInfo && dropDetectedName && dropDetectedPath) {
      dropDetectedName.textContent = folderName;
      dropDetectedPath.textContent = fullPath;
      dropSuccessInfo.style.display = "inline-flex";
    }
  }

  async function mountProjectDirectly(pathOrName, preferredName) {
    if (!pathOrName) return;
    let fullPath = pathOrName.replace(/\\/g, "/");
    let folderName = preferredName || "";

    if (!fullPath.includes("/") && fullPath !== ".") {
      try {
        const res = await callNative("dispatchAction", "resolve_folder_path:" + fullPath);
        if (res && res.ok && res.path) {
          fullPath = res.path;
          if (res.name) folderName = res.name;
        }
      } catch (e) {}
    }

    if (!folderName) {
      const parts = fullPath.split("/").filter(p => p.length > 0);
      folderName = parts.length > 0 ? parts[parts.length - 1] : "Project";
    }

    await changeProject('dispatchAction','add_project:'+folderName+'|'+fullPath);
  }

  if (newProjPath) {
    newProjPath.addEventListener("blur", () => {
      const val = newProjPath.value.trim();
      if (val && !val.includes("/") && val !== ".") {
        setDetectedProject(val, newProjName.value.trim());
      }
    });
  }

  const btnBrowseFolder = document.getElementById("btnBrowseFolder");
  if (btnBrowseFolder) {
    btnBrowseFolder.addEventListener("click", async () => {
      await callNative("browse_folder");
    });
  }

  if (dropZoneAddProj) {
    dropZoneAddProj.addEventListener("click", async (e) => {
      if (folderPickerInput && e.target === folderPickerInput) return;
      await callNative("browse_folder");
    });

    folderPickerInput && folderPickerInput.addEventListener("change", async (e) => {
      const files = e.target.files;
      if (files && files.length > 0) {
        const first = files[0];
        let p = first.path || "";
        let name = "";
        if (first.webkitRelativePath) {
          name = first.webkitRelativePath.split("/")[0];
        }
        if (!p && name) p = name;
        if (!p && first.name) p = first.name;
        await setDetectedProject(p, name || first.name);
      }
    });

    ["dragenter", "dragover"].forEach(evt => {
      dropZoneAddProj.addEventListener(evt, (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (e.dataTransfer) {
          e.dataTransfer.dropEffect = "copy";
        }
        dropZoneAddProj.classList.add("dragover");
      }, false);
    });

    dropZoneAddProj.addEventListener("dragleave", (e) => {
      e.preventDefault();
      e.stopPropagation();
      dropZoneAddProj.classList.remove("dragover");
    }, false);

    dropZoneAddProj.addEventListener("drop", async (e) => {
      e.preventDefault();
      e.stopPropagation();
      dropZoneAddProj.classList.remove("dragover");

      let folderName = "";
      let folderPath = "";
      if (e.dataTransfer && e.dataTransfer.items && e.dataTransfer.items.length > 0) {
        for (let i = 0; i < e.dataTransfer.items.length; i++) {
          const item = e.dataTransfer.items[i];
          if (typeof item.webkitGetAsEntry === "function") {
            const entry = item.webkitGetAsEntry();
            if (entry && entry.isDirectory) {
              folderName = entry.name;
            }
          }
          const file = item.getAsFile ? item.getAsFile() : null;
          if (file) {
            if (file.path) folderPath = file.path;
            if (!folderName) folderName = file.name;
          }
          if (folderPath || folderName) break;
        }
      }
      if (!folderName && e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files.length > 0) {
        const f = e.dataTransfer.files[0];
        if (f.path) folderPath = f.path;
        folderName = f.name;
      }

      const target = folderPath || folderName;
      if (target) {
        await setDetectedProject(target, folderName);
      }
    }, false);
  }

  // 全局无缝拖拽投放：在窗口任意区域释放文件夹，立即全自动挂载切换！
  ["dragenter", "dragover"].forEach(evt => {
    document.addEventListener(evt, (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.dataTransfer) {
        e.dataTransfer.dropEffect = "copy";
      }
    }, false);
  });

  document.addEventListener("drop", async (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (e.target && e.target.closest && (e.target.closest(".session-composer") || e.target.closest("#modalNewTask"))) return;

    let folderName = "";
    let folderPath = "";
    if (e.dataTransfer && e.dataTransfer.items && e.dataTransfer.items.length > 0) {
      for (let i = 0; i < e.dataTransfer.items.length; i++) {
        const item = e.dataTransfer.items[i];
        if (typeof item.webkitGetAsEntry === "function") {
          const entry = item.webkitGetAsEntry();
          if (entry && entry.isDirectory) {
            folderName = entry.name;
          }
        }
        const file = item.getAsFile ? item.getAsFile() : null;
        if (file) {
          if (file.path) folderPath = file.path;
          if (!folderName) folderName = file.name;
        }
        if (folderPath || folderName) break;
      }
    }
    if (!folderName && e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      const f = e.dataTransfer.files[0];
      if (f.path) folderPath = f.path;
      folderName = f.name;
    }

    const target = folderPath || folderName;
    if (target) {
      if (modalAddProj && modalAddProj.style.display !== "none") {
        await setDetectedProject(target, folderName);
      } else {
        // 直接挂载并切换，无需多余弹窗确认
        await mountProjectDirectly(target, folderName);
      }
    }
  }, false);

  btnCloseAddProjModal.addEventListener("click", () => modalAddProj.style.display = "none");
  btnCancelAddProj.addEventListener("click", () => modalAddProj.style.display = "none");

  btnSubmitAddProj.addEventListener("click", async () => {
    const name = newProjName.value.trim() || "新项目";
    const path = newProjPath.value.trim() || ".";

    if (await changeProject('dispatchAction','add_project:'+name+'|'+path)) modalAddProj.style.display='none';
  });

  // --- 可视化新建 Zan 工程向导 (官方模板确定性脚手架) ---
  const modalCreateProj = document.getElementById("modalCreateProj");
  const btnOpenCreateProjModal = document.getElementById("btnOpenCreateProjModal");
  const btnDrawerCreateProj = document.getElementById("btnDrawerCreateProj");
  const btnCloseCreateProjModal = document.getElementById("btnCloseCreateProjModal");
  const btnCancelCreateProj = document.getElementById("btnCancelCreateProj");
  const btnSubmitCreateProj = document.getElementById("btnSubmitCreateProj");
  const btnBrowseCreateParent = document.getElementById("btnBrowseCreateParent");
  const tplCategory = document.getElementById("tplCategory");
  const tplCardGrid = document.getElementById("tplCardGrid");
  const createProjName = document.getElementById("createProjName");
  const createProjParentDir = document.getElementById("createProjParentDir");
  const chkCreateInitTests = document.getElementById("chkCreateInitTests");
  const createProjPreviewPath = document.getElementById("createProjPreviewPath");
  const createProjError = document.getElementById("createProjError");

  const tplSearch = document.getElementById('tplSearch');
  const tplRefresh = document.getElementById('tplRefresh');
  const tplSource = document.getElementById('tplSource');
  const tplSelection = document.getElementById('tplSelection');
  let cachedTemplates = [];
  let selectedTemplateId = 'sdk/console/console';
  let activeTemplateCat = '';
  let loadingTemplates = false;
  let creatingProject = false;

  function updateCreateProjPreview() {
    const pDir = createProjParentDir.value.trim().replace(/\\/g, '/').replace(/\/+$/, '') || '(请选择父目录)';
    const name = createProjName.value.trim();
    createProjPreviewPath.textContent = pDir + '/' + name;
    const tpl = cachedTemplates.find(t => t.key === selectedTemplateId);
    let ident = name.replace(/[^a-zA-Z0-9_]/g, '') || 'MyApp';
    if (/^\d/.test(ident)) ident = 'App' + ident;
    const entry = (tpl?.entry || '').replace(/\{\{(?:APP_)?NAME\}\}|__NAME__/g,ident).replaceAll('{{PROJECT_NAME}}',name);
    tplSelection.textContent = tpl ? `${tpl.name}  ·  ${tpl.key}  ·  ${tpl.type}  ·  ${entry}` : '';
    btnSubmitCreateProj.disabled = loadingTemplates || creatingProject || !tpl || !name || !createProjParentDir.value.trim();
  }

  function renderTemplateCards() {
    const query = tplSearch.value.trim().toLowerCase();
    const hits = cachedTemplates.filter(t => [t.name,t.key,t.categoryName,t.type,t.description].join(' ').toLowerCase().includes(query));
    const groups = new Map([['',hits.length]]);
    for (const t of hits) groups.set(t.categoryName,(groups.get(t.categoryName) || 0)+1);
    if (!groups.has(activeTemplateCat)) activeTemplateCat = '';
    tplCategory.replaceChildren();
    for (const [name,count] of groups) {
      tplCategory.add(new Option(`${name || '全部分类'} (${count})`, name, false, name === activeTemplateCat));
    }
    const filtered = hits.filter(t => !activeTemplateCat || t.categoryName === activeTemplateCat);
    if (!filtered.some(t => t.key === selectedTemplateId)) selectedTemplateId = filtered[0]?.key || '';
    tplCardGrid.replaceChildren();
    if (!filtered.length) tplCardGrid.textContent = loadingTemplates ? '读取模板中…' : (query ? '没有匹配的模板，请更换关键词' : '未发现模板，请检查模板目录后刷新');
    for (const t of filtered) {
      const card = document.createElement('button');
      card.type = 'button';
      card.className = 'tpl-card' + (t.key === selectedTemplateId ? ' selected' : '');
      card.setAttribute('aria-pressed',String(t.key === selectedTemplateId));
      card.title = t.key + '\n' + t.description;
      card.innerHTML = '<span class="tpl-card-head"><span class="tpl-card-name"></span><span class="tpl-card-badge"></span></span><span class="tpl-card-desc"></span>';
      card.querySelector('.tpl-card-name').textContent = t.name;
      card.querySelector('.tpl-card-badge').textContent = t.origin === 'local' ? '本地' : 'SDK';
      card.querySelector('.tpl-card-desc').textContent = t.description || t.entry;
      card.onclick = () => {
        selectedTemplateId = t.key;
        const old = tplCardGrid.querySelector('.selected');
        old?.classList.remove('selected');
        old?.setAttribute('aria-pressed','false');
        card.classList.add('selected');
        card.setAttribute('aria-pressed','true');
        updateCreateProjPreview();
      };
      tplCardGrid.append(card);
    }
    tplCardGrid.scrollTop = 0;
    tplCardGrid.querySelector('.selected')?.scrollIntoView({block:'nearest'});
    updateCreateProjPreview();
  }

  async function refreshTemplates() {
    if (loadingTemplates || creatingProject) return;
    loadingTemplates = tplRefresh.disabled = true;
    createProjError.textContent = '';
    updateCreateProjPreview();
    try {
      const data = await callNative('wb_templates_list','{}');
      if (!data?.ok || !Array.isArray(data.templates)) throw new Error(data?.error || '模板目录读取失败');
      cachedTemplates = data.templates;
      if (!createProjParentDir.value.trim()) createProjParentDir.value = data.parentDir || '';
      tplSource.textContent = `Zan SDK ${data.sdkVersion || '未识别'}  ·  本地模板目录 ${data.localDir}`;
      tplSource.title = data.templatesDir || '';
    } catch (err) {
      cachedTemplates = [];
      tplSource.textContent = '';
      createProjError.textContent = err.message;
    } finally {
      loadingTemplates = tplRefresh.disabled = false;
      renderTemplateCards();
    }
  }

  let createProjOrigin;
  function closeCreateProjWizard() {
    if (creatingProject) return;
    modalCreateProj.style.display = 'none';
    createProjOrigin?.focus();
  }
  modalCreateProj?.addEventListener('keydown',e=>{
    if (e.key==='Escape' && !e.isComposing) { e.stopPropagation(); closeCreateProjWizard(); }
  });
  async function openCreateProjWizard(event) {
    createProjOrigin = event?.currentTarget === btnDrawerCreateProj ? projectDrawerTrigger : event?.currentTarget;
    if (!modalCreateProj) return;
    if (createProjError) createProjError.textContent = "";
    closeProjectDrawer();
    createProjParentDir.value = "";
    updateCreateProjPreview();
    modalCreateProj.style.display = "flex";
    tplSearch.focus();
    await refreshTemplates();
  }

  if (btnOpenCreateProjModal) btnOpenCreateProjModal.addEventListener("click", openCreateProjWizard);
  if (btnDrawerCreateProj) btnDrawerCreateProj.addEventListener("click", openCreateProjWizard);
  if (btnCloseCreateProjModal && modalCreateProj) btnCloseCreateProjModal.addEventListener("click", closeCreateProjWizard);
  if (btnCancelCreateProj && modalCreateProj) btnCancelCreateProj.addEventListener("click", closeCreateProjWizard);
  if (createProjName) createProjName.addEventListener("input", updateCreateProjPreview);
  if (createProjParentDir) createProjParentDir.addEventListener("input", updateCreateProjPreview);
  if (btnBrowseCreateParent) {
    btnBrowseCreateParent.addEventListener("click", async () => {
      await callNative("browse_folder");
    });
  }
  tplCategory?.addEventListener('change', () => { activeTemplateCat = tplCategory.value; renderTemplateCards(); });
  tplSearch?.addEventListener('input', () => { activeTemplateCat = ''; renderTemplateCards(); });
  tplRefresh?.addEventListener('click', refreshTemplates);
  if (btnSubmitCreateProj) {
    btnSubmitCreateProj.addEventListener("click", async () => {
      const name = createProjName ? createProjName.value.trim() : "";
      const parentDir = createProjParentDir ? createProjParentDir.value.trim() : "";
      const initTests = chkCreateInitTests ? !!chkCreateInitTests.checked : true;
      if (!name) {
        if (createProjError) createProjError.textContent = "请输入工程名称";
        return;
      }
      if (createProjError) createProjError.textContent = "";
      if (creatingProject || loadingTemplates || !selectedTemplateId || !parentDir) return;
      const templateKey = selectedTemplateId;
      creatingProject = btnSubmitCreateProj.disabled = true;
      try {
        const res = await requestProjectChange("wb_project_create", JSON.stringify({
          name: name,
          parentDir: parentDir,
          template: templateKey,
          initTests: initTests,
          autoSwitch: true
        }));
        if (res===false) return;
        if (res && res.ok) {
          modalCreateProj.style.display = "none";
          if (window.showToast) window.showToast("已按模板 [" + (res.templateId || selectedTemplateId) + "] 创建工程 " + res.projectName + " (" + (res.fileCount || 0) + " 个文件)");
          await fetchDiff();
        } else {
          if (createProjError) createProjError.textContent = (res && res.error) ? res.error : "创建工程失败";
        }
      } catch (e) {
        if (createProjError) createProjError.textContent = "创建异常: " + (e && e.message ? e.message : e);
      } finally {
        creatingProject = false;
        updateCreateProjPreview();
      }
    });
  }

  // --- Project Files Listing (真正树形层级折叠展开与即时过滤) ---
  let cachedDirectories = [], cachedProjectFilesList = [], treeRootPath = "", treeFlight;

  const solutionTarget=document.getElementById('solutionTarget');
  // Retain just the ancestors of this workspace so siblings remain one selection away.
  let solutionLevels=[];
  function renderSolution(root,projects=[]) {
    if (!solutionTarget || !root) return;
    solutionLevels=solutionLevels.filter(level=>level.root!==root && root.startsWith(level.root+'/'));
    if (projects.length) solutionLevels.push({root,projects});
    const options=new Map();
    const types={'package.json':'Node / Web','go.mod':'Go','Cargo.toml':'Rust','pyproject.toml':'Python','zan.proj':'Zan'};
    for (const level of solutionLevels) {
      if (!options.has(level.root)) options.set(level.root,'总目录 · '+level.root.split('/').pop());
      for (const p of level.projects) {
        const path=level.root+'/'+p.path;
        options.set(path,`${path.slice(solutionLevels[0].root.length+1)} · ${types[p.manifest] || p.manifest}${p.type?' '+p.type:''}`);
      }
    }
    if (!options.has(root)) options.set(root,root.split('/').pop());
    solutionTarget.replaceChildren(...Array.from(options,([value,text])=>new Option(text,value,false,value===root)));
    solutionTarget.title=root;
    document.getElementById('solutionBar').hidden=options.size<2;
    const level=solutionLevels.findLast(l=>l.projects.some(p=>l.root+'/'+p.path===root)) || solutionLevels.at(-1);
    window.ZanSolution?.setWorkspace(root,level);
    window.ZanHttpPanel?.setWorkspace(root,level,changeProject);
  }
  async function canSwitchProject() {
    const editor=window.ZanEditor;
    if (!editor?.hasPendingEdits?.()) return true;
    if (window.ZanDesigner?.isSaving?.()) {
      window.showToast?.('正在保存设计文件，请完成后再切换项目','warning');
      return false;
    }
    if (!confirm('有未保存的编辑。全部保存后切换项目？取消将留在当前项目。')) return false;
    return !!await editor.saveAllFiles() && !editor.hasPendingEdits();
  }
  async function requestProjectChange(method,payload) {
    ctx.incSwitchingScope();
    try {
      return await performProjectChange(method,payload);
    } finally {
      ctx.decSwitchingScope();
    }
  }
  const normRootKey=p=>(p || '').replace(/\\/g,'/').replace(/\/+$/,'').toLowerCase();
  const sameRootPath=(a,b)=>!!a && !!b && normRootKey(a)===normRootKey(b);
  async function performProjectChange(method,payload) {
    if (!await canSwitchProject()) return false;
    const editor=window.ZanEditor;
    const switchRoot=async()=>{
      cancelDocumentRead();
      const previous=editor?.workspaceRoot();
      const result=await callNative(method,payload);
      if (!result?.ok) return result;
      ctx.incScopeGeneration();
      await fetchState();
      if (editor) {
        // The native event or dashboard may already have started the restore.
        let root=result.rootPath || editor.workspaceRoot();
        if (!result.rootPath && sameRootPath(root,previous)) {
          const info=await callNative('wb_workspace_info',{});
          if (!info?.ok || !info.rootPath) {
            changingTreeRoot();
            projectFilesList.removeAttribute('aria-busy');
            return {ok:false,error:'无法确认切换后的工程，请刷新工作区'};
          }
          root=info.rootPath;
        }
        // Kick off workspace restoration synchronously (updates workspaceRoot & clears old tabs),
        // without holding the read-only switch lock across slow LSP/file-tree scans.
        editor.onWorkspaceChanged(root);
        if (root && !sameRootPath(editor.workspaceRoot(),root)) return false;
      }
      if (!editor || sameRootPath(previous,editor.workspaceRoot()) || !sameRootPath(treeRootPath,editor.workspaceRoot())) {
        fetchProjectFiles({fresh:true});
      }
      return result;
    };
    return editor ? editor.duringWorkspaceSwitch(switchRoot) : switchRoot();
  }
  async function changeProject(method,payload) {
    const result=await requestProjectChange(method,payload);
    if (result===false) return false;
    if (!result?.ok) { window.showToast?.(result?.error || '未能切换项目','warning'); return false; }
    fetchDiff();
    if (viewTopology && viewTopology.style.display!=='none') fetchTopology();
    return true;
  }
  solutionTarget?.addEventListener('change',async()=>{
    const path=solutionTarget.value, expectedRoot=treeRootPath;
    solutionTarget.disabled=true;
    try { await changeProject('wb_set_project',{path,expectedRoot}); }
    finally { solutionTarget.disabled=false; solutionTarget.value=treeRootPath; }
  });

  const activeTreeRoot=()=>window.ZanEditor?.workspaceRoot() || ctx.getLastActiveProjectRoot();
  const currentTreeRoot=()=>!projectFilesList.inert && sameRootPath(treeRootPath,activeTreeRoot()) ? treeRootPath : '';
  function changingTreeRoot() {
    cancelDocumentRead();
    setOpenFilesOnly(false);
    fileTreeSearch.value=treeQuery=openFilesQuery='';
    // Invalidate even an A -> B -> A round trip before the next listing starts.
    treeFlight=null;
    projectFilesList.setAttribute('aria-busy','true');
    projectFilesList.inert=true;
    creatingItem?.abort();
    newFileInlineBox.style.display='none';
    fileMenu.reset();
    hideMentionPopup();
  }
  function fetchProjectFiles({root=activeTreeRoot(),listing,fresh=false,index=false,follow=false}={}) {
    if (!projectFilesList) return;
    // A manual refresh or a completed mutation needs a scan *after* that event.
    // Coalesce overlapping requests, never reuse a completed listing.
    if (!listing && treeFlight && treeFlight.root===root) {
      treeFlight.again ||= fresh;
      treeFlight.index ||= index;
      treeFlight.follow ||= follow;
      return treeFlight.promise;
    }
    const job=treeFlight={root,index,follow};
    job.promise=refreshTree(job,listing);
    return job.promise;
  }
  async function refreshTree(job,listing) {
    const current=()=>treeFlight===job && (!job.root || !activeTreeRoot() || sameRootPath(job.root,activeTreeRoot()));
    const previousRoot=treeRootPath;
    projectFilesList.setAttribute('aria-busy','true');
    if (!previousRoot) projectFilesList.innerHTML='<div class="drawer-empty">正在扫描工作区文件树…</div>';
    // Never let a row left over from another project open a same-named file.
    if (previousRoot && job.root && !sameRootPath(previousRoot,job.root)) projectFilesList.inert=true;
    try {
      do {
        job.again=false;
        let res=await (listing || callNative('wb_list_files',{})).catch(()=>null);
        if (res?.retry===true && current()) {
          await new Promise(r=>setTimeout(r,250));
          if (!current()) return;
          res=await callNative('wb_list_files',{}).catch(()=>null);
        }
        // The editor consumes its own opening promise. A later tree load can
        // be the first usable listing, even when opened via the Files tab.
        const updateEditor=!listing && (job.index || !currentTreeRoot());
        listing=null;
        if (!current()) return;
        if (job.again) continue;
        // get_project_files truncates at 200 and has no root. It cannot replace
        // a real workspace tree or supply the editor's symbol index.
        const {files,directories:dirs=[],rootPath:root,projects=[]}=res || {};
        if (!res?.ok || !root || (activeTreeRoot() && !sameRootPath(root,activeTreeRoot())) ||
            !Array.isArray(files) || !Array.isArray(dirs) || !Array.isArray(projects)) throw Error('无法读取工程');
        const sameRoot=sameRootPath(previousRoot,root) && !projectFilesList.inert;
        const same=sameRoot && files.length===cachedProjectFilesList.length &&
          dirs.length===cachedDirectories.length && dirs.every((path,i)=>path===cachedDirectories[i]) &&
          files.every((f,i)=>f.path===cachedProjectFilesList[i].path && f.size===cachedProjectFilesList[i].size);
        if (!same) {
          const built=await window.ZanTreeView.build([...files,...dirs.map(path=>({path,directory:true}))],()=>current() && !job.again).catch(()=>null);
          if (!current()) return;
          if (job.again) continue;
          if (!built) throw Error('无法构建工程文件树');
          treeRootPath=root;
          renderSolution(root,projects);
          if(!sameRootPath(previousRoot,root))treeProblems=new Map();
          const search=openFilesView ? treeQuery : fileTreeSearch.value;
          treeView.reset(built,sameRoot,search.trim().toLowerCase(),
            solutionTarget?.options.length>1?'从上方选择子项目，查看代码或启动调试':'工作区暂无文件');
          window.ZanEditor?.refreshTreeDiagnostics();
        } else renderSolution(root,projects);
        projectFilesList.inert=false;
        cachedProjectFilesList=files;cachedDirectories=dirs;
        const follow=job.follow && !projectFilesList.contains(document.activeElement);
        trackTreeFile(window.ZanEditor?.getActivePath(),follow || pendingTreeReveal || !sameRootPath(previousRoot,root));
        if (updateEditor && sameRootPath(root,window.ZanEditor?.workspaceRoot())) window.ZanEditor.applyWorkspaceListing(res);
        return files;
      } while (job.again);
    } catch (err) {
      if(current()) {
        if(!previousRoot) {
          projectFilesList.inert=false;
          projectFilesList.textContent='获取工作区文件失败，请重试';
        } else {
          if (sameRootPath(treeRootPath,activeTreeRoot())) projectFilesList.inert=false;
          fileMenu.notice(currentTreeRoot()?'刷新失败，请重试':'工程已切换，旧文件树不可用，请刷新重试');
        }
      }
    } finally {
      if (treeFlight===job) {
        treeFlight=null;
        projectFilesList.removeAttribute('aria-busy');
      }
    }
  }

  function removeTreeFile(path){
    if(projectFilesList.hasAttribute('aria-busy') || !treeView.removeFile(path.toLowerCase()))return false;
    cachedProjectFilesList=cachedProjectFilesList.filter(f=>f.path!==path);
    return true;
  }

  const treeView=window.ZanTreeView.create(projectFilesList,createTreeRow);
  let treeProblems=new Map();
  const locateFile=document.getElementById('btnLocateFile'), followFile=document.getElementById('btnFollowFile');
  const onlyOpen=document.getElementById('btnOpenFilesOnly'), openList=document.getElementById('openFilesList');
  const treePlaceholder=fileTreeSearch.placeholder, followTitle=followFile.title;
  function setOpenFilesOnly(enabled) {
    if (enabled===!!openFilesView) return;
    if (enabled) {
      fileMenu.close();
      treeQuery=fileTreeSearch.value;
      treeScrollTop=projectFilesList.scrollTop;
    } else {
      openFilesQuery=fileTreeSearch.value;
      openFilesView.dispose();
      openFilesView=null;
    }
    onlyOpen.setAttribute('aria-pressed',String(enabled));
    onlyOpen.title=enabled?'返回工作区文件树':'仅看已打开文件';
    viewFiles.querySelector('.view-title').textContent=enabled?'已打开文件':'工作区文件';
    fileTreeSearch.value=enabled?openFilesQuery:treeQuery;
    fileTreeSearch.placeholder=enabled?'筛选已打开文件或路径':treePlaceholder;
    fileTreeSearch.setAttribute('aria-label',enabled?'筛选已打开文件':'筛选工作区文件');
    fileTreeSearch.setAttribute('aria-controls',enabled?openList.id:projectFilesList.id);
    followFile.disabled=enabled;
    followFile.title=enabled?'返回文件树后恢复跟踪设置':followTitle;
    projectFilesList.hidden=enabled;
    openList.hidden=!enabled;
    if (enabled) openFilesView=window.ZanEditor.mountOpenFiles(openList,openFilesQuery);
    else projectFilesList.scrollTop=treeScrollTop;
  }
  onlyOpen.onclick=()=>setOpenFilesOnly(!openFilesView);
  function showOpenFiles(query) {
    if (sidebarLeft.classList.contains('collapsed')) btnToggleLeftSidebar.click();
    // Make the tree measurable before saving its scroll position. Reuse its
    // current listing and the sidebar's independent filter, even on re-entry.
    switchSidebarTab('files',true);
    setOpenFilesOnly(true);
    if (query.trim() && query.trim()!==fileTreeSearch.value.trim())
      window.showToast?.(fileTreeSearch.value.trim()?'已保留侧栏原有筛选':'侧栏显示全部已打开文件，未带入搜索条件');
  }
  let trackedKey, pendingTreeReveal=false;
  try {followFile.setAttribute('aria-pressed',String(localStorage.getItem('zan.followActiveFile')!=='off'));} catch {}
  function markActive(row,active) {
    if(!row)return;
    row.classList.toggle('active',active);
    if(active)row.setAttribute('aria-current','page');else row.removeAttribute('aria-current');
  }
  function trackTreeFile(path,reveal=true) {
    markActive(treeView.mounted.get(trackedKey),false);
    trackedKey=path?.toLowerCase();
    locateFile.disabled=!path;
    pendingTreeReveal=!!path && (!currentTreeRoot() || !treeView.items.has(trackedKey));
    if(!path || pendingTreeReveal)return;
    markActive(treeView.mounted.get(trackedKey),true);
    if(reveal && !openFilesView && followFile.getAttribute('aria-pressed')==='true' &&
        projectFilesList.getClientRects().length && !sidebarLeft?.classList.contains('collapsed'))treeView.reveal(trackedKey);
  }
  async function locateTreeFile(path) {
    if (!path) return;
    setOpenFilesOnly(false);
    const root=activeTreeRoot(), intended=treeIntent();
    if (sidebarLeft?.classList.contains('collapsed')) btnToggleLeftSidebar.click();
    const key=path.toLowerCase();
    const refresh=!tabNavFiles.classList.contains('active') ? switchSidebarTab('files') :
      (!currentTreeRoot() || !treeView.items.has(key)) && fetchProjectFiles();
    if (refresh && !await refresh) return;
    if (root!==currentTreeRoot() || !intended()) return;
    if (!treeView.items.has(key)) return fileMenu.notice('当前文件未列在工程文件树中');
    if (!treeView.reveal(key,true) && fileTreeSearch.value) {
      fileTreeSearch.value='';treeView.filter('');treeView.reveal(key,true);
    }
  }
  window.ZanFileTree={track:trackTreeFile,reveal:locateTreeFile,showOpenFiles,changing:changingTreeRoot,
    opening:(root,listing)=>fetchProjectFiles({root,listing,follow:true})};
  locateFile.onclick=()=>locateTreeFile(window.ZanEditor?.getActivePath());
  followFile.onclick=()=>{
    const follow=followFile.getAttribute('aria-pressed')!=='true';
    followFile.setAttribute('aria-pressed',String(follow));
    try {localStorage.setItem('zan.followActiveFile',follow?'on':'off');} catch {}
    if (follow) trackTreeFile(window.ZanEditor?.getActivePath());
  };

  // Offscreen diagnostics are applied on mount without expanding their directories.
  window.updateTreeDiagnostics = function(counts) {
    treeProblems=counts;
    for(const [key,row] of treeView.mounted)updateTreeBadge(key,row);
  };
  function updateTreeBadge(key,row){
    let badge=row.querySelector('.tree-problems');
    const problem=treeProblems.get(key);
    if(!problem){badge?.remove();return;}
    const {errors,warnings}=problem;
    if (!badge) {
      badge = document.createElement('button');
      badge.type = 'button';
      badge.className = 'tree-problems';
      badge.addEventListener('click', event => {
        event.stopPropagation();
        window.ZanEditor?.visitTreeProblem(key);
      });
      row.querySelector('.file-tree-row-left').after(badge);
    }
    const label = `${errors} 个错误 · ${warnings} 个警告`;
    if (badge.dataset.summary === label) return;
    badge.dataset.summary = label;
    badge.title = label + '，点击定位第一个' + (errors ? '错误' : '警告');
    badge.setAttribute('aria-label', row.querySelector('.file-tree-label').title + '，' + badge.title);
    badge.innerHTML = (errors ? `<span class="tree-errors">× ${errors}</span>` : '') +
      (warnings ? `<span class="tree-warnings">△ ${warnings}</span>` : '');
  }

  function createTreeRow(item) {
    const row=document.createElement('div'),dir=item.type==='dir';
    row.className='file-tree-row '+(dir?'is-dir':'is-file');
    row.style.paddingLeft=(item.depth*14+(dir?6:18))+'px';
    if(dir){
      const childCount = item.children.length;

      row.innerHTML = `
        <div class="file-tree-row-left">
          <span class="file-tree-caret expanded">▸</span>
          <span class="file-tree-icon" data-wb-icon="folder-opened" aria-hidden="true"></span>
          <span class="file-tree-label" title="${escapeHtml(item.path)}">${escapeHtml(item.name)}</span>
          <span class="tree-child-count" style="font-size: 9px; color: var(--text-muted); font-family: var(--font-mono);">(${childCount})</span>
        </div>
      `;

      const add = document.createElement('button');
      add.className='tree-add'; add.textContent='+';
      add.title=`在 ${item.path} 中新建`; add.setAttribute('aria-label',add.title);
      row.append(add);
      const addHere = e=>{e.preventDefault();e.stopPropagation();openNewItem(item.path);};
      add.onclick=addHere;
      row.addEventListener('click',e=>{
        e.stopPropagation();treeView.expand(item,row.getAttribute('aria-expanded')!=='true');
      });
    }else{
      const extMatch = item.name.match(/\.([a-zA-Z0-9]+)$/);
      const ext = extMatch ? extMatch[1].toLowerCase() : "";

      let badgeClass = "";
      let badgeLabel = ext ? ext.toUpperCase() : "FILE";
      if (ext === "zan") { badgeClass = "badge-zan"; badgeLabel = "ZAN"; }
      else if (ext === "html") { badgeClass = "badge-html"; badgeLabel = "HTML"; }
      else if (ext === "css") { badgeClass = "badge-css"; badgeLabel = "CSS"; }
      else if (ext === "js" || ext === "ts") { badgeClass = "badge-js"; badgeLabel = "JS"; }
      else if (ext === "json") { badgeClass = "badge-json"; badgeLabel = "JSON"; }
      else if (ext === "md") { badgeClass = "badge-doc"; badgeLabel = "DOC"; }

      row.innerHTML = `
        <div class="file-tree-row-left">
          <span class="file-tree-badge ${badgeClass}">${badgeLabel}</span>
          <span class="file-tree-label" title="${escapeHtml(item.path)}">${escapeHtml(item.name)}</span>
        </div>
        <div class="file-tree-row-right">
          <span class="file-tree-size">${item.size ? (item.size + " B") : ""}</span>
          <button class="file-tree-act-btn btn-file-rename" title="重命名/移动文件" aria-label="重命名/移动文件" data-wb-icon="edit"></button>
          <button class="file-tree-act-btn danger btn-file-delete" title="删除文件" aria-label="删除文件" data-wb-icon="trash"></button>
          <button class="file-tree-quote-btn" title="引用至输入框">@引用</button>
        </div>
      `;
      const quoteBtn = row.querySelector(".file-tree-quote-btn");
      if (quoteBtn) {
        quoteBtn.addEventListener("click", (e) => {
          e.stopPropagation();
          if (taskMessageInput) {
            const cur = taskMessageInput.value;
            taskMessageInput.value = (cur ? (cur + " @" + item.path) : ("@" + item.path + " "));
            taskMessageInput.focus();
          }
        });
      }

      row.addEventListener("click", () => {
        if (currentTreeRoot() || (!projectFilesList.inert && treeRootPath)) openCodePreview(item.path);
      });
      row.addEventListener("dblclick", (e) => {
        e.preventDefault();
        if (currentTreeRoot() || (!projectFilesList.inert && treeRootPath)) openCodePreview(item.path);
      });
    }
    fileMenu.bind(row,item);
    if(item.key===trackedKey)markActive(row,true);
    if(treeProblems.has(item.key))updateTreeBadge(item.key,row);
    return row;
  }

  window.filterProjectFileTree=query=>treeView.filter(query);

  if (btnRefreshFiles) {
    btnRefreshFiles.addEventListener("click",()=>fetchProjectFiles({fresh:true,index:true}));
  }

  const btnNewProjectFile = document.getElementById("btnNewProjectFile");
  const newFileInlineBox = document.getElementById("newFileInlineBox");
  const newFilePathInput = document.getElementById("newFilePathInput");
  const btnNewFileCancel = document.getElementById("btnNewFileCancel");
  const btnNewFileCreate = document.getElementById("btnNewFileCreate");


  function buildGuiFormScaffold(dir, cls) {
    const htmlFile = cls + ".html";
    const htmlPath = dir + htmlFile;
    const zanPath = dir + cls + ".zan";
    const useCn = /[\u4e00-\u9fff\u3400-\u4dbf]/.test(cls);
    const clickHandler = useCn ? "处理点击" : "OnActionClick";
    const changeHandler = useCn ? "处理输入变更" : "OnInputChanged";
    const statusProp = useCn ? "状态文本" : "StatusText";
    const htmlContent = [
      "<!DOCTYPE html>",
      "<html>",
      "<head>",
      "  <meta charset=\"utf-8\" />",
      "  <style>",
      "    body { margin: 0; padding: 16px; display: flex; flex-direction: column; gap: 12px; background-color: #0f172a; color: #f1f5f9; font-family: sans-serif; }",
      "    .header { display: flex; flex-direction: row; justify-content: space-between; align-items: center; gap: 10px; }",
      "    .card { display: flex; flex-direction: column; gap: 10px; padding: 14px; border-radius: 8px; background-color: #1e293b; }",
      "  </style>",
      "</head>",
      "<body data-win-title=\"" + cls + "\" data-win-w=\"760\" data-win-h=\"520\">",
      "  <div id=\"headerRow\" class=\"header\">",
      "    <label id=\"lblTitle\" style=\"font-size: 18px; font-weight: 700;\">" + cls + "</label>",
      "    <button id=\"btnAction\" variant=\"primary\" @click=\"" + clickHandler + "\">执行操作</button>",
      "  </div>",
      "  <div id=\"mainCard\" class=\"card\">",
      "    <label id=\"lblStatus\">{{" + statusProp + "}}</label>",
      "    <input id=\"txtInput\" placeholder=\"输入内容...\" @change=\"" + changeHandler + "\" />",
      "  </div>",
      "</body>",
      "</html>",
      ""
    ].join("\n");
    const zanContent = [
      "using System;",
      "using Zan.Gui;",
      "using Zan.Gui.Core.Binding;",
      "using Zan.Gui.Markup;",
      "using Zan.Gui.Markup.Forms;",
      "",
      "namespace Views;",
      "",
      "[HtmlView(\"" + htmlFile + "\")]",
      "public partial class " + cls + " : Form",
      "{",
      "    public Signal<string> " + statusProp + " = new Signal<string>(\"就绪\");",
      "",
      "    public void " + clickHandler + "()",
      "    {",
      "        this." + statusProp + ".Set(\"已执行操作\");",
      "    }",
      "",
      "    public void " + changeHandler + "()",
      "    {",
      "        // TODO: handle txtInput @change",
      "    }",
      "}",
      ""
    ].join("\n");
    return { className: cls, htmlPath: htmlPath, zanPath: zanPath, htmlContent: htmlContent, zanContent: zanContent };
  }

  const itemPreview = document.getElementById('newItemPreview');
  let itemKind = 'class', creatingItem = null;
  function describeNewItem() {
    const path = newFilePathInput.value.trim().replace(/\\/g,'/');
    const parts = path.split('/'), name = parts.pop(), dir = path.slice(0,path.length-name.length);
    if (!name) throw new Error('请输入名称，可在名称前填写目录');
    if ([...parts,name].some(x=>!x || x.trim()!==x || x.endsWith('.') || x.includes('..') || /[<>:"|?*\x00-\x1f]/.test(x) ||
        /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i.test(x))) throw new Error('请使用有效的工程相对路径');
    if (itemKind==='file' || itemKind==='folder') return {kind:itemKind,path,content:''};
    const type = name.replace(itemKind==='window' ? /\.(zan|html)$/i : /\.zan$/i,'');
    const isReserved = window.ZanActions?.isReserved ? window.ZanActions.isReserved(type) :
      /^(namespace|class|interface|struct|enum|void|public|private|static|int|string|bool|return|new|this|using|if|for|while|true|false|null)$/.test(type);
    if (!/^[A-Za-z_\u4e00-\u9fff\u3400-\u4dbf][A-Za-z0-9_\u4e00-\u9fff\u3400-\u4dbf]*$/.test(type) || isReserved) {
      throw new Error('类型名须以字母、汉字或下划线开头，不能使用关键字');
    }
    if (itemKind==='window') {
      const form = buildGuiFormScaffold(dir,type);
      return {kind:'window',path:form.zanPath,content:form.zanContent,html:form.htmlContent,view:form.htmlPath,line:16,column:9};
    }
    const content = `using System;\n\npublic ${itemKind} ${type} {\n    \n}\n`;
    return {kind:'file',path:dir+type+'.zan',content,line:4,column:5};
  }
  function previewNewItem() {
    try {
      const item = describeNewItem();
      itemPreview.textContent = item.view ? `${item.path}\n${item.view}\n命名空间 Views` : item.path;
      itemPreview.classList.remove('invalid');
    } catch (error) {
      itemPreview.textContent = error.message;
      itemPreview.classList.toggle('invalid',!newFilePathInput.value.endsWith('/'));
    }
  }
  function chooseItemKind(kind) {
    itemKind=kind;
    newFileInlineBox.querySelectorAll('[data-item-kind]').forEach(b=>b.setAttribute('aria-pressed',b.dataset.itemKind===kind));
    newFilePathInput.focus();
    previewNewItem();
  }
  function openNewItem(folder,kind='class') {
    if (creatingItem) return;
    newFileInlineBox.style.display='block';
    newFilePathInput.value=folder ? folder+'/' : '';
    chooseItemKind(kind);
  }
  // A rebuild may replace the focused row with a new node for the same path.
  function treeIntent() {
    const focus=document.activeElement, query=fileTreeSearch.value, view=openFilesView;
    const rowPath=node=>node?.closest('.file-tree-node')?.dataset.path;
    const path=rowPath(focus);
    return ()=>tabNavFiles.classList.contains('active') && openFilesView===view && fileTreeSearch.value===query &&
      (document.activeElement===focus || (path && (rowPath(document.activeElement)===path ||
        (!focus.isConnected && document.activeElement===projectFilesList))));
  }
  const fileMenu=window.ZanTreeMenu.create(projectFilesList,{
    root:currentTreeRoot, view:treeView, rpc:callNative, open:openCodePreview, add:openNewItem,
    refresh:async(directory,removed)=>{
      const workspace=currentTreeRoot(), intended=treeIntent();
      if (!removed || !removeTreeFile(removed)) {
        const files=await fetchProjectFiles({fresh:true});
        if (!files || workspace!==currentTreeRoot()) throw Error('文件操作已完成，文件树刷新失败，请刷新重试');
        if (directory) await window.ZanEditor?.refreshWorkspaceSymbolIndex(files,directory);
      }
      // The menu normally reveals and focuses the target after this callback.
      if (openFilesView || !intended()) throw Error('文件操作已完成，已保留当前位置');
      if (fileTreeSearch.value) {fileTreeSearch.value='';treeView.filter('');}
    }, refreshAll:()=>btnRefreshFiles.click(),
  });
  function addInCurrentFolder() {
    const path = window.ZanEditor?.getActiveFile()?.path || '';
    openNewItem(path ? path.split('/').slice(0,-1).join('/') : 'src');
  }
  async function submitNewProjectFile() {
    if (creatingItem) return;
    const rootPath=currentTreeRoot();
    let intended;
    try {
      const item = describeNewItem();
      if (!rootPath) throw new Error('文件树尚未载入，请刷新后重试');
      // Chromium can defer blur until the next frame after disabling a control.
      // Finish that transition before taking the focus snapshot.
      if (newFileInlineBox.contains(document.activeElement)) document.activeElement.blur();
      newFileInlineBox.querySelectorAll('input,button').forEach(n=>n.disabled=true);
      // Only cancel navigation, never the disk operation. A later click can
      // leave focus on body again while another file is still opening.
      const navigation=creatingItem=new AbortController();
      const active=window.ZanEditor?.getActivePath();
      const cancel=()=>navigation.abort();
      for (const type of ['pointerdown','focusin']) {
        document.addEventListener(type,cancel,{capture:true,signal:navigation.signal});
      }
      const stillHere=()=>!navigation.signal.aborted && currentTreeRoot()===rootPath &&
        window.ZanEditor?.getActivePath()===active;
      const origin=treeIntent();
      intended=()=>stillHere() && origin();
      const result=await callNative('wb_create_item',{rootPath,...item});
      if (currentTreeRoot()!==rootPath) return;
      if (!result?.ok) throw new Error(result?.error || '未能创建，请检查工程目录');
      newFileInlineBox.style.display='none';
      const files=await fetchProjectFiles({fresh:true});
      if (rootPath!==currentTreeRoot()) return;
      if (!files) return fileMenu.notice('已创建 '+item.path+'，文件树刷新失败，请刷新重试');
      if (intended()) {
        if (!openFilesView) {
          if (fileTreeSearch.value) {fileTreeSearch.value='';treeView.filter('');}
          treeView.reveal(item.path.toLowerCase(),item.kind==='folder');
        }
        if (item.kind!=='folder') {
          const afterReveal=treeIntent();
          await window.ZanEditor?.openFile(item.path,item.line || 1,item.column || 1,false,()=>stillHere() && afterReveal());
        }
      }
      if (rootPath!==currentTreeRoot()) return;
      if (item.kind!=='folder' && files===cachedProjectFilesList) window.ZanEditor?.refreshWorkspaceSymbolIndex(files);
      fileMenu.notice('已创建 '+item.path+(item.view ? ' 和 '+item.view : ''));
    } catch(error) {
      itemPreview.textContent=error.message;
      itemPreview.classList.add('invalid');
    } finally {
      const refocus=newFileInlineBox.style.display!=='none' && (!intended || intended());
      creatingItem?.abort();
      creatingItem=null;
      newFileInlineBox.querySelectorAll('input,button').forEach(n=>n.disabled=false);
      if (refocus) newFilePathInput.focus();
    }
  }
  btnNewProjectFile.onclick=addInCurrentFolder;
  newFileInlineBox.querySelectorAll('[data-item-kind]').forEach(b=>b.onclick=()=>chooseItemKind(b.dataset.itemKind));
  btnNewFileCancel.onclick=()=>{newFileInlineBox.style.display='none';};
  btnNewFileCreate.onclick=submitNewProjectFile;
  newFilePathInput.oninput=previewNewItem;
  newFileInlineBox.onkeydown=e=>{
    if (e.isComposing) return;
    if (e.key==='Enter' && e.target===newFilePathInput) {e.preventDefault();submitNewProjectFile();}
    if (e.key==='Escape') btnNewFileCancel.click();
  };
  document.addEventListener('keydown',e=>{
    if (e.isComposing || !(e.ctrlKey || e.metaKey) || !e.shiftKey || e.altKey || e.key.toLowerCase()!=='a') return;
    if (!document.getElementById('editorWorkbenchStage')?.getClientRects().length || document.querySelector('dialog[open]')) return;
    e.preventDefault();e.stopPropagation();switchSidebarTab('files');addInCurrentFolder();
  },true);


    return {
      getCachedProjectFilesList: () => cachedProjectFilesList,
      getCurrentTreeRoot: () => currentTreeRoot(),
      getOpenFilesView: () => openFilesView,
      changeProject,
      requestProjectChange,
      createProjParentDir,
      dropSuccessInfo,
      fetchProjectFiles,
      modalCreateProj,
      mountProjectDirectly,
      openCreateProjWizard,
      openTaskPlan,
      renderTracking,
      setDetectedProject
    };
  }

  global.ZanAppProjects = { init };
})(typeof window !== "undefined" ? window : globalThis);
