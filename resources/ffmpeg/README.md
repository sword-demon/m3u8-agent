# ffmpeg binary

The application bundles an LGPL ffmpeg (7.1.0) for each supported platform.

- macOS arm64: `resources/ffmpeg/ffmpeg`, from
  `@seydx/node-av-ffmpeg-lgpl-darwin-arm64@7.1.0`. It is committed to the
  repository.
- Windows x64: bundled as `resources/ffmpeg/ffmpeg.exe`. The binary comes from
  `@seydx/node-av-ffmpeg-lgpl-win32-x64@7.1.0` and is downloaded into
  `resources/ffmpeg-win32-x64/` at build time by
  `scripts/fetch-ffmpeg-win.cjs` (the 104MB exe is not committed).

Keep `LICENSE.md` and `licenses/` alongside the binary. Both packages are
LGPL-3.0-or-later; the release build must use an LGPL-compatible ffmpeg build.

The application resolves ffmpeg in this order:

1. Development: `resources/ffmpeg/ffmpeg` (macOS) or
   `resources/ffmpeg-win32-x64/ffmpeg.exe` then `resources/ffmpeg/ffmpeg.exe`
   (Windows)
2. Packaged: `<resources>/ffmpeg/ffmpeg` or `<resources>/ffmpeg/ffmpeg.exe`
3. `ffmpeg` from `PATH`

See `docs/adr/0004-bundle-ffmpeg-lgpl-path.md`.
