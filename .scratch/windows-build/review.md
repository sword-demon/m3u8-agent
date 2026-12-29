# 审计报告：Windows x64 构建支持（v0.5.0）

- 对象：`git status` 中未提交的 Windows 构建改动（builder 配置、fetch 脚本、ffmpeg 路径、平台适配、文档）+ `release/` 下的实际产物
- 方式：只读审查 + 全部验证命令复跑（含打包后 `.app` 的 e2e）+ 产物静态校验
- **结论：没有阻塞问题。** 未发现 macOS 回归、产物不可用、版本/命名不一致，或 v0.4.0 被破坏。

> 审计期间 `release/` 正处于一次重建中（主控为 `resources/ffmpeg/README.md` 平台中立的改动重新打包，`electron-builder --win --x64` 于 02:42–02:45 运行）。本报告的产物数值均取自**重建完成后的最终文件**（02:43–02:45），与开发者早先报告的大小略有差异（README 变更 +147 B 进包），属预期。

---

## 一、结论速览

| 需求 | 结论 | 关键证据 |
|---|---|---|
| 补齐 Windows 三目标、一条命令构建 | 满足 | `electron-builder.yml` `win.target: nsis/portable/zip (x64)`；`package.json` `package:win` |
| 实际产出并校验 | 满足 | 三个 Windows 产物 + dmg 均在 `release/`，架构/版本/命名/内容逐项核对通过（详见 §三） |
| 不破坏 macOS 构建 | 满足 | 0.5.0 dmg 重建成功；`.app/Contents/Resources/ffmpeg/ffmpeg` 存在；ad-hoc 签名有效；打包 app 的 e2e exit 0（含 VideoToolbox 转码断言） |
| 不破坏 v0.4.0 已发布产物 | 满足 | tag 对象 `56d8e6a`→commit `3735ca8` 未动；GitHub Release 两个资产 size/sha256 与发布时一致 |
| 版本/文档一致 | 满足 | package.json 0.5.0 = Info.plist 0.5.0 = asar 0.5.0 = PE FileVersion 0.5.0 = README/CHANGELOG 0.5.0 |

---

## 二、改动审查（逐项）

### 1) `electron-builder.yml`
- `:22-31` 顶层 `extraResources` 收窄为 `mac.extraResources`（filter `**/*` 不变）——**mac 行为保持**，实测 `.app/Contents/Resources/ffmpeg/` 仍为 `ffmpeg(50,384,264 B)+LICENSE.md+README.md+licenses/`。
- `:40-47` `win.target` 三目标均 `arch: x64`，`win.icon: build/icon.ico`。
- `:48-53` `win.extraResources` 两段同 `to: ffmpeg`：mac 目录只带 `LICENSE.md`/`README.md`/`licenses/**`（**排除 50MB 的 darwin `ffmpeg`**），win 目录带 `ffmpeg.exe` + 许可证。实测 `win-unpacked/resources/ffmpeg` 无 darwin 二进制。
- `:54-63` NSIS：`oneClick:false`、`perMachine:false`、`allowToChangeInstallationDirectory:true`、桌面/开始菜单快捷方式、`shortcutName: M3U8 Agent` —— 与 README 描述一致。
- `:64-65` `nsis.artifactName` / `portable.artifactName` 各自带 `-setup` / `-portable`，`win.artifactName` 只对 zip 生效 → 三者互不覆盖，实测文件名正确。
- `scripts/after-pack.cjs:5-7` 首行 `electronPlatformName !== 'darwin'` 直接 return，Windows 构建不会调用 `codesign`。

### 2) `scripts/fetch-ffmpeg-win.cjs`（新增）
- `:28-31` URL 与 sha256 固定。**独立验证**：重新下载 npm tarball 得到 `39,119,151 B`、sha256 `f0230c54d3490763d9eadb4b4adcebd445f16b9d1fbae738197d007f54cd44ed`，与 pin 完全一致；解压后 `package/ffmpeg.exe` sha256 = `200a7232e1d5fc83ce1fb306fde2afb873fe12c490d0281c86cec1a9c0704459`，与磁盘 `resources/ffmpeg-win32-x64/ffmpeg.exe` 及打进包的 `resources/ffmpeg/ffmpeg.exe` 三者相同。
- `:38-44` 跳过逻辑实测：`node scripts/fetch-ffmpeg-win.cjs` → `已存在，跳过下载…（104.1 MB）`、exit 0。
- `:46-109` 下载 → 校验 → 解压 → 拷贝，全部在 `mkdtemp` 工作目录内完成，`finally` 删除；失败只写 `process.exitCode=1` 并给出可操作提示，**不会**在 `resources/` 留下半成品 tarball。
- `:151-153` `request.setTimeout(120_000)` 是**空闲超时**（socket inactivity），不是总时长上限，对 37MB 慢链路下载足够。

