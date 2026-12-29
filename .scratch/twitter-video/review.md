# 审计报告：推文视频下载（X / Twitter）

- 审计对象：`git status` 中未提交的推文改动（`src/main/twitter/`、`src/shared/twitter.ts`、两个 renderer 组件、`tests/twitter.test.ts` 及若干修改文件）
- 验收基准：`.scratch/twitter-video/spec.md`；接口事实：`.scratch/twitter-video/research.md`
- 方式：只读审查 + 全部验证命令复跑 + 自建 UI/Range 探针（`.scratch/twitter-video/probe-ui.mjs`，未改动 `src/`）
- 结论：**有 1 条阻塞问题**（下载完成后无法在同一会话内下载第二条媒体/另一个变体，且界面把旧文件冒充成新选择）

---

## 一、验证命令复跑结果（全部由本人执行）

| 命令 | 结果 | 备注 |
|---|---|---|
| `node_modules/.bin/tsc --noEmit -p tsconfig.node.json` | 通过（exit 0） | |
| `node_modules/.bin/vue-tsc --noEmit -p tsconfig.web.json` | 通过（exit 0） | |
| `node_modules/.bin/vitest run` | 9 文件 / 37 用例全通过 | 其中 `tests/twitter.test.ts` 13 例 |
| `node_modules/.bin/electron-vite build` | 通过（exit 0） | main 82.45 kB / preload 2.57 kB / renderer 1.87 MB |
| `node scripts/e2e-smoke.mjs` | 通过（exit 0） | 输出与开发者报告一致：`tweetBytes 84281`、`tweetPauseDuration 4`、`tweetRangeStarts [32768]`、`tweetUserAgentPresent true`、`consoleErrors []`；HLS 原有用例全绿 |
| `pnpm test` | **失败**（`ERR_PNPM_IGNORED_BUILDS`） | 见下方结论 |
| `pnpm test:e2e` | 未单独跑完 | 同上，pnpm 在跑脚本前就退出；底层等价命令（build + e2e）已分别通过 |

### `pnpm test` 的结论：环境限制，与本改动无关

- 失败点在 **pnpm 11 的 `verify-deps-before-run`**：执行任何 script 前先跑 `pnpm install`，因 `@swc/core@1.16.30`、`electron-winstaller@5.4.0` 的构建脚本未批准而退出（`pnpm approve-builds` 可修）。
- `package.json` 与 `pnpm-lock.yaml` 本次均未修改（不在 `git status` 中），两个被忽略的包与推文功能无任何依赖关系 → 属本机 pnpm 环境问题，**非本次引入，不算阻塞**。
- 复现时 pnpm 会自动生成 `pnpm-workspace.yaml`（`allowBuilds:` 占位）。我跑完后已删除，仓库当前无残留；开发者所述“已删除”属实。

---

## 二、阻塞项

### B1. 下载完成后，同一会话内无法下载第二条媒体/第二个变体；界面把已完成状态套用到新选择上

**位置**
- `src/renderer/src/components/TwitterDownloadBar.vue:59`（`isCompleted`）、`:61-63`（`canStart`）、`:208`（`v-if="!hasActiveJob && !isCompleted"`）
- `src/renderer/src/App.vue:511-527`（`startTwitterDownload`）、`:220-229`（`selectTweetMedia` / `selectTweetVariant` 均不重置 `twitterDownload`）
- 状态为终态且不可退出：`src/main/download/state.ts:31`（`completed` 后 reducer 一律返回原状态）

**问题**
首次下载进入 `completed` 后：
1. `isCompleted` 恒为 true，`开始下载` 按钮被 `v-if` 直接移除（不是禁用），`canStart` 也恒为 false → 用户没有任何入口开始第二次下载；
2. 切换到第 2 条媒体（或多视频推文的第 2 个视频）后，下载条仍显示“已完成 / 可播放”、旧任务的 `outputPath` 与旧任务的字节数，而文件名输入框已切换成新媒体的名字；
3. spec §范围 明确要求“多视频时逐个展示、**逐个下载**”，e2e 只覆盖了单次 UI 下载（`:920-936`），暂停/取消等后续用例全部通过 `window.api` 绕过 UI 按钮（`:987-1050`），所以这条路径未被测出。

