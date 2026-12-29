---
title: Concurrent Download Task Windows - Plan
type: feat
date: 2026-12-28
artifact_contract: ce-unified-plan/v1
artifact_readiness: implementation-ready
execution: code
product_contract_source: ce-plan-bootstrap
---

# Concurrent Download Task Windows - Plan

## Goal Capsule

- **Objective:** 用户每提交一个 m3u8 或推文 URL，应用立即为其创建一个独立的异步任务并自动解析、下载；多个任务（同类或跨类）可以同时运行，每个任务都有可见的任务窗口展示阶段与进度，并可独立暂停、继续、取消、重试、打开或移除，互不影响。
- **Means:** 用一个 `TaskManager` 统一承载所有 URL 的解析与下载任务，按 `taskId` 路由事件与控制 (KTD1, KTD2).
- **Authority:** 产品行为以 Product Contract 的 R-ID 为准；实现机制以 Planning Contract 的 KTD 为准；任何 Unit 不覆盖这两者。
- **Execution profile:** 按 U1→U8 依赖顺序执行；feature-bearing units 先写测试场景再实现。
- **Stop conditions:** Definition of Done 全部满足。若实现中发现需要改变 R-ID 或 KTD 的事实，先更新本计划再继续。

---

## Product Contract

### Summary

应用现在一次只能解析并处理一个链接：新解析会替换旧结果，HLS 与推文下载互斥，下载前还要在模态保存对话框中选择路径。本计划改为以 URL 为单位的任务模型：提交链接即创建任务并自动完成解析与下载，多个任务并发运行，每个任务在任务列表与详情窗口中显示自己的阶段、进度和控制按钮。

### Problem Frame

用户需要同时处理多个 m3u8 与推文链接。现有单任务流水线在提交第二个链接时会替换结果或抛出 `'已有下载任务正在进行'`：`src/main/download/job.ts:614` 的 `DownloadManager`、`src/main/twitter/download.ts:482` 的 `TwitterDownloadManager`、`src/main/session-store.ts` 的单会话槽位和 `src/renderer/src/App.vue` 的单结果状态都假设只有一个前台任务。ADR 0005 记录的单前台任务约束正是本次要放宽的部分。

### Key Decisions

- D1. 点击解析即自动下载，不弹保存对话框，也不要求下载前确认选项 — 并发提交不再被模态对话框阻塞。(session-settled: user-directed — chosen over 解析后停在待确认/逐任务保存对话框: 用户确认解析后自动下载，用默认选项直接开始) Governs R3, R4.
- D2. 每个 URL 提交创建独立任务，任务之间无互斥，也不设全局并发上限，HLS 与推文任务可同时运行 — 并发解析与下载是本功能的核心诉求。(session-settled: user-approved — chosen over 保留跨任务互斥或全局排队: 用户要求多 URL 并发解析下载) Governs R1, R2.
- D3. 任务仅存在于当前会话，不持久化、不跨重启续传；退出时取消全部活动任务 — 沿用 ADR 0005 的会话级边界，避免持久化与临时文件清理耦合。(session-settled: user-approved — chosen over 持久化任务并跨重启续传: 沿用 ADR 0005 的不持久化边界) Governs R8.

### Requirements

**任务创建与执行**
- R1. 每次提交非空 URL 都创建一个带新 `taskId` 的 Download Task，无论已有任务处于活动还是终态；不复用或覆盖已有任务。
- R2. 多个任务（HLS 与推文、同类或跨类）可以同时处于解析或下载阶段，互不阻塞，也不再抛出 `'已有下载任务正在进行'`；每个下载任务内部的 Media Segment 并发数取 `settings.concurrency`。
- R3. 解析成功后任务自动开始下载，不弹出确认或保存对话框。HLS 沿用 `createInspection` 的默认 Variant 选择（master 取最高带宽）与默认 Audio Rendition；推文取第一个含 variants 的 Tweet Media 及其 `variants[0]`；`transcodeMode` 固定为 `remux`。ffmpeg 不可用时任务在下载开始前置为 failed 并显示明确错误。

**输出路径与任务窗口**
- R4. 输出目录取 `settings.outputDir`（非空时）否则 `app.getPath('downloads')`，不存在则创建。HLS 文件名用 `defaultFileName(result.title, selectedVariant?.height)`；推文文件名用 `twitterFileName(screenName, tweetId, variant.height, media.length > 1 ? mediaIndex + 1 : undefined)`。任务不覆盖任何已存在文件，也不与其他任务选中的输出路径冲突；冲突时自动追加 ` (n)` 序号。
- R5. 每个任务在任务列表中有一项，展示类型、来源 URL、阶段标签、进度百分比、速度或已下载字节和错误摘要。选中任务后的详情窗口展示阶段、消息、切片进度（HLS）、输出路径，以及完成后打开文件或打开目录的操作。

**任务控制与事件**
- R6. `pause`、`resume`、`cancel`、`retry`、`remove` 都以 `taskId` 为参数，只影响目标任务。`remove` 仅适用于终态任务。`retry` 适用于 failed 任务：下载阶段失败复用引擎 `retry()`；解析或准备阶段失败则重新执行解析与自动下载。
- R7. 主进程通过单一 `task:event` 通道推送带 `taskId` 的 `snapshot`、`segment`、`removed` 事件。渲染层按 `taskId` 更新对应任务，不依赖当前选中项；渲染层初始化时调用 `task:list` 恢复当前会话全部任务快照。

