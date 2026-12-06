---
name: m3u8-download
description: 从 m3u8/HLS 链接解析清单并下载导出 MP4（download an m3u8/HLS video with m3u8-agent）。当用户要求解析或下载 m3u8 视频、检查 HLS 清单、或端到端验证应用的解析/下载链路时使用。
---

# m3u8-download

用 m3u8-agent 把 m3u8 链接解析成清单并导出 MP4。驱动方式是 Playwright 启动打包后的 Electron 应用，脚本为 `scripts/live-check.mjs`，不需要人工操作界面（运行时会短暂弹出应用窗口，属正常）。

以下路径都相对项目根目录 `/Volumes/MOVESPEED/study/m3u8-agent`。

## 前置条件

- macOS arm64（`release/mac-arm64` 是本机打包产物）
- `node_modules` 已安装，`ffmpeg` / `ffprobe` 在 PATH
- 打包产物存在，先检查：

```bash
test -x 'release/mac-arm64/M3U8 Agent.app/Contents/MacOS/M3U8 Agent' && echo app-ok
```

输出 `app-ok` 才继续；缺产物时向 owner 确认，不要自行猜测构建命令。

## 下载（主路径）

```bash
cd /Volumes/MOVESPEED/study/m3u8-agent
LIVE_URL='https://example.com/index.m3u8' \
LIVE_OUTPUT='/tmp/m3u8-download/out.mp4' \
node scripts/live-check.mjs
```

- `LIVE_URL`：m3u8 清单地址。
- `LIVE_OUTPUT`：导出 MP4 的路径，目录会自动创建。
- 下载过程每 10 秒打印一行进度 JSON，结束时最后一段形如：

```json
{ "completed": true, "outputPath": "...", "outputBytes": 127753, "duration": 5.03873, "streams": [], "consoleErrors": [] }
```

退出码 0 且 `completed: true` 即成功；`failed` / `cancelled` / 超时（90 分钟）会抛错。

可选环境变量（括号内为默认值）：

| 变量 | 用途 |
|---|---|
| `LIVE_UA`（Chrome 131 UA） | 自定义 User-Agent |
| `LIVE_REFERER`（空） | 防盗链 Referer |
| `LIVE_CONCURRENCY`（`4`） | 并发下载数 |
| `LIVE_NETWORK_MODE`（`system`） | 网络模式，`system` / `direct`；本地 fixture 用 `direct` |

## 本地自测（没有真实链接时）

`fixture.mjs` 生成一份 AES-128 加密的本地 HLS（视频 + 独立音轨），在随机端口提供服务：

```bash
cd /Volumes/MOVESPEED/study/m3u8-agent
node .agents/skills/m3u8-download/fixture.mjs
```

打印出 `url`（形如 `http://127.0.0.1:57136/master.m3u8`），另开终端用该 URL 跑下载：

```bash
cd /Volumes/MOVESPEED/study/m3u8-agent
LIVE_URL='http://127.0.0.1:57136/master.m3u8' \
LIVE_OUTPUT='/tmp/m3u8-fixture-out/out.mp4' \
LIVE_NETWORK_MODE=direct \
node scripts/live-check.mjs
```

预期：`segmentCount` 为 3（视频切片），总切片 6（含音频）；最终 MP4 含 `h264` 视频与 `aac` 音频，时长约 5 秒。Ctrl-C 结束 fixture。

## 限制

- 本 skill 验证过的范围：VOD 清单、明文与 AES-128 加密。
- 直播清单、SAMPLE-AES / Widevine / FairPlay 等 DRM 未验证；下载不动时把链接与错误原样报给 owner。

## 已知现象

- 解析阶段的 `duration` 可能输出 `null`（脚本按界面文本正则取时长），以最终 JSON 里 ffprobe 的 `duration` 为准。
- 运行时会短暂弹出应用窗口并自动操作，这是 Playwright 驱动的正常行为。
