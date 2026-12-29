# 03 — U3 TaskManager 编排与旧 Manager 清理

Status: ready-for-agent
Plan: `docs/plans/2026-12-28-2256-feat-concurrent-download-task-windows-plan.md` (unit U3 — 见 `## Implementation Units`)
Requirements: R1–R9
Depends on: U1, U2

## 目标

新增 `src/main/tasks/manager.ts`：每次提交创建独立任务并自动解析、预约输出路径、启动对应下载引擎；按 `taskId` 路由控制并推送带 `taskId` 的事件；删除 `DownloadManager` 与 `TwitterDownloadManager` 类。

## 详细步骤、测试场景与验证

见计划文件 `docs/plans/2026-12-28-2256-feat-concurrent-download-task-windows-plan.md` 中对应 Unit 的 Approach、Test scenarios 与 Verification。

- 2026-12-29: 新增 src/main/tasks/manager.ts（TaskManager，HLS/推文并发、自动下载、暂停/继续/取消/重试、输出路径占用与 (n) 冲突、ffmpeg 预检）并删除 DownloadManager/TwitterDownloadManager；新增 tests/task-manager.test.ts。
