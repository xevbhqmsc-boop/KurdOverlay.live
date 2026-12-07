#!/usr/bin/env python3
import http.server
import json
import os
import re
import threading
import time
import urllib.parse
import urllib.request
import urllib.error
from io import BytesIO

PORT = 3000
STATIC_ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "tikoverlay.live")
SUPPORTERS_FILE = os.path.join(os.path.dirname(os.path.abspath(__file__)), "supporters_data.json")
ALERT_CATALOG_FILE = os.path.join(os.path.dirname(os.path.abspath(__file__)), "alert_catalog.json")
NODE_PROXY = "http://localhost:8091"

# RACE X معطّلة بطلب المستخدم: الملفات باقية على القرص.
# لإرجاع اللعبة بدّل RACE_X_ENABLED إلى True وأعد تشغيل السيرفر.
RACE_X_ENABLED = False


def racex_disabled(path):
    """True when a request targets the disabled RACE X game."""
    if RACE_X_ENABLED:
        return False
    clean = path.rstrip("/")
    return (
        clean in ("race-x", "race-x.html")
        or path.startswith("widgets/race-x/")
        or path.startswith("api/race-x")
    )


MIME_TYPES = {
    ".html": "text/html",
    ".css": "text/css",
    ".js": "application/javascript",
    ".json": "application/json",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".gif": "image/gif",
    ".svg": "image/svg+xml",
    ".ico": "image/x-icon",
    ".woff": "font/woff",
    ".woff2": "font/woff2",
    ".ttf": "font/ttf",
    ".otf": "font/otf",
    ".mp3": "audio/mpeg",
    ".mp4": "video/mp4",
    ".webm": "video/webm",
    ".webp": "image/webp",
    ".map": "application/json",
    ".txt": "text/plain",
}

TEXT_TYPES = {
    "text/html",
    "text/css",
    "text/plain",
    "application/javascript",
    "application/json",
}


def with_charset(ctype):
    """Append charset=utf-8 to text responses so every client decodes Arabic correctly."""
    if ctype in TEXT_TYPES:
        return ctype + "; charset=utf-8"
    return ctype


SPA_ROUTES = {
    "top-likes", "top-gifters", "overlays", "goals", "actions",
    "donation-alerts", "tts", "chat", "bot-chat", "music-player",
    "supporters-leaderboard", "social-media", "challenges",
    "link-scenes", "latest-events", "stats", "account",
    "store", "alert-store",
    "features", "pricing", "guides", "faq", "terms", "privacy",
}

DASHBOARD_PAGES = {"features", "pricing", "guides", "faq", "terms", "privacy"}

WIDGET_SETTINGS_KEYS = {
    "top_likes", "top_gifters", "top_sharers", "top_shares", "social-rotator", "latest-events",
    "like-overlay", "follow-overlay", "like-goal", "follow-goal",
    "gift-goal", "donation-goal", "heart-me-goal",
}

WIDGET_SETTINGS_STORE = {}

# Injected into every HTML page we serve. The dashboard pages hardcode
# localhost URLs in window.ENV_CONFIG; when the site is opened through the
# public tunnel those URLs would point at the visitor's own machine. This
# snippet makes the runtime config follow whatever origin the page was
# loaded from (http://localhost:3000 keeps working exactly as before).
PUBLIC_ENV_SCRIPT = (
    "<script>(function(){"
    "var o=location.origin,h=location.hostname;"
    "var local=(h==='localhost'||h==='127.0.0.1'||h==='');"
    "var ws=local?'ws://localhost:8091/ws':"
    "((location.protocol==='https:'?'wss://':'ws://')+location.host+'/ws');"
    "var cfg={supabaseUrl:o,supabaseAnonKey:'local-mock',apiUrl:o,API_URL:o,"
    "edgeWsUrl:ws,EDGE_WS_URL:ws,WEB_URL:o,paypalClientId:'',"
    "paypalMode:'sandbox',paypalPlanIds:{},"
    "isAlertLibraryUiEnabled:function(){return true},"
    "isAlertLibraryStoreEnabled:function(){return true},"
    "isLinkScenesEnabled:function(){return true}};"
    "try{Object.defineProperty(window,'ENV_CONFIG',{configurable:true,"
    "get:function(){return cfg},set:function(){}})}"
    "catch(e){window.ENV_CONFIG=cfg}"
    "})();</script>"
).encode("utf-8")


def inject_public_env(data):
    """Add the runtime config snippet right after <head> in an HTML page."""
    if b"<html" not in data.lower() and b"<head" not in data.lower():
        return data
    low = data.lower()
    start = low.find(b"<head")
    if start == -1:
        return data
    end = data.find(b">", start)
    if end == -1:
        return data
    return data[: end + 1] + PUBLIC_ENV_SCRIPT + data[end + 1 :]


