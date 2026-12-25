# dl-ncxiaofeng

`dl.ncxiaofeng.top` —— 小枫自研应用国内高速下载与 iOS 自签更新源中心（EdgeOne Pages + Cloudflare R2 + GitHub Releases 自动回退）。

## 核心架构

- **静态入口**：`index.html`、`version.json`（应用更新元数据）、`source.json`（SideStore / AltStore 订阅源）。
- **边缘回源代理**：`edge-functions/releases/[name].js`
  - 白名单支持 3 类产物：`CampusPocket-*.apk`、`CampusPocket-iOS-*-unsigned.ipa`、`Queming-*.apk`（兼容 `Queming-v*-release.apk`）。
  - 优先回源亚太区 Cloudflare R2（`https://cdn.ncxiaofeng.top/releases`，8s 超时），未命中或异常时自动回退 GitHub Releases，并透传 `Range`、`If-None-Match`、`If-Range`、`If-Modified-Since` 与 206/304 语义。
- **部署**：推送 `main` 分支到 `github.com:ncxiaofeng/dl-ncxiaofeng.git`，由 Tencent EdgeOne Pages 自动构建与发布。
