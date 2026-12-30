import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {evaluateCdp} from '../lib/native-cdp.mjs';
import {resolveRendererCapabilities,isUserStatusSlice,resolveModelCache} from '../lib/native-renderer.mjs';

async function fixture(t,{modern=false,multiple=false,plain=false,wrapped=false,arrow=false,alias=false,ambiguous=false,decoy=false,opaque=false,cycle=false,missingTable=false,staleCache=false}={}) {
 const source=`
 (function(){
  const action=(()=>{const type='userStatus/setUserStatus';function c(payload){if(false)throw Error('prepareAction did not return an object');return{type,payload}}c.type=type;return c})();
  let reducerCalls=0,dispatches=0;
  const state={userStatus:{email:'synthetic',userTier:{id:'official'},cascadeModelConfigData:{clientModelConfigs:[{modelId:'official'}]}},conversation:{}};
  function makeRoot(){
   const c={${missingTable?'notUserStatus':'userStatus'}:(s,a)=>{reducerCalls++;return a.type===action.type?a.payload:s},conversation:(s={})=>s};
   const alias=${alias}?{...c}:null;
   const other=${ambiguous}?{...c,userStatus:(s,a)=>{reducerCalls++;return a.type===action.type?a.payload:s}}:null;
   const d=(function(c){return function(g={},h){if(other&&false)other.userStatus();if(alias&&false)alias.userStatus();const l={};for(const n of Object.keys(c)){l[n]=c[n](g[n],h);if(typeof l[n]==='undefined')throw Error('returned undefined')}return l}})(c);
   const b=${arrow ? (opaque ? '(f,g)=>{reducerCalls++;return d(f,g)}' : cycle ? '(f,g)=>b(f,g)' : '(f,g)=>d(f,g)') : `function b(f,g){${opaque?'reducerCalls++;return d(f,g)':cycle?'return b(f,g)':'return d(f,g)'}}`};
   // Keep table aliases and ambiguity fixtures in the wrapper's block scope.
   const keep=()=>[c,alias,other];void keep;
   return ${wrapped} ? b : d;
  }
  const rootReducer=makeRoot();
  function createStore(k,l){let q=false;function getState(){if(q)throw Error('busy');return l}function dispatch(a){dispatches++;q=true;try{l=k(l,a)}finally{q=false}return a}return{getState,dispatch,subscribe:()=>()=>{}}}
  const store=createStore(rootReducer,state);
  const modelCache=new WeakMap();
  function entry(s){let e=modelCache.get(s);if(!e){e={};modelCache.set(s,e)}return e}
  function loadModels(s){let e=entry(s);if(e.result&&e.result.fetchedAtMs>0)return e.result.response;e.inFlight=s.getAvailableModels().then(response=>{e.result={response,fetchedAtMs:Date.now()};return response});return e.inFlight}
  const roles={stateProvider:{getState:()=>({'orchestrator-model-roles':{keyString:'orchestrator-model-roles',payload:{case:'string',value:'{"executors":[],"orchestrators":[]}'}}}),setState(){},onDidChange(){}}};
  const client={setCloudCodeURL:async()=>{},getCascadeModelConfigData:async()=>state.userStatus.cascadeModelConfigData};
  const core={authService:{_lsClient:client},cloudCodeService:{getAvailableModels:async()=>{if(false){loadModels();roles.stateProvider.getState()}return{models:{official:{}}}}}};
  if(${modern}){
    class Provider{
      constructor(state){this.state=state}
      getState(){return this.state}
      setState(value){this.state=value}
      get onDidChange(){return ()=>({dispose(){}})}
    }
    const rpc={getAvailableModels:async()=>({models:{official:{}}})};
    core.cloudCodeService.getAvailableModels=async()=>rpc.getAvailableModels({forceRefresh:!0});
    core.projectManagementService={cloudEnabledProvider:${plain}?{}:new Provider(false)};
    global.instances=[core.projectManagementService.cloudEnabledProvider,new Provider(roles.stateProvider.getState())];
    if(${multiple})global.instances.push(new Provider(roles.stateProvider.getState()));
  }
  const anchor={__reactFiber$test:{tag:10,memoizedProps:{value:{core}},return:{tag:10,memoizedProps:{value:{store}},return:null}}};
  global.window=global;global.document={querySelectorAll:()=>[anchor]};global.__APP_CONFIG__={appVersion:${JSON.stringify(modern?'2.43.1':wrapped?'2.42.0':'2.39.0')}};
  ${staleCache?'global.__agyNativeRuntimeBindings={anchor:store.getState,values:new Map()};':''}
  global.keep=()=>[action,loadModels,modelCache,roles];
  global.checkUnchanged=()=>({reducerCalls,dispatches,accountSame:store.getState()===state});
  ${decoy?`global.decoy=(function(){const userStatus=()=>{throw Error('unrelated reducer must never execute')};const table={userStatus};return function(){if(table)throw Error('returned undefined')}})();`:''}
 })();
 setInterval(()=>{},10000);
 `;
 const child=spawn(process.execPath,['--inspect=127.0.0.1:0','-e',source],{stdio:['ignore','pipe','pipe'],windowsHide:true});
 t.after(async()=>{child.kill();if(child.exitCode===null&&child.signalCode===null)await new Promise(resolve=>child.once('exit',resolve));});
 let stderr='';
 const target=await new Promise((resolve,reject)=>{
  const timer=setTimeout(()=>reject(Error('Inspector startup timeout: '+stderr)),5000);
  child.stderr.on('data',chunk=>{stderr+=chunk;const match=stderr.match(/ws:\/\/127\.0\.0\.1:\d+\/[^\s]+/);if(match){clearTimeout(timer);setTimeout(()=>resolve({webSocketDebuggerUrl:match[0]}),30);}});
  child.once('error',reject);
 });
 const expression=`(()=>{const n=(${resolveRendererCapabilities.toString()})(window,__AGY_RENDERER_BINDINGS__,{isSlice:${isUserStatusSlice.toString()},findCache:${resolveModelCache.toString()}});return{diagnostics:n.diagnostics,type:n.reducer.actions.setUserStatus.type,count:n.store.getState().userStatus.cascadeModelConfigData.clientModelConfigs.length}})()`;
 return {target,expression};
}