### 3) `src/main/download/ffmpeg.ts`
- `:19-21,28-48` 打包后 `resources/ffmpeg/ffmpeg.exe`；开发态 win32 先 `resources/ffmpeg-win32-x64/ffmpeg.exe` 再 `resources/ffmpeg/ffmpeg.exe`；其他平台路径与原来完全一致 → mac 无回归。
- `:143-154` 兼容转码编码器：darwin `h264_videotoolbox`、win32 `h264_mf`、其他平台抛 `FfmpegError`（比原来在非 mac 平台静默失败更清晰）。
- 二进制侧证据：`ffmpeg.exe` 含 `h264_mf`、`hevc_mf`、`av1_mf`、`mfenc` 字符串，不含 `h264_videotoolbox`；`--enable-gpl`/`--enable-libx264` 字符串均不存在。

### 4) `src/main/index.ts`
- `:46-53` `titleBarStyle`/`trafficLightPosition` 只在 `darwin` 展开，Windows 走原生标题栏。

### 5) 渲染层与 IPC
- `preload/index.ts:5` + `shared/api.ts:25` 暴露 `platform: string`（`process.platform`）。
- `AppHeader.vue:22-23,27-28` mac `pl-[88px]` / 其他 `pl-5`。
- `EmptyState.vue:61`、`SettingsModal.vue:114,164` 文案改为双平台。
- `window.api.platform` 与 preload 同一次构建产出，asar 内一致（不影响运行）。

### 6) 图标与文档
- `build/icon.ico`：6 个尺寸（256/128/64/48/32/16，32bpp），`file` 识别为 MS Windows icon resource。
- `resources/ffmpeg/README.md` 已平台中立（并已随包，见 §三.5）。
- README：版本 0.5.0、双平台、产物三件套、ffmpeg 获取方式、SmartScreen/未签名、**“在 macOS 上交叉构建、尚未在真实 Windows 上跑端到端、`h264_mf` 只做静态校验”** 均写明。
- CHANGELOG(中英) 新增 `0.5.0 - 2026-12-12`。

---

## 三、产物校验（`release/`，重建完成后）

### 1) 文件、大小、sha256、命名

| 产物 | 字节 | sha256 |
|---|---|---|
| `M3U8 Agent-0.5.0-arm64.dmg` | 161,274,456 | `8b9ad985…b3bc8bb` |
| `M3U8 Agent-0.5.0-x64-setup.exe` | 156,545,525 | `8d1127d7…0017ba7` |
| `M3U8 Agent-0.5.0-x64-portable.exe` | 138,721,949 | `9341d1e0…d81c4f2` |
| `M3U8 Agent-0.5.0-x64.zip` | 207,099,293 | `2b6ecbfb…e89539` |

命名与 per-target 规则一致且互不冲突（`-setup` / `-portable` / 无后缀 zip / mac 沿用 `${productName}-${version}-${arch}`）。`release/` 下无 `.7z` 中间文件残留。

### 2) 可执行文件类型与版本资源

```
M3U8 Agent-0.5.0-x64-setup.exe     : PE32 executable (GUI) Intel 80386 … Nullsoft Installer self-extracting archive
M3U8 Agent-0.5.0-x64-portable.exe  : PE32 executable (GUI) Intel 80386 … Nullsoft Installer self-extracting archive
win-unpacked/M3U8 Agent.exe        : PE32+ executable (GUI) x86-64
win-unpacked/resources/ffmpeg/ffmpeg.exe : PE32+ executable (console) x86-64
```
NSIS stub 为 32 位属 electron-builder 默认（不影响 x64 负载）。

PE 版本资源（UTF-16LE 扫描）：`win-unpacked/M3U8 Agent.exe` → `ProductName=M3U8 Agent`、`FileVersion=0.5.0`、`ProductVersion=0.5.0.0`；`setup` / `portable` 均含 `ProductName "M3U8 Agent"` 与 `FileVersion/ProductVersion 0.5.0`。

### 3) win-unpacked 资源
```
resources/ffmpeg/
  ffmpeg.exe    109,132,288
  LICENSE.md        734
  README.md         990   ← 仓库里平台中立的那份
  licenses/{GPL-3.0.txt, LGPL-3.0.txt}
```
无 darwin 的 50MB `ffmpeg`、无 `.dylib`/`.icns`/`.app` 混入。

