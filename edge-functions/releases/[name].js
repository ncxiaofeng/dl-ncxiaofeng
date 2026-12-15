const APK_RE = /^(CampusPocket-(\d+\.\d+\.\d+[A-Za-z0-9]*(?:[-+][A-Za-z0-9.]+)?)\.apk)$/;
const IPA_RE = /^(CampusPocket-iOS-(\d+\.\d+\.\d+[A-Za-z0-9]*(?:[-+][A-Za-z0-9.]+)?)-unsigned\.ipa)$/;
const QUEMING_APK_RE = /^(Queming-(?:v)?(\d+\.\d+\.\d+[A-Za-z0-9]*(?:[-+][A-Za-z0-9.]+)?)(?:-release)?\.apk)$/;

const R2_ORIGIN = "https://cdn.ncxiaofeng.top/releases";

function resolveAsset(rawName) {
  const name = decodeURIComponent(String(rawName || "")).trim();
  let m = name.match(APK_RE);
  if (m) {
    return {
      filename: m[1],
      version: m[2],
      contentType: "application/vnd.android.package-archive",
      r2Url: `${R2_ORIGIN}/${encodeURIComponent(m[1])}`,
      githubUrl: `https://github.com/ncxiaofeng/CampusPocket/releases/download/v${m[2]}/${encodeURIComponent(m[1])}`,
    };
  }
  m = name.match(IPA_RE);
  if (m) {
    return {
      filename: m[1],
      version: m[2],
      contentType: "application/octet-stream",
      r2Url: `${R2_ORIGIN}/${encodeURIComponent(m[1])}`,
      githubUrl: `https://github.com/ncxiaofeng/CampusPocket/releases/download/ios-v${m[2]}/${encodeURIComponent(m[1])}`,
    };
  }
  m = name.match(QUEMING_APK_RE);
  if (m) {
    const ver = m[2];
    const filename = `Queming-${ver}.apk`;
    return {
      filename,
      version: ver,
      contentType: "application/vnd.android.package-archive",
      r2Url: `${R2_ORIGIN}/${encodeURIComponent(filename)}`,
      githubUrl: `https://github.com/ncxiaofeng/queming/releases/download/v${ver}/Queming-v${ver}-release.apk`,
      fallbackGithubUrl: `https://github.com/ncxiaofeng/queming/releases/download/v${ver}/app-release.apk`,
    };
  }
  return null;
}

export async function onRequest(context) {
  const { request, params } = context;
  if (request.method !== "GET" && request.method !== "HEAD") {
    return new Response("Method Not Allowed", { status: 405 });
  }

  const asset = resolveAsset(params && params.name);
  if (!asset) {
    return new Response("Not Found", { status: 404 });
  }

  const upstreamHeaders = new Headers({
    "User-Agent": "CampusPocket-EdgeOne-R2/1.0",
  });
  const range = request.headers.get("Range");
  if (range) upstreamHeaders.set("Range", range);
  const ifNoneMatch = request.headers.get("If-None-Match");
  if (ifNoneMatch) upstreamHeaders.set("If-None-Match", ifNoneMatch);

  // 优先回源亚太区 Cloudflare R2（cdn.ncxiaofeng.top，零流量费、不拦截 APK/IPA）；
  // 若 R2 未命中（例如历史老版本返回 404）或偶发异常，无缝自动回退 GitHub Releases。
  let sourceTag = "edgeone-r2";
  let upstreamResp = null;

  if (asset.r2Url) {
    try {
      const r2Resp = await fetch(asset.r2Url, {
        method: request.method,
        headers: upstreamHeaders,
        redirect: "follow",
      });
      if (r2Resp.ok || r2Resp.status === 206 || r2Resp.status === 304) {
        upstreamResp = r2Resp;
      }
    } catch (_) {
      // 回退到 GitHub Releases
    }
  }

  if (!upstreamResp) {
    sourceTag = "edgeone-github";
    upstreamResp = await fetch(asset.githubUrl, {
      method: request.method,
      headers: upstreamHeaders,
      redirect: "follow",
    });

    if (upstreamResp.status === 404 && asset.fallbackGithubUrl) {
      upstreamResp = await fetch(asset.fallbackGithubUrl, {
        method: request.method,
        headers: upstreamHeaders,
        redirect: "follow",
      });
    }
  }

  if (!upstreamResp.ok && upstreamResp.status !== 206 && upstreamResp.status !== 304) {
    return new Response(`Upstream Error (${upstreamResp.status})`, {
      status: upstreamResp.status,
    });
  }

  const headers = new Headers();
  headers.set("Content-Type", asset.contentType);
  headers.set("Content-Disposition", `attachment; filename="${asset.filename}"`);
  headers.set("Cache-Control", "public, max-age=86400, s-maxage=86400");
  headers.set("X-Content-Type-Options", "nosniff");
  headers.set("X-CP-Source", sourceTag);
  for (const key of ["Content-Length", "Content-Range", "Accept-Ranges", "ETag", "Last-Modified"]) {
    const val = upstreamResp.headers.get(key);
    if (val) headers.set(key, val);
  }

  return new Response(request.method === "HEAD" ? null : upstreamResp.body, {
    status: upstreamResp.status,
    headers,
  });
}
