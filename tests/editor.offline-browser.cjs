'use strict';
// Loaded only by editor.project.ps1 -OfflineWebViewPolicy for the separate
// Playwright browser. WebView2 receives its switches from WebSecurity instead.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');

const [root]=process.argv.slice(2).filter(arg=>/^zan-project-check-[a-f0-9]{32}$/.test(path.basename(arg)));
assert.ok(root && path.isAbsolute(root) && fs.realpathSync(root)===path.resolve(root));
assert.equal(fs.realpathSync(path.dirname(root)),fs.realpathSync(process.env.TEMP));
assert.match(process.env.CHROME_PATH,/^[A-Za-z]:[\\/]/);
// Keep the Playwright driver local too, including its API requests.
for (const name of Object.keys(process.env)) {
  if (/^(PW_|PLAYWRIGHT_|WEBVIEW2_|LLM_|OPENAI_|ANTHROPIC_|AZURE_OPENAI_|.*_PROXY$)/i.test(name)) delete process.env[name];
}
process.env.NO_PROXY='127.0.0.1';
const {chromium}=require('playwright-core');
const launch=chromium.launch.bind(chromium);
chromium.launch=options=>{
  assert.deepEqual(options,{executablePath:process.env.CHROME_PATH,headless:true});
  const env={};
  for (const key of ['SystemRoot','WINDIR','SystemDrive','ComSpec','OS','NUMBER_OF_PROCESSORS','PATHEXT',
    'PROCESSOR_ARCHITECTURE','ProgramFiles','ProgramFiles(x86)','ProgramW6432','ProgramData','ALLUSERSPROFILE']) {
    if (process.env[key]) env[key]=process.env[key];
  }
  // Chrome checks its Windows default data location before allowing the
  // DevTools pipe. Give the isolated profile a real AppData hierarchy.
  const home=path.join(root,'.test','cr');
  for (const [key,sub] of Object.entries({USERPROFILE:'',LOCALAPPDATA:'AppData/Local',APPDATA:'AppData/Roaming',TEMP:'tmp'})) {
    const dir=env[key]=path.join(home,sub);
    fs.mkdirSync(dir,{recursive:true});
    assert.equal(fs.realpathSync(dir),dir);
  }
  Object.assign(env,{HOME:home,HOMEDRIVE:home.slice(0,2),HOMEPATH:home.slice(2),TMP:env.TEMP,PATH:path.join(env.SystemRoot,'System32')});
  return launch({...options,chromiumSandbox:true,env,args:[
    '--disable-background-networking','--disable-component-update','--disable-sync','--disable-domain-reliability',
    '--dns-prefetch-disable','--no-pings','--no-first-run','--disable-quic',
    '--force-webrtc-ip-handling-policy=disable_non_proxied_udp',
    '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
    '--proxy-server=http://127.0.0.1:1','--proxy-bypass-list=<-loopback>;127.0.0.1'
  ]});
};