for(const wrapped of [false,true])test(`real CDP recovers ${wrapped?'2.42 forwarding wrapper':'legacy root reducer'} without invoking reducers or exporting globals`,async t=>{
 const f=await fixture(t,{wrapped,decoy:true,staleCache:true});
 const first=await evaluateCdp(f.target,f.expression,true);
 assert.equal(first.type,'userStatus/setUserStatus');assert.equal(first.count,1);
 assert.equal(first.diagnostics.bindingSource,'closure');assert.equal(first.diagnostics.modelCache,'modelCache');
 assert.equal(await evaluateCdp(f.target,'window.__agyNativeRuntimeBindings.version'),3);
 const again=await evaluateCdp(f.target,f.expression,true);assert.equal(again.type,first.type);
 assert.deepEqual(await evaluateCdp(f.target,'checkUnchanged()'),{reducerCalls:0,dispatches:0,accountSame:true});
});

test('closure aliases of the same reducer are deduplicated by identity',async t=>{
 const f=await fixture(t,{wrapped:true,alias:true});
 const result=await evaluateCdp(f.target,f.expression,true);
 assert.equal(result.type,'userStatus/setUserStatus');
 assert.deepEqual(await evaluateCdp(f.target,'checkUnchanged()'),{reducerCalls:0,dispatches:0,accountSame:true});
});

