import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {runInNewContext} from 'node:vm';

const root=mkdtempSync(join(tmpdir(),'agy-menu-'));
process.env.AGY_MODEL_BRIDGE_TEST_ROOT=root;
test.after(()=>rmSync(root,{recursive:true,force:true}));
const {atomicJson,menuEfforts,selectModels,load}=await import('../lib/store.mjs');
const {idFor,injectCatalogue,nativeVariants,resolveNative,nativePayload,nativeGroups}=await import('../lib/native-protocol.mjs');
const {NativeSessions,sessionHash}=await import('../lib/native-sessions.mjs');
const {resolveRoleModelIds}=await import('../lib/native-host.mjs');
const {buildAnthropicPayload}=await import('../lib/protocol-anthropic.mjs');
const {buildResponsesPayload}=await import('../lib/protocol-responses.mjs');
const {appendExternalModelsToConfigData:append,mergeNativeModelState:merge,augmentOrchestratorRolesData:augment}=await import('../lib/native-model-state.mjs');
const model={model:'deepseek-v4.1-flash-1214',alias:'local/deepseek-v4.1-flash-1214',providerId:'local',apiProtocol:'chat-completions',
  supportsThinking:'auto',reasoningEffort:'xhigh',allowOrchestratorExecutor:true,maxInputTokens:100000,maxOutputTokens:32000};
const base=idFor(model);
const levels=['low','medium','high','xhigh'];
const ids=levels.map(v=>base+'-'+v);
const original={models:{official:{displayName:'Official',model:'MODEL_PLACEHOLDER_M1200'}},groupedModels:{official:{displayName:'Official'}},
  agentModelSorts:[{groups:[{modelIds:['official']}]}]};
atomicJson(join(root,'connections.json'),{revision:1,providers:[{id:'local',baseUrl:'https://example.invalid'}],selected:[model]});

test('preset preserves flat enum on migration and keeps variant IDs stable across reordering',()=>{
  const initial=injectCatalogue(original,[{...model,menuEfforts:[]}]);
  const catalogue=injectCatalogue(original);
  assert.deepEqual(Object.keys(catalogue.models),['official',...ids]);
  assert.deepEqual(catalogue.models.official,original.models.official);
  assert.equal(catalogue.models[ids[3]].model,initial.models[base].model);
  assert.equal(new Set(Object.values(catalogue.models).map(m=>m.model)).size,5);
  assert.deepEqual(catalogue.agentModelSorts[0].groups[0].modelIds,['official',...ids]);
  assert.deepEqual(catalogue.groupedModels[base].supportedThinkingLevels.map(x=>x.thinkingSuffix),levels);
  assert.equal(catalogue.groupedModels[base].defaultThinkingSuffix,'xhigh');
  assert.deepEqual(catalogue.groupedModels.official,original.groupedModels.official);
  const other=injectCatalogue(original,[{...model,reasoningEffort:'high',menuEfforts:[...levels].reverse()}]);
  for(const id of ids)assert.equal(other.models[id].model,catalogue.models[id].model);
  assert.equal(resolveNative(base).reasoningEffort,'xhigh');
  assert.deepEqual(resolveRoleModelIds().externalIds,ids);
  assert.deepEqual(resolveRoleModelIds().executorIds,[base]);
  assert.deepEqual(resolveRoleModelIds().plannerIds,[]);
  assert.deepEqual(Object.keys(original.models),['official']);
});

