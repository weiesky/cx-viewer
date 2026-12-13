import test from 'node:test';import assert from 'node:assert/strict';import{mkdtempSync,mkdirSync,writeFileSync,readFileSync,rmSync,existsSync,realpathSync}from'node:fs';import{tmpdir}from'node:os';import{join}from'node:path';import{execFileSync}from'node:child_process';
test('scoped proxy API preserves catalogue credentials, rejects stale scope and disables unsupported SDK role mutations',async()=>{
 const root=realpathSync(mkdtempSync(join(tmpdir(),'cxv-role-api-'))),a=join(root,'one/same'),b=join(root,'two/same');for(const p of[a,b])mkdirSync(p,{recursive:true});
 Object.assign(process.env,{HOME:root,CODEX_HOME:join(root,'codex'),CXV_LOG_DIR:join(root,'logs'),CXV_PROXY_PROFILE_PATH:join(root,'profiles.json'),CXV_PROJECT_DIR:a,CXV_TEST:'1',CXV_CAPTURE_ONLY:'1',CXV_WORKSPACE_MODE:'1',CXV_CLI_MODE:'1',CXV_SDK_MODE:'1',CXV_START_PORT:'20880',CXV_MAX_PORT:'20889'});delete process.env.CXV_ORIGINAL_BASE_URL;
 const profiles=[{id:'max',name:'Default'},...['main-a','main-b','child'].map(id=>({id,name:id,baseURL:'https://fixture.invalid/v1',apiKey:'fixture-'+id,activeModel:id,wireApi:'responses'}))];
 writeFileSync(process.env.CXV_PROXY_PROFILE_PATH,JSON.stringify({version:3,active:'max',profiles}),{mode:0o600});const script=join(root,'never-run.mjs');writeFileSync(script,"import{writeFileSync}from'node:fs';writeFileSync("+JSON.stringify(join(root,'unexpected-spawn'))+",'called');process.exit(99);");
 const server=await import('../server.js'),sdk=await import('../lib/sdk-manager.js'),interceptor=await import('../interceptor.js');let stopStream;
 try{
  interceptor.initForWorkspace(a);const first=sdk.initSdkSession(a,'same',{transport:'appserver',codexPath:script}),second=sdk.initSdkSession(b,'same',{transport:'exec',codexPath:script});server.setWorkspaceLaunched(true);await server.startViewer();const base='http://127.0.0.1:'+server.getPort();
  const get=async key=>await(await fetch(base+'/api/proxy-profiles?instance='+key)).json();const post=async(key,body)=>{const res=await fetch(base+'/api/proxy-profiles?instance='+key,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});return{status:res.status,body:await res.json()};};
  let state=await get(first.instanceKey);assert.equal(state.roleRouting.supported,true);assert.equal(state.workspaceRevision,'0');
  let result=await post(first.instanceKey,{...state,active:'main-a',roles:{subagent:'child'}});assert.equal(result.status,200,JSON.stringify(result));state=result.body;assert.equal(state.active,'main-a');assert.equal(state.roles.subagent,'child');assert.equal(JSON.parse(readFileSync(process.env.CXV_PROXY_PROFILE_PATH)).active,'max');assert.match(state.profiles[1].apiKey,/^\*{4}/);
  const before=readFileSync(process.env.CXV_PROXY_PROFILE_PATH);result=await post(first.instanceKey,{...state,workspaceRevision:'stale',active:'main-b'});assert.equal(result.status,409);assert.deepEqual(readFileSync(process.env.CXV_PROXY_PROFILE_PATH),before);
  const neighbor=await get(second.instanceKey);assert.equal(neighbor.active,'max');assert.equal(neighbor.roles.subagent,'follow');assert.equal(neighbor.roleRouting.supported,false);assert.equal((await post(second.instanceKey,{...neighbor,roles:{subagent:'child'}})).status,409);
  assert.equal((await post(second.instanceKey,{...neighbor,active:'main-b'})).status,200,'unchanged roles can round-trip through unsupported transport');assert.equal((await get(first.instanceKey)).active,'main-a');
  state=await get(first.instanceKey);result=await post(first.instanceKey,{...state,active:'max'});assert.equal(result.status,200);assert.equal(result.body.roles.subagent,'child');assert.equal(result.body.officialDefault,true);
  state=await get(first.instanceKey);result=await post(first.instanceKey,{...state,active:'main-a'});assert.equal(result.status,200);assert.equal(result.body.roles.subagent,'child');
  // The real cross-process writer must wake the existing scoped SSE channel.
  const controller=new AbortController();stopStream=()=>controller.abort();const stream=await fetch(base+'/events?instance='+first.instanceKey,{signal:controller.signal});const reader=stream.body.getReader();let received='';const reading=(async()=>{for(;;){const{value,done}=await reader.read();if(done)return;received+=new TextDecoder().decode(value);if(received.includes('event: proxy_profile'))return;}})();
  const moduleUrl=new URL('../lib/workspace-proxy.js',import.meta.url).href;const args={logDir:process.env.CXV_LOG_DIR,cwd:a,expectedRevision:result.body.workspaceRevision,profiles,roles:{subagent:'max'}};execFileSync(process.execPath,['--input-type=module','-e','import{withWorkspaceProxyUpdate}from '+JSON.stringify(moduleUrl)+';withWorkspaceProxyUpdate(JSON.parse(process.argv[1]));',JSON.stringify(args)],{env:process.env});
  const timeout=setTimeout(()=>controller.abort(),6000);try{await reading;assert.match(received,/event: proxy_profile/);}finally{clearTimeout(timeout);controller.abort();}
  assert.equal((await get(first.instanceKey)).roles.subagent,'max');assert.equal((await get(second.instanceKey)).active,'main-b');assert.equal(existsSync(join(root,'unexpected-spawn')),false);

  const workspace = await import('../lib/workspace-proxy.js');
  const legacyA = workspace.readWorkspaceProxy(process.env.CXV_LOG_DIR, a);
  const beforePick = await get(first.instanceKey);
  const pick = await post(first.instanceKey, { ...beforePick, scope: 'session', active: 'main-b', roles: { subagent: 'child' } });
  assert.equal(pick.status, 200, JSON.stringify(pick.body));
  assert.equal(pick.body.persisted, true);
  assert.equal(pick.body.active, 'main-b');
  assert.equal(pick.body.roles.subagent, 'child');
  assert.deepEqual(workspace.readWorkspaceProxy(process.env.CXV_LOG_DIR, a), legacyA);
  assert.equal(interceptor.getWorkspaceProxyProfile(a, 'main', false, first.instanceKey)?.id, 'main-b');
  assert.equal(interceptor.getWorkspaceProxyProfile(a, 'subagent', false, first.instanceKey)?.id, 'child');
  assert.equal((await post(first.instanceKey, { ...beforePick, scope: 'session', active: 'max' })).status, 409);
  assert.equal((await get(second.instanceKey)).active, 'main-b');
  assert.equal((await get(second.instanceKey)).roles.subagent, 'follow');

  const c = join(root, 'stock'); mkdirSync(c);
  const stock = sdk.initSdkSession(c, 'stock', { transport: 'exec', codexPath: script });
  assert.equal((await get(stock.instanceKey)).active, 'max');
  assert.equal((await post(first.instanceKey, { ...pick.body, scope: 'global', active: 'main-a', roles: undefined })).status, 200);
  assert.equal((await get(stock.instanceKey)).active, 'max', 'changing the global default leaves a live owner alone');
  assert.equal((await get(first.instanceKey)).active, 'main-b', 'catalogue reload cannot revert the pinned pick');
  sdk.closeSdkSession({ instanceKey: stock.instanceKey });
  const newStock = sdk.initSdkSession(c, 'stock', { transport: 'exec', codexPath: script });
  assert.equal((await get(newStock.instanceKey)).active, 'main-a');
  sdk.closeSdkSession({ instanceKey: first.instanceKey });
  const restarted = sdk.initSdkSession(a, 'same', { transport: 'appserver', codexPath: script });
  assert.equal((await get(restarted.instanceKey)).active, 'main-b');
  assert.equal((await get(restarted.instanceKey)).roles.subagent, 'child');
  assert.deepEqual(workspace.readWorkspaceProxy(process.env.CXV_LOG_DIR, a), legacyA);
  assert.equal(existsSync(join(root,'unexpected-spawn')),false);
 }finally{stopStream?.();sdk.stopSession();await server.stopViewer();interceptor._stopProxyProfileWatchForTests();rmSync(root,{recursive:true,force:true});}
});
