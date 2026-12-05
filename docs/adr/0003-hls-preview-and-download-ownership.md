# 预览与下载共享主进程网络桥，ffmpeg 只做本地后处理

实时预览需要 `hls.js` 的清单解析、缓冲和错误恢复，而下载需要逐切片并发、重试、解密和进度控制；把 Playlist URL 直接交给 ffmpeg 会同时失去这两种能力。预览路径因此由 renderer 中的 `hls.js` 驱动，manifest、key 和 segment 请求统一经过主进程网络桥；`Download Job` 自己调度切片抓取、解密和临时文件写入，ffmpeg 只处理本地合并、封装与可选转码。

## Consequences

应用需要维护一套共享的请求与错误模型，并为 `hls.js` 提供自定义 loader 或受控本地代理。作为交换，CORS、自定义请求头、系统代理、逐切片进度和失败重试都落在同一条可控链路上，不依赖 ffmpeg 的网络行为。
