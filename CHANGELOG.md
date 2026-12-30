# Changelog

本文件记录 `agy-model-bridge`（`wastedwood/agy-model-bridge` fork）的主要变更，格式参考 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)。

## [1.5.0] - 2026-12-30

### 新增
- **原生模型列表推理强度二级菜单（`groupedModels`）**
  - 支持为第三方模型配置原生菜单展开的推理强度档位（`off` / `none` / `low` / `medium` / `high` / `xhigh`），通过 `groupedModels` 与 `<baseId>-<suffix>` 变体在 Antigravity 原生模型菜单中折叠为单行二级子菜单，保留原 `alias` 与默认槽位（`native-slots.json`）。
  - 打通 `Chat Completions`、`Anthropic Messages` 与 `OpenAI Responses` 三种协议的档位参数映射，并支持按菜单档位拆分本地用量统计（不改变模型 `alias`）。
  - 参数编辑弹窗新增「原生菜单推理档位」控制，支持开关分组与勾选具体档位；关闭分组可恢复单模型条目。
  - `native-host.mjs`、`native-model-refresh.mjs`、`native-model-state.mjs`、`native-request-hooks.mjs` 与 `native-sessions.mjs` 全链路支持变体目录合并（继承原生 `ModelVariantList` / `SupportedThinkingLevel` protobuf `$typeName` 避免 `ForeignFieldError`）、会话路由、分组透传核验（`nativeGroupsReceived`）与暂停卸载彻底清理。
- **Antigravity 2.43.1 原生兼容重构（`semantic-runtime-v2`）**
  - `lib/native-cdp.mjs` 仅遍历内层局部闭包，避开 Google Closure Compiler 巨型外层匿名 `Closure` 引发的 CDP `Runtime.getProperties / code=1006` 断连；保留断连诊断信息（`step`、`code`、`reason`、`err`、`readyState`）并收紧潜在敏感错误输出；绑定缓存升级为 `version: 3`。
  - `lib/native-renderer.mjs` 升级至 `semantic-runtime-v2`，识别 `cloudCodeService.getAvailableModels` 中显式 `forceRefresh` 自刷新模式（`modelCache: 'forceRefresh'`），兼容已移除旧版 `WeakMap` 缓存的宿主构建。
  - 优先从 React Context、必要时按专用状态提供者原型执行 `Runtime.queryObjects` 精准定位唯一 Mendel `stateProvider`（多候选歧义 Fail-Closed）。
  - 使用标准 `userStatus/setUserStatus` action，并在独立 reducer 上执行正反例预检（未知 action 保持原引用、合法 action 仅更新目录且保持账号字段引用不变）。
  - 恢复官方目录时校验不再残留 `agy-native-*` 模型；缺失 `orchestratorProvider` 时拒绝误报同步成功，并在写入后读回与巡检中复核 `rolesSynced`。

### 变更与修复
- **Apple Design 前端界面重构**
  - `ui/index.html`、`ui/app.js` 与 `lib/sidebar.mjs` 重构为 macOS 系统设置风格的亮/暗双主题视觉语言：inset 分组面板、细分隔线、单列模型列表、分组参数弹窗、高对比度与 `tabular-nums` 数据排版，完善键盘焦点环、ARIA 属性与 Esc 单层关闭。
  - 完整保留弹簧动效、滑块胶囊、模态层次、主题同步、`prefers-reduced-motion` 及全部既有管理与统计功能。
- **修复多档推理强度与 Orchestrator 角色匹配错位**
  - `resolveRoleModelIds()` 将 `executorIds` / `plannerIds` 改为输出去重后的分组基名（与宿主 `orchestrator-model-roles` 契约一致），修复 Antigravity `2.43.1` 设置页「执行器模型」下拉菜单过滤掉全部外部推理变体的问题。
- **本地环境与 HTTP 上游支持**（含 fork 前序提交 `def3847`）
  - `nodeRuntime()` 优先从系统 `PATH` 查找 `node.exe`，找不到时再回退 `ProgramFiles\nodejs\node.exe` 与 `process.execPath`。
  - `endpoint()` 放开任意 `http://` 与 `https://` 上游地址（仍拦截非 HTTP/HTTPS 协议及凭据/查询参数/片段）。

### 文档与测试
- 新增 `test/native-efforts.test.mjs`，扩展 `test/closure-discovery.test.mjs`、`test/renderer-compat.test.mjs`、`test/model-refresh.test.mjs`、`test/host-lifecycle.test.mjs`，更新 `test/live-official-audit.mjs` 与 `test/v103-isolation-and-ui.test.mjs`。
- 更新 `README.md`、`docs/architecture.md` 与 `docs/native-compatibility.md`（验证基线扩至 `2.43.1`）。

## [1.4.8] - 上游基线

- 适配 Antigravity `2.42.0` 闭包发现中的透明转发 Redux root reducer 包装。

## [1.4.7] - 上游基线

- 对齐异步端点回声窗口、复用证据窗口与合成器 UI 动效。

## [1.4.6] - 上游基线

- 协调活动端点保持与 `2.40.0` 会话路由。

## [1.4.5] - 上游基线

- 支持 Antigravity `2.40` HTTP 渲染层。

## [1.4.4] - 上游基线

- 允许 Sidecar 回环网关 Host，并校验 Windows `EPERM` 锁文件 PID。

## [1.4.3] - 上游基线

- 增加 `2.39.0` 闭包发现、空间连续性 UI 与运行时加固。

## [1.4.2] - 上游基线

- 增加自定义请求头、沙箱弹窗与 README 展示资源。