**退出与清理**
- R8. 任一任务处于非终态时关闭应用仍弹出确认，提示文案按活动任务数说明。确认退出时取消所有活动任务并清理各自临时文件；重启后任务列表为空。

**结果查看**
- R9. 详情窗口可查看任务结果：HLS 任务显示 `SummaryStrip`、`SegmentTable`，并可用 `PreviewPane` 按该任务的 `sessionId` 播放预览；推文任务显示 `TwitterResultPanel`。多个会话共存，互不覆盖。

### Scope Boundaries

- Deferred for later:
  - 持久化任务列表、跨重启续传或断点恢复（D3 排除）。
  - 任务窗口内下载前修改 Variant、Audio Rendition、Key Overrides、Headers、TranscodeMode、并发数或输出目录后再下载；需要手工 Key Overrides 的加密流在自动下载模式下暂不可下载，失败后可按 R6 重试或重新提交。
  - 全局并发上限、排队队列、暂停全部、任务优先级。
  - 在设置界面选择输出目录（目前只读取 `settings.outputDir` 或系统下载目录）。
  - 任务历史记录与统计。
- Outside this product's identity: 托盘常驻、系统通知、后台下载服务或远程下载。

### Acceptance Examples

- AE1. 提交一个 m3u8 URL：任务立即出现在任务列表（解析中），随后自动进入下载中并到达已完成，输出文件位于 `settings.outputDir` 或系统下载目录，详情窗口进度与该任务一致。Covers R1, R3, R4, R5.
- AE2. 任务 A（HLS）下载中时提交推文 URL：新建任务 B 并同时完成，任务 A 不受影响，也不弹出 `'已有下载任务正在进行'`。Covers R1, R2, R3.
- AE3. 两个并发任务得到相同建议文件名：分别写入 `name.mp4` 与带 ` (1)` 序号的文件。Covers R4.
- AE4. 取消一个下载中任务：该任务变为已取消并清理临时文件，其他任务继续下载；终态任务可移除，对活动任务调用 remove 被拒绝。Covers R6, R8.
- AE5. 解析阶段取消任务：解析返回后不创建下载引擎，也不产生输出文件。Covers R6.
- AE6. 任一任务活动时退出应用：出现确认对话框；确认后所有活动任务被取消并清理临时文件；重启后任务列表为空。Covers R8.
- AE7. 依次选中两个已完成任务：详情窗口分别显示各自的 HLS 摘要与预览或各自的推文结果，互不串数据。Covers R7, R9.

### System-Wide Impact

- 主进程：`session-store` 从单槽位变为多会话；退出门禁改为看全部任务；旧下载 IPC 通道与单任务互斥删除。
- 渲染层：单结果视图替换为任务列表 + 任务详情；`settings.outputDir` 从"上次保存目录"变为自动下载目标目录。
- 测试与文档：新增任务规划、TaskManager、会话与 UI 状态单测；`scripts/e2e-smoke.mjs` 全面切换到任务窗口交互；ADR 0005 被 0007 取代。

### Risks & Dependencies

- 不设全局并发上限意味着多个任务可能同时运行 ffmpeg 与网络请求；只靠每任务的 `concurrency` 限制单任务切片并发（D2 已接受）。
- 自动下载放弃下载前修改 Variant、Audio、Key Overrides、Headers 的能力；这是 D1 的已知取舍，列入 Deferred。
- `PreviewPane` 依赖会话仍在 session store 中；移除任务时同步删除会话，预览随之失效（预期行为）。
- 输出路径占用只在进程内通过预约集合互斥，无法阻止外部进程抢占同名文件。
- `scripts/e2e-smoke.mjs` 大量依赖旧下载条选择器，在 U8 完成前会失败，应与实现同批交付。
- ffmpeg 在任务开始时可用、下载中途消失时，由下载引擎在封装阶段报错并转为 failed。

### Sources / Research

- `src/main/download/job.ts:64` `DownloadJob` 引擎及事件；`:614` `DownloadManager` 单任务互斥（删除）。
- `src/main/twitter/download.ts:33` `TwitterDownloadJob`；`:482` `TwitterDownloadManager`（删除）。
- `src/main/hls/session.ts:415` `createInspection`；`src/main/twitter/api.ts:40` `inspectTweet`。
- `src/main/session-store.ts:5-9` 单会话槽位；`src/main/ipc.ts` 通道与互斥校验；`src/main/index.ts:156-162` 退出门禁。
- `src/shared/filename.ts:19` `defaultFileName`；`src/shared/twitter.ts:129` `twitterFileName`；`src/main/download/filename.ts:5` `availableFilePath`。
- `src/renderer/src/components/DownloadBar.vue`、`TwitterDownloadBar.vue`（保存对话框与下载控制）、`src/renderer/src/App.vue`（单结果状态）。
- `docs/adr/0005-single-foreground-download-job.md`。

---

## Planning Contract

### Key Technical Decisions