def public_origin(handler):
    """Origin + websocket URL for the host the request actually came from."""
    host = handler.headers.get("Host") or ("localhost:%d" % PORT)
    proto = (handler.headers.get("X-Forwarded-Proto") or "http").split(",")[0].strip().lower()
    if proto not in ("http", "https"):
        proto = "http"
    origin = "%s://%s" % (proto, host)
    hostname = host.split(":")[0].strip("[]").lower()
    if hostname in ("localhost", "127.0.0.1", "::1", ""):
        # direct local access: the dashboard talks to the node service directly
        ws = "ws://localhost:8091/ws"
    else:
        ws = ("wss://" if proto == "https" else "ws://") + host + "/ws"
    return origin, ws

_supporters_lock = threading.Lock()


def load_supporters():
    if os.path.exists(SUPPORTERS_FILE):
        with open(SUPPORTERS_FILE, "r", encoding="utf-8") as f:
            return json.load(f)
    return []


def save_supporters(data):
    with open(SUPPORTERS_FILE, "w", encoding="utf-8") as f:
        json.dump(data, f, indent=2, ensure_ascii=False)


def load_alert_catalog():
    if os.path.exists(ALERT_CATALOG_FILE):
        with open(ALERT_CATALOG_FILE, "r", encoding="utf-8") as f:
            catalog = json.load(f)
            for a in catalog:
                a["is_locked"] = False
                a["is_owned"] = True
                a["price_cents"] = 0
                a.pop("access_type", None)
            return catalog
    return []


def send_json(handler, data, status=200):
    body = json.dumps(data, ensure_ascii=False).encode("utf-8")
    handler.send_response(status)
    handler.send_header("Content-Type", with_charset("application/json"))
    handler.send_header("Content-Length", str(len(body)))
    handler.end_headers()
    handler.wfile.write(body)


def read_body(handler):
    length = int(handler.headers.get("Content-Length", 0))
    if length == 0:
        return {}
    raw = handler.rfile.read(length)
    return json.loads(raw)


def mime_type(path):
    ext = os.path.splitext(path)[1].lower()
    return MIME_TYPES.get(ext, "application/octet-stream")


def proxy_to_node(handler, path, method):
    node_path = path.lstrip("/")
    if node_path.startswith("stream/"):
        node_path = "api/" + node_path[len("stream/"):]
    target = NODE_PROXY + "/" + node_path
    length = int(handler.headers.get("Content-Length", 0))
    body = handler.rfile.read(length) if length > 0 else None
    headers = {}
    for key in ("Content-Type", "Authorization", "X-Requested-With"):
        val = handler.headers.get(key)
        if val:
            headers[key] = val
    req = urllib.request.Request(target, data=body, headers=headers, method=method)
    try:
        resp = urllib.request.urlopen(req, timeout=30)
        resp_body = resp.read()
        status = resp.status
        content_type = resp.headers.get("Content-Type", "application/json")
    except urllib.error.HTTPError as e:
        resp_body = e.read()
        status = e.code
        content_type = e.headers.get("Content-Type", "application/json")
    except Exception:
        err = json.dumps({"error": "proxy_error"}).encode()
        handler.send_response(502)
        handler.send_header("Content-Type", with_charset("application/json"))
        handler.send_header("Content-Length", str(len(err)))
        handler.end_headers()
        handler.wfile.write(err)
        return
    handler.send_response(status)
    handler.send_header("Content-Type", with_charset(content_type))
    handler.send_header("Content-Length", str(len(resp_body)))
    handler.end_headers()
    handler.wfile.write(resp_body)


