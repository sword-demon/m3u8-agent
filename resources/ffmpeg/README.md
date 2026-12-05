# ffmpeg binary

`resources/ffmpeg/ffmpeg` is the bundled macOS arm64 binary used by development
and release builds. It comes from `@seydx/node-av-ffmpeg-lgpl-darwin-arm64@7.1.0`
and is licensed under LGPL-3.0-or-later. Keep `LICENSE.md` and `licenses/`
alongside the binary.

The application resolves ffmpeg in this order:

1. `resources/ffmpeg/ffmpeg` during development
2. `<app>/Contents/Resources/ffmpeg/ffmpeg` in a packaged application
3. `ffmpeg` from `PATH`

The release build must use an LGPL-compatible ffmpeg build. See
`docs/adr/0004-bundle-ffmpeg-lgpl-path.md`.