- KTD1. 用单一 `TaskManager`（`src/main/tasks/manager.ts`）取代 `DownloadManager` 与 `TwitterDownloadManager`。每个任务是一条记录，持有 `TaskSnapshot`、可选引擎引用（`DownloadJob` 或 `TwitterDownloadJob`）、会话 id、解析结果、输出路径预约和原始提交请求。两个引擎类保留执行职责，回调经任务闭包包装。 (session-settled: user-approved — chosen over 保留两套 Manager 的单任务互斥: 用户要求多 URL 并发解析下载) Governs R1, R2, R6.
- KTD2. 任务契约集中在 `src/shared/tasks.ts`：统一 `TaskStatus`、扁平化 `TaskSnapshot`（含 `hasResult` 标记结果是否可拉取）、`TaskEvent` 判别联合（`snapshot` / `segment` / `removed`，每条都带 `taskId`）、`SubmitTaskRequest`、`TaskResult` 和状态中文标签。`task:submit` 返回首帧快照并广播 `task:event`；渲染层用 `task:list` 恢复列表，用 `task:result(taskId)` 懒加载详情结果 (R5, R7, R9).
- KTD3. `TaskManager` 通过构造参数接收 `TaskManagerDeps`：`emit`、`inspectHls`、`inspectTweet`、`registerSession`、`removeSession`、`getSettings`、`resolveDownloadDir`、`isFfmpegAvailable`、`createHlsJob`、`createTweetJob`。真实依赖在 `src/main/tasks/runtime.ts` 组装；`manager.ts` 只用 `import type` 引用引擎类，单元测试注入 fake，不加载 electron。
- KTD4. 自动下载参数在创建引擎时一次性决定：`transcodeMode: 'remux'`、`concurrency: clamp(settings.concurrency, 1, 32)`；输出目录由 `resolveDownloadDir` 给出并递归创建；文件名按 R4 计算后向进程内 `OutputPathClaims` 预约（`availableFilePath` 增加可选 `isTaken` 谓词，默认 `existsSync`，预约器传入"存在或已被预约"）。预约只在任务移除时释放，使失败任务重试时路径不被其他任务占用。 (session-settled: user-directed — chosen over 每任务保存对话框/下载前选项确认: 用户确认解析后自动下载，默认路径自动决定) Governs R3, R4.
- KTD5. `TaskManager` 集中管理生命周期：`inspecting → preparing → downloading ⇄ paused → finalizing → completed | failed | cancelled`。解析阶段用任务级取消标记，解析返回后若已取消则丢弃会话且不创建引擎；任务记录是否曾进入 `downloading`：曾进入则 `failed` 后 `retry` 委托引擎 `retry()`，否则（解析或准备阶段失败）清理会话与引擎后以同一 `taskId` 重新进入 `inspecting`。退出时对全部活动任务并行取消，不持久化任务。 (session-settled: user-approved — chosen over 持久化任务并跨重启续传: 沿用 ADR 0005 的不持久化边界) Governs R6, R8.
- KTD6. 渲染层用纯 reducer 管理任务 UI 状态：`src/renderer/src/lib/task-state.ts` 提供按 `taskId` 的 upsert、removed、segment 归并和移除后的选中回退；`src/renderer/src/composables/useTasks.ts` 包装 Vue 响应式与 `window.api` 调用；`App.vue` 只负责提交、选中与布局。事件订阅先于 `task:list` 建立。旧单任务状态与 `DownloadBar.vue`、`TwitterDownloadBar.vue` 删除。
- KTD7. session store 改为 `Map<sessionId, InspectionSession>`；`getSession(sessionId)` 只按 id 返回存在的会话，缺失或不匹配时抛出既有的失效会话错误；新增幂等的 `deleteSession(sessionId)`。`hls:fetch`、`hls:select`、`hls:set-key-overrides` 继续按 `sessionId` 工作，并发任务预览互不干扰 (R9).

### High-Level Technical Design

Trigger audit: component topology (3+ components with directed relationships), submit sequence (3+ protocol steps across renderer and main), task state machine (3+ states), exit gate (3+ decision points) — four sketches below.

**Component topology**

```mermaid
flowchart TB
  subgraph Renderer
    URL[UrlComposer] --> APP[App.vue / useTasks]
    APP --> LIST[TaskList]
    APP --> DETAIL[TaskDetail]
    DETAIL --> PROGRESS[TaskProgress]
    DETAIL --> HLSVIEW[SummaryStrip / PreviewPane / SegmentTable]
    DETAIL --> TWVIEW[TwitterResultPanel]
  end
  subgraph Main
    IPC[ipc.ts task handlers] --> TM[TaskManager]
    RT[runtime.ts deps] --> TM
    TM --> SS[session-store Map]
    TM --> HJ[DownloadJob]
    TM --> TJ[TwitterDownloadJob]
  end
  APP -- "task:submit / task:pause ... / task:list / task:result" --> PRELOAD[preload window.api]
  PRELOAD --> IPC
  TM -- "task:event" --> PRELOAD
```

**Submit and auto-download sequence**

```mermaid
sequenceDiagram
  participant R as Renderer
  participant M as TaskManager
  participant S as session-store
  participant J as Download engine
  R->>M: task:submit(kind, url, headers, networkMode)
  M-->>R: TaskSnapshot(inspecting)
  M-->>R: task:event snapshot(taskId, inspecting)
  M->>M: createInspection / inspectTweet
  alt 解析失败或 ffmpeg 不可用
    M-->>R: task:event snapshot(taskId, failed)
  else 解析成功
    M->>S: registerSession(session)
    M->>M: resolveDownloadDir + OutputPathClaims.claim
    M->>J: new DownloadJob / TwitterDownloadJob + start
    loop 引擎回调
      J-->>M: snapshot / segment
      M-->>R: task:event(taskId)
    end
    J-->>M: completed | failed | cancelled
    M-->>R: task:event snapshot(taskId)
  end
```

