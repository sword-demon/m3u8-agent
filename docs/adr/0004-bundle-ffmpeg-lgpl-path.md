# macOS 首版打包固定 ffmpeg，并使用 LGPL 兼容转码路径

为了不让用户额外安装 ffmpeg，同时避免默认分发 GPL 构建的 libx264，首版随 macOS arm64 应用打包固定版本的 ffmpeg；默认 `remux` 不重新编码，可选 H.264 重编码走 VideoToolbox，AAC 使用 FFmpeg 原生编码器。

当前打包二进制来自 `@seydx/node-av-ffmpeg-lgpl-darwin-arm64@7.1.0`，许可证为 LGPL-3.0-or-later；许可证文件与二进制一起放在 `resources/ffmpeg`。

## Consequences

安装包体积会增加，发布流程需要校验 ffmpeg 版本、架构和许可证。若后续必须内置 libx264 或其他 GPL 组件，需要单独记录分发与合规决策。

## Update: Windows x64（0.5.0）

Windows x64 构建沿用同一决策：随包提供 LGPL ffmpeg，不使用 GPL 构建。二进制来自
`@seydx/node-av-ffmpeg-lgpl-win32-x64@7.1.0`，由 `scripts/fetch-ffmpeg-win.cjs`
在构建时下载并校验 sha256 后放到 `resources/ffmpeg-win32-x64/`（104MB，不入库）；
打包时以 `resources/ffmpeg/ffmpeg.exe` 的形式进入安装包。兼容转码在 Windows 上使用
Media Foundation 的 `h264_mf` 编码器，不再使用 VideoToolbox。

新增的代价是 Windows 构建必须在联网环境执行一次 fetch，且 `h264_mf` 依赖系统的
Media Foundation（N/KN 版 Windows 需要 Media Feature Pack）。
