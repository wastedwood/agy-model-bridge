import {resolveRendererCapabilities} from './native-renderer.mjs';

// CDP transport and read-only closure discovery for module-wrapped renderers.
// No debugger pauses, bundle rewriting or speculative Redux dispatches.
export async function evaluateCdp(target, expression, discoverBindings = false) {
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve,reject) => {
    const timer=setTimeout(()=>{ws.close();reject(new Error('界面调试连接超时'));},8000);
    ws.addEventListener('open',()=>{clearTimeout(timer);resolve();},{once:true});
    ws.addEventListener('error',()=>{clearTimeout(timer);reject(new Error('界面调试连接失败'));},{once:true});
  });
  let socketError=false;
  ws.addEventListener('error',()=>{socketError=true;});
  let sequence=0;
  const command=(method,params={},step='')=>new Promise((resolve,reject)=>{
    const id=++sequence;
    const cleanup=()=>{clearTimeout(timer);ws.removeEventListener('message',receive);ws.removeEventListener('close',closed);};
    const timer=setTimeout(()=>{cleanup();reject(new Error('界面接口超时'));},25000);
    const closed=event=>{
      cleanup();
      const detail=[
        method,
        step?`step=${step}`:'',
        event?.code?`code=${event.code}`:'',
        socketError?'socketError=true':'',
      ].filter(Boolean).join(', ');
      reject(new Error('原生窗口已关闭或刷新'+(detail?` (${detail})`:'')));
    };
    const receive=event=>{
      const data=JSON.parse(event.data);if(data.id!==id)return;cleanup();
      if(data.error){
        const detail=String(data.error.message||'').split(/\r?\n/)[0];
        reject(new Error((data.error.code===-32601?'原生调试接口不支持 '+method:'原生调试接口调用失败 ('+method+')')+(detail?': '+detail:'')));
      }else resolve(data.result);
    };
    if(ws.readyState!==WebSocket.OPEN){cleanup();const detail=[method,step?`step=${step}`:'',`readyState=${ws.readyState}`].filter(Boolean).join(', ');reject(new Error(`原生窗口已关闭或刷新 (${detail})`));return;}
    ws.addEventListener('message',receive);ws.addEventListener('close',closed,{once:true});
    ws.send(JSON.stringify({id,method,params}));
  });
  const checked=result=>{
    if(result?.exceptionDetails){const text=result.exceptionDetails.exception?.description||'';const line=text.split('\n').find(x=>/^(?:[A-Za-z]*Error|DOMException):/.test(x));throw new Error(line||text.split('\n')[0]||'界面脚本执行失败');}
    return result?.result;
  };
  const properties=async(objectId,step='')=>(await command('Runtime.getProperties',{objectId,ownProperties:true},step));
  const namedProperties=async(objectId,step='')=>(await command('Runtime.getProperties',{objectId,ownProperties:true,nonIndexedPropertiesOnly:true},step));
  const scopes=async objectId=>{
    const props=await properties(objectId,'fn-scopes'),scope=props.internalProperties?.find(p=>p.name==='[[Scopes]]')?.value;
    if(!scope?.objectId)return [];
    return (await properties(scope.objectId,'scope-list')).result.filter(p=>p.value?.objectId&&p.value.description!=='Global');
  };
  const group='agy-discovery-'+Date.now()+'-'+Math.random().toString(16).slice(2);
  try {
    if(discoverBindings){
      const scope=await command('Runtime.globalLexicalScopeNames',{});
      if(!Array.isArray(scope.names))throw new Error('原生运行时不支持语义绑定枚举');
      if(scope.names.length){expression=`((__AGY_RENDERER_BINDINGS__)=>(${expression}))(${JSON.stringify(scope.names)})`;}
      else {
        const evaluate=async expression=>checked(await command('Runtime.evaluate',{expression,objectGroup:group}));
        const call=async (remote,fn,args=[],returnByValue=false)=>checked(await command('Runtime.callFunctionOn',{
          objectId:remote.objectId,functionDeclaration:fn.toString(),arguments:args,returnByValue,objectGroup:group,
        }));
        const anchors=await evaluate(`(${resolveRendererCapabilities.toString()})(window,[],{mode:'anchors'})`);
        const metadata=(await call(anchors,function(){
          const version=window.__APP_CONFIG__?.appVersion;
          const previous=window.__agyNativeRuntimeBindings;
          return {
            legacy:/^2\.(?:3[7-9]|4[0-2])\./.test(version),
            cached:previous?.version===3 && previous.anchor===this.getter && previous.core===this.core &&
              previous.appVersion===version && previous.values instanceof Map,
          };
        },[],true)).value;
        let values;
        if(metadata.cached)values=await evaluate('window.__agyNativeRuntimeBindings.values');
        else {
          const getter=await call(anchors,function(){return this.getter;});
          // Only validated legacy bundles expose useful module bindings here.
          // Even a single non-global scope may be the entire compiled bundle.
          const localScopes=async fn=>{
            const list=await scopes(fn.objectId);
            if(metadata.legacy)return list;
            while(['Script','Module'].includes(list.at(-1)?.value.description))list.pop();
            return list.slice(0,-1);
          };
          const getterScopes=await localScopes(getter);
          const entries=new Map(),localFunctions=[];
          for(const scope of getterScopes){
            const props=(await namedProperties(scope.value.objectId,'getter-scope:'+(scope.value.description||''))).result;
            for(const p of props){
              if(!p.value?.objectId)continue;
              const v=p.value,src=v.description||'';
              if(metadata.legacy&&(v.type==='object'||v.type==='function'&&src.length<8000&&(/getAvailableModels|fetchedAtMs|prepareAction did not return an object|\.get\(|\.set\(/.test(src))))entries.set(p.name,p);
              if(props.length<100&&v.type==='function')localFunctions.push(v);
            }
          }
          // Some host builds wrap combineReducers in a two-argument forwarding function.
          // Follow only transparent calls, resolve the captured target, and still
          // require Redux's reducer contract before accepting any reducer table.
          const forwardedTarget=source=>{
            const match=/^(?:function(?:\s+[A-Za-z_$][\w$]*)?\s*\(\s*([A-Za-z_$][\w$]*)\s*,\s*([A-Za-z_$][\w$]*)\s*\)\s*\{\s*return\s+([A-Za-z_$][\w$]*)\s*\(\s*\1\s*,\s*\2\s*\)\s*;?\s*\}|\(\s*([A-Za-z_$][\w$]*)\s*,\s*([A-Za-z_$][\w$]*)\s*\)\s*=>\s*(?:\{\s*return\s+([A-Za-z_$][\w$]*)\s*\(\s*\4\s*,\s*\5\s*\)\s*;?\s*\}|([A-Za-z_$][\w$]*)\s*\(\s*\4\s*,\s*\5\s*\)))$/.exec(source);
            return match?.[3]||match?.[6]||match?.[7]||null;
          };
          const reducers=[];
          const inspectReducer=async(fn,depth=0)=>{
            const source=fn.description||'',forward=forwardedTarget(source);
            if(!source.includes('returned undefined')&&!forward)return;
            const fnScopes=await localScopes(fn);
            if(forward){
              if(depth>=3)return;
              // Resolve shadowing lazily, stopping at the first definition.
              for(const scope of fnScopes){
                const props=(await namedProperties(scope.value.objectId,'reducer-forward:'+(scope.value.description||''))).result;
                const match=props.find(p=>p.name===forward);
                if(match){
                  if(match.value?.type==='function'&&match.value.objectId)await inspectReducer(match.value,depth+1);
                  return;
                }
              }
              return;
            }
            for(const scope of fnScopes){
              const props=(await namedProperties(scope.value.objectId,'reducer-scope:'+(scope.value.description||''))).result;
              if(props.length>100)continue;
              for(const p of props){
                if(p.value?.type!=='object'||p.value.subtype||!p.value.objectId)continue;
                const fields=(await namedProperties(p.value.objectId,'reducer-obj:'+p.name)).result;
                const reducer=fields.find(p=>p.name==='userStatus'&&p.value?.type==='function');
                if(reducer)reducers.push(reducer.value);
              }
            }
          };
          for(const fn of localFunctions)await inspectReducer(fn);
          // CDP may issue different objectIds for the very same function. Check
          // identity inside the renderer; source text is not an identity check.
          if(!reducers.length)throw new Error('未定位到唯一的原生 userStatus reducer 表，未修改账号状态');
          const candidates=await evaluate('new Set()');
          for(let i=0;i<reducers.length;i+=180){
            await call(candidates,function(...values){for(const value of values)this.add(value);},
              reducers.slice(i,i+180).map(r=>({objectId:r.objectId})));
          }
          const reducer=await call(candidates,function(){
            if(this.size!==1)throw Error('未定位到唯一的原生 userStatus reducer 表，未修改账号状态');
            return this.values().next().value;
          });
          values=await evaluate('new Map()');
          if(!metadata.legacy){
            // Query only the verified writable provider class, never Object.prototype.
            const proto=await call(anchors,function(){
              if(this.hasRoles)return null;
              const sample=this.core.projectManagementService?.cloudEnabledProvider;
              const proto=sample&&Object.getPrototypeOf(sample);
              return proto && proto!==Object.prototype &&
                ['getState','setState'].every(k=>typeof Object.getOwnPropertyDescriptor(proto,k)?.value==='function') &&
                typeof sample.onDidChange==='function'
                ? proto : null;
            });
            if(proto?.objectId){
              const {objects}=await command('Runtime.queryObjects',{prototypeObjectId:proto.objectId,objectGroup:group},'role-provider');
              await call(values,function(instances){
                const key='orchestrator-model-roles';
                let count=0;
                for(const provider of new Set(instances)){
                  const state=Object.getOwnPropertyDescriptor(provider,'state')?.value;
                  const entry=state&&Object.getOwnPropertyDescriptor(state,key)?.value;
                  if(entry?.keyString===key&&entry.payload?.case==='string'&&provider.getState()===state){
                    this.set('@roleProvider'+count++,{stateProvider:provider});
                  }
                }
              },[{objectId:objects.objectId}]);
            }
          }
          const list=[...entries.values()];
          for(let i=0;i<list.length;i+=180){
            const batch=list.slice(i,i+180);
            checked(await command('Runtime.callFunctionOn',{objectId:values.objectId,functionDeclaration:'function(names,...values){for(let i=0;i<names.length;i++)this.set(names[i],values[i]);}',arguments:[{value:batch.map(p=>p.name)},...batch.map(p=>({objectId:p.value.objectId}))],objectGroup:group}));
          }
          await call(values,function(reducer,anchors,legacy){
            const type='userStatus/setUserStatus';
            let setUserStatus;
            if(legacy){
              const actions=new Set([...this.values()].filter(v=>typeof v==='function'&&v.type===type));
              if(actions.size!==1)throw Error('未定位到唯一的 userStatus action，未修改账号状态');
              setUserStatus=actions.values().next().value;
              for(const [name,value] of this){
                const source=typeof value==='function'?Function.prototype.toString.call(value):'';
                const provider=value&&typeof value==='object'?Object.getOwnPropertyDescriptor(value,'stateProvider')?.value:null;
                if(!(value instanceof WeakMap || provider?.getState&&provider?.setState ||
                  source.length<8000&&/getAvailableModels|fetchedAtMs|\.get\(|\.set\(/.test(source)))this.delete(name);
              }
            }else{
              setUserStatus=Object.assign(payload=>({type,payload}),{type});
            }
            this.set('@userStatusSlice',{name:'userStatus',reducer,actions:{setUserStatus},syntheticAction:!legacy});
            Object.defineProperty(window,'__agyNativeRuntimeBindings',{
              value:{version:3,anchor:anchors.getter,core:anchors.core,appVersion:window.__APP_CONFIG__?.appVersion,values:this},
              writable:true,configurable:true,
            });
          },[{objectId:reducer.objectId},{objectId:anchors.objectId},{value:metadata.legacy}]);
        }
        const result=await command('Runtime.callFunctionOn',{objectId:values.objectId,functionDeclaration:`function(){const __AGY_RENDERER_BINDINGS__={values:this,names:[...this.keys()],source:'closure'};return (${expression});}`,returnByValue:true,awaitPromise:true,objectGroup:group});
        return checked(result)?.value;
      }
    }
    return checked(await command('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true,objectGroup:group}))?.value;
  } finally {
    await command('Runtime.releaseObjectGroup',{objectGroup:group}).catch(()=>{});ws.close();
  }
}
