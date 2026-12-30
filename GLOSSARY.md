# m3u8-agent

桌面端 HLS 播放列表检查、播放与离线导出工具。术语围绕 HLS 资源及其加密关系组织。

## HLS 资源

**M3U8 Playlist**:
以 UTF-8 编码、供 HLS 客户端读取的 M3U 播放列表。
_Avoid_: m3u8 文件、视频地址

**Media Playlist**:
列出 **Media Segment** 及其时序信息的播放列表。
_Avoid_: 切片列表（界面中的“切片列表”是展示，不是清单本身）

**Media Segment**:
由 **Media Playlist** 引用的单个媒体资源。
_Avoid_: 分片、小视频

**Playlist URL**:
用户输入的、指向 **M3U8 Playlist** 的地址。
_Avoid_: m3u8 链接（口语可保留，规范文档用 Playlist URL）

**Media Sequence Number**:
**Media Playlist** 中用于标识首个 **Media Segment** 的序号。
_Avoid_: 切片序号

**Variant**:
master playlist 中一个可选择的媒体呈现，通常包含码率、分辨率及其 **Media Playlist** 地址。
_Avoid_: 清晰度、码率（指代完整呈现时）

**Audio Rendition**:
master playlist 中通过 `EXT-X-MEDIA TYPE=AUDIO` 独立列出的音频流。
_Avoid_: 未限定的音轨

**Media Initialization Section**:
fMP4 播放前必须加载的初始化数据，由 `EXT-X-MAP` 引用。
_Avoid_: 普通切片

## 加密

**Encryption Method**:
**Media Segment** 使用的加密方法，来自 `EXT-X-KEY` 的 `METHOD`。
_Avoid_: 加密类型

**Key URI**:
**Encryption Method** 对应密钥的获取地址。
_Avoid_: 秘钥地址

**Content Key**:
用于解密 **Media Segment** 的 16 字节 AES-128 原始密钥。
_Avoid_: 秘钥、密钥 Hex、未限定的 Key

**Initialization Vector (IV)**:
AES-128 解密使用的 128 位初始向量；清单可以显式给出，也可以由 **Media Sequence Number** 推导。
_Avoid_: Offset IV

**Effective IV**:
解密某个 **Media Segment** 时实际使用的 128 位 IV，来源为 `explicit` 或 `derived`。
_Avoid_: 偏移 IV、Offset IV

## 下载与导出

**Download Task**:
一次用户提交的 **Playlist URL**、**Tweet** 链接、**视频号分享链接**或 **抖音分享链接**所对应的解析与下载任务，拥有独立的 `taskId` 与 **任务窗口**；同一会话中可以有多个 **Download Task** 同时活动。
_Avoid_: 未限定的任务、线程

**任务窗口**:
**Download Task** 在界面中的呈现：任务列表项与选中任务的详情视图。

**Download Job**:
**Download Task** 内部的执行引擎，对应一次针对单个 **Media Playlist**（或单个 **Progressive MP4 Variant**）的解析、播放或导出会话。
_Avoid_: 未限定的任务

**Concurrency**:
当前 **Download Job** 同时进行的 **Media Segment** HTTP 请求数，不是操作系统线程数。
_Avoid_: 线程数

**Remux**:
不重新编码音视频，只更换容器或封装格式。
_Avoid_: 转码（指代仅更换封装时）

**Transcode**:
重新编码音视频，以满足兼容性、码率或分辨率预设。
_Avoid_: 仅更换封装

## 推文媒体

**Tweet**:
用户主动粘贴的 X/Twitter 单条公开推文，是推文解析的输入单位。
_Avoid_: 帖子、动态

**Tweet Media**:
推文 `mediaDetails` 中的一个视频或 animated_gif 条目；一条 **Tweet** 可以包含多个。
_Avoid_: 附件、图片

**Progressive MP4 Variant**:
音视频已混流、可整文件下载的 MP4 变体，区别于 HLS 的分片呈现。
_Avoid_: 直链画质、mp4 分片

## 微信视频号

**视频号分享链接**:
用户主动粘贴的微信视频号短链或预览页链接，也可以来自微信的分享文字。客户端使用短码识别同一个分享，可用用户的元宝登录态或由用户选用第三方服务解析 MP4 地址。

## 抖音

**抖音分享链接**:
用户主动粘贴的抖音视频链接、分享页链接、`v.douyin.com` 短链或包含这些链接的分享文字。客户端从分享页内嵌的 `_ROUTER_DATA` 解析作品信息与播放地址。

**抖音播放地址**:
由分享页 `video.play_addr.uri` 拼接的 `aweme/v1/play/?video_id=…&ratio=default` 地址，返回原画质无水印 MP4；只保留在主进程内存中。