**Task state machine**

```mermaid
stateDiagram-v2
  [*] --> inspecting: task:submit
  inspecting --> preparing: 解析成功且 ffmpeg 可用
  inspecting --> failed: 解析失败 / ffmpeg 不可用 / 推文无视频
  inspecting --> cancelled: 解析期间 cancel
  preparing --> downloading
  preparing --> failed
  preparing --> cancelled: cancel
  downloading --> paused: pause
  paused --> preparing: resume
  downloading --> finalizing
  finalizing --> completed
  finalizing --> cancelled: cancel
  downloading --> failed
  downloading --> cancelled: cancel
  paused --> cancelled: cancel
  failed --> inspecting: retry 解析或准备阶段失败
  failed --> preparing: retry 引擎 retry
  completed --> [*]: remove
  failed --> [*]: remove
  cancelled --> [*]: remove
```

**Exit gate**

```mermaid
flowchart TB
  Q[window close / before-quit] --> A{activeCount > 0?}
  A -- 否 --> X[退出]
  A -- 是 --> B[确认对话框: N 个任务正在进行]
  B -- 返回 --> S[取消退出]
  B -- 取消下载并退出 --> C[cancelAllForQuit 并行取消全部活动任务]
  C --> X
```

### Output Structure

```text
src/shared/tasks.ts                                new    任务契约与状态标签
src/main/tasks/plan.ts                             new    纯规划、快照映射与路径预约
src/main/tasks/manager.ts                          new    TaskManager
src/main/tasks/runtime.ts                          new    真实依赖组装
src/main/session-store.ts                          edit   Map 多会话 + deleteSession
src/main/download/filename.ts                      edit   availableFilePath isTaken 谓词
src/main/download/job.ts                           edit   删除 DownloadManager
src/main/twitter/download.ts                       edit   删除 TwitterDownloadManager
src/main/ipc.ts, src/main/index.ts                 edit   任务通道、退出门禁
src/shared/api.ts, src/preload/index.ts            edit   任务 API
src/renderer/src/lib/task-state.ts                 new    纯 reducer
src/renderer/src/composables/useTasks.ts           new    任务状态与 API 封装
src/renderer/src/components/TaskList.vue           new
src/renderer/src/components/TaskDetail.vue         new
src/renderer/src/components/TaskProgress.vue       new
src/renderer/src/App.vue                           edit   提交、选中与布局
src/renderer/src/components/DownloadBar.vue        delete
src/renderer/src/components/TwitterDownloadBar.vue delete
docs/adr/0007-concurrent-download-tasks.md         new
docs/adr/0005-single-foreground-download-job.md    edit   标记 Superseded
GLOSSARY.md                                        edit
scripts/e2e-smoke.mjs                              edit   任务窗口流程
tests/task-plan.test.ts                            new
tests/task-manager.test.ts                         new
tests/session-store.test.ts                        new
tests/task-state.test.ts                           new
tests/filename.test.ts                             edit
```

### Assumptions

- 应用只有一个主窗口；`task:event` 仍广播到所有窗口，主进程不为多窗口做额外路由。
- `DownloadJob` 与 `TwitterDownloadJob` 的状态机、取消清理与临时目录隔离保持不变，只替换上层编排。
- `createInspection` 返回的会话已带默认 Variant/Audio 选择；若引擎要求显式选择，任务在创建引擎前以 `session.selectMedia({ sessionId })` 取默认选择。
- 渲染层在 `task:list` 之前建立事件订阅；`task:list` 快照与已收到事件按 `taskId` 合并，避免丢首帧或回退状态。

### Sequencing

U1 → U2 → U3 → U4 → U5 → U6 → U8；U7 文档可与 U3–U6 并行。U4 删除旧 IPC 通道后，U5 与 U6 必须同批完成才能通过构建。

---

## Implementation Units

| Requirement | Units |
|---|---|
| R1 | U3, U4, U5, U8 |
| R2 | U2, U3, U4, U5, U8 |
| R3 | U1, U3, U4 |
| R4 | U1, U3 |
| R5 | U1, U4, U5, U6, U8 |
| R6 | U2, U3, U4, U5, U6, U8 |
| R7 | U1, U3, U4, U5 |
| R8 | U3, U4, U7 |
| R9 | U2, U3, U5, U6 |

### U1. Shared task contract and pure planning helpers

