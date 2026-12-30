## 0.8.0 - 2026-12-30

### Features
- Download Douyin videos from `v.douyin.com` short links, `www.douyin.com/video/<id>` links, or share text. Parse the public share page's `window._ROUTER_DATA` for title, author, and the original-quality play address, then save an MP4 named `抖音_<awemeId>.mp4` for in-app playback.
- Reuse the direct download pipeline with pause, resume, cancel, retry, ranged resume, play address refresh on retry, and MP4 verification.
- Refer to TikTokDownloader for share-link extraction.
- Download the macOS arm64 DMG from GitHub Release, verify its SHA-256, and test a real Douyin share link end to end.

### Fixes
- Report MP4 verification failures with a platform-neutral message instead of mentioning WeChat Channels only.
- Parse Douyin short links from the followed response HTML because Electron leaves `Response.url` empty after redirects.

## 0.7.0 - 2026-12-29

### Features
- Download WeChat Channels videos from short links, preview links, or share text. Each link creates a separate download task and saves an MP4 for in-app playback.
- Use the third-party resolver by default. It sends the share link to `v.mtotech.com` without a Cookie. Yuanbao remains available as an explicit per-task option with a user-supplied Cookie.
- Re-download the macOS arm64 DMG from GitHub Release and verify its SHA-256 and DMG checksum. After installation, confirm third-party resolution is selected by default, the request contains no Cookie, the 1,450,465-byte MP4 completes, and in-app playback reaches the end with 303 decoded frames.

### Fixes
- Disable session cookies and HTTP caching for Channels requests. Send the manually supplied Yuanbao Cookie only to Yuanbao.
- Wait for writes and partial file cleanup to finish before releasing a cancelled task's output path.
- Refresh signed media URLs on retry and finish an interrupted refresh when resuming a paused retry.
- Verify video decoding before saving Channels MP4s. Save HLS request headers even when Yuanbao Cookie validation fails.
- Preserve rejection of embedded credentials and non-default ports in share links while clarifying the check to resolve a GitGuardian alert.

## 0.6.0 - 2026-12-29

### Features
- Add multi-task download windows: every submitted HLS playlist or tweet creates an independent task and starts downloading automatically after parsing
- Run HLS and tweet tasks concurrently, with per-task pause, resume, cancel, retry and remove controls
- Show a task list with per-task status, progress and errors, plus a detail view with playlist summary, segment table, preview and tweet result panel
- Write outputs to the configured output directory (falling back to the system Downloads folder) and append ` (n)` suffixes to avoid overwriting conflicting file names
- Confirm with the active task count on quit and cancel all tasks cleanly

### Fixes
- Keep task snapshots' result availability and engine status mapping consistent

## 0.5.0 - 2026-12-12

### Features
- Add Windows x64 builds: NSIS installer, portable executable and zip, alongside the existing macOS arm64 dmg
- Bundle a Windows LGPL ffmpeg with Media Foundation (`h264_mf`) support for compatible transcoding; it is fetched at build time and kept out of the repository
- Use the native Windows title bar instead of macOS traffic lights, and expose the host platform to the renderer

## 0.4.0 - 2026-12-12

### Features
- Add X/Twitter tweet video downloads: paste a public post link, inspect its videos/GIFs, pick a progressive MP4 variant and download it
- Stream tweet MP4s to a `.part` file with ranged resume, pause/resume, cancel and retry; share the single foreground job constraint with HLS exports

## 0.3.0 - 2026-12-06

### Features
- Add the M3U8 Agent application icon to packaged builds and the DMG

### Fixes
- Fix the HLS preview failure caused by treating hls.js's default fragment range as a 1-byte Range request

## 0.2.0 - 2026-12-06

### Features
- Inspect HLS playlists and show variant, audio rendition, segment and AES-128 key details
- Preview HLS streams inside the app through a local media protocol
- Download VOD streams to MP4 with segmented concurrency, pause/resume/retry and AES-128 decryption

### Fixes
- Keep the selected audio rendition and download state consistent when switching variants

### Refactor
- Centralize shared settings defaults and repeated variant/audio lookups
