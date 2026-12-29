# 08 — U8 E2E smoke 脚本改写

Status: ready-for-agent
Plan: `docs/plans/2026-12-28-2256-feat-concurrent-download-task-windows-plan.md` (unit U8 — 见 `## Implementation Units`)
Requirements: R1, R2, R3, R5, R6
Depends on: U4, U5, U6

## 目标

重写 `scripts/e2e-smoke.mjs` 以适配任务窗口交互（`[data-testid="task-item"]`、`task-detail`、`task-progress`），覆盖单任务、并发提交、取消与移除。

## 详细步骤、测试场景与验证

见计划文件 `docs/plans/2026-12-28-2256-feat-concurrent-download-task-windows-plan.md` 中对应 Unit 的 Approach、Test scenarios 与 Verification。

- 2026-12-29: 重写 scripts/e2e-smoke.mjs 尾部为新任务 API/UI（submitTask、task-item/task-detail/task-progress、并发、暂停继续、取消、移除、密钥覆盖重试、布局检查）。验证：node/vue typecheck 通过，vitest 13 文件 85 测试通过，electron-vite build 通过，node scripts/e2e-smoke.mjs 输出 ok:true、consoleErrors 为空。
