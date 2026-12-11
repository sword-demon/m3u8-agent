## 0.5.0 - 2026-12-12

### 新功能
- 新增 Windows x64 构建：NSIS 安装包、portable 单文件与 zip，与现有 macOS arm64 dmg 并存
- 随包提供 Windows 版 LGPL ffmpeg（含 Media Foundation `h264_mf` 兼容转码），构建时下载，不入库
- Windows 使用原生标题栏替代 macOS traffic lights，并向渲染层暴露宿主平台

## 0.4.0 - 2026-12-12

### 新功能
- 新增 X/Twitter 推文视频下载：粘贴公开推文链接，解析其中的视频与 GIF，选择 progressive MP4 变体后下载
- 推文 MP4 以 `.part` 文件流式写入，支持 Range 断点续传、暂停/继续、取消与失败重试，并与 HLS 导出共用「同一时间只有一个前台任务」约束

## 0.3.0 - 2026-12-06

### 新功能
- 新增 M3U8 Agent 应用图标，打包后的应用与 DMG 使用品牌图标

### 修复
- 修复 HLS 默认 fragment 被当作 1 字节 Range 请求导致预览失败的问题

## 0.2.0 - 2026-12-06

### 新功能
- 解析 HLS 播放列表，展示 Variant、音轨、切片与 AES-128 密钥信息
- 通过本地媒体协议在应用内预览 HLS 流
- 将 VOD 下载为 MP4，支持分段并发、暂停/继续/重试与 AES-128 解密

### 修复
- 切换 Variant 时保持音轨选择与下载状态一致

### 重构
- 集中共享设置默认值与重复的 Variant/音轨查询
