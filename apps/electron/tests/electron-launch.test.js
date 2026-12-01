import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,mkdtempSync,mkdirSync,writeFileSync,rmSync,realpathSync,statSync} from 'node:fs';
import {join,basename} from 'node:path';
import {tmpdir} from 'node:os';
import {EventEmitter} from 'node:events';
import {runInNewContext} from 'node:vm';
import {normalizeCodexArgs} from '../../../packages/core/src/cli-args.js';
const source=readFileSync(new URL('../electron/main.js',import.meta.url),'utf8');
// Execute the actual complete functions; no mirrored implementation or source-needle assertions.
const resolver=source.slice(source.indexOf('function resolveNodeExecPath()'),source.indexOf('const _resolvedNode'));
const create=source.slice(source.indexOf('function createTab('),source.indexOf('\nfunction switchTab('));
test('actual Electron resolver handles Windows .exe results and missing external Node',()=>{
 const resolve=(platform,out,exists=true,electron='35')=>runInNewContext(resolver+'\nresolveNodeExecPath()',{
  process:{platform,execPath:'/owned/Electron',versions:{electron}},execSync:()=>{if(out instanceof Error)throw out;return out;},existsSync:()=>exists,
 });
 assert.equal(resolve('win32','C:\\node.cmd\r\nC:\\node.exe\r\n'),'C:\\node.exe');
 assert.equal(resolve('win32','C:\\node.cmd'),null);
 assert.equal(resolve('darwin',new Error('ENOENT')),null);
 assert.equal(resolve('darwin','/missing/node',false),null);
 assert.equal(resolve('darwin','',true,null),'/owned/Electron');
});
test('actual createTab forks with the Electron fallback and immediately settles failed IPC',()=>{
 for(const fallback of [true,false]){
  const child=new EventEmitter(),tabs=new Map(),diagnostics=[],cleared=[],forks=[];
  child.send=()=>{throw Object.assign(new Error('closed'),{code:'EPIPE'});};
  const context={tabs,nextTabId:1,activeTabId:null,basename,join,realpathSync:p=>p,statSync:()=>({isDirectory:()=>true}),devLog(){},broadcastTabs(){},hideWorkspaceSelector(){},
   process:{env:{ELECTRON_RUN_AS_NODE:'stale',CXV_WORKSPACE_MODE:'1'}},_forkUnderElectron:fallback,_nodePath:'/owned/Node',runtimeRoot:'/owned/runtime',
   isStaleLocalCodexBaseUrl:()=>false,runtimeFile:(...p)=>join('/owned/runtime',...p),fork:(...p)=>{forks.push(p);return child;},
   _isDev:false,home:'/owned/home',setTimeout:()=>42,clearTimeout:id=>cleared.push(id),appendDiag:(...p)=>diagnostics.push(p),
   codexPath:'/owned/codex',isNpmVersion:false,clearPendingForTab(){},
  };
  runInNewContext(create+'\ncreateTab("/owned/project")',context);
  assert.equal(forks[0][2].env.ELECTRON_RUN_AS_NODE,fallback?'1':undefined);
  assert.equal(forks[0][2].env.CXV_WORKSPACE_MODE,undefined);assert.equal(forks[0][2].env.CXV_ELECTRON_TAB,'1');
  assert.ok(diagnostics.some(p=>p[0]==='tab:child-send-failed'));
  child.emit('error',new Error('spawn ENOENT'));
  assert.equal(tabs.get(1).status,'error');assert.deepEqual(cleared,[42]);
 }
});

test('actual createTab rejects vanished and non-directory roots before changing tabs, and deduplicates real directories', t=>{
 const root=mkdtempSync(join(tmpdir(),'cxv-electron-launch-'));t.after(()=>rmSync(root,{recursive:true,force:true}));
 const directory=join(root,'project'),file=join(root,'file');mkdirSync(directory);writeFileSync(file,'fixture');
 const switched=[],tabs=new Map([[7,{realPath:realpathSync(directory)}]]);
 const context={tabs,realpathSync,statSync,devLog(){},switchTab:id=>switched.push(id),nextTabId:8,
  basename,join,broadcastTabs:()=>assert.fail('invalid roots must not alter the tab strip')};
 runInNewContext(create+'\ncreateTab('+JSON.stringify(file)+');createTab('+JSON.stringify(join(root,'missing'))+');createTab('+JSON.stringify(directory)+');',context);
 assert.equal(tabs.size,1);assert.deepEqual(switched,[7]);assert.equal(context.nextTabId,8);
});

test('actual tab preload reaches validated workspace IPC without HTTP fallback or non-string arguments',()=>{
 const handlers=new Map(),calls=[];
 const registration=source.slice(source.indexOf("ipcMain.on('workspace-launch'"),source.indexOf("ipcMain.on('approval-jump'"));
 runInNewContext(registration,{ipcMain:{on:(name,fn)=>handlers.set(name,fn)},devLog(){},createTab:(...args)=>calls.push(args)});
 for(const data of [null,{}, {path:42},{path:''}])handlers.get('workspace-launch')({},data);
 assert.equal(calls.length,0);
 let bridge;
 runInNewContext(readFileSync(new URL('../electron/tab-content-preload.js',import.meta.url),'utf8'),{
  require:()=>({contextBridge:{exposeInMainWorld:(name,value)=>{bridge=value;}},ipcRenderer:{send:(name,data)=>handlers.get(name)({},data)}}),
 });
 bridge.launchWorkspace('/owned/project',['resume','--last',42,null]);
 assert.deepEqual(JSON.parse(JSON.stringify(calls)),[['/owned/project',['resume','--last']]]);
});

test('actual tab worker registers its workspace before PTY startup; registry failure never reports ready',async()=>{
 const worker=readFileSync(new URL('../electron/tab-worker.js',import.meta.url),'utf8');
 const launch=worker.slice(worker.indexOf('async function launch('),worker.indexOf('\nasync function shutdown('));
 for(const broken of [false,true]){
  const events=[],sent=[];
  const server={startViewer:async()=>{},getPort:()=>12345,setWorkspaceCodexArgs(){},setWorkspaceCodexPath(){},
   setWorkspaceLaunched(){},initPostLaunch(){},getAccessToken:()=> 'fixture-token'};
  const modules={
   'lib/cli-args.js':{normalizeCodexArgs},'lib/ensure-hooks.js':{ensureHooks(){}},'proxy.js':{startProxy:async()=>12344},'server.js':server,
   'interceptor.js':{initForWorkspace:()=>({projectName:'project'})},
   'workspace-registry.js':{registerWorkspace:path=>{events.push(['register',path]);if(broken)throw new Error('fixture registry unreadable');}},
   'pty-manager.js':{spawnCodexRequest:async request=>events.push(['spawn',request]),killPty(){},onPtyExit(){}},
  };
  const context={runtimeFile:(...parts)=>parts.join('/'),importAbs:async path=>{assert.ok(modules[path],path);return modules[path];},
   process:{env:{},send:message=>sent.push(message)},console:{log(){}},serverMod:null,killPtyFn:null};
  const pending=runInNewContext(launch+'\nlaunch({path:"/owned/project",extraArgs:["resume","--last"],codexPath:"/owned/codex",isNpmVersion:false})',context);
  if(broken){await assert.rejects(pending,/registry unreadable/);assert.equal(sent.length,0);assert.equal(events.length,1);}
  else {await pending;assert.deepEqual(events[0],['register','/owned/project']);assert.equal(events[1][0],'spawn');
   assert.deepEqual([...events[1][1].args],['resume','--last']);assert.equal(sent.at(-1).type,'ready');}
 }
});
