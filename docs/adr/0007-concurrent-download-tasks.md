# 以 URL 为单位的并发下载任务

[ADR 0005](0005-single-foreground-download-job.md) 限制首版只允许一个活动的 **Download Job**，但用户需要同时处理多个 m3u8 与推文链接：提交第二个链接时会替换结果或抛出“已有下载任务正在进行”。本决策把任务单位改为 **Download Task**：每次提交一个 **Playlist URL** 或 **Tweet** 链接即创建一个带独立 `taskId` 与 **任务窗口** 的任务，解析完成后按默认选项自动开始下载（最高带宽的 **Variant** 或第一个含 variants 的 **Tweet Media**，输出到设置中的输出目录或系统下载目录），多个任务可以同时解析与下载，不再跨任务互斥。任务仍只存在于当前会话，不持久化、不跨重启续传；退出时提示并取消全部活动任务。

## Consequences

- 视频号分享链接也创建独立的 **Download Task**，解析成功后自动下载到同一输出目录。
- [ADR 0005](0005-single-foreground-download-job.md) 被本 ADR 取代；**Download Job** 成为 **Download Task** 内部的执行引擎。
- 下载前的选项编辑（清晰度、转码模式、保存路径）暂不提供，任务按默认选项自动开始。
- 暂不做全局并发上限、任务持久化与历史记录；需要时另立 ADR。
