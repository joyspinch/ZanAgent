(function(global) {
  'use strict';
  const labels = {paid:'正式授权', trial:'试用中', expired:'已过期', missing:'未授权', invalid:'凭证或包信息无效',
    module:'本机模块不可用', sdk:'需要新版 SDK', directory:'请检查 ZAN_LICENSE_DIR', io:'读写失败',
    changed:'工程或包已改变，请刷新', exists:'已有授权，请刷新后选择替换'};
  function state(grant) {
    const end = grant.expires * 1000;
    const valid = grant.ok && ['trial','paid'].includes(grant.status);
    const expired = end && end <= Date.now();
    const soon = valid && end && !expired && end - Date.now() <= 7 * 86400000;
    const status = expired ? 'expired' : grant.status;
    const date = end ? new Date(end).toLocaleString('zh-CN',{hour12:false}) : '';
    return {status,label:labels[status] || '状态未知',warn:!valid || !!soon || !!expired,soon:!!soon,
      detail:date ? `${soon?'即将到期 · ':''}${date} ${expired?'已到期':'到期'}` : valid ? '永久有效' : '',
      note:status==='trial'?'仅限开发调试，不能正式发布':status==='module'?'请核对平台、模块签名和授权类型':''};
  }
  // Only recognize compiler messages. Never turn log content into a path,
  // purchase URL, picker request or an automatic action.
  function advice(message) {
    const text=typeof message==='string' && message.trim();
    if (!text || text.length>1024) return;
    const missing=/^([\w.]+) requires a publisher license\. Place \1@([\w.+-]+)\.license in ZAN_LICENSE_DIR \(absolute path\)$/.exec(text);
    const invalid=/^invalid publisher license for ([\w.]+)@([\w.+-]+)$/.exec(text);
    const named=missing || invalid;
    if (named) return {name:named[1],version:named[2],hint:missing?'缺少开发授权。':'凭证无效，请核对作者和版本。'};
    for(const [prefix,hint] of [
      ['expired publisher license for ','授权已过期，请向作者续期。'],
      ['trial cannot authorize publication or unlimited use of ','试用仅限开发调试，正式发布需要正式授权。'],
      ['cannot read publisher license for ','无法读取授权，请检查本机目录和访问权限。'],
      ['encrypted module requires a module license for ','此包需要作者签发的加密模块凭证。'],
      ['module authentication failed for ','模块认证失败，请核对模块和配套凭证。']
    ]) {
      if(text.startsWith(prefix)) {
        const name=text.slice(prefix.length);
        if(/^[A-Za-z]\w*(?:\.\w+)*$/.test(name)) return {name,hint};
      }
    }
    const target=/^missing protected module for ([\w.]+) on ([\w-]+)$/.exec(text);
    if(target) return {hint:`${target[1]} 缺少 ${target[2]} 模块，请更换目标平台或向作者索取该平台版本。`};
    if(text.startsWith('protected module target mismatch for ')) return {hint:'模块与目标平台不匹配，请检查构建目标。'};
    if(text.startsWith('AES-GCM acceleration unavailable for ')) return {hint:'当前编译主机不支持模块所需的 AES-GCM 硬件加速。'};
    if(text==='cannot archive protected module objects in a static library') return {hint:'加密模块不支持归档到静态库，请调整输出类型。'};
    if(text==='ZAN_LICENSE_DIR requires an absolute path') return {hint:'请将 ZAN_LICENSE_DIR 设为工程外的绝对路径，重启后重试。'};
    if(/^(invalid protected module|protected module does not match|invalid commercial package|missing commercial manifest|cannot read package or protected module)/.test(text))
      return {hint:'请核对包清单、模块签名和发行来源，必要时联系作者。'};
  }
  function purchase(pkg) {
    if (pkg?.pricing !== 'paid') return null;
    try {
      const url = new URL(pkg.purchase);
      if (url.protocol === 'https:' && !url.username && !url.password) return url;
    } catch {}
    return null;
  }
  function mount(rpc, project) {
    const el = id => document.getElementById(id);
    const modal = el('modalPkgMgr'), open = el('btnZanPkgMgr');
    if (!modal || !open) return;
    const tabs = [el('btnLocalPackages'),el('btnPackageCenter'),el('btnPackageGrants')];
    const query = el('pkgSearchInput'), pricing = el('pkgPricing'), list = el('availablePkgList');
    let mode=0, data, catalog, generation=0, owner, pending, previous, loading=false, busy=false;
    let diagnosis, workspace, expiryTimer, review, reviewScroll=0;
    const root=()=>global.ZanEditor?.workspaceRoot?.()||'';
    const normalize=path=>{
      const value=path.replaceAll('\\','/').replace(/\/+$/,'');
      return /^(?:[a-z]:\/|\/\/)/i.test(value)?value.toLowerCase():value;
    };
    const current = id => generation===id && owner===project() && workspace===root() && modal.style.display!=='none';
    const message = text => {el('pkgInstallStatusBox').textContent=text;};
    const filter=node('select','form-control','');
    filter.id='pkgGrantFilter';
    filter.setAttribute('aria-label','授权状态');
    for(const [value,text] of [['','全部授权'],['warn','需处理'],['soon','七天内到期'],['trial','试用中'],['paid','正式授权']])
      filter.add(new Option(text,value));
    pricing.after(filter);
    filter.hidden=true;
    const forget=button(el('pkgListHeading'),'清除此工程的信任',()=>reviewAction('forget'));
    forget.id='pkgForget';
    const controls=node('div','pkg-review-actions','');
    el('pkgHelp').after(controls);
    function matchesStatus(grant) {
      const info=state(grant);
      switch(filter.value) {
        case 'warn':return info.warn;
        case 'soon':return info.soon;
        case 'trial':case 'paid':return grant.ok && info.status===filter.value;
        default:return true;
      }
    }
    function scheduleExpiry() {
      clearTimeout(expiryTimer);
      const now=Date.now(), id=generation;
      let next=Infinity;
      for(const grant of data.licenses||[]) {
        const end=grant.expires*1000;
        if(!grant.ok || !end || end<=now) continue;
        const warning=end-7*86400000;
        next=Math.min(next,warning>now?warning:end);
      }
      if(!Number.isFinite(next)) return;
      expiryTimer=setTimeout(()=>{
        if(!current(id)) return;
        if(mode!==1 && !busy) {
          const focus=document.activeElement;
          const parent=focus.closest('#installedPkgList,#availablePkgList');
          const action=parent && focus.closest('.pkg-row')?.querySelector('strong')?.textContent;
          const scroller=modal.querySelector('.modal-body'),top=scroller.scrollTop;
          render();
          scroller.scrollTop=top;
          if(action && !focus.isConnected) {
            const row=[...parent.querySelectorAll('.pkg-row')].find(n=>n.querySelector('strong')?.textContent===action);
            const replacement=row && [...row.querySelectorAll('button,a')].find(n=>n.textContent===focus.textContent);
            (replacement||query).focus({preventScroll:true});
          }
        } else tabs[2].textContent=grantHeading();
        scheduleExpiry();
      },Math.min(2147483647,next-now+20));
    }
    function grantHeading() {
      const warnings=(data.licenses||[]).filter(g=>state(g).warn).length;
      return warnings ? `授权管理 (${warnings})` : '授权管理';
    }
    function clearPending() {
      clearTimeout(pending?.timer);
      pending=null;
    }
    function manage(name) {
      query.value=name;
      filter.value='';
      diagnosis=null;
      select(2);
      query.focus();
    }
    function node(tag,cls,text) {
      const item=document.createElement(tag);
      item.className=cls; item.textContent=text;
      return item;
    }
    function button(row,text,action) {
      const btn=node('button','btn btn-xs btn-outline',text);
      btn.disabled=busy;
      btn.onclick=action;
      row.append(btn);
      return btn;
    }
    function link(row,pkg) {
      const url=purchase(pkg);
      if (!url) return;
      const a=node('a','','作者购买页 ↗ '+url.hostname);
      a.href=url.href; a.target='_blank'; a.rel='noopener noreferrer'; a.title=url.href;
      row.append(a);
    }
    function packageDetails(item,pkg) {
      const name=/^[A-Za-z]\w*(?:\.\w+)*$/;
      if(typeof pkg.name!=='string' || !name.test(pkg.name) || pkg.name.length>127) return;
      const official=pkg.downloadable===true && pkg.publisherId==='official';
      const publisher=(official || /^[a-f0-9]{64}$/.test(pkg.publisherId||'')) ? pkg.publisherId : '';
      const key=`zan.package.watch.${publisher}.${pkg.name}`;
      let version;
      try {version=global.localStorage.getItem(key);} catch {}
      const badge=node('span','pkg-state warn','版本有变化');
      badge.hidden=!version || version===pkg.version;
      item.append(badge);
      const toggle=button(item,'详情',()=>{
        if(panel.hidden) {
          if(!panel.childElementCount) populate();
          if(version && version!==pkg.version) remember(true);
        }
        panel.hidden=!panel.hidden;
        toggle.setAttribute('aria-expanded',String(!panel.hidden));
        toggle.textContent=panel.hidden?'详情':'收起';
      });
      toggle.setAttribute('aria-expanded','false');
      toggle.setAttribute('aria-label',pkg.name+' 详情');
      const panel=node('div','pkg-detail','');
      panel.id='pkg-detail-'+pkg.name;
      toggle.setAttribute('aria-controls',panel.id);
      panel.hidden=true;
      item.append(panel);
      function remember(active) {
        try {
          if(active) global.localStorage.setItem(key,pkg.version);
          else global.localStorage.removeItem(key);
          version=active?pkg.version:null;
          badge.hidden=true;
        } catch {message('当前窗口无法保存版本关注设置。');}
      }
      function webLink(parent,text,path) {
        const a=node('a','',text+' ↗');
        a.href='https://www.zanlang.top/zh-cn/'+path;
        a.target='_blank';a.rel='noopener noreferrer';
        parent.append(a);
      }
      function populate() {
        const links=node('div','pkg-links','');
        webLink(links,'官网详情与课程',`packages/${pkg.name}/`);
        if(publisher) webLink(links,official?'官方主页':'发布者主页',`publishers/${publisher}/`);
        if(version!==undefined && pkg.version) {
          const watch=button(links,version?'取消关注':'关注版本变化',()=>{
            remember(!version);
            watch.textContent=version?'取消关注':'关注版本变化';
            watch.setAttribute('aria-pressed',String(!!version));
          });
          watch.setAttribute('aria-pressed',String(!!version));
        }
        panel.append(node('div','',`目录版本 ${pkg.version||'未知'} · 许可协议 ${pkg.license||'未提供'}`));
        if(version && version!==pkg.version) panel.append(node('div','',`上次查看 ${version}，工程副本保持原样。`));
        if(publisher && !official) panel.append(node('div','font-mono',`发布者指纹 ${publisher}`));
        if(Array.isArray(pkg.dependencies)) {
          const deps=node('div','pkg-links',`直接依赖 ${pkg.dependencies.length}`);
          for(const dep of pkg.dependencies) {
            const [id,v]=String(dep).split('@');
            if(name.test(id) && /^\d+\.\d+\.\d+$/.test(v)) webLink(deps,dep,`packages/${id}/#v${v}`);
          }
          panel.append(deps);
        }
        if(pkg.pricing==='paid') panel.append(node('div','','开发或调试前请向作者获取授权。下载不会产生订单。'));
        panel.append(links);
      }
    }
    function row(parent,name,description,tag,tone='') {
      const item=node('div','pkg-row',''), info=node('div','pkg-info','');
      info.append(node('strong','font-mono',name));
      if (description) info.append(node('small','',description));
      item.append(info,node('span','pkg-state '+tone,tag));
      parent.append(item);
      return item;
    }
    function showPlan() {
      const panel=node('section','pkg-plan','');
      const heading=node('h4','',review.name+' · 安装预览');
      heading.tabIndex=-1;
      panel.append(heading,node('p','','第三方发行签名已验证。请核对作者指纹、仓库和许可条款。签名无法保证代码安全，包内可能包含原生模块或生成器。'));
      const choices=[];
      for(const entry of review.items) {
        const official=entry.publisherId==='official';
        const item=node('div','pkg-pin','');
        const info=node('div','pkg-links','');
        info.append(node('strong','font-mono',entry.name+'@'+entry.version),
          node('span','pkg-state '+(entry.trusted?'valid':'warn'),official?'官方':entry.trusted?'本工程已信任':'需确认'),
          node('span','',entry.present?'复核已有文件':entry.localIntegrity?'保留已有版本':'待下载'));
        item.append(info,node('div','',[entry.author,entry.pricing==='paid'?'付费':'免费',entry.license].join(' · ')),
          node('div','font-mono',entry.source+' · '+entry.gitCommit));
        if(!official) item.append(node('div','font-mono','作者指纹 '+entry.publisherId));
        item.append(node('div','font-mono','内容摘要 '+entry.integrity));
        if(entry.localIntegrity && !entry.present) item.append(node('div','font-mono','本地记录 '+entry.localIntegrity));
        if(entry.dependencies?.length) item.append(node('div','','直接依赖 '+entry.dependencies.join('、')));
        if(entry.pricing==='paid') link(item,entry);
        if(!entry.trusted && !review.blocked && !review.items.at(-1).present) {
          const label=node('label','','');
          const checkbox=node('input','','');
          checkbox.type='checkbox';checkbox.value=entry.name;checkbox.disabled=busy;
          label.append(checkbox,document.createTextNode('允许 AI 在此工程自动下载该作者的此包'));
          item.append(label);choices.push(checkbox);
        }
        panel.append(item);
      }
      if(choices.length) panel.append(node('p','','默认仅安装一次。勾选后，本次启动期间可自动下载同一作者、仓库和许可条件下的该包，包括后续版本。退出后失效。'));
      el('pkgHelp').textContent=review.items.some(item=>item.pricing==='paid')?
        '下载不产生订单。开发调试前请向作者取得授权。':'确认后仅向当前工程添加依赖。';
      const conflict=review.blocked || (review.items.at(-1).present?'工程中已有相同摘要的包，不会重复安装。':'');
      if(conflict) panel.append(node('p','pkg-warning',conflict));
      button(controls,'返回列表',leavePlan);
      if(!conflict) button(controls,'确认安装',()=>reviewAction('confirm',review.name,
        choices.filter(c=>c.checked).map(c=>c.value))).classList.add('pkg-confirm');
      list.append(panel);
    }
    function restoreList(name) {
      modal.querySelector('.modal-body').scrollTop=reviewScroll;
      const trigger=[...list.querySelectorAll('[data-review]')].find(n=>n.dataset.review===name);
      (trigger||query).focus({preventScroll:true});
    }
    function leavePlan() {
      if(busy || !review) return;
      const name=review.name;
      review=null;message('');render();restoreList(name);
    }
    async function reviewAction(action,name,remember=[]) {
      const id=generation;
      if(!data || busy) return;
      if(!current(id)) {message('工程已切换，请重新打开依赖包。');return;}
      if(action==='forget' && !global.confirm('清除此工程在本次启动期间允许 AI 下载的第三方包？已安装的文件和开发授权会保留。')) return;
      const scroller=modal.querySelector('.modal-body');
      if(action==='preview') reviewScroll=scroller.scrollTop;
      const request={action,name,root:data.projectRoot.replaceAll('\\','/')};
      if(action==='confirm') Object.assign(request,{revision:review.revision,remember});
      busy=true;
      message(action==='preview'?'正在验证发行签名和依赖…':action==='confirm'?'正在下载并核对锁定版本…':'正在清除信任…');
      modal.querySelectorAll('.pkg-review-actions button,.pkg-plan input,[data-review],#pkgForget').forEach(n=>n.disabled=true);
      try {
        const result=await rpc('wb_package_review',JSON.stringify(request));
        if(!current(id)) return;
        if(!result?.ok) throw Error(result?.error||'未收到安装结果，请刷新后核对。');
        if(action==='preview') {
          if(!result.items?.length || result.name!==name || !result.revision || normalize(result.root)!==normalize(request.root))
            throw Error(labels.changed);
          review=result;message('');
        } else if(action==='forget') {
          message('已清除此工程的第三方包信任，已安装文件保持不变。');
        } else {
          review=null;
          message(`已安装 ${result.added.join('、')}`+(result.requiresLicense?.length?'。请在授权管理中核对付费依赖。':''));
          global.ZanEditor?.refreshPackages?.();
          await local(id);
        }
      } catch(error) {
        if(current(id)) {review=null;message(error.message);}
      } finally {
        if(current(id)) {
          busy=false;render();
          if(review) {scroller.scrollTop=0;list.querySelector('h4').focus({preventScroll:true});}
          else if(action==='forget') forget.focus();
          else restoreList(name);
        }
      }
    }
    function render() {
      tabs.forEach((tab,i)=>tab.setAttribute('aria-pressed',String(i===mode)));
      pricing.hidden=mode!==1;
      filter.hidden=mode!==2;
      el('pkgLocalSection').hidden=mode!==0;
      el('pkgRoots').hidden=mode!==0;
      el('pkgListHeading').textContent=['可直接引用的包','包中心 · 官方包可直接下载','本机开发授权'][mode];
      el('pkgListHeading').hidden=!!review;
      el('btnClosePkgMgrModal2').hidden=!!review;
      controls.replaceChildren();
      controls.hidden=!review;
      if(mode===1 && !review) el('pkgListHeading').append(forget);
      forget.disabled=busy || !data;
      modal.querySelector('.pkg-tools').hidden=!!review;
      el('pkgHelp').textContent=['共享包可直接引用。复制到工程会保留本地副本。','购买和售后由作者负责。下载不会产生订单。','只选择作者签发的 .license 文件。请勿将凭证发给 AI 或提交到工程。'][mode];
      const installed=el('installedPkgList');
      list.replaceChildren(); installed.replaceChildren();
      if (!data) { list.textContent='正在读取本地包…'; return; }
      const grants=data.licenses||[];
      tabs[2].textContent=grantHeading();
      el('pkgInstalledCountBadge').textContent=`工程内 ${data.installed.length}`;
      el('pkgCurrentProjBadge').textContent=data.projectRoot.split(/[\\/]/).filter(Boolean).pop();
      el('pkgCurrentProjBadge').title=data.projectRoot;
      el('pkgRoots').textContent=`SDK　${data.packagesDir}\n共享　${data.sharedPackagesDir}`;
      const matches=text=>text.toLowerCase().includes(query.value.trim().toLowerCase());
      if (mode===0) {
        for (const name of data.installed.filter(matches)) {
          const grant=grants.find(g=>g.name===name);
          const info=grant && state(grant);
          const item=row(installed,name,info?.detail,info?.label||'工程',info?.warn?'warn':'');
          if (grant) button(item,'管理授权',()=>manage(name));
        }
        if (!installed.childElementCount) installed.textContent=data.installed.length?'没有匹配的工程包':'工程内暂无依赖包副本';
        for (const name of data.available.filter(matches)) {
          const item=row(list,name,'',data.shared.includes(name)?'共享':'SDK');
          if (grants.some(g=>g.name===name)) button(item,'管理授权',()=>manage(name));
          if (!data.installed.includes(name)) button(item,'复制到工程',()=>install(name,false)).classList.add('btn-install-pkg');
        }
      } else if (mode===1) {
        if(review) {showPlan();return;}
        if (!catalog) {list.textContent=loading?'正在连接包中心…':'包中心暂不可用，请刷新重试。';return;}
        for (const pkg of catalog) {
          if (!matches([pkg.name,pkg.summary,pkg.author,pkg.license].join(' ')) || (pricing.value && pricing.value!==pkg.pricing)) continue;
          const saved=data.installed.includes(pkg.name);
          const desc=[pkg.version,pkg.author,pkg.summary].filter(Boolean).join(' · ');
          const item=row(list,pkg.name,desc,(pkg.pricing==='free'?'免费':'付费')+(saved?' · 工程已有':pkg.reviewable?' · 第三方':!pkg.downloadable?' · 仅展示':''));
          link(item,pkg);
          if (pkg.downloadable && !saved) button(item,'下载到工程',()=>install(pkg.name,true)).classList.add('btn-install-pkg');
          if (pkg.reviewable && !pkg.downloadable)
            button(item,saved?'核对版本':'预览安装',()=>reviewAction('preview',pkg.name)).dataset.review=pkg.name;
          if (grants.some(g=>g.name===pkg.name)) button(item,'管理授权',()=>manage(pkg.name));
          packageDetails(item,pkg);
        }
      } else {
        const focused=diagnosis && query.value===diagnosis.name;
        const relevant=grants.filter(g=>focused?g.name===diagnosis.name &&
          (!diagnosis.version || g.version===diagnosis.version):matches(`${g.name} ${g.version||''}`));
        if(focused && !relevant.length) {
          list.textContent='未找到诊断对应的本机包版本。请核对当前工程、依赖版本和 SDK，或清空搜索后查看全部授权。';
          return;
        }
        for (const grant of relevant.filter(matchesStatus)) {
          const {label,detail,warn,note}=state(grant);
          const item=row(list,grant.name,[grant.version,detail,note].filter(Boolean).join(' · '),label,warn?'warn':'valid');
          const pkg=catalog?.find(p=>p.name===grant.name && p.version===grant.version);
          if (purchase(pkg)) link(item,pkg);
          else if (warn || grant.status==='trial') button(item,'查找作者',()=>{query.value=grant.name;pricing.value='';select(1);query.focus();});
          if (grant.version) button(item,grant.existing?'替换授权':'导入授权',()=>pick(grant));
        }
        if (!grants.length) {list.textContent='当前工程和可引用的包中没有付费依赖。安装付费包后，可在这里导入授权。';return;}
      }
      if (!list.childElementCount) list.textContent='未找到匹配的包';
    }
    async function local(id) {
      try {
        const result=await rpc('dispatchAction','zan_pkg_list');
        if (!current(id)) return;
        if (!result?.ok) throw Error(result?.error||'无法读取包目录');
        if(workspace && normalize(result.projectRoot)!==normalize(workspace)) {
          data=null;render();throw Error(labels.changed);
        }
        data=result;render();scheduleExpiry();
      } catch(err) {if (current(id)) {message(err.message);if(!data)list.textContent='请刷新重试';}}
    }
    async function remote(id) {
      if (catalog || loading) return;
      loading=true;render();
      try {
        const result=await rpc('dispatchAction','zan_pkg_search');
        if (!current(id)) return;
        if (!result?.ok || !Array.isArray(result.packages)) throw Error(result?.error||'包中心暂不可用');
        catalog=result.packages;
      } catch(err) {if(current(id) && mode===1)message(err.message);}
      finally {if(current(id)){loading=false;render();}}
    }
    function select(i) {
      if(busy) return;
      if(review) {review=null;message('');}
      mode=i;render();
      if(i===1) remote(generation);
    }
    async function install(name,remotePackage) {
      const id=generation;
      if (!current(id) || busy) return;
      busy=true;render();message(`正在${remotePackage?'下载并校验':'复制'} ${name}…`);
      try {
        const result=await rpc('dispatchAction',(remotePackage?'zan_pkg_download:':'zan_pkg_install:')+name);
        if (!current(id)) return;
        if (!result?.ok) throw Error(result?.error||result?.output||'安装失败');
        message(`已安装 ${name}`+(result.requiresLicense?.length?'。请在授权管理中核对付费依赖。':''));
        global.ZanEditor?.refreshPackages?.(); await local(id);
      } catch(err) {if(current(id))message(err.message);}
      finally {if(current(id)){busy=false;render();}}
    }
    async function pick(grant) {
      if (!current(generation) || busy) return;
      if (grant.existing && !global.confirm(`替换 ${grant.name}@${grant.version} 的本机授权？其他使用这个版本的工程也会生效。`)) return;
      const id=crypto.getRandomValues(new Uint32Array(4)).join('-');
      pending={id,generation,name:grant.name,timer:setTimeout(()=>{
        if(pending?.id!==id) return;
        clearPending();busy=false;
        message('未收到选择结果，请在 ZanAgent 桌面窗口重试。');render();
      },120000)};
      busy=true;render();message('请选择作者签发的 .license 文件');query.focus();
      try {
        const reply=await rpc('wb_package_license_pick',JSON.stringify({id,root:data.projectRoot.replaceAll('\\','/'),name:grant.name,version:grant.version,replace:!!grant.existing}));
        if (!reply?.ok) throw Error(reply?.error||'无法打开原生文件选择器，请检查 ZanAgent 版本');
      } catch(err) {if(pending?.id===id){clearPending();busy=false;message(err.message);render();}}
    }
    global.zan?.on?.('package_grant_picked',async event=>{
      if (!pending || event.id!==pending.id || !current(pending.generation)) return;
      const {generation:id,name}=pending;clearPending();
      try {
        if (!event.ticket) {message('未选择文件，原授权保持不变。');return;}
        message('正在验证授权…');
        const result=await rpc('wb_package_license_apply',event.ticket);
        if (!current(id)) return;
        message(result?.ok?`${name} 授权已导入。请手动重试之前的构建或发布。`:`未导入。${labels[result?.status]||'请刷新并核对授权状态'}`);
        if(result?.ok) global.ZanEditor?.recheckPackages?.();
        await local(id);
      } catch {if(current(id))message('没有收到导入结果，请刷新并核对授权状态。');}
      finally {if(current(id)){busy=false;render();}}
    });
    function close() {
      generation++;clearPending();clearTimeout(expiryTimer);modal.style.display='none';
      if(previous?.isConnected) previous.focus();
      else (el('problemRecheck')||open).focus();
    }
    function show(issue) {
      generation++;owner=project();workspace=root();previous=document.activeElement;mode=issue?2:0;
      clearPending();clearTimeout(expiryTimer);data=catalog=null;busy=loading=false;
      diagnosis=issue;review=null;
      query.value=issue?.name||'';pricing.value=filter.value='';
      message(issue?.hint||'');modal.style.display='flex';
      el('pkgCurrentProjBadge').textContent=el('pkgInstalledCountBadge').textContent=el('pkgRoots').textContent='';
      tabs[2].textContent='授权管理';render();query.focus();local(generation);
    }
    open.onclick=()=>show();
    function notice(issue) {
      const row=node('div','pkg-diagnostic',issue.name?`${issue.name}${issue.version?'@'+issue.version:''} · ${issue.hint}`:issue.hint);
      if(issue.name) {
        const id=project(), path=root();
        const action=button(row,'管理授权',()=>{
          if(id!==project() || path!==root()) {row.textContent=labels.changed;return;}
          show(issue);
        });
        action.disabled=false;
      }
      return row;
    }
    global.ZanPackagePanel.projectDiagnostics=(box,entries)=>{
      const issue=entries?.find(d=>d.code==='D0013' && d.severity===1);
      const detail=issue && advice(issue.message);
      const prev=el('pkgProjectDiagnostic');
      if(!detail) {prev?.remove();return;}
      if(prev && prev.dataset.issue===issue.message && prev.dataset.root===root()) return;
      prev?.remove();
      const row=notice(detail);
      row.id='pkgProjectDiagnostic';row.dataset.issue=issue.message;row.dataset.root=root();
      box.before(row);
    };
    let tail='',last;
    global.ZanPackagePanel.outputDiagnostics=(chunk,line,pub)=>{
      // A native stdout event can split a line across consecutive reads.
      if(typeof chunk!=='string') return;
      const text=(last?.isConnected && last.nextElementSibling===line?tail:'')+chunk;
      last=line;
      tail='';
      if(!text.includes('D0013')) {
        const part=text.slice(text.lastIndexOf('\n')+1);
        if(part && 'error: [D0013]'.startsWith(part)) tail=part;
        return;
      }
      const parts=text.split(/\r?\n/);
      for(const part of parts) {
        const match=/^error: \[D0013\] (.+)$/.exec(part.trim());
        const issue=match && advice(match[1]);
        if(issue) {
          line?.append(notice(issue));
          pub?.append(notice(issue));
        } else if(part===parts.at(-1) && part.length<1100 && part.startsWith('error: [D0013]')) tail=part;
      }
    };
    tabs.forEach((tab,i)=>tab.onclick=()=>select(i));
    el('btnClosePkgMgrModal').onclick=el('btnClosePkgMgrModal2').onclick=close;
    modal.addEventListener('keydown',e=>{
      if(e.key==='Escape'){e.preventDefault();e.stopPropagation();if(review && !busy) leavePlan();else close();}
      if(e.key==='Tab') {
        const nodes=[...modal.querySelectorAll('button:not(:disabled),input,select,a')].filter(n=>n.getClientRects().length);
        if(document.activeElement===(e.shiftKey?nodes[0]:nodes.at(-1))){e.preventDefault();(e.shiftKey?nodes.at(-1):nodes[0]).focus();}
      }
    });
    query.oninput=()=>{if(diagnosis){diagnosis=null;message('');}render();};
    pricing.onchange=filter.onchange=render;
    el('btnRefreshPackages').onclick=()=>{
      if(busy || loading) return;
      if(!current(generation)){close();return;}
      generation++;review=null;message('');local(generation);global.ZanEditor?.refreshPackages?.();
      catalog=null;if(mode===1)remote(generation);
    };
  }
  global.ZanPackagePanel={mount,state,purchase};
})(window);
