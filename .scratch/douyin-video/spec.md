# Spec: 抖音分享视频下载

Status: ready-for-agent

## 目标

在现有桌面客户端中新增「粘贴抖音分享链接 → 解析公开分享页 → 下载原画质无水印 MP4」的能力。链接识别方式参考 [TikTokDownloader](https://github.com/JoeanAmier/TikTokDownloader)，但不采用其需要 `a_bogus` 签名的 detail 接口，而是由主进程请求公开分享页并从内嵌的 `window._ROUTER_DATA` 提取作品信息。

## 范围

支持：

- 抖音视频链接：`https://www.douyin.com/video/<awemeId>`、`https://douyin.com/video/<awemeId>`、`https://www.iesdouyin.com/share/video/<awemeId>/`（允许 query 与尾斜杠）。
- 短链：`https://v.douyin.com/<code>/`，由主进程跟随 302 跳转后直接解析最终返回的分享页 HTML（Electron `net.fetch` 的 `Response.url` 为空，不依赖最终 URL）。
- 包含上述链接的分享文字。
- 与视频号相同的单文件流式下载能力：进度/速度/字节、暂停/继续、取消、失败重试、Range 续传、磁盘不足暂停、完成后应用内播放。

不支持：

- 图集作品（明确提示「暂不支持抖音图集作品」）
- 用户主页、直播、合集等非单视频链接（提示「仅支持抖音视频分享链接」）
- 需要登录或已删除的作品
- 批量抓取、下载历史与任何访问控制/DRM 绕过

## 提取方式（2026-12-30 实测）

- 分享页：`GET https://www.iesdouyin.com/share/video/<awemeId>/`，使用移动端 iPhone Safari UA；请求头只带 `Accept`、`Accept-Language`、`User-Agent`，不带 Cookie/Authorization，`redirect: 'follow'`，禁用 HTTP 缓存。
- SSR 数据：HTML 内 `window._ROUTER_DATA = {...}` → `loaderData['video_(id)/page'].videoInfoRes.item_list[0]`，包含 `aweme_id`、`desc`、`author.nickname`、`video.play_addr.uri`、`video.width/height/duration`。
- 播放地址：`https://www.douyin.com/aweme/v1/play/?video_id=<uri>&ratio=default`（原画质、无水印，302 到 CDN，实测 2560×1440 H.264/AAC 与 SSR 元数据一致）。`playwm` 带水印、`ratio=720p` 画质较低，不采用。
- 短链：`v.douyin.com/<code>/` 移动 UA 302 到 `iesdouyin.com/share/video/<id>/...`；指向用户主页等非视频页面的短链在 HTML 解析阶段识别并提示「该抖音链接不是视频」。
- 不采用：`iesdouyin.com/web/api/v2/aweme/iteminfo/`（`status_code 11110`）、`douyin.com/aweme/v1/web/aweme/detail/`（需要签名且返回 `Blocked by ArgusSecurityPlugin`）。

## 架构

```
src/shared/douyin.ts        纯函数：链接识别、规范 URL、原画播放地址
src/main/douyin/api.ts      请求短链与分享页并解析 _ROUTER_DATA
src/main/tasks/manager.ts   TaskKind 'douyin' 的规范化、解析与直链下载编排
src/renderer/...            useTasks 识别、TaskDetail 复用视频号结果卡片
```

契约（`src/shared/douyin.ts`）：

```ts
DOUYIN_USER_AGENT: string
parseDouyinShare(input): { kind: 'video'; awemeId } | { kind: 'short'; shortUrl } | { kind: 'unsupported' } | null
isDouyinLink(input): boolean
douyinVideoUrl(awemeId): string      // https://www.douyin.com/video/<id>
douyinSharePageUrl(awemeId): string  // https://www.iesdouyin.com/share/video/<id>/
douyinPlayUrl(uri): string           // aweme/v1/play/?video_id=<uri>&ratio=default
```

契约（`src/main/douyin/api.ts`）：

```ts
parseDouyinSharePage(html, expectedAwemeId?): DouyinInspection  // 纯函数
inspectDouyin(shareUrl, networkMode?, signal): Promise<DouyinInspection>
```

任务行为：

- 提交后 `sourceUrl` 规范化为 `https://www.douyin.com/video/<id>` 或规范的短链；解析成功的 `TaskResult` 为 `{ kind: 'douyin', result: { title, author } }`，播放地址只保留在主进程。
- 输出文件名 `抖音_<awemeId>.mp4`，`verifyMp4: true`，不设 Referer。
- 下载阶段失败重试走 `DirectDownloadJob.retry()` 并调用 `refreshUrl` 重新解析分享页刷新播放地址。
- 解析阶段失败重试重新解析分享链接。

错误文案：

- `任务类型无效`、`仅支持抖音视频分享链接`、`无效的抖音分享链接`
- `该抖音链接不是视频，请粘贴抖音视频分享链接`
- `抖音短链接请求超时` / `抖音短链接网络请求失败` / `抖音短链接请求失败（HTTP <status>）` / `抖音短链接读取失败`
- `抖音分享页请求超时` / `抖音分享页网络请求失败` / `抖音分享页请求失败（HTTP <status>）` / `抖音分享页读取失败`
- `无法解析抖音分享页数据`、`抖音视频不存在或已被删除`、`暂不支持抖音图集作品`、`抖音分享页作品信息无效`、`抖音分享页作品信息不匹配`、`未找到可下载的抖音视频地址`
- 保存前校验文案统一为 `MP4 校验失败：…`

## 测试

- `tests/douyin.test.ts`：链接识别正反例、权限/端口校验、`_ROUTER_DATA` 解析各错误分支、直链与短链请求的 URL/headers/redirect/networkMode、非 2xx 与超时映射。
- `tests/task-manager.test.ts`：抖音视频链接与短链提交、规范化 sourceUrl、结果与直链下载请求、refreshUrl、失败后直链引擎重试、不支持的链接同步拒绝。
- `scripts/e2e-smoke.mjs`：本地 fixture 提供分享页与播放地址，验证请求不带 Cookie/Authorization 且禁用缓存、下载完成、ffprobe 校验、文件名与本地播放。
