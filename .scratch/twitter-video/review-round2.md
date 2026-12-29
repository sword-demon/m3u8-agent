# 复核报告（第二轮）：推文视频下载修复

- 对象：上一轮 `review.md` 的 B1 + N1..N13 修复
- 方式：只读审查 diff + 全部验证命令复跑 + 两个独立探针（`.scratch/twitter-video/probe-round2.mjs`、`probe-round2b.mjs`，未改动 `src/`）
- **结论：没有阻塞问题。** B1 已修并独立复现验证；N1/N2/N4/N5/N6/N7/N8/N9/N10/N12/N13 已修；N3 主路径已修但保留一个低危残余；N11 按声明未改。

---

## 一、验证命令（本人执行）

| 命令 | 结果 |
|---|---|
| `node_modules/.bin/tsc --noEmit -p tsconfig.node.json` | exit 0 |
| `node_modules/.bin/vue-tsc --noEmit -p tsconfig.web.json` | exit 0 |
| `node_modules/.bin/vitest run` | 9 文件 / 37 用例通过（twitter 13 例） |
| `node_modules/.bin/electron-vite build` | exit 0（main 82.45 kB / renderer 1,872.77 kB） |
| `node scripts/e2e-smoke.mjs` | exit 0，见下方关键输出 |

e2e 关键输出（与开发者报告一致）：

```json
{ "ok": true,
  "tweetBytes": 84281, "tweetSourceBytes": 84281,
  "tweet2Bytes": 310855, "tweet2SourceBytes": 310855, "tweet2Duration": 3,
  "tweetPauseBytes": 84281, "tweet200Bytes": 84281,
  "tweetSmallLayout": { "innerWidth": 1080, "scrollWidth": 1080,
    "rootScrollLeft": 0, "rootScrollWidth": 1080, "rootClientWidth": 1080 },
  "tweetUserAgentPresent": true, "tweetRangeStarts": [32768],
  "duration": 5.03873, "fmp4Duration": 4.040272, "consoleErrors": [] }
```

未跑 `pnpm test`（上轮已确认 pnpm 11 的 `ERR_PNPM_IGNORED_BUILDS` 属本机环境问题，与本改动无关）；本轮未生成 `pnpm-workspace.yaml`，仓库无残留。

---

## 二、逐项复核

### B1（阻塞）下载完成后无法再次下载 / 状态说谎 —— **已修**

证据：
- `src/renderer/src/App.vue:220-232`：`selectTweetMedia` / `selectTweetVariant` 在 `twitterDownload.value.canCancel` 时直接 return（handler 层拦截），否则更新选择并调用 `resetTwitterDownloadState()`；
- `src/renderer/src/App.vue:242-245`：重置为 `idleTwitterDownloadSnapshot()` 并清 `twitterLocalUrl`；
- `TwitterDownloadBar.vue:61-65`：`isTerminal` / `startLabel`（终态显示「重新下载」）/ `canStart` 只依赖 `!hasActiveJob`；`:209-217` 按钮改为 `v-if="!hasActiveJob"`，完成态不再移除入口；
- `TwitterResultPanel.vue:27,173-180,243-244,272`：媒体按钮、变体 `<select>`、「按 HLS 解析」都接了 `:disabled`（UI 层拦截）。

独立探针（双媒体，源文件 hash 校验）：

```
A_completed         = { text 已完成, play 1, start 0, reDownload 1, sizeOk true, hashOk true }
A_afterSwitchMedia2 = { hasIdleLabel true, play 0, start 1, showsOldPath false,
                        fileName "audituser_..._1280p_2.mp4" }
A_secondDownload    = { sizeOk true, hashOk true, play 1 }     // 与 media#2 源文件 sha256 一致
B_active            = { media1Disabled true, selectDisabled true, startButtons 0, pauseVisible 1 }
B_afterForcedClick  = 强制点击 media#1 后仍停留在 media#2（按钮 disabled 生效）
```
截图 `/tmp/m3u8-audit2-after-switch.png` 与 `/tmp/m3u8-agent-twitter-1080.png` 均显示：切到 `#2` 后状态回到「待开始」、无「可播放」、无旧路径、文件名跟随新媒体。

### N1 retry 双向互斥 —— **已修**
`src/main/ipc.ts:146-151`（`download:retry` 检查 `twitterDownloadManager.hasActiveJob()`）、`src/main/ipc.ts:174-179`（`twitter:download-retry` 检查 `downloadManager.hasActiveJob()`）。e2e 双向断言（`hlsRetryBlocked` / `twitterRetryBlocked`）。
其余入口复核：`download:resume` / `twitter:download-resume` 仅在自身任务 `paused` 时生效，而 `paused` 属 active，对侧无法启动 → 无绕过路径。

