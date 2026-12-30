// Self-contained renderer transaction: either refresh model-only UI data, or
// restore the official transport. No account/credit/permission RPC is written.
export async function refreshNativeModelEndpoint({
  client,
  core,
  store,
  reducer,
  cache,
  endpoint,
  restoreEndpoint,
  parkOfficialEndpoint = false,
  merge,
  fingerprint,
  externalIds,
  groups = {},
  append,
}) {
  if (typeof client?.setCloudCodeURL !== 'function' || typeof core?.cloudCodeService?.getAvailableModels !== 'function' || typeof client?.getCascadeModelConfigData !== 'function') throw new Error('原生模型 RPC 契约已改变，未修改端点');
  if (typeof store?.dispatch !== 'function' || typeof store?.getState !== 'function') throw new Error('原生 Redux store 契约已改变，未修改端点');
  if (!reducer?.actions?.setUserStatus) throw new Error('未定位到唯一的原生 userStatus 更新器，未修改端点或账号状态');
  const original = store.getState().userStatus;
  if (!original) throw new Error('原生账号状态尚未就绪');
  const preservesAccount = (current, next, before) => next &&
    Object.keys(current).every(k => k === 'cascadeModelConfigData' || Object.is(current[k], next[k])) &&
    Object.keys(next).every(k => k === 'cascadeModelConfigData' || Object.hasOwn(current, k)) &&
    fingerprint(next) === before;
  if (reducer.syntheticAction) {
    // An unchanged catalogue cannot distinguish a supported action from a no-op.
    // Challenge only the isolated slice, never the store or the root reducer.
    const before = fingerprint(original);
    const marker = 'agy-native-preflight';
    const probe = () => merge(original, {clientModelConfigs:[{modelId:marker}]});
    const unknown = reducer.reducer(original, {type:'@@agy/unknown', payload:probe()});
    const predicted = reducer.reducer(original, reducer.actions.setUserStatus(probe()));
    const models = predicted?.cascadeModelConfigData?.clientModelConfigs;
    if (unknown !== original || predicted === original || !preservesAccount(original, predicted, before) ||
        models?.length !== 1 || models[0]?.modelId !== marker) {
      throw new Error('原生 userStatus action 预检未通过，未修改端点');
    }
  }
  let transportChanged = false;
  try {
    await client.setCloudCodeURL({url: endpoint});
    transportChanged = true;
    cache?.delete?.(core.cloudCodeService);
    const available = await core.cloudCodeService.getAvailableModels();
    const rawGetConfig = client.getCascadeModelConfigData?.__raw || client.getCascadeModelConfigData;
    let config = await rawGetConfig.call(client, {});
    if (!config || !Array.isArray(config.clientModelConfigs)) throw new Error('原生模型目录格式已改变');
    const expectedModelIds = config.clientModelConfigs.map(m => m.modelId);
    const groupsMatch = data => {
      const actual = data?.groupedModels || {};
      return Object.keys(actual).filter(id=>id.startsWith('agy-native-')).length === Object.keys(groups).length &&
        Object.entries(groups).every(([id,g])=>{
          const found = actual[id];
          return found?.displayName===g.displayName && found.defaultThinkingSuffix===g.defaultThinkingSuffix &&
            found.supportedThinkingLevels?.length===g.supportedThinkingLevels.length &&
            g.supportedThinkingLevels.every((t,i)=>found.supportedThinkingLevels[i]?.thinkingSuffix===t.thinkingSuffix &&
              found.supportedThinkingLevels[i]?.thinkingDisplayName===t.thinkingDisplayName);
        });
    };
    const catalogueMatches = status => {
      const actual = status?.cascadeModelConfigData?.clientModelConfigs;
      return groupsMatch(status?.cascadeModelConfigData) && Array.isArray(actual) && actual.length === expectedModelIds.length && actual.every((m, i) => m.modelId === expectedModelIds[i]);
    };
    const selected = new Set(externalIds || []);
    const imported = config.clientModelConfigs.filter(m => selected.has(m.modelId));
    const external = id => typeof id === 'string' && id.startsWith('agy-native-');
    if (endpoint === restoreEndpoint && !selected.size &&
        (expectedModelIds.some(external) || Object.keys(available?.models || {}).some(external) ||
         Object.keys(config.groupedModels || {}).some(external) || Object.keys(available?.groupedModels || {}).some(external))) {
      throw new Error('官方目录仍包含第三方模型，未确认清理完成');
    }
    if (imported.length !== selected.size || new Set(imported.map(m => m.modelId)).size !== selected.size ||
        expectedModelIds.some(id => external(id) && !selected.has(id))) throw new Error('原生模型目录与已导入模型不符，已恢复官方连接');
    const nativeGroupsReceived = groupsMatch(config);
    if (Object.keys(groups).length) {
      const enums = config.clientModelConfigs.map(m=>m.modelOrAlias?.choice?.value);
      for (const model of imported) {
        const value=model.modelOrAlias?.choice?.value;
        if (!Number.isInteger(value) || value<2200 || value>=2650 || enums.filter(x=>x===value).length!==1)
          throw new Error('原生推理档位编号缺失或冲突');
      }
      config = append(config, imported, groups);
      if (!groupsMatch(config) || !config.clientModelSorts?.some(sort=>sort.groups?.some(g=>imported.every(m=>g.modelLabels?.includes(m.label)))))
        throw new Error('原生推理档位分组不完整');
    }
    // Use the latest account state after asynchronous reads; never overwrite a
    // new entitlement/quota refresh with the older state from before the RPC.
    const current = store.getState().userStatus;
    if (!current) throw new Error('原生账号状态在刷新期间变为空，已取消更新');
    const accountBefore = fingerprint(current);
    // RTK/Immer can freeze the payload it returns. Use a separate merged object
    // for preflight so the actual dispatch always receives a fresh writable shell.
    if (typeof reducer.reducer === 'function') {
      const predicted = reducer.reducer(current, reducer.actions.setUserStatus(merge(current, config)));
      if (!preservesAccount(current, predicted, accountBefore) || !catalogueMatches(predicted)) {
        throw new Error('原生 reducer 预检未通过，未发布模型或修改账号状态');
      }
    }
    store.dispatch(reducer.actions.setUserStatus(merge(current, config)));
    const updated = store.getState().userStatus;
    if (!preservesAccount(current, updated, accountBefore) || !catalogueMatches(updated)) {
      const rollback = typeof reducer.reducer === 'function' ? merge(current, current.cascadeModelConfigData) : current;
      store.dispatch(reducer.actions.setUserStatus(rollback));
      throw new Error('账号状态保护检查失败，已撤回模型界面刷新');
    }
    let parkedOfficial = false;
    if (parkOfficialEndpoint && restoreEndpoint && endpoint !== restoreEndpoint) {
      await client.setCloudCodeURL({url: restoreEndpoint});
      transportChanged = false;
      parkedOfficial = true;
    }
    return {
      accountStatePreserved: true,
      parkedOfficial, nativeGroupsReceived,
      modelCount: config.clientModelConfigs.length,
      imported: imported.map(m => ({id: m.modelId, label: m.label})),
      importedConfigs: imported,
      catalogueModels: Object.keys(available?.models || {}).filter(id => selected.has(id)),
    };
  } catch (error) {
    if (transportChanged && endpoint !== restoreEndpoint) {
      try {
        await client.setCloudCodeURL({url: restoreEndpoint});
        cache?.delete?.(core.cloudCodeService);
      } catch {
        throw new Error('模型应用失败且官方端点恢复未确认，请保留本地服务并检查连接');
      }
    }
    throw error;
  }
}
