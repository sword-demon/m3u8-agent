# 04 — U4 IPC / preload / runtime / 退出流程

Status: ready-for-agent
Plan: `docs/plans/2026-12-28-2256-feat-concurrent-download-task-windows-plan.md` (unit U4 — 见 `## Implementation Units`)
Requirements: R1, R2, R3, R5, R6, R7, R8
Depends on: U1, U2, U3

## 目标

新增 `src/main/tasks/runtime.ts` 真实依赖组装；`ipc.ts` 注册 `task:*` 通道并删除旧下载通道；`api.ts` / `preload` 暴露任务 API；`index.ts` 退出门禁改为 `activeCount() > 0` 并 `cancelAllForQuit()`。

## 详细步骤、测试场景与验证

见计划文件 `docs/plans/2026-12-28-2256-feat-concurrent-download-task-windows-plan.md` 中对应 Unit 的 Approach、Test scenarios 与 Verification。

- 2026-12-29: ipc.ts 改为 task:* 通道 + runtime.ts 装配；api.ts/preload 切换为任务接口；index.ts 退出门禁按 activeCount 提示并 cancelAllForQuit。