### N2 悬挂与超时 —— **已修**
- `src/main/twitter/download.ts:27,303-309`：30s 读空闲计时器，每收到字节 `resetIdle()`；`:403-412` 把 idle abort 转成「下载停滞：30 秒内没有收到新数据」，且**只在 `!signal.aborted` 时**转换（不会被误判为暂停）；
- `:415-449`：probe 20s `AbortSignal.timeout` + 明确中文错误；
- `:117-132` + `:85-87`：`pause()` 与 `canPause` 覆盖 `preparing`。

探针结果：
```
C_preparingPause  = { status "paused", settledMs 46, canResume true, canPause false }
C_afterCancel     = { status "cancelled", leftoverPart false }
D_probeTimeout    = { ms 20091, error "探测视频信息超时（20 秒）", canRetry true }
F_idleTimeout     = { elapsedMs 36004, requestsBefore 2, requestsAfter 3,
                      retried true, status "downloading", message "下载中" }
```
即：准备阶段可暂停并在 46ms 内落到 `paused`；探测 20s 超时进 `failed`（可重试）；停滞 30s 后确实发起第二次请求（重试），状态仍是「下载中」而非「已暂停」。

### N3 状态与任务脱钩 —— **主路径已修，保留低危残余（见 N14）**
`App.vue:220-232` 活动期禁止切换 + 终态切换即重置，主路径不再错配。但「活动期重新解析同一推文」仍会让下载条标签回到默认媒体/变体（详见新发现 N14）。

### N4 `.part` 归属 —— **已修**
`src/main/twitter/download.ts:111-112`：新任务 `start()` 先 `removePartFile()`，`pause/resume/retry` 复用同一 job 的 `.part`。
探针（预置 5000 字节垃圾 `.part` 后开始下载）：
```
E_stalePart = { size 84813, expected 84813, hashOk true }   // 内容与源文件 sha256 完全一致
```
`offset === totalBytes` 的提前 finalize 现在只可能出现在同一 job 的 resume 路径（新任务必先删 `.part`），不再有「旧内容被改名成新文件」的入口。

### N5 体积估算 —— **已修**
`TwitterResultPanel.vue` 中 `estimatedSize()` 与 `formatBytes` 引用已删除（grep 无残留），不再出现「约 244 KB / 实际 82.3 KB」这类差一个数量级的提示。

### N6 跨类型解析守卫 —— **已修，无误伤**
`App.vue:162-178`：目标是推文且 HLS `canCancel` → 拒绝；目标是 HLS 且推文 `canCancel` → 拒绝；同类重新解析不受影响。
探针：推文下载进行中解析 m3u8 →
```
N6 = { tweetPanelStillVisible true, hlsPanelVisible false,
       toastShown true, jobStatus "downloading" }
```
反向（推文活跃时解析推文）在 N3 探针里成功执行，未被守卫误伤。

### N7 finalize 取消守卫 —— **已修（含微秒级残余）**
`src/main/twitter/download.ts:252-266`：`rename` 前复查 `stopRequested`/`cancelled`（不再把 `.part` 改名）；`rename` 后再判一次，命中则 `unlink(outputPath)`。
残余：若目标路径上原本有用户文件（保存对话框已确认覆盖），而 `cancel` 恰好落在 `rename` 与 `isCancelled()` 之间，用户既失去旧文件也失去新文件。窗口为微秒级，且旧文件在 `rename` 时已被覆盖（与正常完成同源风险），非新增数据丢失类型。**非阻塞。**

### N8 `variantUrl` 协议校验 —— **已修**
`src/main/ipc.ts:157-160`：`/^https?:\/\//i` 校验，失败抛「视频地址必须是 http/https」。

### N9 测试 base URL —— **已修**
`src/main/twitter/api.ts:17-24`：仅 `process.env.M3U8_AGENT_E2E === '1'` 时才读取 `M3U8_AGENT_TWITTER_API_BASE`，正式运行固定官方 CDN。

### N10 测试缺口 —— **大部分已修**
- 两个媒体指向**不同源文件**（`tweet2SourceBytes 310855` vs `tweetSourceBytes 84281`），且第二次下载做 `size == source` 校验 → 媒体级内容混用可被发现；
- 续传/200 分支/第二媒体都改为**字节数等于源文件**；
- 200 分支额外断言 `tweetRangeStarts` 未增长（fixture 确实没回 206）；
- 1080×720 布局断言已移到推文面板出现**之后**（第二节媒体下载完成后），本人复跑同样无溢出；
- retry 互斥双向覆盖；取消后无 `.part`/成品残留。

