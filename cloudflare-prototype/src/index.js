import { TikTokLive } from '@tiktool/live';

function json(data, status = 200) {
  return Response.json(data, { status });
}

async function handleSettings(request, env) {
  const url = new URL(request.url);

  if (request.method === 'GET') {
    const key = url.searchParams.get('key');
    if (!key) return json({ error: 'missing_key' }, 400);

    const row = await env.DB.prepare('SELECT value FROM kv WHERE key = ?')
      .bind(key)
      .first();
    if (!row) return json({ value: null });

    try {
      return json({ value: JSON.parse(row.value) });
    } catch (error) {
      console.error('Stored setting is invalid JSON:', error);
      return json({ error: 'invalid_stored_value' }, 500);
    }
  }

  if (request.method === 'POST') {
    let body;
    try {
      body = await request.json();
    } catch {
      return json({ error: 'invalid_json' }, 400);
    }
    if (!body || typeof body.key !== 'string' || !body.key || !Object.hasOwn(body, 'value')) {
      return json({ error: 'invalid_settings' }, 400);
    }

    const value = JSON.stringify(body.value);
    await env.DB.prepare(
      'INSERT INTO kv (key, value, updated_at) VALUES (?, ?, ?) ' +
      'ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at'
    ).bind(body.key, value, Date.now()).run();
    return json({ ok: true });
  }

  return json({ error: 'method_not_allowed' }, 405);
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === '/api/status' && request.method === 'GET') {
      return json({ ok: true, runtime: 'cloudflare-workers', tiktokSdkImported: typeof TikTokLive === 'function' });
    }

    if (url.pathname === '/api/widget/settings') {
      return handleSettings(request, env);
    }

    if (url.pathname === '/ws') {
      const id = env.LIVE_HUB.idFromName('prototype');
      return env.LIVE_HUB.get(id).fetch(request);
    }

    return env.ASSETS.fetch(request);
  },
};

export class LiveHub {
  constructor(ctx) {
    this.ctx = ctx;
  }

  async fetch(request) {
    if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') {
      return new Response('Expected WebSocket upgrade', { status: 426 });
    }
    const pair = new WebSocketPair();
    const client = pair[0];
    const server = pair[1];
    this.ctx.acceptWebSocket(server);
    server.send(JSON.stringify({ type: 'connected', data: { prototype: true } }));
    return new Response(null, { status: 101, webSocket: client });
  }

  webSocketMessage(socket, message) {
    socket.send(JSON.stringify({ type: 'echo', data: String(message) }));
  }
}