### 4) zip 内容与 asar
- 顶层 `M3U8 Agent.exe`、`resources/app.asar`(93,804,138)、`resources/ffmpeg/{ffmpeg.exe,LICENSE.md,README.md,licenses/*}`、`LICENSE.electron.txt`、`LICENSES.chromium.html`；共 82 个条目。
- 从 zip 解出 `app.asar` 用 `@electron/asar@3.4.1` 读取：`name=m3u8-agent`、`version=0.5.0`、`main=./out/main/index.js`；`/out/main/index.js`、`/out/preload/index.js` 均在；renderer 资源为 `index-C1-bsZEi.js` / `index-DlBCxye4.css`（与本地 `electron-vite build` 产物一致）。
- asar 内**无任何** `.node`/`.dll`/`.exe`/`.dylib` → 跨架构打包不存在原生模块 ABI 风险（生产依赖全是 JS）。

### 5) mac 产物未回归
- `release/mac-arm64/M3U8 Agent.app`：`CFBundleShortVersionString 0.5.0`，`codesign` → `flags=0x2(adhoc)`、`Signature=adhoc`；`Contents/Resources/app.asar` 的 package.json = 0.5.0，renderer 资源与 win 包一致；`Contents/Resources/ffmpeg/ffmpeg` 50,384,264 B + LICENSE/licenses 齐全。
- `afterPack` 仍对 darwin 生效（Windows 构建日志/产物无签名步骤）。

---

## 四、复跑命令与结果

| 命令 | 结果 |
|---|---|
| `node_modules/.bin/tsc --noEmit -p tsconfig.node.json` | exit 0 |
| `node_modules/.bin/vue-tsc --noEmit -p tsconfig.web.json` | exit 0 |
| `node_modules/.bin/vitest run` | 9 文件 / 37 用例通过 |
| `node_modules/.bin/electron-vite build` | exit 0（main 82.45 kB / renderer 1,872.69 kB） |
| `node scripts/e2e-smoke.mjs`（开发态） | exit 0，`consoleErrors []` |
| `E2E_EXECUTABLE='release/mac-arm64/M3U8 Agent.app/Contents/MacOS/M3U8 Agent' node scripts/e2e-smoke.mjs` | **exit 0**，`consoleErrors []` |
| `node scripts/fetch-ffmpeg-win.cjs` | exit 0，命中跳过分支 |
| 等价构建链（主控正在执行，本人旁证） | `electron-vite build && electron-builder --mac --arm64 && electron-builder --win --x64` 全部成功产出上表文件 |