- **Goal:** 定义 HLS 与推文统一的 `TaskSnapshot`、事件与控制载荷，以及可单测的默认文件命名、输出路径预约和引擎状态映射。
- **Requirements:** R3, R4, R5, R7
- **Dependencies:** none
- **Files:** `src/shared/tasks.ts` (new), `src/main/tasks/plan.ts` (new), `src/main/download/filename.ts` (edit), `tests/task-plan.test.ts` (new), `tests/filename.test.ts` (edit)
- **Approach:** `src/shared/tasks.ts` 只放类型、状态标签和常量，不引入 electron。`TaskStatus` 为 `inspecting | preparing | downloading | paused | finalizing | completed | failed | cancelled`。`TaskSnapshot` 含 `taskId, kind, sourceUrl, status, message, percent, bytesDownloaded, totalBytes?, speedBytesPerSecond?, totalSegments?, completedSegments?, failedSegments?, outputPath?, error?, hasResult, createdAt, updatedAt, canPause, canResume, canCancel, canRetry`。`TaskResult` 为判别联合：`{ kind: 'hls'; result: InspectResult } | { kind: 'tweet'; result: TwitterTweetResult }`，由 `task:result` 按 `taskId` 返回。`inspecting` 与 `preparing` 阶段 `percent` 为 0，列表与详情显示不确定进度。`src/main/tasks/plan.ts` 放纯函数：`suggestedHlsFileName(summary)` 复用 `defaultFileName(title, selectedVariant?.height)`；`pickTweetDownload(tweet)` 返回第一个含 variants 的 media、其 `variants[0]` 和 media 下标（无则 null）；`suggestedTweetFileName(tweet, pick)` 复用 `twitterFileName` 并按 R4 决定是否传 1 起的下标；`createOutputPathClaims(isTaken)` 提供 `claim(dir, fileName)` 与 `release(path)`；`mapEngineSnapshot(base, engineSnapshot)` 把两种引擎快照映射为 `TaskSnapshot`（`idle`/`preparing` 统一为 `preparing`，其余同名；`hasResult` 保持 `true`）。`availableFilePath` 增加可选第三参数 `isTaken: (path: string) => boolean`，默认 `existsSync`，保持现有行为。
- **Test scenarios:**
  - `suggestedHlsFileName` 对含 title 与 height 的摘要返回 `.mp4` 结尾且含 `800p` 的文件名；height 缺失时仍能生成合法文件名。
  - `pickTweetDownload` 跳过前面无 variants 的 media，返回第一个含 variants 的 media 的 `variants[0]`；全部 media 为空或不含 variants 时返回 null。
  - `suggestedTweetFileName` 单 media 时不含 `_2` 下标；多 media 的第二个 media 生成带 `_2` 的文件名。
  - `createOutputPathClaims` 连续两次 `claim` 同名文件得到 `name.mp4` 与 `name (1).mp4`；`release` 后该名字可再次被选；`isTaken` 返回 true 的名字被跳过。
  - `availableFilePath` 在 `isTaken` 全部为 false 时返回原名，在第 2 个候选被占用时返回 ` (1)` 版本；未传谓词时保持原 `existsSync` 行为。
  - `mapEngineSnapshot` 把 `idle` 映射为 `preparing`，`downloading`、`paused`、`finalizing`、`completed`、`failed`、`cancelled` 保持同名并携带 percent 与 can 标志。
- **Verification:** `pnpm vitest run tests/task-plan.test.ts tests/filename.test.ts`; `pnpm typecheck`.

### U2. Multi-session store

- **Goal:** session store 支持多个并发解析会话，按 `sessionId` 精确取用，并允许任务移除时释放对应会话。
- **Requirements:** R2, R6, R9
- **Dependencies:** none
- **Files:** `src/main/session-store.ts` (edit), `tests/session-store.test.ts` (new)
- **Approach:** 用 `Map<string, InspectionSession>` 替换单槽位变量。`setSession(session)` 以 `session.id` 写入；`getSession(sessionId)` 只返回已存储的匹配会话，缺失或不匹配时抛出与现有相同的失效会话错误；新增 `deleteSession(sessionId)` 幂等删除。保持函数名与参数形状，现有 `hls:fetch` 等调用方无需改动。
- **Test scenarios:**
  - 连续 `setSession` 两个不同 id 的 fake 会话，`getSession(idA)` 与 `getSession(idB)` 分别返回对应对象。
  - 查询未知 id 抛出失效会话错误；`undefined` id 同样抛出，不返回任意会话。
  - `deleteSession(idA)` 后查询 idA 抛出错误，idB 仍可取出。
  - 删除不存在的 id 不抛错；删除后再存入同 id 新会话可正常取出。
- **Verification:** `pnpm vitest run tests/session-store.test.ts`; `pnpm typecheck`.

### U3. TaskManager orchestration and engine cleanup

