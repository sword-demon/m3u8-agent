# 05 — U5 渲染层任务状态与提交流程

Status: ready-for-agent
Plan: `docs/plans/2026-12-28-2256-feat-concurrent-download-task-windows-plan.md` (unit U5 — 见 `## Implementation Units`)
Requirements: R1, R2, R5, R6, R7, R9
Depends on: U1, U4

## 目标

新增 `src/renderer/src/lib/task-state.ts`（纯 reducer）与 `composables/useTasks.ts`（Vue 响应式 + `window.api` 调用）；`App.vue` 改为提交始终新建并选中任务、按 `taskId` 消费事件并懒加载选中任务结果。

## 详细步骤、测试场景与验证

见计划文件 `docs/plans/2026-12-28-2256-feat-concurrent-download-task-windows-plan.md` 中对应 Unit 的 Approach、Test scenarios 与 Verification。

- 2026-12-29: 新增纯函数 reducer src/renderer/src/lib/task-state.ts、composable useTasks.ts 与 tests/task-state.test.ts；App.vue 改为任务列表/详情布局。