def proxy_avatar(handler, query):
    parsed = urllib.parse.parse_qs(query)
    url = parsed.get("url", [None])[0]
    if not url:
        send_json(handler, {"error": "missing url parameter"}, 400)
        return
    req = urllib.request.Request(url, headers={
        "Referer": "https://www.tiktok.com/",
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
        "Accept": "image/avif,image/webp,image/apng,image/svg+xml,image/*,*/*;q=0.8",
        "Accept-Language": "en-US,en;q=0.9",
        "sec-ch-ua": '"Google Chrome";v="131", "Chromium";v="131", "Not_A Brand";v="24"',
        "sec-ch-ua-mobile": "?0",
        "sec-ch-ua-platform": '"Windows"',
        "Sec-Fetch-Dest": "image",
        "Sec-Fetch-Mode": "no-cors",
        "Sec-Fetch-Site": "cross-site",
    })
    try:
        import ssl
        ctx = ssl.create_default_context()
        resp = urllib.request.urlopen(req, timeout=15, context=ctx)
        data = resp.read()
        ct = resp.headers.get("Content-Type", "image/jpeg")
        handler.send_response(200)
        handler.send_header("Content-Type", ct)
        handler.send_header("Content-Length", str(len(data)))
        handler.send_header("Access-Control-Allow-Origin", "*")
        handler.send_header("Cache-Control", "public, max-age=300")
        handler.end_headers()
        handler.wfile.write(data)
    except Exception:
        try:
            handler.send_response(502)
            handler.send_header("Content-Type", "image/svg+xml")
            handler.send_header("Access-Control-Allow-Origin", "*")
            handler.end_headers()
            handler.wfile.write(b'<svg xmlns="http://www.w3.org/2000/svg" width="48" height="48"><circle cx="24" cy="24" r="22" fill="#333" stroke="#555" stroke-width="2"/><text x="24" y="30" text-anchor="middle" fill="#888" font-size="14">?</text></svg>')
        except Exception:
            pass


def serve_static(handler, rel_path):
    if rel_path == "" or rel_path == ".":
        # الصفحة الرئيسية = اللاندنغ بيج. لو الملف غير موجود نرجع للوحة التحكم.
        rel_path = "index.html" if os.path.isfile(os.path.join(STATIC_ROOT, "index.html")) else "goals.html"
    full = os.path.normpath(os.path.join(STATIC_ROOT, rel_path))
    if not full.startswith(STATIC_ROOT):
        handler.send_response(403)
        handler.end_headers()
        return
    if os.path.isdir(full):
        idx = os.path.join(full, "index.html")
        if os.path.isfile(idx):
            full = idx
        else:
            handler.send_response(403)
            handler.end_headers()
            return
    if not os.path.isfile(full):
        return False
    with open(full, "rb") as f:
        data = f.read()
    ctype = mime_type(full)
    if ctype == "text/html":
        data = inject_public_env(data)
    handler.send_response(200)
    handler.send_header("Content-Type", with_charset(ctype))
    handler.send_header("Content-Length", str(len(data)))
    handler.end_headers()
    handler.wfile.write(data)
    return True


def serve_goals_fallback(handler):
    full = os.path.join(STATIC_ROOT, "goals.html")
    if os.path.isfile(full):
        with open(full, "rb") as f:
            data = inject_public_env(f.read())
        handler.send_response(200)
        handler.send_header("Content-Type", with_charset("text/html"))
        handler.send_header("Content-Length", str(len(data)))
        handler.end_headers()
        handler.wfile.write(data)
    else:
        handler.send_response(404)
        handler.end_headers()


def serve_file(handler, filepath):
    if os.path.isfile(filepath):
        with open(filepath, "rb") as f:
            data = inject_public_env(f.read())
        handler.send_response(200)
        handler.send_header("Content-Type", with_charset("text/html"))
        handler.send_header("Content-Length", str(len(data)))
        handler.end_headers()
        handler.wfile.write(data)
    else:
        handler.send_response(404)
        handler.end_headers()