- **Goal:** 新增 `TaskManager`，每次提交创建一个独立任务并自动解析、预约输出路径、启动对应下载引擎；按 `taskId` 路由全部控制并推送带 `taskId` 的事件；删除旧的两个 Manager 类。
- **Requirements:** R1, R2, R3, R4, R5, R6, R7, R8, R9
- **Dependencies:** U1, U2
- **Files:** `src/main/tasks/manager.ts` (new), `tests/task-manager.test.ts` (new), `src/main/download/job.ts` (edit), `src/main/twitter/download.ts` (edit)
- **Approach:** `TaskManager` 构造时接收 KTD3 的 `TaskManagerDeps`。`submit(request)` 校验 kind 与去空后的 url，新建 `taskId` 记录并置 `inspecting`（message 为解析中、仅 `canCancel` 为 true），广播 snapshot 后异步启动处理并立即返回首帧。HLS 处理调用 `inspectHls`，推文处理调用 `inspectTweet`；解析返回后先检查取消标记，再对 HLS 检查 ffmpeg（不可用则以明确错误置 failed 并确保会话不入库），推文按 `pickTweetDownload` 取默认下载源（无则 failed）。随后 `registerSession`、`resolveDownloadDir`、按 R4 预约路径、创建引擎并以闭包包装其事件回调：snapshot 经 `mapEngineSnapshot` 更新记录并广播，segment 广播带 `taskId` 的 segment 事件。`pause`/`resume` 仅在快照允许时转发引擎；`cancel` 对解析中任务置取消标记并立即转 cancelled，对引擎任务委托 `engine.cancel()`；`remove` 拒绝活动任务（抛出 `'只能移除已结束的任务'`），移除时释放路径预约、调用 `removeSession` 并广播 removed 事件；`retry` 对 failed 且曾进入 `downloading` 的任务调用 `engine.retry()`；对解析或准备阶段失败的任务，清理会话与记录中的引擎状态后以同一 `taskId` 重跑解析流程。`getResult` 在 `hasResult` 为 false 时抛出 `'任务尚未解析完成'`；`list` 按创建顺序返回快照；`activeCount` 统计非终态任务；`cancelAllForQuit` 并行取消全部活动任务并等待完成。删除 `DownloadManager` 与 `TwitterDownloadManager` 类，保留两个引擎类。
- **Test scenarios:**
  - 提交 HLS 请求：返回 `inspecting` 快照并广播同 taskId 的 snapshot；`list()` 包含该任务。
  - 解析 promise 挂起时再提交第二个 HLS 请求：两个任务都处于活动态且各自创建引擎，不抛 `'已有下载任务正在进行'`。
  - HLS 解析成功后创建引擎的参数包含解析目录下的 `.mp4` 输出路径、`settings.concurrency` 与 `transcodeMode: 'remux'`；`registerSession` 被调用，快照 `hasResult` 为 true。
  - HLS 下载中提交推文：推文引擎同时启动，请求的 `variantUrl` 等于第一个含 variants 的 media 的 `variants[0].url`，输出文件名符合 R4。
  - fake 引擎发出 snapshot 与 segment 事件：广播事件携带对应 `taskId` 与映射后的状态或切片状态，不影响其他任务的快照。
  - `pause`、`resume`、`cancel`、`retry` 只调用目标任务引擎的对应方法，另一任务引擎调用次数不变。
  - 解析阶段 `cancel`：快照立即为 `cancelled`；随后解析 promise resolve，不调用 `registerSession` 且不创建引擎。
  - 解析 reject：快照 `failed` 且带错误信息、`canRetry` 为 true；`retry` 重新调用 `inspectHls` 并复用同一 `taskId`。
  - fake 引擎在 `downloading` 中报告 failed 后 `retry`：只调用该引擎 `retry()`，不重新调用 `inspectHls`；准备阶段即 failed 的任务 `retry` 则重跑解析。
  - ffmpeg 不可用：解析成功后快照 `failed` 且错误信息说明需要 ffmpeg，不创建引擎，会话被释放。
  - 推文没有任何含 variants 的 media：快照 `failed`，不创建引擎。
  - 两个并发任务得到相同建议文件名：第二个引擎收到的输出路径带 ` (1)` 序号；移除第一个任务后，新任务可再次预约到原名。
  - `remove` 活动任务抛出 `'只能移除已结束的任务'`；移除 completed 任务广播 removed 事件并调用 `removeSession`。
  - `getResult` 在解析完成前抛出 `'任务尚未解析完成'`；两个已完成任务各自返回自己的结果。
  - 仅剩终态任务时 `activeCount()` 为 0；有 inspecting 或 downloading 任务时大于 0；`cancelAllForQuit` 取消每个活动引擎并等待全部完成。
- **Verification:** `pnpm vitest run tests/task-manager.test.ts`; `pnpm typecheck`.

### U4. IPC, preload, runtime wiring, and quit flow

- **Goal:** 通过 preload 暴露任务 API，主进程注册任务通道并广播事件，退出流程按活动任务数提示并取消全部任务。
- **Requirements:** R1, R2, R3, R5, R6, R7, R8
- **Dependencies:** U1, U2, U3
- **Files:** `src/main/tasks/runtime.ts` (new), `src/main/ipc.ts` (edit), `src/main/index.ts` (edit), `src/shared/api.ts` (edit), `src/preload/index.ts` (edit)
- **Approach:** `runtime.ts` 用真实依赖组装 `TaskManager`：`inspectHls` 调 `createInspection`，`inspectTweet` 调 `inspectTweet`，`registerSession`/`removeSession` 对应 `setSession`/`deleteSession`，`resolveDownloadDir` 返回 `settings.outputDir || app.getPath('downloads')` 并递归创建目录，`isFfmpegAvailable` 复用现有 ffmpeg 探测，`createHlsJob`/`createTweetJob` 构造两个引擎，`emit` 将 `task:event` 发给所有窗口。`ipc.ts` 注册 `task:submit`、`task:list`、`task:result`、`task:pause`、`task:resume`、`task:cancel`、`task:retry`、`task:remove`，删除 `hls:inspect`、`twitter:inspect`、`download:*`、`twitter:download-*`、`dialog:choose-save-path` 及两个旧 Manager 实例；保留 `hls:fetch`、`hls:select`、`hls:set-key-overrides` 按 `sessionId` 工作。`api.ts` 与 preload 同步删除旧成员，新增 `submitTask`、`listTasks`、`getTaskResult`、`pauseTask`、`resumeTask`、`cancelTask`、`retryTask`、`removeTask`、`onTaskEvent`（返回取消订阅函数）。`index.ts` 把 `hasActiveDownload` 换成 `taskManager.activeCount() > 0`，确认对话框文案说明进行中的任务数（如「N 个任务正在进行。退出会取消所有任务并清理临时文件。」），`cancelActiveDownloads` 改为 `taskManager.cancelAllForQuit()`。
- **Test scenarios:**
  - （由 U8 e2e 覆盖）提交任务后渲染层通过 `onTaskEvent` 收到带 `taskId` 的 snapshot 与 segment；`listTasks()` 返回与当前窗口一致的任务列表。
  - （由 U8 e2e 覆盖）`getTaskResult(taskId)` 对 HLS 与推文任务分别返回各自结果；任务暂停、继续、取消、重试、移除通过 preload 方法驱动目标任务。
  - （由 U8 e2e 覆盖）存在活动任务时退出触发确认框；确认后所有活动任务被取消并清理临时文件。
