# Licenses

The binary in this package contains the FFmpeg of the LGPL build of node-av and the libraries it links statically.

- FFmpeg is licensed under the GNU Lesser General Public License v3 or later ([licenses/LGPL-3.0.txt](licenses/LGPL-3.0.txt)).
- The LGPL v3 adds its permissions to the GNU General Public License v3 ([licenses/GPL-3.0.txt](licenses/GPL-3.0.txt)).

The other libraries keep their own licenses, which are part of their sources.

## Source code

FFmpeg and the libraries it links are built from [seydx/jellyfin-ffmpeg at d26763eda803](https://github.com/seydx/jellyfin-ffmpeg/tree/d26763eda803e202eaca79ff5e96cdb2de75bd27), whose builder pins every library in `builder/scripts.d`.
