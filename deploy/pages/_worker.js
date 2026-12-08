const BACKEND_PATH = /^\/(?:api(?:\/|$)|stream(?:\/|$)|config$|ws(?:\/|$)|socket\.io(?:\/|$)|dashboard\/session(?:\/|$)|proxy\/avatar$|uploads(?:\/|$)|download(?:\/|$)|releases(?:\/|$))/;
const ASSET_PATHS = new Set([]);

function isWebSocket(request) {
  return request.headers.get("Upgrade")?.toLowerCase() === "websocket";
}

function needsBackend(request, pathname) {
  return (
    isWebSocket(request) ||
    (request.method !== "GET" && request.method !== "HEAD") ||
    BACKEND_PATH.test(pathname)
  );
}

function isDevelopmentPath(pathname) {
  const normalized = pathname.toLowerCase();
  return (
    normalized.startsWith("/cdn-cgi/challenge-platform/") ||
    normalized.startsWith("/actions-section-extracted/") ||
    /(?:^|\/)debug\.html$/.test(normalized) ||
    /(?:^|\/)[^/]*\.bak(?:-|$)/.test(normalized)
  );
}

function hasStagedAsset(pathname) {
  let decodedPath;
  try {
    decodedPath = decodeURIComponent(pathname);
  } catch {
    return false;
  }

  const assetPath = decodedPath.replace(/^\/+/, "");
  if (!assetPath) return ASSET_PATHS.has("index.html");
  if (ASSET_PATHS.has(assetPath)) return true;
  if (!assetPath.endsWith(".html") && ASSET_PATHS.has(`${assetPath}.html`)) return true;
  const indexPath = assetPath.endsWith("/")
    ? `${assetPath}index.html`
    : `${assetPath}/index.html`;
  return ASSET_PATHS.has(indexPath);
}

function backendRequest(request, origin) {
  const backend = new URL(origin);
  const isLoopback = backend.hostname === "localhost" || backend.hostname === "127.0.0.1";

  if (
    (backend.protocol !== "https:" && !(isLoopback && backend.protocol === "http:")) ||
    backend.username ||
    backend.password ||
    backend.pathname !== "/" ||
    backend.search ||
    backend.hash
  ) {
    return new Response("Invalid BACKEND_ORIGIN configuration", {
      status: 503,
      headers: { "content-type": "text/plain; charset=utf-8" },
    });
  }

  const target = new URL(request.url);
  target.protocol = backend.protocol;
  target.host = backend.host;
  return fetch(new Request(target, request));
}

function publicConfigScript() {
  return `<script>(function(){var o=location.origin;var ws=(location.protocol==="https:"?"wss://":"ws://")+location.host+"/ws";var c={supabaseUrl:o,supabaseAnonKey:"local-mock",apiUrl:o,API_URL:o,edgeWsUrl:ws,EDGE_WS_URL:ws,WEB_URL:o,paypalClientId:"",paypalMode:"sandbox",paypalPlanIds:{},isAlertLibraryUiEnabled:function(){return true},isAlertLibraryStoreEnabled:function(){return true},isLinkScenesEnabled:function(){return true}};try{Object.defineProperty(window,"ENV_CONFIG",{configurable:true,get:function(){return c},set:function(){}})}catch(e){window.ENV_CONFIG=c}})();</script>`;
}

function withPublicConfig(response, request) {
  if (!response.headers.get("content-type")?.toLowerCase().includes("text/html")) {
    return response;
  }

  const pageOrigin = new URL(request.url).origin;
  return new HTMLRewriter()
    .on('script[src^="/cdn-cgi/challenge-platform/"]', {
      element(element) {
        element.remove();
      },
    })
    .on("head", {
      element(element) {
        element.append(publicConfigScript(), { html: true });
      },
    })
    .on("input.screen-link-input-inline", {
      element(element) {
        const value = element.getAttribute("value");
        const localPrefix = "http://localhost:5500";
        if (value?.startsWith(`${localPrefix}/`)) {
          element.setAttribute("value", `${pageOrigin}${value.slice(localPrefix.length)}`);
        }
      },
    })
    .transform(response);
}

async function rewriteConfig(response, request) {
  if (!response.ok) return response;

  const config = await response.json();
  const pageUrl = new URL(request.url);
  const wsUrl = `${pageUrl.protocol === "https:" ? "wss:" : "ws:"}//${pageUrl.host}/ws`;

  config.supabaseUrl = pageUrl.origin;
  config.apiUrl = pageUrl.origin;
  config.API_URL = pageUrl.origin;
  config.edgeWsUrl = wsUrl;
  config.EDGE_WS_URL = wsUrl;
  config.WEB_URL = pageUrl.origin;

  const headers = new Headers(response.headers);
  headers.delete("content-length");
  headers.delete("content-encoding");
  headers.set("cache-control", "no-store");

  return new Response(JSON.stringify(config), {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (isDevelopmentPath(url.pathname)) {
      return new Response("Not found", {
        status: 404,
        headers: { "content-type": "text/plain; charset=utf-8" },
      });
    }

    if (!env.BACKEND_ORIGIN) {
      return new Response("KurdOverlay backend is not configured", {
        status: 503,
        headers: { "content-type": "text/plain; charset=utf-8" },
      });
    }

    if (needsBackend(request, url.pathname)) {
      const response = await backendRequest(request, env.BACKEND_ORIGIN);
      return url.pathname === "/config"
        ? rewriteConfig(response, request)
        : withPublicConfig(response, request);
    }

    if (hasStagedAsset(url.pathname)) {
      const asset = await env.ASSETS.fetch(request);
      if (asset.status !== 404) return withPublicConfig(asset, request);
    }

    const response = await backendRequest(request, env.BACKEND_ORIGIN);
    return withPublicConfig(response, request);
  },
};