- **Verification:** `pnpm typecheck`; `pnpm build`.

### U5. Renderer task state and submit flow

- **Goal:** 渲染层维护多任务 UI 状态；提交 URL 始终新建并选中任务；按 `taskId` 消费事件并懒加载选中任务的结果和切片进度。
- **Requirements:** R1, R2, R5, R6, R7, R9
- **Dependencies:** U1, U4
- **Files:** `src/renderer/src/lib/task-state.ts` (new), `src/renderer/src/composables/useTasks.ts` (new), `src/renderer/src/App.vue` (edit), `tests/task-state.test.ts` (new)
- **Approach:** `task-state.ts` 提供纯归约函数：按 `taskId` upsert（存在则原位更新，不存在则追加）、删除任务并清理其切片进度、写入切片事件、移除后选中回退到相邻任务或 null；`TaskUiState` 包含任务数组、选中 id、按任务分组的结果缓存与切片进度。`useTasks.ts` 接收 `window.api`：`submit(url, headers, networkMode)` 保留现有链接预处理与 `isTwitterStatusUrl` 判定 kind，调用 `submitTask` 并把返回快照 upsert、选中新任务；`onMounted` 先订阅 `onTaskEvent` 再调用 `listTasks` 合并；监听选中任务 `hasResult` 为 true 且结果未缓存时调用 `getTaskResult`；记录已提示的终态任务，完成或失败时各提示一次。`App.vue` 删除 `inspecting` 对提交的永久封锁、单结果 refs、旧下载事件监听与旧控制处理器，保留 `UrlComposer`、`HeadersModal`、`SettingsModal`、`pushToast` 和现有 URL 输入校验；模板改为 `UrlComposer` + 有任务时 `TaskList`/`TaskDetail`，无任务时 `EmptyState`。
- **Test scenarios:**
  - 空状态对 `inspecting` 快照 upsert：任务追加到列表，任务数变为 1。
  - 对同一 `taskId` 再次 upsert（如 `downloading` 到 `completed`）：原位更新，不产生重复项，顺序不变；新 taskId 追加到末尾，即使其他任务正在下载。
  - 两个任务并存时，针对任务 B 的 snapshot 或 segment 事件只改任务 B 与其切片表，任务 A 快照和切片不受影响。
  - 收到未知 `taskId` 的 snapshot（错过首帧）：追加为新任务而不是丢弃。
  - 移除当前选中任务：选中回退到相邻任务；移除其他任务不改变当前选中；移除任务时其切片进度被清理。
- **Verification:** `pnpm vitest run tests/task-state.test.ts`; `pnpm typecheck`.

### U6. Task list and task detail UI components

- **Goal:** 提供任务列表与任务详情窗口，展示阶段、进度与控制按钮，并移除旧的单任务下载条与保存对话框交互。
- **Requirements:** R5, R6, R9
- **Dependencies:** U5
- **Files:** `src/renderer/src/components/TaskList.vue` (new), `src/renderer/src/components/TaskDetail.vue` (new), `src/renderer/src/components/TaskProgress.vue` (new), `src/renderer/src/lib/format.ts` (new), `src/renderer/src/App.vue` (edit), `src/renderer/src/components/SettingsModal.vue` (edit), `src/renderer/src/components/DownloadBar.vue` (delete), `src/renderer/src/components/TwitterDownloadBar.vue` (delete)
- **Approach:** 把 `DownloadBar.vue` 中仍被复用的字节、速度与时间格式化函数移到 `src/renderer/src/lib/format.ts`。`TaskList.vue` 渲染可点击任务项：类型标识、来源 URL、状态标签（来自 `TASKS_STATUS_LABELS`）、进度条、百分比、速度或已下载字节、错误摘要，终态任务显示移除按钮；每项带 `data-testid="task-item"` 与 `data-task-id`。`TaskProgress.vue` 渲染状态消息、进度条（`data-testid="task-progress"`）、字节与速度、切片计数、错误提示、输出路径与打开文件/打开目录按钮，并按快照的 can 标志显示暂停、继续、取消、重试、移除。`TaskDetail.vue`（`data-testid="task-detail"`）组合 `TaskProgress` 与结果区：HLS 结果存在时复用 `SummaryStrip`、`PreviewPane`（传该任务 `result.sessionId`）与 `SegmentTable`（传该任务切片进度）；推文结果存在时复用 `TwitterResultPanel`。`SettingsModal.vue` 中 outputDir 说明文案改为"系统下载目录（未设置 outputDir 时）"。`App.vue` 把控制事件转给 `window.api` 的 task 方法。删除两个旧下载条及其引用。
- **Test scenarios:**
  - （由 U8 e2e 覆盖）任务提交后 `[data-testid="task-item"]` 出现并随快照更新状态标签、进度条与百分比；点击另一任务项切换 `[data-testid="task-detail"]` 的内容。
  - （由 U8 e2e 覆盖）HLS 任务详情展示摘要、切片进度与预览；推文任务详情展示推文结果，切换选中不串数据。
  - （由 U8 e2e 覆盖）下载中任务显示暂停与取消按钮，暂停后显示继续按钮；失败任务显示重试；终态任务显示移除，其中已完成任务显示打开文件与打开目录。
