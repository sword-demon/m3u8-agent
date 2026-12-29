# 01 — U1 共享任务契约与纯规划函数

Status: ready-for-agent
Plan: `docs/plans/2026-12-28-2256-feat-concurrent-download-task-windows-plan.md` (unit U1 — 见 `## Implementation Units`)
Requirements: R3, R4, R5, R7
Depends on: 无

## 目标

定义 HLS 与推文统一的 `TaskSnapshot`、`TaskResult`、事件与控制载荷，以及可单测的默认文件命名、输出路径预约和引擎状态映射（`src/shared/tasks.ts`、`src/main/tasks/plan.ts`、`src/main/download/filename.ts`）。

## 详细步骤、测试场景与验证

见计划文件 `docs/plans/2026-12-28-2256-feat-concurrent-download-task-windows-plan.md` 中对应 Unit 的 Approach、Test scenarios 与 Verification。

## Comments

- 2026-12-28: 已实现（commits 75f3d30、545ed6f）。
