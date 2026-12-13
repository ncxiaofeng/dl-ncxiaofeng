const APK_RE = /^(CampusPocket-(\d+\.\d+\.\d+[A-Za-z0-9]*(?:[-+][A-Za-z0-9.]+)?)\.apk)$/;
const IPA_RE = /^(CampusPocket-iOS-(\d+\.\d+\.\d+[A-Za-z0-9]*(?:[-+][A-Za-z0-9.]+)?)-unsigned\.ipa)$/;
const QUEMING_APK_RE = /^(Queming-(?:v)?(\d+\.\d+\.\d+[A-Za-z0-9]*(?:[-+][A-Za-z0-9.]+)?)(?:-release)?\.apk)$/;

const COS_ORIGIN = "https://release-1497478895.cos.ap-shanghai.myqcloud.com/releases";

function resolveAsset(rawName) {
  const name = decodeURIComponent(String(rawName || "")).trim();
  let m = name.match(APK_RE);
  if (m) {
    return {
      filename: m[1],
      version: m[2],
      contentType: "application/vnd.android.package-archive",
      cosUrl: `${COS_ORIGIN}/${encodeURIComponent(m[1])}.bin`,
      githubUrl: `https://github.com/ncxiaofeng/CampusPocket/releases/download/v${m[2]}/${encodeURIComponent(m[1])}`,
    };
  }
  m = name.match(IPA_RE);
  if (m) {
    return {
      filename: m[1],
      version: m[2],
      contentType: "application/octet-stream",
      cosUrl: `${COS_ORIGIN}/${encodeURIComponent(m[1])}.bin`,
      githubUrl: `https://github.com/ncxiaofeng/CampusPocket/releases/download/ios-v${m[2]}/${encodeURIComponent(m[1])}`,
    };
  }
  m = name.match(QUEMING_APK_RE);
  if (m) {
    const ver = m[2];
    return {
      filename: `Queming-${ver}.apk`,
      version: ver,
      contentType: "application/vnd.android.package-archive",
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
    "User-Agent": "CampusPocket-EdgeOne-COS/1.0",
  });
  const range = request.headers.get("Range");
  if (range) upstreamHeaders.set("Range", range);
  const ifNoneMatch = request.headers.get("If-None-Match");
  if (ifNoneMatch) upstreamHeaders.set("If-None-Match", ifNoneMatch);

  // 腾讯云 COS 默认域名对 APK/IPA 做内容检测会固定返回 403 DownloadForbidden，
  // 因此由 EdgeOne 边缘节点直接流式回源 GitHub Releases 并开启 24h 边缘缓存。
  let upstreamResp = await fetch(asset.githubUrl, {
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
  headers.set("X-CP-Source", "edgeone-github");
  for (const key of ["Content-Length", "Content-Range", "Accept-Ranges", "ETag", "Last-Modified"]) {
    const val = upstreamResp.headers.get(key);
    if (val) headers.set(key, val);
  }

  return new Response(request.method === "HEAD" ? null : upstreamResp.body, {
    status: upstreamResp.status,
    headers,
  });
}