test('closure discovery recovers transparent arrow forwarding wrapper without invoking reducers',async t=>{
 const f=await fixture(t,{wrapped:true,arrow:true,decoy:true});
 const result=await evaluateCdp(f.target,f.expression,true);
 assert.equal(result.type,'userStatus/setUserStatus');
 assert.deepEqual(await evaluateCdp(f.target,'checkUnchanged()'),{reducerCalls:0,dispatches:0,accountSame:true});
});

for(const options of [{wrapped:true,opaque:true},{wrapped:true,arrow:true,opaque:true},{wrapped:true,cycle:true},{missingTable:true}])test(`closure discovery fails closed for ${JSON.stringify(options)}`,async t=>{
 const f=await fixture(t,options);
 await assert.rejects(evaluateCdp(f.target,f.expression,true),/未定位到唯一的原生 userStatus reducer 表/);
 assert.deepEqual(await evaluateCdp(f.target,'checkUnchanged()'),{reducerCalls:0,dispatches:0,accountSame:true});
});

test('closure discovery rejects distinct userStatus reducers instead of choosing a matching table',async t=>{
 const f=await fixture(t,{wrapped:true,ambiguous:true});
 await assert.rejects(evaluateCdp(f.target,f.expression,true),/未定位到唯一的原生 userStatus reducer 表/);
 assert.deepEqual(await evaluateCdp(f.target,'checkUnchanged()'),{reducerCalls:0,dispatches:0,accountSame:true});
});

// Observe actual V8 scope handles; emulate Chromium's queryObjects on Node's inspector.
function traceModernCdp(t) {
  const Native = globalThis.WebSocket;
  const outer = new Set(), queried = [], reads = [];
  globalThis.WebSocket = class extends Native {
    constructor(url) {
      super(url);
      this.addEventListener('message', e => {
        const {id,result} = JSON.parse(e.data);
        if (id===this.queryId) {
          Object.defineProperty(e,'data',{value:JSON.stringify({id,result:{objects:result.result}})});
        }
        const props = result?.result;
        if (!Array.isArray(props)) return;
        const index = props.findIndex(p=>p.value?.description==='Global');
        if (index>0 && props[index-1].value?.description==='Closure') outer.add(props[index-1].value.objectId);
      });
    }
    send(text) {
      const request = JSON.parse(text);
      if (request.method==='Runtime.getProperties' && outer.has(request.params.objectId)) reads.push(request.params.objectId);
      if (request.method==='Runtime.queryObjects') {
        queried.push(request.params.prototypeObjectId);
        request.method='Runtime.evaluate';
        request.params={expression:'instances',objectGroup:request.params.objectGroup};
        this.queryId=request.id;
      }
      return super.send(JSON.stringify(request));
    }
  };
  t.after(()=>{globalThis.WebSocket=Native});
  return {outer,queried,reads};
}

for (const options of [{},{multiple:true},{plain:true},{ambiguous:true}]) {
  test('2.43.1 excludes outer bundle scopes and validates provider identity '+JSON.stringify(options),async t=>{
    const f=await fixture(t,{modern:true,wrapped:true,alias:true,...options});
    const trace=traceModernCdp(t);
    if(options.multiple||options.ambiguous) {
      await assert.rejects(evaluateCdp(f.target,f.expression,true),options.multiple?/Orchestrator provider 存在歧义/:/唯一的原生 userStatus reducer/);
    } else {
      const first=await evaluateCdp(f.target,f.expression,true);
      assert.equal(first.diagnostics.modelCache,'forceRefresh');
      assert.equal(first.diagnostics.orchestratorProvider,options.plain?null:'@roleProvider0');
      assert.equal(first.type,'userStatus/setUserStatus');
      await evaluateCdp(f.target,f.expression,true);
    }
    assert.equal(trace.queried.length,options.plain||options.ambiguous?0:1);
    assert.ok(trace.outer.size>=3);
    assert.deepEqual(trace.reads,[]);
    assert.deepEqual(await evaluateCdp(f.target,'checkUnchanged()'),{reducerCalls:0,dispatches:0,accountSame:true});
  });
}