**复现（本人探针，`probe-ui.mjs`，双视频 fixture）**
```
firstDownload.status = "completed"（media#1 720p，输出 a-first.mp4）
点击 "#2" 媒体按钮后：
afterSwitchMedia2 = { status: "completed", startButtonCount: 0, playButtonCount: 1 }
再切换变体：
afterSwitchVariant = { status: "completed", startButtonCount: 0,
                       fileNameInput: "audituser_1900000000000000001_360p_2.mp4" }
```
截图 `/tmp/m3u8-audit-twitter-1080.png` 直接可见：已选 `#2 · 720p`、变体 `640 × 360`、文件名 `..._360p_2.mp4`，但状态是“已完成/可播放”、路径是 media#1 的 `a-first.mp4`。

**为什么算阻塞**
- 验收基准（spec §范围/§UI）里的“逐个下载”实际不可达，只有“重新粘贴链接重新解析”这一条隐藏绕路（`App.vue:192` 在非 `canCancel` 时把快照重置为 idle）；
- 更严重的是**状态说谎**：界面宣称当前选中的媒体/变体已下载完成并可播放，实际播放的是另一条媒体的文件。

**建议修复（不代改）**
- 变体/媒体切换时若当前快照是 `completed`/`failed`/`cancelled`，重置为 `idleTwitterDownloadSnapshot()`（或让 `canStart` 只看 `hasActiveJob`，并把按钮文案按状态切成“开始下载/重新下载”）；
- `TwitterDownloadSnapshot` 增加 `variantUrl`（及 `mediaId`）并在 `TwitterDownloadBar` 里以快照为准渲染变体标签，避免“选中的变体 ≠ 已下载的变体”。

---

## 三、非阻塞项（按严重度）

### N1（中）跨流水线互斥在 `retry` 上留了洞
`src/main/ipc.ts:146`（`download:retry`）、`:174`（`twitter:download-retry`）都没有检查对侧 `hasActiveJob()`。
失败任务不算 active，因此：HLS 任务 failed → 开始推文下载 → 点 HLS “重试”，两侧同时下载；反向同理。spec §下载 的“同一时间只有一个前台任务”不变量被破坏（数据不会串，只是并发）。
建议：两个 `retry` handler 也加同样的入口检查。

### N2（中）`preparing` 阶段不可暂停，且流式请求无超时 → 可无限悬挂
- `src/main/twitter/download.ts:112`：`pause()` 只在 `status === 'downloading'` 时生效，`preparing`（探测 `Range: bytes=0-0`）期间点暂停是空操作；
- `src/main/hls/http.ts:154-163`：`fetchStream` 未设超时（`fetchResource` 有 20s，`fetchStream` 没有），下载中途也**没有读空闲超时**。
后果：服务端接受连接但不返回数据时，任务长期停在 `preparing`/`downloading`，`hasActiveJob()` 为真 → 两个下载入口全部被互斥拦住，UI 只能靠“取消”脱身。
建议：`streamOnce`/`probe` 传入 `AbortSignal.timeout`（或以 `lastByteAt` 做空闲超时），并允许 `preparing` 触发 abort。

### N3（中）下载条渲染的是“当前选择”，而不是“任务实际请求”
`TwitterDownloadBar.vue:65-72`（`variantLabel` 取 `props.variant`）、`App.vue:678-690`（传入 `selectedTwitterVariant`）；`TwitterDownloadSnapshot` 里没有 `variantUrl`。
后果：下载中/暂停后切换变体下拉，下载条立刻显示新变体的分辨率与码率，而任务仍在下旧 URL；继续/完成后“文件名”输入框也换成新名字。与 B1 同源，修 B1 时一并解决。

### N4（中低）`.part` 不与变体绑定，`offset === totalBytes` 会直接改名
`src/main/twitter/download.ts:191-203`：
- 只要 `.part` 尺寸恰好等于新任务的总字节，就直接 `finalize`（`rename`）为新目标文件，**不校验内容来源**；
- 尺寸大于总量则截断；尺寸不同则从旧 offset 带 `Range` 追加——若两个不同变体落到同一 `outputPath`，会拼出错误文件。
可达性低：规范文件名含 `_<height>p`（`src/shared/twitter.ts:129-139`），X 的 mp4 阶梯实测height 各不相同；需要用户手动把不同变体的文件名改成同名（`TwitterDownloadBar.vue:198-203` 输入框在非 active 时可用），或两个变体同 height。
建议：`.part` 旁写一个 `<name>.part.json`（`variantUrl` + `totalBytes`），不匹配就删除重下；或在 `manager.start` 里发现新 URL 与现存 `.part` 不同则先 `unlink`。

