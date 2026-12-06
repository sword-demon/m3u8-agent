# M3U8 Agent

本地 HLS 检查、预览与 MP4 导出客户端。基于 Electron、Vue 3、TypeScript、Tailwind CSS 和 shadcn-vue 风格组件实现。当前版本 `0.3.0`，打包目标为 macOS arm64。

## 功能

- 输入 master 或 media playlist URL，解析 Variant、独立 Audio Rendition、Media Playlist、切片、时长和容器。
- 解析 `EXT-X-KEY` 的 Key URI、`AES-128`、`Content Key`（hex/base64）、显式 IV 与按 `EXT-X-MEDIA-SEQUENCE` 推导的 `Effective IV`。
- 支持多 Key 轮换、`EXT-X-BYTERANGE`、`EXT-X-MAP`、`EXT-X-DISCONTINUITY`、TS 与 fMP4。
- 使用 hls.js 远端预览。清单、密钥和切片请求都经主进程网络桥，支持 Referer、User-Agent、Cookie、Authorization。网络模式可选系统代理或直连。预览地址就是解析后的最终 URL。
- 展示可搜索、可展开、虚拟滚动的切片表，以及密钥卡片和手动 Key/IV 覆盖。密钥默认遮罩，复制由用户显式触发。
- 可切换 Variant，并把带独立 URL 的 Audio Rendition 与视频一起下载、合并进同一个 MP4。
- 应用自管并发下载：默认 8 路、可调 1–32，支持暂停/继续、取消、失败重试、逐切片状态和磁盘不足暂停。同一时间只有一个前台任务。
- 本地 ffmpeg 导出 MP4：默认快速封装（`-c copy`），另提供 VideoToolbox H.264 + AAC 兼容转码。
- 下载完成后可在应用内播放本地 MP4（`m3u8-media://`），或打开文件、在 Finder 中显示。
- 独立音轨只提供当前 Variant 的 `AUDIO` group 中带 URL 的选项。界面和下载使用同一套选择规则。

## 边界

只支持带 `EXT-X-ENDLIST` 的标准 HLS VOD，以及明文或 `METHOD=AES-128`（`KEYFORMAT=identity`）的切片。

明确不支持：

- 直播和持续 EVENT 下载
- `SAMPLE-AES`、Widevine、FairPlay 等 DRM
- 字幕和多音轨批量导出（一次任务只合并当前选中的一条独立音轨）
- I-frame-only playlist、低延迟 HLS
- 多任务队列、后台下载、跨重启续传、自动更新

仅用于你有权访问的内容。项目不提供 DRM 绕过能力。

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
```

`pnpm test` 覆盖清单解析、文件名、HTTP 错误和磁盘空间错误。`pnpm test:e2e` 会先构建，再生成一段本地 AES-128 HLS fixture，启动 Electron，覆盖解析、请求头、密钥展示、预览、UI 下载、remux、VideoToolbox 转码、fMP4、手动密钥覆盖、暂停/继续、取消、本地播放、主题和窗口布局。

可用打包产物复跑同一套测试：

```bash
E2E_EXECUTABLE='release/mac-arm64/M3U8 Agent.app/Contents/MacOS/M3U8 Agent' \
  node scripts/e2e-smoke.mjs
```

`scripts/live-check.mjs` 和 `scripts/live-subset-check.mjs` 用来对真实 Playlist URL 做人工验证，不是默认测试。两者都需要 `LIVE_URL`、`LIVE_OUTPUT`，以及可选的 `LIVE_UA`、`LIVE_REFERER`、`LIVE_CONCURRENCY`、`LIVE_NETWORK_MODE`（`system` 或 `direct`）。子集脚本还会读取 `LIVE_SEGMENTS`。

## 架构

- `src/main/hls/`：manifest 解析、HTTP 访问、会话与密钥管理。
- `src/main/download/`：并发任务、AES-128 解密、临时切片合并、独立音轨合并、ffmpeg 封装/转码。
- `src/preload/`：受限 IPC 桥，不向 renderer 暴露 Node。
- `src/renderer/`：Vue 3 + hls.js 客户端与 shadcn-vue 风格组件。
- `src/shared/`：主进程与 renderer 共用的类型和纯函数。

设置只保存主题、网络模式、默认并发、输出目录、列表密度和窗口尺寸。密钥、Cookie 和 Authorization 只保留在当前进程内存中，不写入设置、历史或日志。

## ffmpeg

macOS arm64 二进制位于 `resources/ffmpeg/ffmpeg`，来源为 `@seydx/node-av-ffmpeg-lgpl-darwin-arm64@7.1.0`，许可证为 LGPL-3.0-or-later。许可证文件随资源一起打包。

开发态优先使用仓库内二进制；打包后使用 `Contents/Resources/ffmpeg/ffmpeg`；两者都缺失时回退到 `PATH` 中的 `ffmpeg`。

## macOS 分发

```bash
pnpm package:mac
```

产物为 `release/M3U8 Agent-0.3.0-arm64.dmg`。`.app` 在 `afterPack` 阶段执行 ad-hoc bundle 签名，未做 Developer ID 公证。通过网络分发 dmg 后，首次打开可能需要右键选择“打开”。这是 v1 的明确边界，不包含自动更新。

## 许可与免责

本项目以 [MIT 许可证](./LICENSE)发布，仅用于学习与研究 HLS 技术；只可用于你有权访问的内容，禁止用于任何非法活动。安全报告方式与完整免责声明见 [SECURITY.md](./SECURITY.md)。

## 文档

- [GLOSSARY.md](./GLOSSARY.md)
- [SECURITY.md](./SECURITY.md)
- [docs/adr](./docs/adr)
- [docs/skill-install.md](./docs/skill-install.md)：`m3u8-download` agent skill（按 m3u8 链接解析并下载视频）与各 Agent 安装方式
