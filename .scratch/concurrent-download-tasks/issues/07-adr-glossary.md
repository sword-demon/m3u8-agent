# 07 — U7 ADR 0007 与术语表

Status: ready-for-agent
Plan: `docs/plans/2026-12-28-2256-feat-concurrent-download-task-windows-plan.md` (unit U7 — 见 `## Implementation Units`)
Requirements: R1, R2, R8
Depends on: 无（可与 U3–U6 并行）

## 目标

新增 `docs/adr/0007-concurrent-download-tasks.md`，在 `docs/adr/0005-single-foreground-download-job.md` 标记 Superseded，更新 `GLOSSARY.md` 术语。

## 详细步骤、测试场景与验证

见计划文件 `docs/plans/2026-12-28-2256-feat-concurrent-download-task-windows-plan.md` 中对应 Unit 的 Approach、Test scenarios 与 Verification。

## Comments

- 2026-12-28: ADR 0007 新增、ADR 0005 标记 Superseded、GLOSSARY.md 新增 Download Task 与任务窗口（commit e4d4509）；README 架构补充 src/main/tasks。