test('child session, switch, executor and actual upstream payloads use the selected enum',()=>{
  const cat=injectCatalogue(original), sessions=new NativeSessions({persist:false});
  sessions.setCatalogue(cat,{externalIds:ids});
  const number=id=>Number(cat.models[id].model.split('_M').pop())+1000;
  const cascadeId='parent-cascade', child='child-cascade';
  sessions.pin({cascadeId,modelId:base,modelEnum:number(ids[3])});
  sessions.pin({cascadeId:child,baseCascadeId:cascadeId});
  for(const id of ids) {
    sessions.pin({cascadeId,modelId:id,modelEnum:number(id)});
    const route=sessions.resolve({requestType:'checkpoint',request:{sessionId:sessionHash(cascadeId)}});
    assert.equal(route,id);
    const m=resolveNative(route), envelope={request:{contents:[{role:'user',parts:[{text:'test'}]}]}};
    assert.equal(m.alias,model.alias);
    const effort=levels[ids.indexOf(id)];
    assert.equal(nativePayload(envelope,m).reasoning_effort,effort);
    assert.equal(buildResponsesPayload(envelope,m).reasoning.effort,effort);
    const anthropic=buildAnthropicPayload(envelope,{...m,model:'claude-opus-4-6'});
    assert.equal(anthropic.thinking.type,'adaptive');
    assert.equal(anthropic.output_config.effort,effort==='xhigh'?'max':effort);
  }
  assert.equal(sessions.routes.get(sessionHash(child)),ids[3]);
  assert.throws(()=>sessions.pin({cascadeId,modelId:ids[1],modelEnum:number(ids[0])}),/编号/);
  sessions.pin({cascadeId,modelEnum:2200,executionModelId:ids[1],executionModelEnum:number(ids[1])});
  assert.equal(sessions.hybridExecutors.get(sessionHash(cascadeId)),ids[1]);
});

test('renderer restores groups, roles, configs and sort labels and skips unchanged updates',()=>{
  const groups=nativeGroups([model]), entry={modelId:'official',label:'Official'};
  const configs=ids.map((modelId,i)=>({modelId,label:levels[i]}));
  const official={clientModelConfigs:[entry],clientModelSorts:[{groups:[{modelLabels:['Official']}]}],groupedModels:original.groupedModels};
  const attached=append(official,configs,groups);
  assert.equal(append(attached,configs,groups),attached);
  assert.equal(attached.groupedModels.official,official.groupedModels.official);
  assert.deepEqual(append(attached,[],{}),official);
  const protoOfficial={
    clientModelConfigs:[entry],
    clientModelSorts:[{groups:[{modelLabels:['Official']}]}],
    groupedModels:{
      official:{
        $typeName:'exa.codeium_common_pb.ModelVariantList',
        displayName:'Official',
        defaultThinkingSuffix:'',
        supportedThinkingLevels:[{$typeName:'exa.codeium_common_pb.SupportedThinkingLevel',thinkingSuffix:'low',thinkingDisplayName:'Low'}],
      },
    },
  };
  const protoAttached=append(protoOfficial,configs,groups);
  assert.equal(protoAttached.groupedModels[base].$typeName,'exa.codeium_common_pb.ModelVariantList');
  assert.ok(protoAttached.groupedModels[base].supportedThinkingLevels.every(l=>l.$typeName==='exa.codeium_common_pb.SupportedThinkingLevel'));
  const restored=merge({cascadeModelConfigData:attached},official);
  assert.deepEqual(restored.cascadeModelConfigData,official);
  const key='orchestrator-model-roles', flags={[key]:{payload:{case:'string',value:JSON.stringify({orchestrators:[],executors:['official']})}}};
  const expanded=augment(flags,resolveRoleModelIds());
  assert.deepEqual(JSON.parse(expanded[key].payload.value).executors,['official',base]);
  assert.deepEqual(augment(expanded),flags);
});

test('unsupported and explicitly disabled models stay flat, validated preferences persist',()=>{
  for(const m of [{supportsThinking:false},{menuEfforts:[]},{model:'unknown'}])assert.deepEqual(menuEfforts({...model,...m}),[]);
  assert.throws(()=>selectModels([{...model,menuEfforts:['bogus']}]),/无效/);
  selectModels([{...model,menuEfforts:['off','none']}]);
  assert.deepEqual(load().selected[0].menuEfforts,['off','none','xhigh']);
  const [off,none]=nativeVariants(load().selected);
  const envelope={request:{contents:[{role:'user',parts:[{text:'test'}]}]}};
  assert.equal(nativePayload(envelope,off).reasoning_effort,undefined);
  assert.equal(nativePayload(envelope,none).reasoning_effort,'none');
  assert.equal(buildAnthropicPayload(envelope,none).thinking.type,'disabled');
  assert.equal(resolveNative(ids[0]),undefined);
  assert.equal(load().selected[0].alias,model.alias);
});

