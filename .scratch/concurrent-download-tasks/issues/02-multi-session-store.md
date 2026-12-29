# 02 — U2 多会话 session store

Status: ready-for-agent
Plan: `docs/plans/2026-12-28-2256-feat-concurrent-download-task-windows-plan.md` (unit U2 — 见 `## Implementation Units`)
Requirements: R2, R6, R9
Depends on: 无

## 目标

`src/main/session-store.ts` 改为 `Map<sessionId, InspectionSession>`，`getSession(sessionId)` 只返回匹配会话，新增幂等的 `deleteSession(sessionId)`。

## 详细步骤、测试场景与验证

见计划文件 `docs/plans/2026-12-28-2256-feat-concurrent-download-task-windows-plan.md` 中对应 Unit 的 Approach、Test scenarios 与 Verification。

- 2026-12-29: session-store 改为 Map<sessionId, InspectionSession>（setSession/getSession(id)/deleteSession）；新增 tests/session-store.test.ts。
