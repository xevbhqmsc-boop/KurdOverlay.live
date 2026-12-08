#!/usr/bin/env python3
"""Public gateway for the KurdOverlay dashboard.

Cloudflare Tunnel exposes this one port to the internet. The gateway is a
tiny TCP router:

    GET /ws  (WebSocket upgrade)  ->  127.0.0.1:8091  (tiktok-service)
    everything else               ->  127.0.0.1:3000  (server.py)

It works on the raw byte stream, so HTTP keep-alive, chunked responses and
WebSocket frames pass through untouched. No third-party dependencies.
"""

import os
import socket
import sys
import threading

LISTEN_HOST = "127.0.0.1"
LISTEN_PORT = int(os.environ.get("GATEWAY_PORT", "8080"))

HTTP_TARGET = ("127.0.0.1", int(os.environ.get("GATEWAY_HTTP_PORT", "3000")))
WS_TARGET = ("127.0.0.1", int(os.environ.get("GATEWAY_WS_PORT", "8091")))

WS_PATHS = ("/ws", "/socket.io")
HEAD_LIMIT = 64 * 1024


def _read_head(sock):
    """Read bytes until the end of the HTTP request head (CRLFCRLF)."""
    buf = b""
    while b"\r\n\r\n" not in buf and len(buf) < HEAD_LIMIT:
        try:
            chunk = sock.recv(4096)
        except OSError:
            return buf, False
        if not chunk:
            return buf, False
        buf += chunk
    return buf, True


def _target_for(head):
    """Pick the backend from the request line (and the Upgrade header)."""
    try:
        line = head.split(b"\r\n", 1)[0].decode("latin-1")
        parts = line.split(" ")
        path = parts[1] if len(parts) > 1 else ""
    except Exception:
        return HTTP_TARGET, False

    bare = path.split("?", 1)[0]
    if bare in WS_PATHS or bare.startswith("/ws/") or bare.startswith("/socket.io"):
        return WS_TARGET, True
    if b"upgrade: websocket" in head.lower():
        return WS_TARGET, True
    return HTTP_TARGET, False


def _pump(src, dst):
    try:
        while True:
            data = src.recv(65536)
            if not data:
                break
            dst.sendall(data)
    except OSError:
        pass
    finally:
        for s in (src, dst):
            try:
                s.shutdown(socket.SHUT_RDWR)
            except OSError:
                pass


def _handle(client):
    try:
        client.setsockopt(socket.IPPROTO_TCP, socket.TCP_NODELAY, 1)
        client.settimeout(30)
        head, ok = _read_head(client)
        if not head:
            client.close()
            return

        target, is_ws = _target_for(head)
        try:
            upstream = socket.create_connection(target, timeout=15)
        except OSError:
            # Backend is down: answer with a plain 502 instead of a silent EOF so
            # the browser (and cloudflared) sees a real HTTP response.
            if not is_ws:
                try:
                    client.sendall(
                        b"HTTP/1.1 502 Bad Gateway\r\n"
                        b"Content-Type: text/plain; charset=utf-8\r\n"
                        b"Content-Length: 0\r\n"
                        b"Connection: close\r\n\r\n"
                    )
                except OSError:
                    pass
            client.close()
            return
        upstream.setsockopt(socket.IPPROTO_TCP, socket.TCP_NODELAY, 1)
        upstream.settimeout(None if is_ws else 120)
        client.settimeout(None if is_ws else 120)

        upstream.sendall(head)
        t = threading.Thread(target=_pump, args=(client, upstream), daemon=True)
        t.start()
        _pump(upstream, client)
        t.join(timeout=5)
    except Exception:
        pass
    finally:
        try:
            client.close()
        except OSError:
            pass


def main():
    srv = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    srv.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
    srv.bind((LISTEN_HOST, LISTEN_PORT))
    srv.listen(256)
    print(
        "gateway listening on %s:%d (http -> %s, ws -> %s)"
        % (LISTEN_HOST, LISTEN_PORT, HTTP_TARGET, WS_TARGET),
        flush=True,
    )
    while True:
        try:
            client, _addr = srv.accept()
        except KeyboardInterrupt:
            break
        except OSError:
            continue
        threading.Thread(target=_handle, args=(client,), daemon=True).start()


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        sys.exit(0)
