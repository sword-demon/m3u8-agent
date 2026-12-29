# Spec: 推文视频下载（X / Twitter）

Status: ready-for-agent

## 目标

在现有桌面客户端中新增「粘贴 X/Twitter 推文链接 → 解析推文视频 → 直接下载 MP4」的能力。参考仓库 [XiaomingX/twitter-video-download](https://github.com/XiaomingX/twitter-video-download) 的原理是：抓取第三方站点 twitsave 的下载直链，再用 HTTP 流式写盘。本实现不复用该第三方依赖，改为直接调用公开的 syndication 接口解析推文媒体，再流式下载 MP4。

## 范围

支持：

- 推文链接：`https://x.com/<user>/status/<id>`、`https://twitter.com/<user>/status/<id>`、`mobile.*` 变体、`/i/status/<id>`，允许 query 与 hash。
- 一条推文内的 1..N 个视频 / animated_gif。多视频时逐个展示、逐个下载。
- MP4 progressive 变体选择（按码率排序，标注分辨率），默认最高码率。
- 下载：流式写盘、进度/速度/字节、暂停、继续、取消、失败重试、磁盘不足暂停、`ENOSPC` 提示。
- 与现有 HLS 下载共用「同一时间只有一个前台任务」的不变量。
- 下载完成后在应用内播放（复用 `m3u8-media://`）或打开文件。

不支持：

- 需要登录/受保护账号、年龄限制、已删除推文
- 图片/图文（明确提示「该推文不包含视频」）
- 关注/时间线批量抓取、定时任务、历史记录
- 绕过任何访问控制或 DRM

## 提取方式（事实见 `.scratch/twitter-video/research.md`）

- 解析推文 ID 后请求 `https://cdn.syndication.twimg.com/tweet-result?id=<id>&lang=en&token=<token>`；token 参数必须非空（空值返回 `200 {}`），按社区公式由 ID 推导。
- 请求头：显式 `Accept: application/json` + 桌面 Chrome UA（该接口拒绝空 UA），不设置 Referer/Origin，不需要 Cookie。接口 CORS 只允许 `platform.twitter.com`，因此只能在主进程发起。
- 只遍历 `mediaDetails`（顶层 `video` 只镜像第一条媒体，不能用于多视频）；取 `type ∈ {video, animated_gif}` 的条目。
- 每个条目的 `video_info.variants`：`video/mp4` 按 `height` 降序、再按 `bitrate` 降序；分辨率从 URL 的 `/<w>x<h>/` 解析。`application/x-mpegURL` 仅作兜底记录。
- 实测 mp4 阶梯与 m3u8 阶梯一致（含 1080p），progressive mp4 为 h264+aac 混流，因此默认只下 mp4，不提供「HLS 模式」；仅当某条目没有 mp4 变体时才提示「按 HLS 解析」，交给现有 HLS 会话。
- `animated_gif` 只有一条无音轨 mp4，按视频处理并在 UI 标注 GIF。
- 顶层无视频但 `quoted_tweet.mediaDetails` 有视频时，回退使用被引推文的媒体，并给出「视频位于引用推文中」的警告。
- 请求统一走主进程网络桥，复用 `networkMode`（系统代理/直连）设置。

## 架构

```
src/shared/twitter.ts          纯函数：URL 解析、token、响应映射、错误分类
src/main/twitter/api.ts        请求 syndication 接口（net.fetch / direct session），返回 TwitterTweetResult
src/main/twitter/download.ts   TwitterDownloadJob + TwitterDownloadManager（流式下载、Range 续传）
src/main/ipc.ts                新增 twitter:* handlers，与 HLS 下载互相排斥
src/preload/index.ts           暴露 api.twitter*
src/renderer/...               推文结果面板 + 下载条
```

契约（`src/shared/twitter.ts`）：

```ts
parseTweetStatusUrl(url): { tweetId } | null   // x.com|twitter.com，/<user>|i|i/web/status(es)/<1-19 digits>
syndicationToken(tweetId): string
mapTweetResult(payload, inputUrl): TwitterTweetResult   // 抛出 TwitterInspectError
isTwitterStatusUrl(url): boolean
twitterFileName(author, tweetId, height?, mediaIndex?): string
```

错误码：`NOT_FOUND`（404/HTML）、`BAD_ID`（400）、`EMPTY`（`{}`）、`DELETED`（tombstone 有文案）、`UNAVAILABLE`（tombstone 空对象）、`NO_VIDEO`、`NETWORK`。`TwitterInspectError` 带 `code`，主进程转成中文文案。

`TwitterTweetResult`：

```ts
{
  tweetId, inputUrl, text, createdAt?,
  author: { name, screenName, avatarUrl? },
  media: TwitterMedia[],
  warnings: string[]
}

TwitterMedia = {
  id, kind: 'video' | 'animated_gif',
  width?, height?, durationSeconds?, posterUrl?,
  variants: TwitterVideoVariant[],   // 仅 mp4，按 bitrate 降序
  hlsUrl?
}

TwitterVideoVariant = {
  url, contentType: 'video/mp4', bitrate?, width?, height?
}
```

下载：

```ts
StartTwitterDownloadRequest = {
  variantUrl: string
  outputPath: string
  networkMode?: NetworkMode
}

TwitterDownloadSnapshot = {
  jobId, status: DownloadStatus, message,
  bytesDownloaded, totalBytes?, speedBytesPerSecond, percent,
  outputPath?, error?, startedAt?, updatedAt,
  canPause, canResume, canCancel, canRetry
}
```

IPC：

- `twitter:inspect` → `{ url, networkMode }` → `TwitterTweetResult`
- `twitter:download-start | pause | resume | cancel | retry | snapshot`
- 事件 `twitter:event`，载荷 `{ type: 'snapshot', snapshot }`

互斥：`download:start` 在 Twitter 任务活动时拒绝；`twitter:download-start` 在 HLS 任务活动时拒绝；两边都提示「已有下载任务正在进行」。退出应用时同时取消两种任务。

## 下载实现

- 以 `.part` 文件写入目标目录，完成后 `rename` 为最终文件名；取消时删除 `.part`。
- 开始前用 `Range: bytes=0-0`（或 HEAD）取 `content-length` 与 `accept-ranges`，作为总字节数与续传依据。
- 暂停 = abort 当前连接（保留 `.part`）；继续 = 带 `Range: bytes=<已写字节>-` 重新请求。服务端返回 200（忽略 Range）时截断重写；返回 206 时追加。实测 `video.twimg.com` 返回 206 且 `content-range` 精确，无重定向、无鉴权。
- 进度按 `Content-Length` / `Content-Range` 计算；完成前上限 99%，`rename` 成功后置 100%。
- 写入使用 `createWriteStream` + `response.body.getReader()`，不把整段视频读入内存。
- 复用 `isNoSpaceError`、`toErrorMessage`、`availableFilePath`；失败重试沿用 `isTransientError` 的退避思路。
- 事件节流约 100ms，与 HLS 任务一致。
- 默认文件名 `<screen_name>_<tweetId>_<height>p[_<mediaIndex>].mp4`，不使用时间戳。

## UI

- `UrlComposer`：占位符与徽标补充 X/Twitter，`isTwitterStatusUrl` 命中时按钮文案仍为「解析链接」。
- 推文链接由 renderer 判定后调用 `twitter:inspect`，m3u8 链接仍走原 HLS 解析。
- 推文结果区（新增 `TwitterResultPanel.vue`）：
  - 作者、@handle、发布时间、正文（截断展示）
  - 媒体卡片：封面图、时长、分辨率、类型（视频/GIF）
  - 变体下拉：`1280 × 590 · 2.2 Mbps`
  - 无 MP4 时显示「按 HLS 解析」
- 新增 `TwitterDownloadBar.vue`：文件名、保存位置（复用 `chooseSavePath`）、开始/暂停/继续/取消/重试、进度条、字节、速度、打开/应用内播放。
- 空状态与提示文案说明：仅公开推文、无登录、无第三方中转。
- 状态切换：解析 HLS 时清空推文结果，解析推文时清空 HLS 结果与切片进度。

## 错误映射

- 404 / HTML → 「推文不存在或链接有误」
- 400 → 「推文 ID 格式不正确」
- `{}` → 「解析失败：接口未返回数据」
- tombstone 有文案 → 「推文已被作者删除」
- tombstone 空对象 → 「内容受保护或含敏感媒体，未登录状态下不可获取」
- 无视频 → 「该推文不包含视频」
- 429 / 5xx / 超时 → 「请求过于频繁，请稍后再试」/「网络错误，请重试」
- 媒体 CDN 4xx/5xx → 复用 `describeHttpError` 的风格

## 测试

- 单元（`tests/twitter-*.test.ts`）：
  - URL 解析正例/反例、token 稳定性、多 ID
  - 响应映射：普通视频、animated_gif、仅图片、多视频、引用推文、token 为空/异常字段
  - 错误分类：404/400/tombstone/空对象/无视频
  - 文件名与变体排序
- 可用 `.scratch/twitter-video/samples/*.json` 作为真实 fixture（挑小样本）。
- e2e（`scripts/e2e-smoke.mjs`）：
  - 允许用 env 覆盖 syndication base URL（仅测试用），本地 fixture server 返回推文 JSON 与一个 mp4
  - 覆盖：粘贴推文链接 → 展示作者/正文 → 选择变体 → 保存对话框打桩 → 下载完成 → 文件大小/ffprobe 校验 → 暂停/继续/取消 → 与 HLS 任务的互斥
- 保留现有 HLS e2e 全绿。

## 文档

- `README.md`：功能与边界、Twitter 小节
- `CHANGELOG.md` / `CHANGELOG.zh.md`：新增条目
- `GLOSSARY.md`：新增 Tweet、Tweet Media、Progressive MP4 Variant（若采用）

## 验收

`pnpm typecheck`、`pnpm test`、`pnpm test:e2e` 全部通过；无新增运行时依赖；不写入任何凭证或推文内容到设置/日志。
