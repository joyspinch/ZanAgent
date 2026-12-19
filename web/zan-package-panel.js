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
    return {label:labels[status] || '状态未知',warn:!valid || !!soon || !!expired,
      detail:date ? `${soon?'即将到期 · ':''}${date} ${expired?'已到期':'到期'}` : valid ? '永久有效' : '',
      note:status==='trial'?'仅限开发调试，不能正式发布':status==='module'?'请核对平台、模块签名和授权类型':''};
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
    const current = id => generation===id && owner===project() && modal.style.display!=='none';
    const message = text => {el('pkgInstallStatusBox').textContent=text;};
    function clearPending() {
      clearTimeout(pending?.timer);
      pending=null;
    }
    function manage(name) {
      query.value=name;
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
    function render() {
      tabs.forEach((tab,i)=>tab.setAttribute('aria-pressed',String(i===mode)));
      pricing.hidden=mode!==1;
      el('pkgLocalSection').hidden=mode!==0;
      el('pkgRoots').hidden=mode!==0;
      el('pkgListHeading').textContent=['可直接引用的包','包中心 · 官方包可直接下载','本机开发授权'][mode];
      el('pkgHelp').textContent=['共享包可直接引用。复制到工程会保留本地副本。','购买和售后由作者负责。下载不会产生订单。','只选择作者签发的 .license 文件。请勿将凭证发给 AI 或提交到工程。'][mode];
      const installed=el('installedPkgList');
      list.replaceChildren(); installed.replaceChildren();
      if (!data) { list.textContent='正在读取本地包…'; return; }
      const grants=data.licenses||[], warnings=grants.filter(g=>state(g).warn).length;
      tabs[2].textContent=warnings ? `授权管理 (${warnings})` : '授权管理';
      el('pkgInstalledCountBadge').textContent=`工程内 ${data.installed.length}`;
      el('pkgCurrentProjBadge').textContent=data.projectRoot.split(/[\\/]/).filter(Boolean).pop();
      el('pkgCurrentProjBadge').title=data.projectRoot;
      el('pkgRoots').textContent=`SDK　${data.packagesDir}\n共享　${data.sharedPackagesDir}`;
      const matches=text=>text.toLowerCase().includes(query.value.trim().toLowerCase());
      if (mode===0) {
        for (const name of data.installed.filter(matches)) {
          const grant=grants.find(g=>g.name===name);
          const item=row(installed,name,'',grant?state(grant).label:'工程',grant&&state(grant).warn?'warn':'');
          if (grant) button(item,'管理授权',()=>manage(name));
        }
        if (!installed.childElementCount) installed.textContent=data.installed.length?'没有匹配的工程包':'工程内暂无依赖包副本';
        for (const name of data.available.filter(matches)) {
          const item=row(list,name,'',data.shared.includes(name)?'共享':'SDK');
          if (grants.some(g=>g.name===name)) button(item,'管理授权',()=>manage(name));
          if (!data.installed.includes(name)) button(item,'复制到工程',()=>install(name,false)).classList.add('btn-install-pkg');
        }
      } else if (mode===1) {
        if (!catalog) {list.textContent=loading?'正在连接包中心…':'包中心暂不可用，请刷新重试。';return;}
        for (const pkg of catalog) {
          if (!matches([pkg.name,pkg.summary,pkg.author,pkg.license].join(' ')) || (pricing.value && pricing.value!==pkg.pricing)) continue;
          const saved=data.installed.includes(pkg.name);
          const desc=[pkg.version,pkg.author,pkg.summary].filter(Boolean).join(' · ');
          const item=row(list,pkg.name,desc,(pkg.pricing==='free'?'免费':'付费')+(saved?' · 工程已有':!pkg.downloadable?' · 仅展示':''));
          link(item,pkg);
          if (pkg.downloadable && !saved) button(item,'下载到工程',()=>install(pkg.name,true)).classList.add('btn-install-pkg');
          if (grants.some(g=>g.name===pkg.name)) button(item,'管理授权',()=>manage(pkg.name));
          packageDetails(item,pkg);
        }
      } else {
        for (const grant of grants.filter(g=>matches(`${g.name} ${g.version||''}`))) {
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
        data=result;render();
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
        message(result?.ok?`${name} 授权已导入。`:`未导入。${labels[result?.status]||'请刷新并核对授权状态'}`);
        await local(id);
      } catch {if(current(id))message('没有收到导入结果，请刷新并核对授权状态。');}
      finally {if(current(id)){busy=false;render();}}
    });
    function close() {generation++;clearPending();modal.style.display='none';previous?.focus();}
    open.onclick=()=>{
      generation++;owner=project();previous=document.activeElement;mode=0;clearPending();data=catalog=null;busy=loading=false;
      query.value=pricing.value='';message('');modal.style.display='flex';
      el('pkgCurrentProjBadge').textContent=el('pkgInstalledCountBadge').textContent=el('pkgRoots').textContent='';
      tabs[2].textContent='授权管理';render();query.focus();local(generation);
    };
    tabs.forEach((tab,i)=>tab.onclick=()=>select(i));
    el('btnClosePkgMgrModal').onclick=el('btnClosePkgMgrModal2').onclick=close;
    modal.addEventListener('keydown',e=>{
      if(e.key==='Escape'){e.preventDefault();e.stopPropagation();close();}
      if(e.key==='Tab') {
        const nodes=[...modal.querySelectorAll('button:not(:disabled),input,select,a')].filter(n=>n.getClientRects().length);
        if(document.activeElement===(e.shiftKey?nodes[0]:nodes.at(-1))){e.preventDefault();(e.shiftKey?nodes.at(-1):nodes[0]).focus();}
      }
    });
    query.oninput=pricing.onchange=render;
    el('btnRefreshPackages').onclick=()=>{
      if(busy || loading) return;
      if(!current(generation)){close();return;}
      generation++;message('');local(generation);global.ZanEditor?.refreshPackages?.();
      catalog=null;if(mode===1)remote(generation);
    };
  }
  global.ZanPackagePanel={mount,state,purchase};
})(window);
