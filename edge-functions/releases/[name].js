const APK_RE = /^(CampusPocket-(\d+\.\d+\.\d+[A-Za-z0-9]*(?:[-+][A-Za-z0-9.]+)?)\.apk)$/;
const IPA_RE = /^(CampusPocket-iOS-(\d+\.\d+\.\d+[A-Za-z0-9]*(?:[-+][A-Za-z0-9.]+)?)-unsigned\.ipa)$/;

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

  // 优先走腾讯云 COS 上海桶直连（国内极速）
  let upstreamResp = await fetch(asset.cosUrl, {
    method: request.method,
    headers: upstreamHeaders,
    redirect: "follow",
  });

  // COS 偶发 403/404 时无缝降级回源 GitHub Releases，保证永不中断
  let sourceTag = "cos";
  if (!upstreamResp.ok && upstreamResp.status !== 206 && upstreamResp.status !== 304) {
    sourceTag = "github-fallback";
    upstreamResp = await fetch(asset.githubUrl, {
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