class DashboardHandler(http.server.BaseHTTPRequestHandler):
    def log_message(self, fmt, *args):
        pass

    def do_OPTIONS(self):
        self.send_response(204)
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type, Authorization, X-Requested-With")
        self.send_header("Access-Control-Max-Age", "86400")
        self.end_headers()

    def do_GET(self):
        parsed = urllib.parse.urlparse(self.path)
        path = urllib.parse.unquote(parsed.path).lstrip("/")
        query = parsed.query

        if not path:
            self.send_response(302)
            self.send_header("Location", "/goals")
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            return

        if racex_disabled(path):
            self.send_response(404)
            self.send_header("Content-Type", "text/plain; charset=utf-8")
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(b"RACE X is disabled")
            return

        if path == "config":
            origin, ws_url = public_origin(self)
            send_json(self, {
                "supabaseUrl": origin,
                "supabaseAnonKey": "placeholder-key",
                "apiUrl": origin,
                "edgeWsUrl": ws_url,
                "paypalClientId": "",
                "paypalMode": "sandbox",
                "paypalPlanIds": {},
            })
            return

        # Uploaded action videos live in the node service.
        if path.startswith("uploads/"):
            proxy_to_node(self, "/" + path + (("?" + query) if query else ""), "GET")
            return

        if path == "proxy/avatar":
            proxy_avatar(self, query)
            return

        if path.startswith("dashboard/session"):
            send_json(self, {"ok": True, "success": True, "sessionId": None})
            return

        # All API + stream routes are delegated to the Node backend
        # (single source of truth: SQLite DB + WebSocket broadcasting).
        if path == "api" or path.startswith("api/") or path == "stream" or path.startswith("stream/"):
            proxy_to_node(self, "/" + path + (("?" + query) if query else ""), "GET")
            return

        if not serve_static(self, path):
            segment = path.split("/")[0] if path else ""
            if path == "store" or path == "store/":
                store_file = os.path.join(STATIC_ROOT, "store.html")
                if os.path.exists(store_file):
                    serve_file(self, store_file)
                else:
                    serve_goals_fallback(self)
            elif path == "donation-alerts" or path == "donation-alerts/":
                overlay_file = os.path.join(STATIC_ROOT, "donation-alerts.html")
                if os.path.exists(overlay_file):
                    serve_file(self, overlay_file)
                else:
                    serve_goals_fallback(self)
            elif path == "actions" or path == "actions/":
                actions_file = os.path.join(STATIC_ROOT, "actions.html")
                if os.path.exists(actions_file):
                    serve_file(self, actions_file)
                else:
                    serve_goals_fallback(self)
            elif path == "race-x" or path == "race-x/":
                race_file = os.path.join(STATIC_ROOT, "race-x.html")
                if os.path.exists(race_file):
                    serve_file(self, race_file)
                else:
                    serve_goals_fallback(self)
            elif segment in SPA_ROUTES or path in SPA_ROUTES:
                serve_goals_fallback(self)
            else:
                self.send_response(404)
                self.end_headers()

    def do_POST(self):
        parsed = urllib.parse.urlparse(self.path)
        path = urllib.parse.unquote(parsed.path).lstrip("/")

        if racex_disabled(path):
            send_json(self, {"ok": False, "error": "race_x_disabled"}, 404)
            return

        if path.startswith("dashboard/session"):
            send_json(self, {"ok": True, "success": True, "sessionId": None})
            return

        if path == "api" or path.startswith("api/") or path == "stream" or path.startswith("stream/"):
            proxy_to_node(self, "/" + path + (("?" + parsed.query) if parsed.query else ""), "POST")
            return

        send_json(self, {"error": "not found"}, 404)

    def do_PUT(self):
        parsed = urllib.parse.urlparse(self.path)
        path = urllib.parse.unquote(parsed.path).lstrip("/")

        if racex_disabled(path):
            send_json(self, {"ok": False, "error": "race_x_disabled"}, 404)
            return

        if path == "api" or path.startswith("api/") or path == "stream" or path.startswith("stream/"):
            proxy_to_node(self, "/" + path + (("?" + parsed.query) if parsed.query else ""), "PUT")
            return

        send_json(self, {"error": "not found"}, 404)

    def do_PATCH(self):
        parsed = urllib.parse.urlparse(self.path)
        path = urllib.parse.unquote(parsed.path).lstrip("/")

        if racex_disabled(path):
            send_json(self, {"ok": False, "error": "race_x_disabled"}, 404)
            return

        if path == "api" or path.startswith("api/") or path == "stream" or path.startswith("stream/"):
            proxy_to_node(self, "/" + path + (("?" + parsed.query) if parsed.query else ""), "PATCH")
            return

        send_json(self, {"error": "not found"}, 404)

    def do_DELETE(self):
        parsed = urllib.parse.urlparse(self.path)
        path = urllib.parse.unquote(parsed.path).lstrip("/")

        if racex_disabled(path):
            send_json(self, {"ok": False, "error": "race_x_disabled"}, 404)
            return

        if path == "api" or path.startswith("api/") or path == "stream" or path.startswith("stream/"):
            proxy_to_node(self, "/" + path + (("?" + parsed.query) if parsed.query else ""), "DELETE")
            return

        send_json(self, {"error": "not found"}, 404)


class ThreadedHTTPServer(http.server.HTTPServer):
    allow_reuse_address = True
    request_queue_size = 128

    def process_request(self, request, client_address):
        t = threading.Thread(target=self.process_request_thread, args=(request, client_address))
        t.daemon = True
        t.start()

    def process_request_thread(self, request, client_address):
        try:
            self.finish_request(request, client_address)
        except Exception:
            self.handle_error(request, client_address)
        finally:
            self.shutdown_request(request)


if __name__ == "__main__":
    os.chdir(os.path.dirname(os.path.abspath(__file__)))
    server = ThreadedHTTPServer(("0.0.0.0", PORT), DashboardHandler)
    print(f"KurdOverlay Dashboard server running on http://localhost:{PORT}")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nShutting down.")
        server.shutdown()