### N5（中低）估算体积明显失真（demo 截图里就能看到）
`src/renderer/src/components/TwitterResultPanel.vue:88-94`：`bitrate/8 × durationSeconds`。
- 本仓库 e2e 截图（`/tmp/m3u8-agent-twitter.png`）同一屏同时显示“约 244 KB”与实际的 `82.3 KB`（3 倍差）；
- research §2.5 的真实 1080p：接口给 `bitrate=10368000`，59.175s 实际 `8,915,412 B` → 估算会得到约 76 MB，约 8.6 倍。
原因是 X 的 `bitrate` 字段与实际码率不是一回事。建议去掉该估算，或先探测 `content-length` 再显示。

### N6（中低）切换视图会“藏起来”另一条流水线的下载条，任务仍在后台跑
`App.vue:665`（`v-else-if="twitterResult"`）/ `:694`（`v-else-if="result"`）互斥渲染，两个下载条分别在这两个分支内。
- HLS 下载进行中 → 解析推文 → HLS 下载条消失，无法暂停/取消；此时开始推文下载会被互斥拒绝，用户只看到“已有下载任务正在进行”却找不到任务；
- 反向（推文下载中解析 HLS）同理，开发者报告只披露了这一个方向。
建议：解析另一类链接时若对侧任务仍 active，保留下载条（或先提示并阻止切换）。

### N7（低）`finalize` 与 `cancel` 的窄窗口会让“已取消”状态留下成品文件
`src/main/twitter/download.ts:243-246`：`rename` 之后才 `transition('complete')`。若 `cancel()` 落在这两步之间，`state.ts:31` 会让后续 `complete` 变成空操作 → 状态 `cancelled`、但目标文件已生成（`removePartFile` 删的是已被 rename 掉的 `.part`）。窗口极窄，建议 `finalize` 前先做一次 `stopRequested` 复查并在取消分支里清理 `outputPath`。

### N8（低）`variantUrl` 未校验协议
`src/main/ipc.ts:161-168` 直接把 renderer 传来的 `variantUrl` 交给 `src/main/twitter/download.ts:283` 的 `fetchStream`（`net.fetch`）。
虽然 renderer 是自有代码、HLS 侧同样信任 renderer，但把 URL 限制成 `http(s)://` 是零成本加固，可避免把 `net.fetch` 当作任意 scheme（如 `file:`）读取器。

### N9（低）`M3U8_AGENT_TWITTER_API_BASE` 无环境判定
`src/main/twitter/api.ts:17-20` 在每次请求时读取环境变量，正式运行也生效。误设/残留会把解析指向任意主机。建议仅在 `!app.isPackaged` 或显式 dev 开关下生效。

### N10（低）测试缺口（不构成假绿，但覆盖不全）
- `src/main/twitter/download.ts` 是本次风险最高的模块，**没有任何单测**，全靠 e2e；
- e2e 未覆盖：服务端忽略 `Range` 返回 200 的分支（spec §下载 明确要求）、416、ENOSPC、transient 重试路径。我用自己的探针补验了 200 分支：暂停在 16384 B → 继续 → 最终 84813 B == 源文件 84813 B、`ffprobe` 4.000000 秒，行为正确（`rangeStarts: []` 证明服务端确实没回 206）；
- 续传只用 `ffprobe duration` 校验，未做字节/哈希比对，重复拼接类损坏不一定能发现；
- fixture 的两个变体指向**同一个** `tweet.mp4`（`scripts/e2e-smoke.mjs:194-195`），因此无法发现“变体内容混用”；
- 1080×720 布局断言在推文面板出现**之前**测量（`scripts/e2e-smoke.mjs:833` 早于 `:859`），推文 UI 实际上没做小窗断言。我另测了带推文面板的 1080×720：`rootScrollWidth == rootClientWidth == 1080`、`docScrollWidth == 1080`，**无横向溢出**。

### N11（低）完成 toast 会短暂盖住下载条右侧按钮
`src/renderer/src/components/ToastStack.vue:10` 是 `fixed bottom-5 right-5 z-[80]`，`useToast.ts` 默认 3.6s；推文下载完成后恰好弹出“下载完成”toast，1080×720 下盖住“在应用内播放/打开文件”（见 `/tmp/m3u8-audit-twitter-1080.png`）。属既有的 toast 布局问题（HLS 同样），不是本次引入。

