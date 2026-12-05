# macOS 首版采用 ad-hoc 签名，不做公证

当前交付目标是本机可运行、可验证的 macOS arm64 客户端，不包含 Apple Developer ID 证书、公证和自动更新链路。打包流程在 `afterPack` 阶段对 `.app` 执行完整 ad-hoc codesign，确保 bundle 资源和 nested frameworks 有有效签名，但 dmg 仍不满足 Gatekeeper 的 notarization 要求。

## Consequences

从网络下载 dmg 后，首次打开可能需要右键选择“打开”，或由用户自行移除 quarantine 属性。对外分发前需要另建 Developer ID、公证和更新方案。