- **Verification:** `pnpm typecheck`; `pnpm build`; e2e 由 U8 执行。

### U7. ADR 0007 and glossary updates

- **Goal:** 记录并发任务模型与 ADR 继承关系，更新领域术语。
- **Requirements:** R1, R2, R8
- **Dependencies:** none（可与 U3–U6 并行）
- **Files:** `docs/adr/0007-concurrent-download-tasks.md` (new), `docs/adr/0005-single-foreground-download-job.md` (edit), `GLOSSARY.md` (edit)
- **Approach:** ADR 0007 记录：背景是 0005 的单前台任务限制；决定是以 URL 为单位的 Task，解析后自动下载、多任务并发、会话级不持久化、退出取消全部；后果是 0005 被取代、下载前选项编辑暂缓。0005 顶部加 `Superseded by [ADR 0007](0007-concurrent-download-tasks.md)`。`GLOSSARY.md` 新增 Download Task（一次 URL 提交对应的解析与下载任务，含独立 taskId 与任务窗口）与任务窗口（任务列表项与详情视图），并注明 Download Job 现在是 Download Task 内部的执行引擎。
- **Test expectation:** none -- 文档与 ADR 更新，由人工复核术语、链接与决策记录一致性。
- **Verification:** 人工检查 ADR 链接与术语表无断链、无矛盾。

### U8. E2E smoke script rewrite

- **Goal:** 让 `scripts/e2e-smoke.mjs` 与新任务窗口交互一致，覆盖并发提交与独立控制的主路径。
- **Requirements:** R1, R2, R3, R5, R6
- **Dependencies:** U4, U5, U6
- **Files:** `scripts/e2e-smoke.mjs` (edit)
- **Approach:** 删除对旧下载条、`twitter-download-bar`、保存对话框选择器和 `window.api.startDownload` / `startTwitterDownload` 的依赖，改为通过 `window.api.submitTask` 或界面提交 URL，并用 `[data-testid="task-item"]`、`[data-testid="task-detail"]`、`[data-testid="task-progress"]` 断言状态。测试前通过 `updateSettings` 指定临时输出目录，结束后清理输出与临时文件。保留现有推文解析相关可复用 fixture 与断言思路，删除严格依赖旧单任务顺序的段落。
- **Test scenarios:**
  - 单个 HLS URL：任务项出现并依次变为解析中、下载中、已完成，输出目录生成 `.mp4`。
  - 单个推文 URL：任务项出现并在完成后生成输出文件，详情展示推文结果。
  - 连续提交两个 URL（一个仍活动时提交第二个）：出现两个任务项并都到达已完成，无互斥报错。
  - 对一个下载中任务点击取消：该任务变为已取消且另一任务继续完成；终态任务可移除。
- **Verification:** `pnpm test:e2e`（需要已构建应用与可用显示环境）。

---

## Verification Contract

| Gate | Command | Units | Pass condition |
|---|---|---|---|
| 单元测试 | `pnpm test` | U1, U2, U3, U5 | 全部通过，包含 4 个新测试文件与扩展后的 `tests/filename.test.ts` |
| 类型检查 | `pnpm typecheck` | 全部 | Node 与 Web 两侧零错误 |
| 生产构建 | `pnpm build` | U4, U5, U6 | electron-vite 构建成功 |
| E2E smoke | `pnpm test:e2e` | U8 | 重写后的脚本全部断言通过（需显示环境） |

每个 feature-bearing unit 先补测试场景对应的失败测试再实现，最后跑完整 `pnpm test`。

## Definition of Done

- R1–R9 均可在运行的应用中观察到，并由 U1–U6 单测或 U8 e2e 覆盖。
- `pnpm test`、`pnpm typecheck`、`pnpm build`、`pnpm test:e2e` 全部通过。
- `DownloadManager`、`TwitterDownloadManager`、`DownloadBar.vue`、`TwitterDownloadBar.vue`、旧单任务 IPC 通道及 preload/API 成员全部删除，无残留引用与无用导入。
- ADR 0007 已写入，ADR 0005 标记 Superseded，`GLOSSARY.md` 术语与实现一致。
- 工作中产生的死胡同与实验代码已移除，diff 中无调试日志，输出路径预约与临时目录在任务取消、移除、退出后无泄漏。
