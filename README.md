# StreamQuay

[![License: MITNC-1.1](https://img.shields.io/badge/License-MITNC--1.1-blue)](./LICENSE)

StreamQuay 是面向 macOS 和 Windows 的桌面视频下载工具，支持 HLS 检查与预览、MP4 导出，以及 X/Twitter 公开推文视频、微信视频号分享视频和抖音分享视频下载。基于 Electron、Vue 3 和 TypeScript。

**官网**：<https://ai-note.wjstar.top/streamquay> —— 最新版本、安装包下载与使用说明。

**StreamQuay v0.8.0 downloads**: [StreamQuay macOS arm64 DMG](https://github.com/sword-demon/streamquay/releases/download/v0.8.0/StreamQuay-0.8.0-arm64.dmg) · [StreamQuay Windows x64 Installer](https://github.com/sword-demon/streamquay/releases/download/v0.8.0/StreamQuay-0.8.0-x64-setup.exe) · [StreamQuay Windows x64 Portable](https://github.com/sword-demon/streamquay/releases/download/v0.8.0/StreamQuay-0.8.0-x64-portable.exe) · [StreamQuay Windows x64 ZIP](https://github.com/sword-demon/streamquay/releases/download/v0.8.0/StreamQuay-0.8.0-x64.zip)。安装包内的客户端名称为 `StreamQuay`。

## 功能

- 输入 master 或 media playlist URL，解析 Variant、独立 Audio Rendition、Media Playlist、切片、时长和容器。
- 解析 `EXT-X-KEY` 的 Key URI、`AES-128`、`Content Key`（hex/base64）、显式 IV 与按 `EXT-X-MEDIA-SEQUENCE` 推导的 `Effective IV`。
- 支持多 Key 轮换、`EXT-X-BYTERANGE`、`EXT-X-MAP`、`EXT-X-DISCONTINUITY`、TS 与 fMP4。
- 使用 hls.js 远端预览。清单、密钥和切片请求都经主进程网络桥，支持 Referer、User-Agent、Cookie、Authorization。网络模式可选系统代理或直连。预览地址就是解析后的最终 URL。
- 展示可搜索、可展开、虚拟滚动的切片表，以及密钥卡片和手动 Key/IV 覆盖。密钥默认遮罩，复制由用户显式触发。
- 可切换 Variant，并把带独立 URL 的 Audio Rendition 与视频一起下载、合并进同一个 MP4。
- 应用自管并发下载：默认 8 路、可调 2–32，支持暂停/继续、取消、失败重试、逐切片状态和磁盘不足暂停。每个提交的链接都是独立任务，可同时下载多个 HLS 与推文任务。
- 任务列表 + 详情视图：解析完成后自动开始下载；可切换任务查看解析摘要、切片进度、预览与本地播放，按任务暂停/继续/取消/重试/移除。
- 粘贴 X/Twitter 推文链接（`x.com`、`twitter.com`、`/i/status`、`mobile.*` 等），解析单条公开推文中的 1..N 个视频或 GIF，并按分辨率选择 progressive MP4 变体。
- 推文视频单文件流式下载，支持 Range 断点续传、暂停/继续、取消、失败重试与磁盘不足暂停；完成后可在应用内播放或打开文件。
- 粘贴抖音视频链接（`www.douyin.com/video/…`、`www.iesdouyin.com/share/video/…`、`v.douyin.com/…` 短链或包含链接的分享文字），解析公开分享页获取作品标题、作者与原画质无水印播放地址，复用单文件流式下载。
- 抖音视频默认保存为 `抖音_<awemeId>.mp4`，支持暂停/继续、取消、失败重试与下载后应用内播放。
- 本地 ffmpeg 导出 MP4：默认快速封装（`-c copy`），另提供兼容转码（macOS 用 VideoToolbox，Windows 用 Media Foundation `h264_mf`，均为 H.264 + AAC）。
- 下载完成后可在应用内播放本地 MP4（`m3u8-media://`），或打开文件、在系统文件管理器中显示。
- 独立音轨只提供当前 Variant 的 `AUDIO` group 中带 URL 的选项。界面和下载使用同一套选择规则。

## 边界

HLS 部分只支持带 `EXT-X-ENDLIST` 的标准 HLS VOD，以及明文或 `METHOD=AES-128`（`KEYFORMAT=identity`）的切片；推文部分只处理公开、未登录可见的单条推文里的 `video` 与 `animated_gif` 媒体；抖音部分只处理公开、无需登录的单条视频分享链接。

明确不支持：

- 需要登录或受保护的账号、年龄限制与已删除的推文
- 推文图片/图文（只提示「该推文不包含视频」）
- 抖音图集作品、用户主页、直播与合集链接（只处理单条公开视频）
- X 账号时间线、搜索、批量抓取、定时任务与下载历史
- 直播和持续 EVENT 下载
- `SAMPLE-AES`、Widevine、FairPlay 等 DRM
- 字幕和多音轨批量导出（一次任务只合并当前选中的一条独立音轨）
- I-frame-only playlist、低延迟 HLS
- 后台下载（应用退出会取消所有进行中的任务）、跨重启续传、自动更新

仅用于你有权访问的内容。项目不提供 DRM 绕过能力。推文下载同样只处理用户主动粘贴的单条公开推文，不登录、不伪造 Cookie。

## X / Twitter 推文视频

默认由主进程请求 `https://cdn.syndication.twimg.com/tweet-result?id=<id>&lang=en&token=<token>`。该接口无需登录，也不需要 Cookie/Referer；`token` 只要求非空，因此用社区公式由推文 ID 推导。界面也提供可选的 **FxTwitter（第三方）** 解析方式，调用 `https://api.fxtwitter.com/2/status/<id>`。选择该方式会将从链接提取的推文 ID 发送给 FxTwitter，该服务可能记录请求。两种方式都复用设置中的系统代理/直连，且请求不携带 Cookie。

实现要点：

- 只遍历响应的 `mediaDetails`：顶层 `video` 字段只镜像第一条媒体，不能用于多视频推文。
- 只看 `video/mp4` 变体：从 URL 的 `/<宽>x<高>/` 解析分辨率，按高度、码率降序排列；实测 mp4 阶梯与 m3u8 一致（含 1080p），且 progressive MP4 已混流 h264+aac，所以默认不需要 HLS 模式。仅当某个媒体没有 MP4 变体时才提供「按 HLS 解析」，交给现有 HLS 会话。
- `animated_gif` 只有一条无音轨 MP4，按视频处理并在界面标注 GIF。
- 顶层没有视频但被引用推文有视频时，回退使用引用推文的媒体，并提示「视频位于引用推文中」。
- 错误按响应形态分类：404 → 推文不存在、400 → ID 格式错误、`200 {}` → 接口无数据、tombstone 有文案 → 已删除、tombstone 为空 → 受保护/敏感内容不可用、无视频媒体 → 不含视频；5xx/超时按网络错误处理。
- 下载先以 `Range: bytes=0-0` 探测总字节，然后写入 `<目标文件>.part`：暂停即断开连接并保留 `.part`，继续时带 `Range: bytes=<已写>-` 续传（服务端返回 200 时截断重写），进度按 `Content-Length`/`Content-Range` 计算，写盘完成后重命名并上报 100%。取消会删除 `.part`。
- 默认文件名 `<screen_name>_<tweetId>_<height>p.mp4`，多视频再追加 `_<序号>`，不使用时间戳；文件写入设置中的输出目录（未设置时为系统下载目录），重名时自动追加 ` (n)` 后缀且不覆盖已有文件。
- 推文视频通过 HTTP 流式写盘，可在未安装 ffmpeg 时下载。
- 推文下载与 HLS 导出均可作为独立任务并发运行，各自使用独立的解析会话与输出路径。

合规边界：`x.com` 与 `video.twimg.com` 的 `robots.txt` 对 `User-agent: *` 均为 `Disallow: /`，X 的服务条款也禁止未经许可的抓取。本功能因此限定为用户主动粘贴的单条公开推文，不做时间线、搜索或批量抓取；不提供 DRM 或访问控制绕过。请自行确认内容版权与二次使用授权。

## 微信视频号分享视频

粘贴 `https://weixin.qq.com/sph/…`、`https://channels.weixin.qq.com/finder-preview/pages/sph?id=…`，或包含这些链接的分享文字。在输入框下方选择「视频号解析方式」，再点击「解析链接」。

- **免元宝（第三方，默认）**。默认会将分享链接发送给 `v.mtotech.com`。请求不带 Cookie，第三方服务可能记录链接。
- **元宝**。需要登录腾讯元宝网页端时，在浏览器开发者工具的「网络」面板复制发往 `yuanbao.tencent.com` 的 `Cookie` 请求头，再粘贴到客户端「请求头 → 元宝 Cookie」，然后切换视频号解析方式。

解析成功后会自动下载到设置中的输出目录，默认文件名为 `视频号_<短码>.mp4`。完成后可以在应用内播放。

元宝 Cookie 只保存在当前进程内存中，只发送至腾讯元宝。视频号接口和媒体请求禁用会话 Cookie 与 HTTP 缓存。客户端优先下载 H.264，保存前用内置 ffmpeg 校验视频能解码。登录过期后可在「请求头」更新 Cookie，再对原任务点击「重试」。下载失败后的重试会重新解析签名地址，从头下载。图文和已失效的分享可能没有可下载视频。

安装实测：从 GitHub Release 下载 v0.7.0 macOS arm64 DMG，核对 SHA-256 并通过镜像校验后安装。客户端默认选中「免元宝（第三方）」，解析请求未携带 Cookie。MP4 完整下载，大小为 1,450,465 字节；客户端从 0.00 秒播放到 10.483 秒结束，解码 303 帧，未出现播放错误。播放测试在静音状态下完成。

元宝登录态解析流程参考 [sph-download](https://github.com/ythx-101/sph-download)。
免元宝解析流程参考 [weixin-sph-resolver](https://github.com/hanqiusy/weixin-sph-resolver)。

## 抖音分享视频

粘贴 `https://www.douyin.com/video/…`、`https://www.iesdouyin.com/share/video/…`、`https://v.douyin.com/…` 短链，或包含这些链接的分享文字，点击「解析链接」。

链接识别思路参考 [TikTokDownloader](https://github.com/JoeanAmier/TikTokDownloader)。本实现不调用需要 `a_bogus` 签名的 detail 接口，而是由主进程使用移动端 User-Agent 请求公开分享页（短链先跟随 302 跳转），从页面内嵌的 `window._ROUTER_DATA` 读取作品标题、作者昵称和视频 `play_addr.uri`，再拼接 `https://www.douyin.com/aweme/v1/play/?video_id=<uri>&ratio=default` 原画质无水印播放地址。请求不携带 Cookie 或 Authorization，禁用 HTTP 缓存，并复用设置中的系统代理或直连模式。

解析成功后自动下载到设置中的输出目录，默认文件名为 `抖音_<awemeId>.mp4`。保存前用内置 ffmpeg 校验视频能解码；下载失败重试会重新请求分享页刷新播放地址并从头下载。图集作品、用户主页等链接会给出明确提示。完成后可以在应用内播放。

安装实测：从 GitHub Release 下载 v0.8.0 macOS arm64 DMG，核对 SHA-256 并通过镜像校验后安装。用真实抖音分享文字提交任务，解析出标题与作者，完整下载 76,038,735 字节的 MP4（H.264 1280×720 + AAC，504.9 秒），应用内播放正常推进，控制台无错误。

合规边界：抖音的服务条款限制未经许可的抓取。本功能限定为用户主动粘贴的单条公开视频分享链接，不登录、不批量抓取、不绕过访问控制或 DRM。请自行确认内容版权与二次使用授权。

## 开发

要求 Node.js 与 pnpm。应用运行时使用仓库内 LGPL ffmpeg；端到端测试另需系统 `ffmpeg`/`ffprobe` 来生成 fixture 和校验输出。

```bash
pnpm install
pnpm dev
```

常用命令：

```bash
pnpm typecheck
pnpm test
pnpm test:e2e
pnpm build
pnpm start
pnpm package:mac
pnpm package:win
```

`pnpm test` 覆盖清单解析、文件名、HTTP 错误、磁盘空间错误、多会话存储、任务状态归约、TaskManager 编排，以及推文链接解析、syndication 响应映射、变体排序与 token/文件名的稳定性，和抖音链接识别、分享页 `_ROUTER_DATA` 解析与错误分类。`pnpm test:e2e` 会先构建，再生成一段本地 AES-128 HLS fixture 与一个带音轨的 MP4，启动 Electron，覆盖任务窗口的解析、请求头、密钥展示、预览、自动下载、remux、fMP4、手动密钥覆盖后重试、暂停/继续、取消、本地播放、主题和窗口布局；并额外覆盖推文解析、变体选择、推文 MP4 下载与 ffprobe 校验、Range 续传、取消、错误映射、HLS 与推文并发任务以及移除已结束任务。

视频号回归覆盖手动登录态、签名请求禁用缓存、拒绝没有视频轨的 MP4、暂停期间中断地址刷新，以及取消后才释放目标路径。抖音回归覆盖分享页与播放地址请求不携带 Cookie/Authorization、禁用缓存、原画直链下载与 ffprobe 校验、失败后刷新播放地址。

可用打包产物复跑同一套测试：

```bash
E2E_EXECUTABLE='release/mac-arm64/StreamQuay.app/Contents/MacOS/StreamQuay' \
  node scripts/e2e-smoke.mjs
```

`scripts/live-check.mjs` 和 `scripts/live-subset-check.mjs` 用来对真实 Playlist URL 做人工验证，不是默认测试。两者都需要 `LIVE_URL`、`LIVE_OUTPUT`，以及可选的 `LIVE_UA`、`LIVE_REFERER`、`LIVE_CONCURRENCY`、`LIVE_NETWORK_MODE`（`system` 或 `direct`）。子集脚本还会读取 `LIVE_SEGMENTS`。

## 架构

- `src/main/hls/`：manifest 解析、HTTP 访问、会话与密钥管理。
- `src/main/download/`：HLS 导出和单文件 Range 下载。
- `src/main/twitter/`：推文 syndication 接口解析。
- `src/main/channels/`：通过元宝或用户选用的第三方服务解析视频号分享链接。
- `src/main/douyin/`：解析抖音公开分享页，返回原画质无水印播放地址。
- `src/main/tasks/`：多任务编排（TaskManager）与任务规划（默认下载源、输出路径预约、引擎快照映射）。
- `src/preload/`：受限 IPC 桥，不向 renderer 暴露 Node。
- `src/renderer/`：Vue 3 + hls.js 客户端与 shadcn-vue 风格组件。
- `src/shared/`：主进程与 renderer 共用的类型和纯函数。

设置只保存主题、网络模式、默认并发、输出目录、列表密度和窗口尺寸。密钥、Cookie 和 Authorization 只保留在当前进程内存中，不写入设置、历史或日志。

## ffmpeg

macOS arm64 二进制位于 `resources/ffmpeg/ffmpeg`，来源为 `@seydx/node-av-ffmpeg-lgpl-darwin-arm64@7.1.0`，许可证为 LGPL-3.0-or-later。许可证文件随资源一起打包。

Windows x64 二进制不入库（`ffmpeg.exe` 约 104MB，超过 GitHub 单文件上限），由 `scripts/fetch-ffmpeg-win.cjs` 在构建时下载 `@seydx/node-av-ffmpeg-lgpl-win32-x64@7.1.0` 并校验 sha256 后解压到 `resources/ffmpeg-win32-x64/`。该 LGPL 构建包含 Media Foundation 的 `h264_mf` 编码器，兼容转码在 Windows 上使用它。许可证（`LICENSE.md`、`licenses/`）随安装包一起分发。

开发态：macOS 使用 `resources/ffmpeg/ffmpeg`；Windows 优先使用 `resources/ffmpeg-win32-x64/ffmpeg.exe`，再回退 `resources/ffmpeg/ffmpeg.exe`。打包后两平台都从 `resources/ffmpeg/` 读取对应二进制；都缺失时回退到 `PATH` 中的 `ffmpeg`。

## 分发

```bash
pnpm package:mac   # macOS arm64
pnpm package:win   # Windows x64
```

macOS 产物为 `release/StreamQuay-<版本>-arm64.dmg`。`.app` 在 `afterPack` 阶段执行 ad-hoc bundle 签名，未做 Developer ID 公证。通过网络分发 dmg 后，首次打开可能需要右键选择“打开”。这是 v1 的明确边界，不包含自动更新。

Windows 产物（`electron-builder --win --x64`）为：

- `release/StreamQuay-<版本>-x64-setup.exe`：NSIS 安装包，非 one-click，可选择安装目录，创建桌面与开始菜单快捷方式（`StreamQuay`），按当前用户安装。
- `release/StreamQuay-<版本>-x64-portable.exe`：免安装单文件。
- `release/StreamQuay-<版本>-x64.zip`：解压即用目录。

`pnpm package:win` 首次运行会联网下载 Windows ffmpeg（约 37MB 压缩包，解压后约 104MB），产物在 `resources/ffmpeg-win32-x64/`，该目录不随仓库提交。Windows 产物未做代码签名，首次运行可能出现 SmartScreen 提示，需要选择“更多信息 → 仍要运行”。

Windows 包是在 macOS 上通过 electron-builder 的 NSIS bundle 交叉构建的（不需要 Wine），尚未在真实 Windows 机器上跑端到端测试；`h264_mf` 兼容转码也只做了静态产物校验。

### 从旧版升级到 StreamQuay

StreamQuay 继续使用原应用 ID `com.m3u8agent.app`，并读取原用户数据目录中的 `settings.json`。主题、网络模式、并发数、下载目录和窗口尺寸会沿用旧版设置。

- **macOS**：退出旧应用，把 `StreamQuay.app` 拖到「应用程序」。两个应用文件名不同，确认新版正常后可移走旧版应用。用户数据保留在 `~/Library/Application Support/M3U8 Agent`。
- **Windows**：运行新的 NSIS 安装包可沿用旧版安装记录。设置保留在 `%APPDATA%\M3U8 Agent`。

## 许可与免责

本项目以 [MIT + No Capture License (MITNC-1.1)](./LICENSE) 发布，基于 MIT 授权并附加「No Capture」排除条款：禁止在非对称限制科研或邀请制封闭访问的通用 AI 模型的训练中抓取、摄取或使用本项目的代码、文档与数据（详见 [LICENSE](./LICENSE) 第 2 节）。个人、初创公司、企业与研究者只要不属于排除方，商业使用、复刻与转售完全自由。SPDX 标识符：`LicenseRef-MITNC-1.1`；协议原文与设计动机见 [the-shop/mitnc](https://github.com/the-shop/mitnc)。

本项目用于学习和研究 HLS 及受支持的媒体下载流程，只可用于你有权访问的内容。安全报告方式与完整免责声明见 [SECURITY.md](./SECURITY.md)。

## 文档

- [GLOSSARY.md](./GLOSSARY.md)
- [SECURITY.md](./SECURITY.md)
- [docs/adr](./docs/adr)
- [docs/skill-install.md](./docs/skill-install.md)：`m3u8-download` agent skill（按 m3u8 链接解析并下载视频）与各 Agent 安装方式