残留（非阻塞，均为测试强度而非功能缺陷）：
1. 200 分支未断言「暂停确实留下了部分 `.part`」。若暂停时文件已下完，`resume` 会走 `offset === totalBytes` 提前 finalize，测试仍通过 —— 该分支存在理论上的假绿；建议补 `tweet200Paused.bytesDownloaded < totalBytes` 与 `.part` 存在性断言。
2. 同一媒体内的两个变体仍指向同一源文件（`/vid/a/640x360` 与 `/vid/a/1280x720` 都返回 `tweet.mp4`），**变体级**内容混用仍无法被发现。
3. `src/main/twitter/download.ts` 依旧没有单测（Range/`.part`/超时全靠 e2e）。

### N11 toast 遮挡 —— **未修（已声明）**
`ToastStack.vue:10` 仍为 `fixed bottom-5 right-5 z-[80]`，3.6s 后消失。1080×720 截图里完成态右侧按钮（重新下载/在应用内播放/打开文件）会被「推文视频下载完成」toast 盖住数秒。属既有布局问题（HLS 同样），非本次引入。

### N12 README 两处偏差 —— **已修**
- 文件名：改为「实际写盘路径以保存对话框的选择为准（重名时对话框会先确认）」，不再声称复用 `availableFilePath`；
- 新增「推文视频下载只做 HTTP 流式写盘，不调用 ffmpeg；应用头部的 ffmpeg 状态只影响 HLS 导出」。

### N13 仓库卫生 —— **已清理**
`.scratch/twitter-video/` 仅剩 `spec.md`、`research.md`、`review.md`（+ 本轮两个探针）；samples / probe.py / analyze.py / token*.mjs 已删除；`git status` 只含预期文件；无 `pnpm-workspace.yaml`、无 `.part` 残留、`src/` 内无 `console.log`。

---

## 三、新发现

### N14（低，非阻塞）活动期重新解析同一推文，会让下载条标注错误的媒体/变体
- 位置：`App.vue:177-201`（`inspectTweetLink` 无条件 `selectDefaultTweetMedia`）+ `:192-194`（活动期保留快照）。
- 现象：推文媒体 #2 的 720×1280 变体正在下载时，重新粘贴同一链接解析 →
```
jobStatus          = "downloading"（任务仍在跑 media#2）
jobOutput          = .../active.mp4
barBefore          = "720 × 1280 · 800 kbps"
barAfterReinspect  = "1280 × 720 · 900 kbps · 213 KB"（media#1 默认变体）
selectDisabled     = true        // 面板被禁用，用户无法纠正
selectedOptionLabel= "1280 × 720 · 900 kbps"
```
- 影响：只影响标注（文件与 `outputPath` 始终正确，hash 校验通过），但进度条/分辨率归属了另一条媒体，完成后的「已完成/可播放」也会挂错变体标签。
- 建议：`inspectTweetLink` 在 `twitterDownload.canCancel` 时不要改动 `selectedMediaId`/`selectedVariantUrl`；或把 `variantUrl`/`mediaId` 放进 `TwitterDownloadSnapshot`，让下载条以快照为准。

### 附：`preparing` 极窄窗口的一个无害细节
`App.vue` 之外，`download.ts:105-115` 的 `start()` 在 `removePartFile()` 处有 `await`，此时若收到 `pause()`，状态会先变 `paused`，随后 `runAttempt` 仍会做一次 probe 再落回 `paused`（`canPause` 现在覆盖 `preparing`，取消可用）。仅多一次 HEAD 级探测，无状态错乱，不做处理亦可。

---

## 四、审计侧新增文件

- `.scratch/twitter-video/review-round2.md`（本文件，未改动上一轮 `review.md`）
- `.scratch/twitter-video/probe-round2.mjs` — B1 重下、活动期禁用、preparing 暂停、probe 超时、`.part` 复用、读空闲重试
- `.scratch/twitter-video/probe-round2b.mjs` — N6 跨类型守卫、N14 活动期重新解析标签错配

---

## 五、复核后修复（Leader 记录，2026-12-12）

- **N14 已修复**：`App.vue` 的 `inspect()` 改为「任一流水线存在活动任务时拒绝重新解析」（原实现只拦跨类型），从根上消除活动期重新解析导致的媒体/变体标签错配；N6 的跨类型场景仍由同一守卫覆盖。
- 复跑审计侧 `probe-round2b.mjs`：推文下载中重新解析同一推文 → 仍停在 `downloading`，下载条保持 `720 × 1280 · 800 kbps`，`selectedOptionLabel` 不再回落到 media#1。
- 复跑：`vue-tsc` 通过、`electron-vite build` 通过、`vitest run` 37/37 通过、`node scripts/e2e-smoke.mjs` exit 0（含 B1/双媒体/200-Range/互斥/小窗断言）。
- 探针脚本（`probe-round2*.mjs`）已按 N13 清理，不作为交付物；本文件与 `review.md` 作为审计记录保留。
