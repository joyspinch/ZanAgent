// Source snapshots for installed libraries. Publish complete packages only and
// ignore replies that belong to a previous project or an abandoned import.
(function(global) {
  const key = path => String(path || '').replace(/\\/g,'/').replace(/\/+$/,'').toLowerCase();

  async function readSourceIndex(rpc, intel, name, current, progress, root) {
    let offset=0, total, index, directory;
    do {
      const batch=await rpc(name ? 'wb_package_sources' : 'wb_sdk_sources',name ? {package:name,offset} : {offset});
      if (!current()) return null;
      if (!batch?.ok || !Array.isArray(batch.files) || !Number.isInteger(batch.total) || !Number.isInteger(batch.next) ||
          batch.next<=offset || batch.next>batch.total || (name && key(batch.rootPath)!==key(root)) ||
          (offset && (total!==batch.total || directory!==batch.sourceDir))) throw new Error('源码清单不可用或已变化');
      index ||= intel.createSdkIndex(batch.host,name);
      total=batch.total;
      directory=batch.sourceDir;
      let start=performance.now();
      for (const file of batch.files) {
        index.add(file.path,file.source);
        if (performance.now()-start>8) {
          await new Promise(resolve=>setTimeout(resolve,0));
          if (!current()) return null;
          start=performance.now();
        }
      }
      offset=batch.next;
      progress?.(offset,total);
    } while (offset<total);
    return {index,total};
  }

  function requestedPackages(available,imports) {
    const wanted=new Set();
    // Parent packages can supply base classes, e.g. Form -> WindowRoot -> Control.
    for (const ns of imports) {
      for (let name=ns;name;name=name.slice(0,Math.max(0,name.lastIndexOf('.')))) {
        if (available.has(name)) wanted.add(name);
      }
    }
    return wanted;
  }

  function watch(rpc,intel,root,report) {
    const loaded=new Map(), failures=new Set();
    let pending;
    let available, wanted=new Set(), running=false, disposed=false, timer;
    function publish() {
      intel.setPackageIndexes(available,loaded.values());
      report({loaded,failures,wanted});
    }
    async function drain() {
      if (running) return;
      running=true;
      try {
        while (!disposed) {
          const name=Array.from(wanted).find(n=>!loaded.has(n) && !failures.has(n));
          if (!name) return;
          pending=name;
          const current=()=>!disposed && pending===name;
          try {
            const result=await readSourceIndex(rpc,intel,name,current,null,root);
            if (!current() || !result) continue;
            const snapshot=result.index.snapshot();
            if (snapshot.stats.files!==result.total) throw new Error('依赖包读取不完整');
            loaded.set(name,snapshot);
          } catch (error) {
            if (!current()) continue;
            failures.add(name);
          }
          publish();
        }
      } finally {running=false}
    }
    function update() {
      if (disposed || !available) return;
      const next=requestedPackages(available,intel.workspaceImports());
      if (next.size===wanted.size && [...next].every(name=>wanted.has(name))) return;
      wanted=next;
      if (!wanted.has(pending)) pending=null;
      for (const name of loaded.keys()) if (!wanted.has(name)) loaded.delete(name);
      for (const name of failures) if (!wanted.has(name)) failures.delete(name);
      publish();
      drain();
    }
    async function start() {
      const result=await rpc('wb_package_sources',{});
      if (disposed) return;
      if (!result?.ok || key(result.rootPath)!==key(root) || !Array.isArray(result.packages)) throw new Error('依赖包清单不可用');
      available=new Set(result.packages);
      publish();
      update();
    }
    function changed() {
      clearTimeout(timer);
      if (!disposed && available) timer=setTimeout(update,100);
    }
    function dispose() {
      disposed=true;
      clearTimeout(timer);
      intel.setPackageIndexes([],[]);
    }
    return {start,changed,dispose};
  }
  global.ZanPackages={readSourceIndex,requestedPackages,watch};
})(window);
