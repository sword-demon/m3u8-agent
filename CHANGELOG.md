## 0.2.0 - 2026-12-06

### Features
- Inspect HLS playlists and show variant, audio rendition, segment and AES-128 key details
- Preview HLS streams inside the app through a local media protocol
- Download VOD streams to MP4 with segmented concurrency, pause/resume/retry and AES-128 decryption

### Fixes
- Keep the selected audio rendition and download state consistent when switching variants

### Refactor
- Centralize shared settings defaults and repeated variant/audio lookups
