# 首版限定为标准 HLS VOD 与 AES-128

输入任意 m3u8 地址会同时暴露直播、`SAMPLE-AES` 和多种 DRM 体系，而这些场景需要不同的清单枚举、许可证和下载模型。首版因此只支持带 `EXT-X-ENDLIST` 的标准 HLS VOD，涵盖明文与 `METHOD=AES-128`、master/media playlist，以及可切换的 **Variant**；不在首版处理直播、持续 EVENT、`SAMPLE-AES`、Widevine 或 FairPlay。

## Consequences

首版可以在本地确定完整的 **Media Segment** 集合，并据此实现并发抓取、逐段解密和最终封装。直播、`SAMPLE-AES` 与 DRM 需要单独设计，不能通过扩大首版解析器“顺手”支持。