test('menu picker locks the default, retains opt-out and supports keyboard-accessible checkboxes',()=>{
  const html=readFileSync(new URL('../ui/index.html',import.meta.url),'utf8');
  const js=readFileSync(new URL('../ui/app.js',import.meta.url),'utf8');
  assert.match(html,/role="switch"[^>]*aria-controls="effortOptions"/);
  assert.match(html,/\.effort-option input:focus-visible/);
  const boxes=['off','none',...levels].map(value=>({value}));
  const elements={thinkingSupport:{value:"auto"},effortOptions:{querySelectorAll:()=>boxes},menuEnabled:{},effortSummary:{},reasoning:{value:'xhigh'},apiProtocol:{value:'chat-completions'}};
  const scope={$:id=>elements[id]};
  runInNewContext(js.slice(js.indexOf('function effortInputs()'),js.indexOf("$('menuEnabled').onchange")),scope);
  scope.configureEfforts({...model,effectiveMenuEfforts:levels});
  assert.deepEqual([...scope.readEfforts()],levels);
  assert.equal(boxes.at(-1).disabled,true);
  elements.menuEnabled.checked=false;scope.updateEfforts();
  assert.equal(scope.readEfforts().length,0);
  elements.thinkingSupport.value='no';
  elements.thinkingSupport.onchange();
  assert.equal(elements.reasoning.value,'off');
  scope.configureEfforts({supportsThinking:false});
  assert.equal(elements.menuEnabled.disabled,true);
});

test('hourly totals split menu choices without changing the alias',async()=>{
  const {UsageLedger}=await import('../lib/usage-stats.mjs');
  const ledger=new UsageLedger();
  for (const v of nativeVariants([model])) ledger.record({...v,destination:'third-party',ok:true,inputTokens:10,outputTokens:4,usageReported:true});
  ledger.flushSync();
  const report=ledger.query();
  assert.equal(report.models.length,4);
  assert.deepEqual(new Set(report.models.map(m=>m.menuSuffix)),new Set(levels));
  assert.equal(report.totals.totalTokens,56);
  assert.ok(report.models.every(m=>m.alias===model.alias));
});

test('slot exhaustion refuses the complete catalogue instead of partial injection',()=>{
  const models=Object.fromEntries(Array.from({length:450},(_,n)=>['official-'+n,{model:'MODEL_PLACEHOLDER_M'+(1200+n)}]));
  assert.throws(()=>injectCatalogue({models},[model]),/编号不足/);
});

test('wire payload follows the selected native variant across all three adapters without a network request',async()=>{
  const {generateNative}=await import('../lib/native-protocol.mjs');
  const {EventEmitter}=await import('node:events');
  for (const apiProtocol of ['chat-completions','anthropic-messages','openai-responses']) {
    const selected={...model,apiProtocol,menuEfforts:levels,model:apiProtocol==='anthropic-messages'?'claude-opus-4-6':model.model};
    for (const effort of levels) {
      const res=Object.assign(new EventEmitter(),{writeHead(){},end(){},write(){return true}});
      let body,record;
      await generateNative({model:base+'-'+effort,request:{contents:[{role:'user',parts:[{text:'fixture'}]}]}},res,{
        resolve:id=>resolveNative(id,[selected]),
        credentials:()=>({name:'fixture',baseUrl:'https://example.invalid/v1',apiKey:'fixture'}),
        onRecord:r=>{record=r},
        fetchImpl:async(_,init)=>{
          body=JSON.parse(init.body);
          return new Response('{}',{status:400});
        },
      });
      assert.equal(body.model,selected.model);
      const actual=apiProtocol==='chat-completions'?body.reasoning_effort:apiProtocol==='openai-responses'?body.reasoning.effort:body.output_config.effort;
      assert.equal(actual,apiProtocol==='anthropic-messages'&&effort==='xhigh'?'max':effort);
      assert.equal(record.menuSuffix,effort);
      assert.equal(record.alias,model.alias);
    }
  }
});
