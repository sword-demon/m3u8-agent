# Spec: 多 URL 并发解析与下载（任务窗口）

Status: ready-for-agent

完整实现计划（权威规格）：`docs/plans/2026-12-28-2256-feat-concurrent-download-task-windows-plan.md`

## 目标

每个输入的 m3u8 或推文 URL 点击解析后创建一个独立的异步任务：自动解析并开始下载，每个任务有自己的任务窗口展示阶段与进度，可独立暂停、继续、取消、重试、打开和移除。新 URL 到来时无论前面的任务是否结束都新建任务，实现多 URL 并发解析与下载。

## 核心决策

- D1. 点击解析即自动下载：不弹保存对话框、不要求下载前确认；使用默认选项（HLS 默认 Variant/Audio，推文第一个含 variants 的 media 的 `variants[0]`，`transcodeMode: 'remux'`）。
- D2. 每个 URL 提交创建独立任务，任务之间无互斥、不设全局并发上限，HLS 与推文任务可同时运行。
- D3. 任务仅存在于当前会话，不持久化、不跨重启续传；退出时取消全部活动任务。

## 需求（R1–R9）

见计划文件 `## Product Contract` → `### Requirements`：R1 每次提交新建任务；R2 多任务并发；R3 解析后自动下载；R4 输出目录与文件命名/冲突避让；R5 任务列表与详情窗口；R6 按 taskId 的任务控制；R7 `task:event` 事件与 `task:list` 恢复；R8 退出确认与清理；R9 任务结果查看（HLS 摘要/切片/预览、推文结果）。

## 不包含（Deferred）

- 持久化任务、跨重启续传
- 任务窗口内下载前修改 Variant/Audio/Key Overrides/Headers/TranscodeMode/并发数/输出目录
- 全局并发上限、排队队列、暂停全部、优先级
- 设置界面的输出目录选择器
- 任务历史与统计

## 实现 Ticket

- [01-shared-task-contract.md](issues/01-shared-task-contract.md) — U1 共享任务契约与纯规划函数
- [02-multi-session-store.md](issues/02-multi-session-store.md) — U2 多会话 session store
- [03-task-manager.md](issues/03-task-manager.md) — U3 TaskManager 编排与旧 Manager 清理
- [04-ipc-preload-quit.md](issues/04-ipc-preload-quit.md) — U4 IPC / preload / runtime / 退出流程
- [05-renderer-task-state.md](issues/05-renderer-task-state.md) — U5 渲染层任务状态与提交流程
- [06-task-ui-components.md](issues/06-task-ui-components.md) — U6 任务列表与详情组件
- [07-adr-glossary.md](issues/07-adr-glossary.md) — U7 ADR 0007 与术语表
- [08-e2e-smoke.md](issues/08-e2e-smoke.md) — U8 E2E smoke 脚本改写