两次 e2e 均覆盖：HLS 解析/下载/remux/**VideoToolbox 兼容转码**（`codecs:["h264","aac"]`、`compatibleBytes 906858`）、fMP4、暂停/取消、推文下载与互斥、1080×720 布局、UA 断言。**打包 app 也通过**，说明 `.app` 里的 ffmpeg 路径解析在新的 `mac.extraResources` 下仍正确。

未跑 `pnpm test` / `pnpm package:win`：本机 pnpm 11 在跑任何 script 前会因 `ERR_PNPM_IGNORED_BUILDS`（`@swc/core`、`electron-winstaller` 未批准）退出，属既有环境问题（`package.json`/lockfile 本次未改依赖），等价底层命令已通过。未生成 `pnpm-workspace.yaml`。

---

## 五、非阻塞问题（按严重度）

### N1（中）Windows 下 ffmpeg 子进程未加 `windowsHide`，会闪控制台窗口
`src/main/download/ffmpeg.ts:168-170`（`remuxOrTranscode`）与 `:258-260`（`runCapture`）的 `spawn` 都没有 `windowsHide: true`。Node 默认 `windowsHide: false`，Windows 上会为 `ffmpeg.exe` 创建控制台窗口：应用启动时 `onMounted` 调 `getFfmpegStatus()`（`ffmpeg -version`）就会闪一次，每次导出/转码再闪。
建议：两处 `spawn(..., { windowsHide: true, ... })`。不影响功能，但每个 Windows 用户每次启动都会看到。

### N2（低）剪贴板失败提示是 mac 专属键位
`src/renderer/src/components/UrlComposer.vue:37`：`'请使用 ⌘V 手动粘贴'`。现在已有 `window.api.platform`，Windows 应显示 `Ctrl+V`。

### N3（低）README 仍写“在 Finder 中显示”
`README.md:17`。实际走 `shell.showItemInFolder`（Windows 打开资源管理器）。README 已双平台化，这一处漏改。

### N4（低）ADR-0004 未覆盖 Windows
`docs/adr/0004-bundle-ffmpeg-lgpl-path.md` 标题与正文仍是“macOS 首版…”，而 README 的 ffmpeg 解析顺序直接引用它；同时 ADR 里“若必须内置 libx264 等 GPL 组件需单独记录”的约定，对新增的 Windows 二进制同样适用，建议补一段 Windows 决策。

### N5（低）fetch 脚本只校验 tarball，不校验最终落盘文件
`scripts/fetch-ffmpeg-win.cjs:93-104` 用 `fs.promises.cp` 拷贝，`:38-44` 的跳过条件只有 `existsSync && size > 0`。若拷贝过程中被 Ctrl-C/断电打断，下次会**静默复用**截断的 `ffmpeg.exe` 并打进包（目前只能靠本报告这种手工比对发现）。
建议：跳过前校验 `ffmpeg.exe` 的 sha256（或固定 size），或先 `cp` 到 `.tmp` 再 `rename`。
另：104MB 下载过程无进度输出（静默数分钟），体验上可加一句 `[ffmpeg-win] 下载中…`。

### N6（低）直接跑 `electron-builder --win`（不经 `package:win`）会因缺目录失败
`win.extraResources` 第二段 `resources/ffmpeg-win32-x64` 无 `filter` 且该目录被 gitignore；干净克隆后若跳过 fetch 直接 `electron-builder --win --x64`，会以“file source doesn't exist”之类的方式失败。`package:win` 已串好 fetch，但 CI/手工调用需要注意；可加 `beforePack` 守卫给出明确报错。

### N7（低）LGPL 声明依赖上游包名，未在运行态确认
README/`resources/ffmpeg/README.md` 声明 LGPL-3.0-or-later，依据是包名 `@seydx/node-av-ffmpeg-lgpl-win32-x64` 与包内 `LICENSE.md`（原文：“the FFmpeg of the LGPL build of node-av”）。静态检查未发现 `--enable-gpl`/`--enable-libx264` 字符串，`licenses/` 同时带 GPL-3.0.txt（上游打包惯例）。
但“是否真的没有 GPL 组件、`h264_mf` 是否真的可用”只能在 Windows 上跑 `ffmpeg -encoders` / 一次转码来确认。建议把这两条加入发布核对清单（README 已声明 `h264_mf` 仅静态校验，属如实披露）。

### N8（低）Windows 平台细节的已知边界（README 已声明，此处记录）
- 未在真实 Windows 机器上跑 e2e；NSIS/portable 的行为（安装目录选择、快捷方式、SmartScreen）未实测。
- 产物未签名 → SmartScreen 拦截，需“更多信息 → 仍要运行”。
- NSIS/portable 的 stub 是 32 位 PE（electron-builder 默认），负载 x64。
- `h264_mf` 依赖 Media Foundation：Windows N/KN 版需要安装 Media Feature Pack，否则兼容转码会在 stderr 明确失败（`runFfmpeg` 会把最后 4 行错误回传 UI），可改用“快速封装”。

### N9（提示）发布时需重新生成哈希
开发者报告里的产物大小已过期（README 改动后重建：dmg +131 B、setup +177 B、portable +3,704 B、zip +147 B）。若 release notes 里写 sha256，必须以最终文件为准（本报告 §三.1 为当前值）。

### 提交清单（非缺陷，但影响新克隆可构建性）
`build/icon.ico` 与 `scripts/fetch-ffmpeg-win.cjs` 目前仍是 **untracked**，`win.icon` 与 `package:win` 都依赖它们；提交时必须一并 `git add`，否则干净克隆无法出 Windows 包。

---

## 六、仓库卫生

- `git status` 只含预期文件（13 个修改 + `build/icon.ico`、`scripts/fetch-ffmpeg-win.cjs`、`.scratch/`）；无 `pnpm-workspace.yaml`、无 `.part`、无调试日志。
- `.gitignore:10` `resources/ffmpeg-win32-x64` 生效（`git check-ignore` 命中），该目录下 0 个文件被跟踪；`release` 仍被忽略。规则足够精确，没有过宽的 `*.exe`/`*.zip`。
- `release/` 下 `latest.yml` / `latest-mac.yml` / `.blockmap` 是 electron-builder 自动生成的更新元数据；应用并无自动更新，若整目录上传 Release 会让 `latest.yml` 暗示并不存在的自动更新能力，建议只挑三个产物（+ dmg）上传。
- v0.4.0：`git rev-parse v0.4.0` → 注解标签对象 `56d8e6a`（指向 `3735ca8`），`git show v0.4.0:package.json` 版本 0.4.0；`gh release view v0.4.0` 两个资产 size/sha256 与发布时一致，未被本次改动影响。

---

## 七、审计侧新增文件

- `.scratch/windows-build/review.md`（本文件）

（未改动任何源码；`/tmp` 下用于校验 tarball 的临时文件已删除。）
