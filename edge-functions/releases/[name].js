const APK_RE = /^(CampusPocket-(\d+\.\d+\.\d+[A-Za-z0-9]*(?:[-+][A-Za-z0-9.]+)?)\.apk)$/;
const IPA_RE = /^(CampusPocket-iOS-(\d+\.\d+\.\d+[A-Za-z0-9]*(?:[-+][A-Za-z0-9.]+)?)-unsigned\.ipa)$/;
const QUEMING_APK_RE = /^(Queming-(?:v)?(\d+\.\d+\.\d+[A-Za-z0-9]*(?:-(?!release\.apk$)[A-Za-z0-9.]+|\+[A-Za-z0-9.]+)?)(?:-release)?\.apk)$/;

const R2_ORIGIN = "https://cdn.ncxiaofeng.top/releases";
const R2_TIMEOUT_MS = 8000;
const GITHUB_TIMEOUT_MS = 15000;

function timeoutSignal(ms) {
  if (typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function") {
    return AbortSignal.timeout(ms);
  }
  return undefined;
}

function cancelBodyQuietly(resp) {
  try {
    if (resp && resp.body && typeof resp.body.cancel === "function") {
      const p = resp.body.cancel();
      if (p && typeof p.catch === "function") p.catch(() => {});
    }
  } catch (_) {
    // ignore
  }
}

export function resolveAsset(rawName) {
  let name;
  try {
    name = decodeURIComponent(String(rawName || "")).trim();
  } catch (_) {
    return { invalidEncoding: true };
  }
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
    return new Response("Method Not Allowed", {
      status: 405,
      headers: { Allow: "GET, HEAD" },
    });
  }

  const asset = resolveAsset(params && params.name);
  if (asset && asset.invalidEncoding) {
    return new Response("Bad Request", { status: 400 });
  }
  if (!asset) {
    return new Response("Not Found", { status: 404 });
  }

  const upstreamHeaders = new Headers({
    "User-Agent": "CampusPocket-EdgeOne-R2/1.0",
  });
  for (const key of ["Range", "If-None-Match", "If-Range", "If-Modified-Since"]) {
    const val = request.headers.get(key);
    if (val) upstreamHeaders.set(key, val);
  }

  // 优先回源亚太区 Cloudflare R2（cdn.ncxiaofeng.top，零流量费、不拦截 APK/IPA）；
  // 若 R2 未命中（例如历史老版本返回 404）或超时/偶发异常，无缝自动回退 GitHub Releases。
  let sourceTag = "edgeone-r2";
  let upstreamResp = null;

  if (asset.r2Url) {
    try {
      const r2Resp = await fetch(asset.r2Url, {
        method: request.method,
        headers: upstreamHeaders,
        redirect: "follow",
        signal: timeoutSignal(R2_TIMEOUT_MS),
      });
      if (r2Resp.ok || r2Resp.status === 206 || r2Resp.status === 304) {
        upstreamResp = r2Resp;
      } else {
        cancelBodyQuietly(r2Resp);
      }
    } catch (_) {
      // 回退到 GitHub Releases
    }
  }

  if (!upstreamResp) {
    sourceTag = "edgeone-github";
    try {
      upstreamResp = await fetch(asset.githubUrl, {
        method: request.method,
        headers: upstreamHeaders,
        redirect: "follow",
        signal: timeoutSignal(GITHUB_TIMEOUT_MS),
      });

      if (upstreamResp.status === 404 && asset.fallbackGithubUrl) {
        cancelBodyQuietly(upstreamResp);
        upstreamResp = await fetch(asset.fallbackGithubUrl, {
          method: request.method,
          headers: upstreamHeaders,
          redirect: "follow",
          signal: timeoutSignal(GITHUB_TIMEOUT_MS),
        });
      }
    } catch (_) {
      return new Response("Upstream Fetch Failed", { status: 502 });
    }
  }

  if (!upstreamResp.ok && upstreamResp.status !== 206 && upstreamResp.status !== 304) {
    cancelBodyQuietly(upstreamResp);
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

  const emptyBodyStatus =
    request.method === "HEAD" || upstreamResp.status === 304 || upstreamResp.status === 204;
  if (emptyBodyStatus) {
    cancelBodyQuietly(upstreamResp);
  }

  return new Response(emptyBodyStatus ? null : upstreamResp.body, {
    status: upstreamResp.status,
    headers,
  });
}
