# 06 — U6 任务列表与详情组件

Status: ready-for-agent
Plan: `docs/plans/2026-12-28-2256-feat-concurrent-download-task-windows-plan.md` (unit U6 — 见 `## Implementation Units`)
Requirements: R5, R6, R9
Depends on: U5

## 目标

新增 `TaskList.vue`、`TaskDetail.vue`、`TaskProgress.vue`、`lib/format.ts`；复用 SummaryStrip / PreviewPane / SegmentTable / TwitterResultPanel；删除 `DownloadBar.vue` 与 `TwitterDownloadBar.vue`。

## 详细步骤、测试场景与验证

见计划文件 `docs/plans/2026-12-28-2256-feat-concurrent-download-task-windows-plan.md` 中对应 Unit 的 Approach、Test scenarios 与 Verification。

- 2026-12-29: 新增 TaskList/TaskDetail/TaskProgress 组件，接入 SummaryStrip/PreviewPane/SegmentTable/TwitterResultPanel，删除 DownloadBar/TwitterDownloadBar，更新 SettingsModal 文案。