### N12（低）文档与实现有两处不一致
- `README.md`：“冲突时复用 `availableFilePath`”——实际只在保存对话框的**默认文件名**用到（`src/main/ipc.ts:102`），真正写盘路径由用户选择，`rename` 会静默覆盖同名文件；
- `README.md` 未说明推文下载**不需要 ffmpeg**（确实不需要，只有 HLS 导出用），而应用头部常驻 “FFMPEG READY”，容易让人误以为未就绪就不能下载推文。

### N13（低）仓库卫生 / 样本
- `git status` 只有预期文件，无 `pnpm-workspace.yaml`、无调试输出（`src/` 内无 `console.log`）、无残留 `.part`；
- `.scratch/twitter-video/samples/*.json` 是 40 条真实 `tweet-result` 响应（180 KB，含敏感/受限推文样本）。`.scratch` 未在 `.gitignore` 中，而 AGENTS.md 把 `.scratch/<feature-slug>/` 定位为 issue/spec 存放处 → 若随仓库提交，等于把第三方推文正文与受限内容样本入库。建议样本不入库或裁成最小字段。

---

## 四、按重点维度的复核结论

**A. 下载正确性** —— 主路径正确，已用真实分支验证：
- 暂停 → `.part` 保留、`bytesDownloaded` 与 `.part` 尺寸一致（16384 B）；
- 续传 → 带 `Range: bytes=<offset>-`、206 时 `r+` 追加、位置与 `bytesDownloaded` 自洽；
- 服务端忽略 Range 返回 200 → `flags: 'w'` 截断重写，最终字节数与源文件完全一致（本人探针）；
- 连接提前结束（`position < totalBytes`）抛错并走 `isTransientError` 重试，重试前重新读 `fileSize`，不会重复写入；
- ENOSPC → `no-space`（reducer 映射为 `paused` + 提示），可继续；
- 取消 → 删除 `.part`，e2e 已验证无残留文件；
- 风险集中在 `.part` 归属（N4）与 `finalize/cancel` 窄窗口（N7）。

**B. 解析与错误映射** —— 与 research 一致：404/400/tombstone 有效文案/空 tombstone/无媒体/非 Tweet 类型分派顺序正确（`src/shared/twitter.ts:274-318`）；只遍历 `mediaDetails`、忽略顶层 `video`、`animated_gif` 同等处理、`quoted_tweet` 回退带 warning、变体按 height→bitrate 降序、`hlsUrl` 仅兜底。URL 正则正反例实测正确（`x.com`/`twitter.com`/`mobile.`/`/i/`/`/i/web/`、20 位 ID 拒绝、`x.com.evil.com` 拒绝）。主进程请求：显式 UA + `Accept: application/json`，无 Referer/Origin/Cookie，20s 超时，错误码映射到中文文案。

**C. IPC/安全/生命周期** —— 两个 `start` 入口互斥完整；退出/关窗同时取消两类任务（`src/main/index.ts:143-158`）；renderer 无法绕过互斥去启动另一条流水线（只能通过 `retry` 绕过，见 N1）；preload 未新增 Node 暴露。

**D. 渲染层** —— 1080×720 无横向溢出；空变体/仅 HLS/GIF 分支有对应 UI；错误文案经 `cleanError` 显示正常（e2e 断言过 404/已删除/无视频文案）。问题集中在 B1 / N3 / N5 / N11。

**E. 测试质量** —— 单测覆盖纯函数分支，没有假绿，但 `download.ts` 零单测；e2e 的推文部分对“UI 触发”覆盖不足（暂停/取消/互斥全走 API），布局断言漏掉推文面板（N10）。

**F. 文档卫生** —— README/CHANGELOG(中英)/GLOSSARY 与实现基本一致，两处小偏差见 N12；无残留 `pnpm-workspace.yaml`、无调试文件；`.scratch` 样本见 N13。

---

## 五、审计侧新增文件（非源码）

- `.scratch/twitter-video/review.md`（本文件）
- `.scratch/twitter-video/probe-ui.mjs`：复现 B1、验证 200 分支与 1080×720 布局的探针（复用已构建的 `out/`，不修改 `src/`）
