/**
 * KurdOverlay Desktop - Unified Server
 * Combines static file serving, API endpoints, and TikTok LIVE service
 */

const express = require('express');
const http = require('http');
const { WebSocketServer, WebSocket } = require('ws');
const fs = require('fs');
const path = require('path');
const { URL } = require('url');

// === Load .env (without dotenv dependency) ===
try {
  const envPath = path.join(__dirname, '.env');
  if (fs.existsSync(envPath)) {
    for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const eq = trimmed.indexOf('=');
      if (eq === -1) continue;
      const key = trimmed.slice(0, eq).trim();
      let val = trimmed.slice(eq + 1).trim();
      if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
        val = val.slice(1, -1);
      }
      if (!(key in process.env)) process.env[key] = val;
    }
  }
} catch (e) {
  console.error('[ENV] Failed to load .env:', e.message);
}

// === Configuration ===
const PORT = parseInt(process.env.PORT || '3000', 10);
const APP_DATA = process.env.APP_DATA || path.join(__dirname, '..', 'tikoverlay.live');
const USER_DATA = process.env.USER_DATA || path.join(__dirname, '..', 'data');
const SUPPORTERS_FILE = path.join(__dirname, '..', 'supporters_data.json');
const ALERT_CATALOG_FILE = path.join(__dirname, '..', 'alert_catalog.json');

// === Express App ===
const app = express();
app.use(express.json());

// CORS
app.use((req, res, next) => {
  res.header('Access-Control-Allow-Origin', '*');
  res.header('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
  res.header('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Requested-With');
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  next();
});

// === Data Store ===
const widgetSettingsStore = {};
const WIDGET_SETTINGS_KEYS = new Set([
  'top_likes', 'top_gifters', 'social-rotator', 'latest-events',
  'like-overlay', 'follow-overlay', 'like-goal', 'follow-goal',
  'gift-goal', 'donation-goal', 'heart-me-goal',
]);

const SPA_ROUTES = new Set([
  'top-likes', 'top-gifters', 'overlays', 'goals', 'actions',
  'donation-alerts', 'chat', 'bot-chat', 'music-player',
  'social-media', 'challenges',
  'link-scenes', 'latest-events', 'stats', 'account',
  'store', 'alert-store',
  'features', 'pricing', 'guides', 'faq', 'terms', 'privacy',
]);

function loadSupporters() {
  try {
    if (fs.existsSync(SUPPORTERS_FILE)) {
      const data = fs.readFileSync(SUPPORTERS_FILE, 'utf-8');
      // Remove BOM if present
      const clean = data.charCodeAt(0) === 0xFEFF ? data.slice(1) : data;
      return JSON.parse(clean);
    }
  } catch (e) {
    console.error('[DATA] Error loading supporters:', e.message);
  }
  return [];
}

function saveSupporters(data) {
  fs.writeFileSync(SUPPORTERS_FILE, JSON.stringify(data, null, 2), 'utf-8');
}

function loadAlertCatalog() {
  try {
    if (fs.existsSync(ALERT_CATALOG_FILE)) {
      return JSON.parse(fs.readFileSync(ALERT_CATALOG_FILE, 'utf-8'));
    }
  } catch (e) {
    console.error('[DATA] Error loading alerts:', e.message);
  }
  return [];
}

// === SQLite Database (node:sqlite - zero dependency) ===
let db = null;
try {
  const { DatabaseSync } = require('node:sqlite');
  const DB_FILE = path.join(USER_DATA, 'tikflux.db');
  db = new DatabaseSync(DB_FILE);
  db.exec(`
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS kv (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS goal_progress (
      key TEXT PRIMARY KEY,
      current REAL NOT NULL DEFAULT 0,
      target REAL NOT NULL DEFAULT 0,
      updated_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS latest_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      event_type TEXT NOT NULL,
      payload TEXT NOT NULL,
      ts INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS comments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      unique_id TEXT,
      nickname TEXT,
      avatar TEXT,
      text TEXT,
      ts INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS donations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      amount REAL NOT NULL,
      currency TEXT DEFAULT 'USD',
      note TEXT DEFAULT '',
      ts INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS bot_messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      text TEXT NOT NULL,
      from_bot INTEGER NOT NULL DEFAULT 1,
      ts INTEGER NOT NULL
    );
  `);
  console.log('[DB] SQLite ready:', DB_FILE);
} catch (e) {
  console.error('[DB] SQLite unavailable, falling back to in-memory:', e.message);
}

function dbOk() { return !!db; }

function kvGet(key, def = null) {
  if (!db) return widgetSettingsStore[key] !== undefined ? widgetSettingsStore[key] : def;
  try {
    const row = db.prepare('SELECT value FROM kv WHERE key = ?').get(key);
    return row ? JSON.parse(row.value) : def;
  } catch (e) {
    console.error('[DB] kvGet error:', e.message);
    return def;
  }
}

function kvSet(key, value) {
  try {
    const json = JSON.stringify(value);
    if (db) {
      db.prepare('INSERT INTO kv (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at').run(key, json, Date.now());
    } else {
      widgetSettingsStore[key] = value;
    }
    return true;
  } catch (e) {
    console.error('[DB] kvSet error:', e.message);
    return false;
  }
}

function kvDel(key) {
  try {
    if (db) db.prepare('DELETE FROM kv WHERE key = ?').run(key);
    else delete widgetSettingsStore[key];
  } catch (e) { console.error('[DB] kvDel error:', e.message); }
}

function goalGetAll() {
  const out = {};
  for (const g of GOAL_TYPES) {
    const key = 'goal:' + g.key;
    if (db) {
      const row = db.prepare('SELECT current, target FROM goal_progress WHERE key = ?').get(key);
      out[g.key] = { key: g.key, label: g.label, current: row ? Number(row.current) : 0, target: row ? Number(row.target) : g.defaultTarget };
    } else {
      out[g.key] = { key: g.key, label: g.label, current: 0, target: g.defaultTarget };
    }
  }
  return out;
}

function goalSet(key, current, target) {
  try {
    if (db) {
      db.prepare('INSERT INTO goal_progress (key, current, target, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(key) DO UPDATE SET current = excluded.current, target = excluded.target, updated_at = excluded.updated_at').run('goal:' + key, Number(current) || 0, Number(target) || 0, Date.now());
    }
  } catch (e) { console.error('[DB] goalSet error:', e.message); }
}

function goalAdd(key, amount) {
  const g = goalGetAll()[key];
  if (!g) return null;
  const nxt = Math.max(0, (Number(g.current) || 0) + (Number(amount) || 0));
  goalSet(key, nxt, g.target);
  return { ...g, current: nxt };
}

function pushLatestEvent(eventType, eventData) {
  const payload = { eventType, event: rewriteAvatars(eventData), ts: Date.now() };
  try {
    if (db) {
      db.prepare('INSERT INTO latest_events (event_type, payload, ts) VALUES (?, ?, ?)').run(eventType, JSON.stringify(payload), Date.now());
      db.prepare('DELETE FROM latest_events WHERE id NOT IN (SELECT id FROM latest_events ORDER BY id DESC LIMIT 300)').run();
    }
  } catch (e) { console.error('[DB] pushLatestEvent error:', e.message); }
  broadcast('latest_event_update', payload);
  return payload;
}

function getLatestEvents(limit = 50, type = null) {
  if (!db) return [];
  try {
    if (type) {
      return db.prepare('SELECT payload FROM (SELECT id, payload FROM latest_events WHERE event_type = ? ORDER BY id DESC LIMIT ?) ORDER BY id ASC').all(type, Number(limit) || 50).map(r => JSON.parse(r.payload));
    }
    return db.prepare('SELECT payload FROM (SELECT id, payload FROM latest_events ORDER BY id DESC LIMIT ?) ORDER BY id ASC').all(Number(limit) || 50).map(r => JSON.parse(r.payload));
  } catch (e) { console.error('[DB] getLatestEvents:', e.message); return []; }
}

function pushComment(comment) {
  try {
    if (db) db.prepare('INSERT INTO comments (unique_id, nickname, avatar, text, ts) VALUES (?, ?, ?, ?, ?)').run(comment.uniqueId || '', comment.nickname || '', comment.avatar || '', comment.text || '', Date.now());
  } catch (e) { console.error('[DB] pushComment:', e.message); }
}

function getComments(limit = 100) {
  if (!db) return [];
  try {
    return db.prepare('SELECT * FROM (SELECT * FROM comments ORDER BY id DESC LIMIT ?) ORDER BY id ASC').all(Number(limit) || 100);
  } catch (e) { console.error('[DB] getComments:', e.message); return []; }
}

function pushDonation(d) {
  try {
    if (db) db.prepare('INSERT INTO donations (name, amount, currency, note, ts) VALUES (?, ?, ?, ?, ?)').run(d.name || 'Anonymous', Number(d.amount) || 0, d.currency || 'USD', d.note || '', Date.now());
    return true;
  } catch (e) { console.error('[DB] pushDonation:', e.message); return false; }
}

function getDonations(limit = 50) {
  if (!db) return [];
  try {
    return db.prepare('SELECT * FROM (SELECT * FROM donations ORDER BY id DESC LIMIT ?) ORDER BY id ASC').all(Number(limit) || 50);
  } catch (e) { console.error('[DB] getDonations:', e.message); return []; }
}

function pushBotMessage(text, fromBot = true) {
  try {
    if (db) db.prepare('INSERT INTO bot_messages (text, from_bot, ts) VALUES (?, ?, ?)').run(String(text), fromBot ? 1 : 0, Date.now());
  } catch (e) { console.error('[DB] pushBotMessage:', e.message); }
}

function getBotMessages(limit = 100) {
  if (!db) return [];
  try {
    return db.prepare('SELECT * FROM (SELECT * FROM bot_messages ORDER BY id DESC LIMIT ?) ORDER BY id ASC').all(Number(limit) || 100);
  } catch (e) { console.error('[DB] getBotMessages:', e.message); return []; }
}

function bumpStats(field, amount = 1) {
  const stats = kvGet('stats', { viewers: 0, likes: 0, follows: 0, gifts: 0, comments: 0, shares: 0, startedAt: Date.now() });
  stats[field] = (stats[field] || 0) + amount;
  kvSet('stats', stats);
  broadcast('stats_update', stats);
  return stats;
}

// === Section Registry (all 14) ===
const SECTIONS = [
  { id: 'latest-events', name: 'آخر الأحداث', path: '/widgets/latest-events/?path=index', defaultEnabled: true },
  { id: 'stats', name: 'الإحصائيات', path: '/widgets/viewer-count/?path=index', defaultEnabled: true },
  { id: 'top', name: 'Top', path: '/widgets/top-likes/?path=index', defaultEnabled: true },
  { id: 'goals', name: 'الأهداف', path: '/widgets/goals/?path=index', defaultEnabled: true },
  { id: 'actions', name: 'الإجراءات', path: '/widgets/Actions-slider/', defaultEnabled: true },
  { id: 'donation-alerts', name: 'تنبيهات التبرعات', path: '/donation-alerts.html', defaultEnabled: false },
  { id: 'comments', name: 'التعليقات', path: '/widgets/chat-comments/', defaultEnabled: true },
  { id: 'bot-chat', name: 'Bot Chat', path: '/widgets/all-sections/?sec=bot-chat', defaultEnabled: false },
  { id: 'music', name: 'مشغل الموسيقى', path: '/widgets/all-sections/?sec=music', defaultEnabled: false },
  { id: 'social', name: 'السوشيال ميديا', path: '/widgets/social-rotator/social-rotator.html', defaultEnabled: false },
  { id: 'challenges', name: 'التحديات', path: '/widgets/challenges/?path=index', defaultEnabled: true },
  { id: 'links', name: 'تجميع الروابط', path: '/link-scenes.html', defaultEnabled: false },
];
const SECTION_KEYS = new Set(SECTIONS.map(s => s.id));

function getOverlayConfig() {
  let cfg = kvGet('overlay_config', null);
  if (!cfg || typeof cfg !== 'object' || !cfg.sections) {
    const sections = {};
    for (const s of SECTIONS) sections[s.id] = { enabled: s.defaultEnabled, hidden: false, order: SECTIONS.indexOf(s) };
    cfg = { sections, updatedAt: Date.now() };
  }
  // ensure completeness
  let dirty = false;
  for (const s of SECTIONS) {
    if (!cfg.sections[s.id]) { cfg.sections[s.id] = { enabled: s.defaultEnabled, hidden: false, order: SECTIONS.indexOf(s) }; dirty = true; }
  }
  if (dirty) { cfg.updatedAt = Date.now(); kvSet('overlay_config', cfg); }
  return cfg;
}

function setSectionEnabled(sectionId, enabled, extra = {}) {
  const cfg = getOverlayConfig();
  if (!cfg.sections[sectionId]) cfg.sections[sectionId] = { enabled: true, hidden: false, order: SECTIONS.length };
  cfg.sections[sectionId] = { ...cfg.sections[sectionId], enabled: !!enabled, ...extra };
  cfg.updatedAt = Date.now();
  kvSet('overlay_config', cfg);
  broadcast('overlay_config_update', cfg);
  return cfg;
}

function broadcastOverlayConfig() {
  broadcast('overlay_config_update', getOverlayConfig());
}

function getWidgetSettings(key, fallback = {}) {
  const stored = kvGet('widget:' + key, null);
  return (stored && typeof stored === 'object') ? stored : fallback;
}

function setWidgetSettings(key, settings) {
  const merged = { ...(getWidgetSettings(key, {})), ...(settings || {}), updatedAt: Date.now() };
  kvSet('widget:' + key, merged);
  broadcast('widget_settings_update', { key, settings: merged });
  return merged;
}

const GOAL_TYPES = [
  { key: 'like', label: 'الإعجابات', defaultTarget: 5000 },
  { key: 'follow', label: 'المتابعون', defaultTarget: 1000 },
  { key: 'gift', label: 'الهدايا (ماس)', defaultTarget: 500 },
  { key: 'donation', label: 'التبرعات ($)', defaultTarget: 100 },
  { key: 'heart-me', label: 'Heart Me', defaultTarget: 1000 },
];

// === Goal widgets (dashboard settings <-> overlay widgets) ===
// Every goal widget hydrates from GET /api/widget/<widget>/:uid/settings and then
// listens for `<event>_update` / `<event>_settings` / `<event>_reset` over the WS.
const GOAL_WIDGETS = {
  like: {
    widget: 'like-goal',
    event: 'like_goal',
    defaults: { goal_value: 5000, goal_color: '#ff1515', theme_key: 'bar', goal_title: 'Like Goal', goal_font: 'thmanyah_sans' },
  },
  follow: {
    widget: 'follow-goal',
    event: 'follow_goal',
    defaults: { goal_value: 1000, goal_color: '#0011ff', theme_key: 'bar', goal_title: 'Follow Goal', goal_font: 'thmanyah_sans', count_mode: 'session' },
  },
  gift: {
    widget: 'gift-goal',
    event: 'gift_goal',
    defaults: { goal_value: 1000, goal_color: '#FFD700', theme_key: 'bar', goal_title: 'Gift Goal', goal_font: 'thmanyah_sans' },
  },
  donation: {
    widget: 'donation-goal',
    event: 'donation_goal',
    defaults: { goal_value: 500, goal_color: '#22C55E', theme_key: 'bar', goal_title: 'Donation Goal', goal_font: 'thmanyah_sans', start_amount: 0 },
  },
  'heart-me': {
    widget: 'heart-me-goal',
    event: 'heart_me_goal',
    defaults: { goal_value: 1000 },
  },
};

function goalWidgetKeyFromParam(value) {
  const raw = String(value || '').toLowerCase();
  if (raw === 'heart-me-goal') return 'heart-me';
  if (raw === 'follow-goal') return 'follow';
  if (raw === 'like-goal') return 'like';
  if (raw === 'gift-goal') return 'gift';
  if (raw === 'donation-goal') return 'donation';
  return GOAL_WIDGETS[raw] ? raw : null;
}

function toPositiveInt(value, fallback) {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? Math.round(n) : fallback;
}

function toNonNegativeInt(value, fallback) {
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? Math.round(n) : fallback;
}

// Reads the stored widget settings and merges them with the live progress row.
// Response is flat (the dashboard and the widgets both read root fields).
function getGoalSettings(key) {
  const meta = GOAL_WIDGETS[key];
  if (!meta) return null;
  const g = goalGetAll()[key] || {};
  const stored = getWidgetSettings(meta.widget, {});
  const defaults = { ...meta.defaults };
  const fallbackTarget = Number(g.target) > 0 ? Number(g.target) : defaults.goal_value;
  const out = {
    goal_value: toPositiveInt(stored.goal_value, fallbackTarget || defaults.goal_value),
    current_value: Number(g.current) || 0,
  };
  if (key === 'heart-me') return out;
  out.goal_color = normalizeHexColor(stored.goal_color, defaults.goal_color);
  out.theme_key = String(stored.theme_key || defaults.theme_key || 'bar');
  out.goal_title = (typeof stored.goal_title === 'string' && stored.goal_title.trim())
    ? stored.goal_title.trim().slice(0, 160)
    : defaults.goal_title;
  out.goal_font = (typeof stored.goal_font === 'string' && stored.goal_font)
    ? stored.goal_font
    : defaults.goal_font;
  if (key === 'follow') out.count_mode = stored.count_mode === 'total' ? 'total' : 'session';
  if (key === 'donation') {
    out.start_amount = toNonNegativeInt(stored.start_amount, 0);
    out.month_key = (typeof stored.month_key === 'string' && stored.month_key) ? stored.month_key : null;
  }
  return out;
}

function broadcastGoalSettings(key, settings) {
  const meta = GOAL_WIDGETS[key];
  if (!meta) return;
  const g = goalGetAll()[key] || {};
  const payload = { ...(settings || {}), current_value: Number(g.current) || 0, roomId: currentStreamerId || null };
  broadcast(meta.event + '_settings', payload);
}

function saveGoalSettings(key, body) {
  const meta = GOAL_WIDGETS[key];
  if (!meta) return null;
  const prev = getGoalSettings(key);
  const b = (body && typeof body === 'object') ? body : {};
  const next = { ...prev };

  if (b.goal_value !== undefined) next.goal_value = toPositiveInt(b.goal_value, prev.goal_value);

  if (key !== 'heart-me') {
    if (b.goal_color !== undefined) next.goal_color = normalizeHexColor(b.goal_color, prev.goal_color);
    if (b.theme_key !== undefined) next.theme_key = String(b.theme_key || prev.theme_key || 'bar');
    if (b.goal_title !== undefined) {
      const title = String(b.goal_title || '').trim();
      next.goal_title = title ? title.slice(0, 160) : prev.goal_title;
    }
    if (b.goal_font !== undefined) next.goal_font = String(b.goal_font || prev.goal_font);
    if (key === 'follow' && b.count_mode !== undefined) {
      next.count_mode = b.count_mode === 'total' ? 'total' : 'session';
    }
    if (key === 'donation') {
      if (b.start_amount !== undefined) {
        next.start_amount = Math.min(toNonNegativeInt(b.start_amount, prev.start_amount || 0), next.goal_value);
      }
      if (b.month_key !== undefined) {
        next.month_key = (typeof b.month_key === 'string' && b.month_key) ? b.month_key : null;
      }
    }
  }

  const stored = { ...next };
  delete stored.current_value;
  setWidgetSettings(meta.widget, stored);

  // Changing the donation start amount restarts that goal from the new value.
  let current = Number(goalGetAll()[key]?.current) || 0;
  if (key === 'donation' && b.start_amount !== undefined && next.start_amount !== prev.start_amount) {
    current = next.start_amount;
  }
  goalSet(key, current, next.goal_value);

  broadcastGoalSettings(key, next);
  broadcastGoals(key);
  return { ...next, current_value: current };
}

function broadcastGoals(changedKey) {
  const goals = goalGetAll();
  broadcast('goal_progress_update', { goals, changed: changedKey || null, ts: Date.now() });
  const keys = (changedKey && GOAL_WIDGETS[changedKey]) ? [changedKey] : Object.keys(GOAL_WIDGETS);
  for (const key of keys) {
    const meta = GOAL_WIDGETS[key];
    const g = goals[key] || {};
    const payload = {
      current_value: Number(g.current) || 0,
      goal_value: Number(g.target) || 0,
      ts: Date.now(),
    };
    if (key === 'donation') {
      const settings = getGoalSettings('donation');
      payload.month_key = settings ? settings.month_key : null;
    }
    broadcast(meta.event + '_update', payload);
  }
  return goals;
}

function isHeartMeGift(name, giftId) {
  if (String(giftId || '') === '17423') return true;
  const text = String(name || '').trim().toLowerCase();
  return text === 'heart me' || text === 'heartme' || text === 'heart-me' || text.includes('heart me');
}

function rewardCoinsForEvent(user, amount) {
  if (!amount || amount <= 0) return;
  const coins = Number(kvGet('coinjar:coins', 0)) + Number(amount);
  kvSet('coinjar:coins', coins);
  broadcast('coin_jar_update', { coins, target: kvGet('coinjar:target', 1000), user: user || null });
}

// === Gift overlays fan-out (coin jar / firework) ===
// The TikTok library emits gift data at the top level:
// { type:'gift', user, giftId, giftName, diamondCount, repeatCount, giftImageUrl }
function broadcastGiftOverlays(data) {
  if (!data || typeof data !== 'object') return null;
  const user = data.user || data.sender || data;
  const repeatCount = Math.max(1, Number(data.repeatCount ?? data.repeat_count ?? 1) || 1);
  const diamondCount = Number(data.diamondCount ?? data.diamond_count ?? 0) || 0;
  const giftId = data.giftId != null ? String(data.giftId)
    : (data.gift && data.gift.id != null ? String(data.gift.id) : '');
  const giftName = data.giftName
    || (data.gift && (data.gift.name || data.gift.nameInLocalized))
    || 'Gift';
  const giftImageUrl = data.giftImageUrl || data.giftPictureUrl
    || (data.gift && (data.gift.image || data.gift.giftImageUrl)) || '';
  const avatar = proxyAvatarUrl(getUserAvatar(user) || '');
  const nickname = user.nickname || user.uniqueId || 'Anonymous';
  const uniqueId = user.uniqueId || '';

  broadcast('coin_jar_gift', {
    giftPictureUrl: giftImageUrl,
    value: diamondCount || 1,
    repeatCount,
    giftName,
    username: nickname,
    avatarUrl: avatar,
    sender: { nickname, uniqueId, avatar },
    user,
    roomId: currentStreamerId || null,
  });

  broadcast('firework_gift', {
    giftCount: repeatCount,
    giftName,
    giftImageUrl,
    sender: { nickname, uniqueId, avatar },
    user,
  });

  return { user, nickname, avatar, uniqueId, giftId, giftName, giftImageUrl, diamondCount, repeatCount };
}

function broadcastAllTops() {
  const top10Likes = [...likeLeaderboard.values()].sort((a, b) => b.score - a.score).slice(0, 10);
  const top50Gifts = [...giftLeaderboard.values()].sort((a, b) => b.score - a.score).slice(0, 50);
  const combined = new Map();
  for (const e of top10Likes) combined.set(e.uniqueId, { ...e, likeScore: e.score, giftScore: 0 });
  for (const e of top50Gifts) {
    if (combined.has(e.uniqueId)) combined.get(e.uniqueId).giftScore = e.score;
    else combined.set(e.uniqueId, { ...e, likeScore: 0, giftScore: e.score });
  }
  const top3 = [...combined.values()].sort((a, b) => (b.likeScore + b.giftScore) - (a.likeScore + a.giftScore)).slice(0, 3);
  const supporters = loadSupporters().sort((a, b) => (b.diamonds || 0) - (a.diamonds || 0)).slice(0, 50);
  broadcastToAll('top_likes_update', { top10: top10Likes });
  broadcastToAll('top_gifters_update', { top50: top50Gifts });
  broadcastToAll('leaderboard_update', { topLikes: top10Likes, topGifts: top50Gifts, topCombined: top3 });

  broadcastToAll('top_supporters_update', { top50: supporters });
}

// === API Routes ===

// Config endpoint
app.get('/config', (req, res) => {
  res.json({
    supabaseUrl: 'https://placeholder.supabase.co',
    supabaseAnonKey: 'placeholder-key',
    apiUrl: `http://localhost:${PORT}`,
    edgeWsUrl: 'ws://localhost:8091/ws',
    paypalClientId: '',
    paypalMode: 'sandbox',
    paypalPlanIds: {},
  });
});

// Session/Auth
app.get('/api/session', (req, res) => {
  res.json({
    ok: true,
    session: {
      authenticated: true,
      user: { id: '550e8400-e29b-41d4-a716-446655440000', email: 'local@tikflux.local' }
    }
  });
});

app.get('/api/subscriptions/status', (req, res) => {
  res.json({
    ok: true,
    hasActiveSubscription: true,
    subscription: { id: 'local', plan: 'pro', status: 'active' }
  });
});

app.get('/api/user/profile', (req, res) => {
  res.json({
    ok: true,
    user: {
      id: '550e8400-e29b-41d4-a716-446655440000',
      email: 'local@tikflux.local',
      user_metadata: { name: 'KurdOverlay User' }
    }
  });
});

app.get('/api/ban-status', (req, res) => {
  res.json({ ok: true, banned: false });
});

// Widget settings (DB-backed, broadcast to overlays)
// Clients (dashboard bundles + ThemeLoader) read the fields from the ROOT of the
// response (res.theme, res.visibleRanks, ...) while some older callers expect the
// nested `settings` object, so send both shapes.
function sendWidgetSettings(res, key, settings) {
  const s = settings && typeof settings === 'object' && !Array.isArray(settings) ? settings : {};
  res.json({ ...s, ok: true, success: true, key, settings: s });
}

app.get('/api/widget/settings', (req, res) => {
  const key = req.query.widget;
  if (key) {
    sendWidgetSettings(res, key, getWidgetSettings(key));
  } else {
    res.json({ ok: true, success: true, settings: {} });
  }
});

app.get('/api/widget/settings/:key', (req, res) => {
  const key = req.params.key;
  sendWidgetSettings(res, key, getWidgetSettings(key));
});

app.post('/api/widget/settings', (req, res) => {
  const key = (req.body.widget || req.body.key || '').toString();
  const body = { ...req.body };
  if (key) {
    delete body.widget; delete body.key;
    sendWidgetSettings(res, key, setWidgetSettings(key, body));
  } else {
    res.status(400).json({ ok: false, success: false, error: 'widget key required' });
  }
});

app.post('/api/widget/settings/:key', (req, res) => {
  const key = req.params.key;
  sendWidgetSettings(res, key, setWidgetSettings(key, req.body));
});

app.put('/api/widget/settings/:key', (req, res) => {
  const key = req.params.key;
  sendWidgetSettings(res, key, setWidgetSettings(key, req.body));
});

app.delete('/api/widget/settings/:key', (req, res) => {
  kvDel('widget:' + req.params.key);
  broadcast('widget_settings_update', { key: req.params.key, settings: {} });
  res.json({ ok: true, key: req.params.key });
});

// === Coin Jar theme settings (dashboard modal + widget hydrate) ===
const COIN_JAR_DEFAULT_ACCENT = '#fe70d3';

function normalizeCoinJarTheme(value) {
  const key = String(value || '').trim().toLowerCase();
  return key === 'sakura' ? 'sakura' : 'classic';
}

function normalizeHexColor(value, fallback) {
  const text = String(value || '').trim();
  if (/^#[0-9a-f]{6}$/i.test(text)) return text.toLowerCase();
  if (/^#[0-9a-f]{3}$/i.test(text)) {
    const n = text.slice(1).toLowerCase();
    return `#${n[0]}${n[0]}${n[1]}${n[1]}${n[2]}${n[2]}`;
  }
  return fallback;
}

function getCoinJarSettings() {
  const stored = getWidgetSettings('coin-jar', {});
  return {
    theme_key: normalizeCoinJarTheme(stored.theme_key ?? stored.themeKey),
    accent_color: normalizeHexColor(stored.accent_color ?? stored.accentColor, COIN_JAR_DEFAULT_ACCENT),
    show_score: stored.show_score ?? stored.showScore ?? true,
  };
}

app.get('/api/widget/coin-jar/:uid/settings', (req, res) => {
  res.json({ ok: true, success: true, ...getCoinJarSettings() });
});

app.post('/api/widget/coin-jar/:uid/theme', (req, res) => {
  const body = req.body || {};
  const next = {
    theme_key: normalizeCoinJarTheme(body.theme_key ?? body.themeKey),
    accent_color: normalizeHexColor(body.accent_color ?? body.accentColor, COIN_JAR_DEFAULT_ACCENT),
    show_score: body.show_score ?? body.showScore ?? true,
  };
  setWidgetSettings('coin-jar', next);
  broadcast('coin_jar_settings', next);
  res.json({ ok: true, success: true, ...next });
});

app.post('/api/widget/coin-jar/:uid/reset', (req, res) => {
  kvSet('coinjar:coins', 0);
  broadcast('coin_jar_reset', { roomId: currentStreamerId || null });
  broadcast('coin_jar_update', { coins: 0, target: kvGet('coinjar:target', 1000) });
  res.json({ ok: true, success: true, coins: 0 });
});

// === Total Follow snapshot (live follower count from the connected room) ===
function getTotalFollowSnapshot() {
  const info = kvGet('room:info', null) || {};
  const base = Number(info.followerCount) || 0;
  const live = Number(kvGet('total_follow:count', base));
  const totalFollowers = Number.isFinite(live) && live > 0 ? live : base;
  return {
    nickname: info.nickname || currentStreamerId || '',
    avatar: proxyAvatarUrl(info.avatar || ''),
    totalFollowers,
  };
}

app.get('/api/widget/total-follow/snapshot', (req, res) => {
  res.json({ ok: true, success: true, source: 'api', data: getTotalFollowSnapshot() });
});

// === Link Scenes (scene builder -> OBS overlay) =============================
// The dashboard scene builder talks to /api/widget/scene/settings.
//   GET  ?scene=N                                  -> { ok, sceneIndex, settings: <scene> }
//   POST { settings, scene, redisOnly?, persistNow? }
// There are 5 scenes (1..5). `redisOnly` (live preview) updates the in-memory
// cache and notifies overlays, but only a normal/manual save is written to disk.
// IMPORTANT: these routes must stay registered BEFORE the generic
// `/api/widget/:key/settings` alias below, otherwise that alias swallows them.
const SCENE_MIN_INDEX = 1;
const SCENE_MAX_INDEX = 5;
const SCENE_MAX_LAYERS = 12;

function sceneClampInt(value, min, max, fallback) {
  const n = Number(value);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.round(n))) : fallback;
}

function sceneIndexFromParam(value) {
  const n = Number(value);
  return Number.isInteger(n) && n >= SCENE_MIN_INDEX && n <= SCENE_MAX_INDEX ? n : SCENE_MIN_INDEX;
}

function defaultSceneSettings() {
  return { version: 1, name: 'default', canvas: { width: 1920, height: 1080 }, layers: [] };
}

function normalizeSceneSettings(input) {
  const s = (input && typeof input === 'object') ? input : {};
  const canvas = (s.canvas && typeof s.canvas === 'object') ? s.canvas : {};
  const layers = Array.isArray(s.layers) ? s.layers : [];
  return {
    version: Number(s.version) || 1,
    name: (typeof s.name === 'string' && s.name.trim()) ? s.name.trim() : 'default',
    canvas: {
      width: sceneClampInt(canvas.width, 640, 3840, 1920),
      height: sceneClampInt(canvas.height, 360, 2160, 1080),
    },
    layers: layers
      .filter((l) => l && typeof l === 'object' && typeof l.widgetKey === 'string' && l.widgetKey.trim())
      .slice(0, SCENE_MAX_LAYERS)
      .map((l) => ({ ...l })),
  };
}

let sceneStoreCache = null;

function getSceneStore() {
  if (sceneStoreCache) return sceneStoreCache;
  const raw = kvGet('widget:scene', null);
  const store = { sceneIndex: SCENE_MIN_INDEX, scenes: {}, updatedAt: Date.now() };
  if (raw && typeof raw === 'object' && raw.scenes && typeof raw.scenes === 'object') {
    store.sceneIndex = sceneIndexFromParam(raw.sceneIndex);
    for (const [idx, scene] of Object.entries(raw.scenes)) {
      const n = Number(idx);
      if (Number.isInteger(n) && n >= SCENE_MIN_INDEX && n <= SCENE_MAX_INDEX) {
        store.scenes[String(n)] = normalizeSceneSettings(scene);
      }
    }
  } else if (raw && typeof raw === 'object') {
    // Migrate the legacy shape written by the generic settings alias:
    // { settings: { version, canvas, layers }, scene, redisOnly, persistNow, ... }
    const candidate = (raw.settings && typeof raw.settings === 'object') ? raw.settings : raw;
    if (Array.isArray(candidate.layers)) {
      const idx = sceneIndexFromParam(raw.scene);
      store.scenes[String(idx)] = normalizeSceneSettings(candidate);
      store.sceneIndex = idx;
    }
  }
  sceneStoreCache = store;
  return sceneStoreCache;
}

function persistSceneStore() {
  if (sceneStoreCache) kvSet('widget:scene', sceneStoreCache);
}

app.get('/api/widget/scene/settings', (req, res) => {
  const store = getSceneStore();
  // No `scene` query means scene 1 (the dashboard omits it for scene 1).
  const idx = req.query.scene !== undefined ? sceneIndexFromParam(req.query.scene) : SCENE_MIN_INDEX;
  const settings = store.scenes[String(idx)] || defaultSceneSettings();
  res.json({
    ok: true, success: true,
    sceneIndex: idx,
    settings,
    scenes: Object.keys(store.scenes),
  });
});

app.post('/api/widget/scene/settings', (req, res) => {
  const body = req.body || {};
  const store = getSceneStore();
  const idx = sceneIndexFromParam(body.scene);
  const scene = normalizeSceneSettings(body.settings);
  store.scenes[String(idx)] = scene;
  store.sceneIndex = idx;
  store.updatedAt = Date.now();
  const redisOnly = body.redisOnly === true;
  if (!redisOnly || body.persistNow === true) persistSceneStore();
  broadcast('scene_updated', { sceneIndex: idx, redisOnly, ts: Date.now() });
  res.json({ ok: true, success: true, sceneIndex: idx, settings: scene });
});

// Alias: /api/widget/<key>/settings
// === Gift Gallery widget ===
const GIFT_GALLERY_FILE = path.join(USER_DATA, 'gift-gallery.json');
const GIFT_GALLERY_PROGRESS_KEY = 'widget:gift-gallery-progress';

function giftGalleryConfig() {
  try {
    if (fs.existsSync(GIFT_GALLERY_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(GIFT_GALLERY_FILE, 'utf-8'));
      if (parsed && typeof parsed === 'object') return parsed;
    }
  } catch (e) { console.error('[gift-gallery] config read failed:', e.message); }
  return { gifts: [], league: { anchor: '', gallery: '' } };
}

function giftGalleryState() {
  const cfg = giftGalleryConfig();
  const progress = kvGet(GIFT_GALLERY_PROGRESS_KEY, {}) || {};
  const gifts = (Array.isArray(cfg.gifts) ? cfg.gifts : []).map(g => {
    const done = Number(progress[String(g.id)] || 0) || 0;
    const required = Number(g.totalRequired || 0) || 0;
    return Object.assign({}, g, {
      totalRequired: required,
      completed: done,
      remaining: Math.max(0, required - done),
      progress: done + '/' + required,
      isComplete: required > 0 && done >= required,
      canSponsor: g.canSponsor !== false,
      sponsor: g.sponsor || null
    });
  });
  return {
    gifts,
    giftCount: gifts.length,
    completedCount: gifts.filter(g => g.isComplete).length,
    league: cfg.league || { anchor: '', gallery: '' }
  };
}

app.get('/api/widget/gift-gallery', (req, res) => {
  const st = giftGalleryState();
  res.json(Object.assign(
    { ok: true, success: true, uniqueId: currentStreamerId || '', roomId: null, isLive: isConnected, mock: mockMode },
    st
  ));
});

function giftGalleryAdd(giftId, repeatCount) {
  if (giftId == null || giftId === '') return;
  const cfg = giftGalleryConfig();
  const list = Array.isArray(cfg.gifts) ? cfg.gifts : [];
  const wanted = String(giftId).trim().toLowerCase();
  const target = list.find(g => String(g.id) === String(giftId))
    || list.find(g => String(g.name || '').trim().toLowerCase() === wanted);
  if (!target) return;
  const progress = kvGet(GIFT_GALLERY_PROGRESS_KEY, {}) || {};
  const key = String(target.id);
  progress[key] = (Number(progress[key]) || 0) + (Number(repeatCount) || 1);
  kvSet(GIFT_GALLERY_PROGRESS_KEY, progress);
  try { broadcast('gift_gallery_update', giftGalleryState()); } catch (e) {}
}

// Seed the widget settings so the overlay gets its default accent colour
if (!getWidgetSettings('gift-gallery', null)) {
  setWidgetSettings('gift-gallery', { accentColor: '#ff0022' });
}

function normalizeLatestEventsSettings(raw) {
  const stored = (raw && typeof raw === 'object') ? raw : {};
  const eventKeys = ['like', 'follow', 'share', 'gift', 'join', 'supporter'];
  if (eventKeys.some(k => Object.prototype.hasOwnProperty.call(stored, k))) return stored;
  if (stored.settings && typeof stored.settings === 'object' && eventKeys.some(k => Object.prototype.hasOwnProperty.call(stored.settings, k))) {
    return stored.settings;
  }
  return stored;
}

app.all('/api/widget/:key/settings', (req, res) => {
  const key = req.params.key;
  if (req.method === 'GET') {
    if (key === 'latest-events') {
      res.json({ ok: true, success: true, key, settings: normalizeLatestEventsSettings(getWidgetSettings(key)) });
    } else {
      res.json({ ok: true, success: true, key, settings: getWidgetSettings(key) });
    }
  } else {
    let body = (req.body && typeof req.body === 'object') ? req.body : {};
    if (key === 'latest-events') {
      const payload = (body.settings && typeof body.settings === 'object') ? body.settings : body;
      // overwrite with clean per-event settings shape (avoid merging legacy nested structure)
      kvSet('widget:' + key, { ...payload, updatedAt: Date.now() });
      broadcast('widget_settings_update', { key, settings: getWidgetSettings(key) });
      const settings = normalizeLatestEventsSettings(getWidgetSettings(key));
      res.json({ ok: true, success: true, key, settings });
      return;
    }
    const settings = setWidgetSettings(key, body);
    // The subathon and team-scores widgets listen to their own settings event
    // instead of the generic widget_settings_update one.
    if (key === 'subathon') broadcast('subathon_settings', { settings: subathonSettings() });
    if (key === 'team-scores') broadcast('team_scores_settings', { settings });
    res.json({ ok: true, success: true, key, settings });
  }
});

// === Challenges: gift / supporters / subathon / team scores ===
const CHALLENGE_TYPES = new Set(['gift_challenge', 'supporters_challenge']);
const CHALLENGE_WIDGET_KEYS = { gift_challenge: 'gift-challenge', supporters_challenge: 'supporters-challenge' };
const SUBATHON_STATE_KEY = 'widget:subathon:state';
const TEAM_SCORES_STATE_KEY = 'widget:team-scores:state';
const SCORE_LIMIT = 1000000000;

function clampScore(value) {
  const n = Math.floor(Number(value));
  if (!Number.isFinite(n)) return 0;
  return Math.max(-SCORE_LIMIT, Math.min(SCORE_LIMIT, n));
}

function subathonSettings() {
  const stored = getWidgetSettings('subathon', {});
  const sec = Number(stored && stored.initialDurationSec);
  return { ...stored, initialDurationSec: Number.isFinite(sec) && sec > 0 ? sec : 3600 };
}

function subathonState() {
  const stored = kvGet(SUBATHON_STATE_KEY, null) || {};
  const settings = subathonSettings();
  const status = ['idle', 'running', 'paused', 'ended'].indexOf(stored.status) >= 0 ? stored.status : 'idle';
  const paused = Number(stored.pausedRemainingMs);
  return {
    status,
    endAtMs: Number(stored.endAtMs) || 0,
    pausedRemainingMs: Number.isFinite(paused) && paused >= 0 ? paused : settings.initialDurationSec * 1000,
    updatedAtMs: Number(stored.updatedAtMs) || 0,
    rev: Number(stored.rev) || 0,
  };
}

function saveSubathonState(patch) {
  const prev = subathonState();
  const next = { ...prev, ...(patch || {}), updatedAtMs: Date.now(), rev: (Number(prev.rev) || 0) + 1 };
  kvSet(SUBATHON_STATE_KEY, next);
  return next;
}

function subathonRemainingMs(state) {
  const s = state || subathonState();
  if (s.status === 'running') return Math.max(0, (Number(s.endAtMs) || 0) - Date.now());
  return Math.max(0, Number(s.pausedRemainingMs) || 0);
}

function teamScoresState() {
  const stored = kvGet(TEAM_SCORES_STATE_KEY, null) || {};
  return {
    scoreOne: clampScore(stored.scoreOne),
    scoreTwo: clampScore(stored.scoreTwo),
    updatedAtMs: Number(stored.updatedAtMs) || 0,
  };
}

function saveTeamScoresState(patch) {
  const prev = teamScoresState();
  const next = {
    scoreOne: clampScore(patch && patch.scoreOne !== undefined ? patch.scoreOne : prev.scoreOne),
    scoreTwo: clampScore(patch && patch.scoreTwo !== undefined ? patch.scoreTwo : prev.scoreTwo),
    updatedAtMs: Date.now(),
  };
  kvSet(TEAM_SCORES_STATE_KEY, next);
  return next;
}

app.get('/api/widget/subathon/snapshot', (req, res) => {
  res.json({ ok: true, success: true, settings: subathonSettings(), state: subathonState(), serverNowMs: Date.now() });
});

app.post('/api/widget/subathon/control', (req, res) => {
  const body = req.body || {};
  const action = String(body.action || '').trim();
  const settings = subathonSettings();
  const current = subathonState();
  let next;
  switch (action) {
    case 'start':
    case 'resume': {
      const remaining = current.status === 'paused'
        ? subathonRemainingMs(current)
        : (current.status === 'running' ? subathonRemainingMs(current) : settings.initialDurationSec * 1000);
      const base = remaining > 0 ? remaining : settings.initialDurationSec * 1000;
      next = saveSubathonState({ status: 'running', endAtMs: Date.now() + base, pausedRemainingMs: 0 });
      break;
    }
    case 'pause': {
      next = saveSubathonState({ status: 'paused', endAtMs: 0, pausedRemainingMs: subathonRemainingMs(current) });
      break;
    }
    case 'reset': {
      next = saveSubathonState({ status: 'idle', endAtMs: 0, pausedRemainingMs: settings.initialDurationSec * 1000 });
      break;
    }
    case 'add_time':
    case 'subtract_time': {
      const minutes = Math.max(1, Math.min(1440, Math.floor(Number(body.minutes) || 1)));
      const delta = minutes * 60000 * (action === 'add_time' ? 1 : -1);
      if (current.status === 'running') {
        next = saveSubathonState({ endAtMs: Math.max(Date.now(), (Number(current.endAtMs) || Date.now()) + delta) });
      } else {
        next = saveSubathonState({ pausedRemainingMs: Math.max(0, subathonRemainingMs(current) + delta) });
      }
      break;
    }
    default:
      return res.status(400).json({ ok: false, success: false, error: 'unknown_action' });
  }
  broadcast('subathon_state', { data: next, serverNowMs: Date.now() });
  res.json({ ok: true, success: true, state: next, serverNowMs: Date.now() });
});

app.get('/api/widget/team-scores/snapshot', (req, res) => {
  res.json({ ok: true, success: true, settings: getWidgetSettings('team-scores', {}), state: teamScoresState() });
});

app.post('/api/widget/team-scores/state', (req, res) => {
  const body = req.body || {};
  const next = saveTeamScoresState({
    scoreOne: body.scoreOne !== undefined ? body.scoreOne : undefined,
    scoreTwo: body.scoreTwo !== undefined ? body.scoreTwo : undefined,
  });
  broadcast('team_scores_state', { data: next });
  res.json({ ok: true, success: true, state: next });
});

app.post('/api/widget/team-scores/control', (req, res) => {
  const body = req.body || {};
  const action = String(body.action || '').trim();
  const current = teamScoresState();
  let next;
  switch (action) {
    case 'reset':
      next = saveTeamScoresState({ scoreOne: 0, scoreTwo: 0 });
      break;
    case 'add_score':
    case 'subtract_score': {
      const team = Number(body.team) === 2 ? 2 : 1;
      const points = Math.max(1, Math.min(1000000, Math.floor(Number(body.points) || 1)));
      const delta = points * (action === 'add_score' ? 1 : -1);
      next = saveTeamScoresState(team === 1
        ? { scoreOne: current.scoreOne + delta, scoreTwo: current.scoreTwo }
        : { scoreOne: current.scoreOne, scoreTwo: current.scoreTwo + delta });
      break;
    }
    case 'set_score':
      next = saveTeamScoresState({
        scoreOne: body.scoreOne !== undefined ? body.scoreOne : current.scoreOne,
        scoreTwo: body.scoreTwo !== undefined ? body.scoreTwo : current.scoreTwo,
      });
      break;
    default:
      return res.status(400).json({ ok: false, success: false, error: 'unknown_action' });
  }
  broadcast('team_scores_state', { data: next });
  res.json({ ok: true, success: true, state: next });
});

app.post('/api/widget/challenge/control', (req, res) => {
  const body = req.body || {};
  const action = String(body.action || '').trim();
  const challengeType = CHALLENGE_TYPES.has(String(body.challengeType || '').trim())
    ? String(body.challengeType).trim()
    : null;
  if (!challengeType) {
    return res.status(400).json({ ok: false, success: false, error: 'unknown_challenge_type' });
  }
  const widgetKey = CHALLENGE_WIDGET_KEYS[challengeType];
  const payload = (body.payload && typeof body.payload === 'object') ? body.payload : {};

  if (action === 'challenge_setup') {
    const settings = setWidgetSettings(widgetKey, payload);
    broadcast('challenge_setup', { challengeType, ...settings });
    return res.json({ ok: true, success: true, challengeType, settings });
  }
  if (action === 'challenge_start' || action === 'challenge_pause' || action === 'challenge_restart' || action === 'challenge_reset') {
    broadcast(action, { challengeType });
    return res.json({ ok: true, success: true, challengeType, action });
  }
  return res.status(400).json({ ok: false, success: false, error: 'unknown_action' });
});

// === Overlay Config (dashboard toggles -> instant overlay update) ===
app.get('/api/overlay-config', (req, res) => {
  res.json({ ok: true, config: getOverlayConfig() });
});

app.post('/api/overlay-config', (req, res) => {
  const body = req.body || {};
  const sectionId = body.section || body.id;
  if (sectionId && SECTION_KEYS.has(sectionId)) {
    const cfg = setSectionEnabled(sectionId, body.enabled !== undefined ? !!body.enabled : true, body.extra || {});
    res.json({ ok: true, config: cfg });
  } else if (body.sections && typeof body.sections === 'object') {
    const cfg = getOverlayConfig();
    for (const [id, val] of Object.entries(body.sections)) {
      if (SECTION_KEYS.has(id)) cfg.sections[id] = { ...cfg.sections[id], enabled: !!(val && val.enabled) };
    }
    cfg.updatedAt = Date.now();
    kvSet('overlay_config', cfg);
    broadcast('overlay_config_update', cfg);
    res.json({ ok: true, config: cfg });
  } else {
    res.status(400).json({ ok: false, error: 'section or sections required' });
  }
});

app.post('/api/overlay-config/reset', (req, res) => {
  const sections = {};
  for (const s of SECTIONS) sections[s.id] = { enabled: s.defaultEnabled, hidden: false, order: SECTIONS.indexOf(s) };
  const cfg = { sections, updatedAt: Date.now() };
  kvSet('overlay_config', cfg);
  broadcast('overlay_config_update', cfg);
  res.json({ ok: true, config: cfg });
});

// === Goal progress (DB + broadcast) ===
app.get('/api/widget/goal-progress', (req, res) => {
  res.json({ ok: true, progress: goalGetAll() });
});

app.get('/api/goal-progress', (req, res) => {
  res.json({ ok: true, progress: goalGetAll() });
});

app.get('/api/widget/goals', (req, res) => {
  res.json({ ok: true, goals: goalGetAll() });
});

app.get('/api/goals', (req, res) => {
  res.json({ ok: true, goals: goalGetAll() });
});

app.post('/api/widget/goal-progress', (req, res) => {
  const b = req.body || {};
  if (b.goals && typeof b.goals === 'object') {
    for (const [k, v] of Object.entries(b.goals)) goalSet(k.replace(/^goal:/, ''), v && v.current, v && v.target);
  } else {
    const key = b.key || b.goal || 'like';
    goalSet(key, b.current, b.target);
  }
  const goals = broadcastGoals(null);
  res.json({ ok: true, goals });
});

app.post('/api/goal-progress', (req, res) => {
  const b = req.body || {};
  if (b.goals && typeof b.goals === 'object') {
    for (const [k, v] of Object.entries(b.goals)) goalSet(k.replace(/^goal:/, ''), v && v.current, v && v.target);
  } else {
    const key = b.key || b.goal || 'like';
    goalSet(key, b.current, b.target);
  }
  const goals = broadcastGoals(null);
  res.json({ ok: true, goals });
});

app.post('/api/goals/:key/add', (req, res) => {
  const g = goalAdd(req.params.key, (req.body || {}).amount || 0);
  if (!g) return res.status(404).json({ ok: false, error: 'unknown goal' });
  broadcastGoals(req.params.key);
  res.json({ ok: true, goal: g });
});

app.post('/api/widget/goal-progress/increment', (req, res) => {
  const b = req.body || {};
  const key = b.key || b.goal || 'like';
  const g = goalAdd(key, b.amount || 0);
  broadcastGoals(key);
  res.json({ ok: true, goal: g });
});

app.post('/api/widget/goal-reset', (req, res) => {
  for (const t of GOAL_TYPES) goalSet(t.key, 0, (req.body || {}).target || t.defaultTarget);
  broadcastGoals(null);
  res.json({ ok: true });
});

app.post('/api/goal-reset', (req, res) => {
  for (const t of GOAL_TYPES) goalSet(t.key, 0, (req.body || {}).target || t.defaultTarget);
  broadcastGoals(null);
  res.json({ ok: true });
});

// === Per-goal widget settings (dashboard + overlay widgets) ===
app.get('/api/widget/:goalKey/:uid/settings', (req, res) => {
  const key = goalWidgetKeyFromParam(req.params.goalKey);
  if (!key) return res.status(404).json({ ok: false, success: false, error: 'unknown goal widget' });
  const settings = getGoalSettings(key);
  res.json({ success: true, ok: true, ...settings, roomId: currentStreamerId || null });
});

app.post('/api/widget/:goalKey/:uid/settings', (req, res) => {
  const key = goalWidgetKeyFromParam(req.params.goalKey);
  if (!key) return res.status(404).json({ ok: false, success: false, error: 'unknown goal widget' });
  const saved = saveGoalSettings(key, req.body || {});
  res.json({ success: true, ok: true, ...saved, roomId: currentStreamerId || null });
});

app.post('/api/widget/:goalKey/:uid/theme', (req, res) => {
  const key = goalWidgetKeyFromParam(req.params.goalKey);
  if (!key || key === 'heart-me') {
    return res.status(404).json({ ok: false, success: false, error: 'goal widget has no themes' });
  }
  const body = req.body || {};
  const themeKey = String(body.theme_key ?? body.themeKey ?? '').trim();
  if (!themeKey) return res.status(400).json({ ok: false, success: false, error: 'theme_key required' });
  const saved = saveGoalSettings(key, { theme_key: themeKey });
  res.json({ success: true, ok: true, theme_key: saved.theme_key, ...saved });
});

app.post('/api/widget/:goalKey/:uid/reset', (req, res) => {
  const key = goalWidgetKeyFromParam(req.params.goalKey);
  if (!key) return res.status(404).json({ ok: false, success: false, error: 'unknown goal widget' });
  const meta = GOAL_WIDGETS[key];
  const settings = getGoalSettings(key);
  const current = key === 'donation' ? (Number(settings.start_amount) || 0) : 0;
  goalSet(key, current, settings.goal_value);
  broadcast(meta.event + '_reset', key === 'donation' ? { current_value: current } : {});
  broadcastGoals(key);
  res.json({ success: true, ok: true, current_value: current, goal_value: settings.goal_value });
});

// Heart Me has no theme picker beyond its target; its test button triggers a
// local demo animation, so no progress is written to the DB.
app.post('/api/widget/heart-me-goal/:uid/test', (req, res) => {
  const g = goalGetAll()['heart-me'] || {};
  const payload = {
    current_value: Number(g.current) || 0,
    goal_value: Number(g.target) || 0,
    mode: 'demo',
  };
  broadcast('heart_me_goal_update', payload);
  res.json({ success: true, ok: true, ...payload });
});

// === Latest events feed ===
app.get('/api/recent-events', (req, res) => {
  res.json({ ok: true, events: getLatestEvents(parseInt(req.query.limit || '50', 10), req.query.type || null) });
});

// (handled by generic /api/widget/:key/settings route above)

app.get('/api/widget/latest-events/feed', (req, res) => {
  res.json({ ok: true, events: getLatestEvents(50) });
});

// === Comments feed ===
app.get('/api/comments', (req, res) => {
  res.json({ ok: true, comments: getComments(parseInt(req.query.limit || '100', 10)) });
});

app.post('/api/comments', (req, res) => {
  const b = req.body || {};
  const comment = { uniqueId: b.uniqueId, nickname: b.nickname, avatar: b.avatar, text: b.text || '' };
  pushComment(comment);
  broadcast('chat', { user: comment, comment: comment.text, mock: true });
  bumpStats('comments');
  res.json({ ok: true, comment });
});

// === Donations ===
app.get('/api/donations', (req, res) => {
  res.json({ ok: true, donations: getDonations(parseInt(req.query.limit || '50', 10)) });
});

app.post('/api/donations', (req, res) => {
  const b = req.body || {};
  const donation = { name: b.name || 'Anonymous', amount: Number(b.amount) || 0, currency: b.currency || 'USD', note: b.note || '' };
  pushDonation(donation);
  broadcast('donation_overlay_update', { donation });
  goalAdd('donation', donation.amount);
  broadcastGoals('donation');
  bumpStats('donations');
  res.json({ ok: true, donation });
});

// === Challenges (gift / supporters / subathon / team) ===
app.get('/api/challenges', (req, res) => {
  let list = kvGet('challenges', null);
  if (!list) {
    list = [
      { id: 'gift', name: 'تحدي الهدايا', type: 'gift', goal: kvGet('challenge:gift:goal', 100), progress: 0, active: true, ts: Date.now() },
      { id: 'supporters', name: 'تحدي الداعمين', type: 'supporters', goal: kvGet('challenge:supporters:goal', 10), progress: 0, active: true, ts: Date.now() },
      { id: 'subathon', name: 'سوباثون', type: 'subathon', goal: kvGet('challenge:subathon:goal', 3600), progress: 0, active: false, ts: Date.now() },
    ];
    kvSet('challenges', list);
  }
  res.json({ ok: true, challenges: list });
});

app.post('/api/challenges', (req, res) => {
  const b = req.body || {};
  let list = (kvGet('challenges', null)) || [];
  if (b.add) {
    list.push({ id: b.id || 'c' + Date.now(), name: b.name || 'تحدي جديد', type: b.type || 'gift', goal: Number(b.goal) || 100, progress: Number(b.progress) || 0, active: true, ts: Date.now() });
    kvSet('challenges', list);
  } else if (b.id) {
    const ch = list.find(x => x.id === b.id);
    if (ch) { ch.name = b.name || ch.name; ch.goal = Number(b.goal) || ch.goal; ch.progress = Number(b.progress) !== undefined && b.progress !== null ? Number(b.progress) : ch.progress; ch.active = b.active !== undefined ? !!b.active : ch.active; }
    kvSet('challenges', list);
  }
  broadcast('challenge_update', { challenges: list });
  res.json({ ok: true, challenges: list });
});

app.post('/api/challenges/:id/add', (req, res) => {
  const list = kvGet('challenges', []) || [];
  const ch = list.find(x => x.id === req.params.id);
  if (ch) { ch.progress = Math.min(Number(ch.progress || 0) + Number((req.body || {}).amount || 0), Number(ch.goal) || 1); kvSet('challenges', list); }
  broadcast('challenge_update', { challenges: list });
  res.json({ ok: true, challenges: list });
});

app.post('/api/challenges/:id/complete', (req, res) => {
  const list = kvGet('challenges', []) || [];
  const ch = list.find(x => x.id === req.params.id);
  if (ch) { ch.progress = ch.goal; ch.completedAt = Date.now(); kvSet('challenges', list); }
  broadcast('challenge_completed', { challenge: ch });
  broadcast('challenge_update', { challenges: list });
  res.json({ ok: true, challenges: list });
});

app.delete('/api/challenges/:id', (req, res) => {
  let list = kvGet('challenges', []) || [];
  list = list.filter(x => x.id !== req.params.id);
  kvSet('challenges', list);
  broadcast('challenge_update', { challenges: list });
  res.json({ ok: true, challenges: list });
});

// === Actions (Actions-slider) ===
app.get('/api/actions', (req, res) => {
  let list = kvGet('actions', null);
  if (!list) {
    list = [
      { id: 'love', name: 'زيادة الإعجابات', icon: 'fa-heart', count: 0 },
      { id: 'follow', name: 'تفعيل المتابعة', icon: 'fa-user-plus', count: 0 },
      { id: 'vote', name: 'تصويت', icon: 'fa-check', count: 0 },
      { id: 'share', name: 'مشاركة البث', icon: 'fa-retweet', count: 0 },
    ];
    kvSet('actions', list);
  }
  res.json({ ok: true, actions: list });
});

app.post('/api/actions', (req, res) => {
  const b = req.body || {};
  let list = kvGet('actions', []) || [];
  if (b.add) {
    list.push({ id: b.id || 'a' + Date.now(), name: b.name || 'إجراء جديد', icon: b.icon || 'fa-bolt', count: 0 });
    kvSet('actions', list);
  } else if (b.id) {
    const a = list.find(x => x.id === b.id);
    if (a) { a.name = b.name || a.name; a.icon = b.icon || a.icon; }
    kvSet('actions', list);
  }
  broadcast('actions_update', { actions: list });
  res.json({ ok: true, actions: list });
});

app.post('/api/actions/:id/trigger', (req, res) => {
  const list = kvGet('actions', []) || [];
  const a = list.find(x => x.id === req.params.id);
  const b = req.body || {};
  const action = a || { id: req.params.id, name: b.name || 'إجراء', icon: 'fa-bolt', count: 0 };
  if (a) { a.count = (a.count || 0) + 1; kvSet('actions', list); }
  const user = b.user || { uniqueId: 'viewer_' + Math.floor(Math.random() * 10000), nickname: b.user?.nickname || 'مشاهد' };
  broadcast('action_triggered', { action, user });
  broadcast('actions_update', { actions: list });
  res.json({ ok: true, action });
});

app.delete('/api/actions/:id', (req, res) => {
  let list = kvGet('actions', []) || [];
  list = list.filter(x => x.id !== req.params.id);
  kvSet('actions', list);
  broadcast('actions_update', { actions: list });
  res.json({ ok: true, actions: list });
});

// === Actions overlay: real test alert + clear ===
// Broadcasts an `action_alert` event to every connected overlay (OBS browser source).
// Body: { uid, screen, type, payload }
function normalizeScreen(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return 1;
  return Math.min(5, Math.max(1, Math.trunc(n)));
}

app.post('/api/internal/overlay-test-alert', (req, res) => {
  const b = req.body || {};
  const payload = (b.payload && typeof b.payload === 'object') ? b.payload : {};
  const alert = Object.assign({}, payload, {
    uid: b.uid || payload.uid || '',
    screen: normalizeScreen(b.screen != null ? b.screen : payload.screen),
    type: b.type || payload.type || 'gift',
    duration: Number(payload.duration) || 5,
    mock: true,
    alertId: 'al' + Date.now()
  });
  broadcast('action_alert', alert);
  res.json({
    ok: true,
    success: true,
    queued: true,
    clientsNotified: wss && wss.clients ? wss.clients.size : 0,
    alert
  });
});

app.post('/api/internal/actions-overlay/clear', (req, res) => {
  const b = req.body || {};
  broadcast('action_alert_clear', {
    uid: b.uid || '',
    screen: b.screen != null ? normalizeScreen(b.screen) : null
  });
  res.json({ ok: true, success: true });
});

// === Actions alerts: live matching engine ===
// The dashboard keeps its actions in the local fake-Supabase (localStorage).
// It syncs them here so real / mock TikTok events can trigger the OBS overlay
// for every event type (min_coins, specific_gift, min_likes, follow, superfan,
// treasure_box, specific_comment, specific_join_user, comment_emote).
const ACTIONS_ALERTS_KEY = 'actions_alerts';
const ACTIONS_ALERTS_ENABLED_KEY = 'actions_alerts_enabled';

// "Minimum likes" fires once per threshold milestone (e.g. every extra 1000
// likes), so remember the last milestone reached per action. Reset on connect.
const likeMilestones = new Map();
function resetLikeMilestones() {
  likeMilestones.clear();
}

function getActionsAlerts() {
  const list = kvGet(ACTIONS_ALERTS_KEY, []);
  return Array.isArray(list) ? list : [];
}

app.post('/api/internal/actions-sync', (req, res) => {
  const b = req.body || {};
  const list = Array.isArray(b.actions) ? b.actions : [];
  kvSet(ACTIONS_ALERTS_KEY, list);
  if (typeof b.alerts_enabled === 'boolean') kvSet(ACTIONS_ALERTS_ENABLED_KEY, b.alerts_enabled);
  // Keep the Actions Slider widget in sync with the dashboard's gift actions.
  for (const action of list) {
    if (!action || typeof action !== 'object') continue;
    if (String(action.type || '').toLowerCase() !== 'specific_gift') continue;
    broadcast('action:changed', {
      userId: action.user_id,
      type: action.is_enabled === false ? 'delete' : 'update',
      action,
    });
  }
  res.json({
    ok: true,
    count: list.length,
    alerts_enabled: kvGet(ACTIONS_ALERTS_ENABLED_KEY, true) !== false
  });
});

app.get('/api/internal/actions-alerts', (req, res) => {
  res.json({ ok: true, actions: getActionsAlerts() });
});

function actionNum(value, def) {
  const n = Number(value);
  return Number.isFinite(n) ? n : def;
}

function actionStr(value) {
  return value == null ? '' : String(value);
}

function applyActionPlaceholders(text, ctx) {
  return actionStr(text).replace(/\{(user|username|nickname|gift|count|coins|likes)\}/gi, (_m, key) => {
    const k = actionStr(key).toLowerCase();
    if (k === 'gift') return actionStr(ctx.gift);
    if (k === 'count' || k === 'coins') return actionStr(ctx.count);
    if (k === 'likes') return actionStr(ctx.likes);
    if (k === 'username') return actionStr(ctx.username);
    return actionStr(ctx.user);
  });
}

function actionActorMatches(action, user) {
  const wanted = actionStr(action.comment_username || action.join_username)
    .replace(/^@+/, '').trim().toLowerCase();
  if (!wanted) return true;
  const uid = actionStr(user && user.uniqueId).trim().toLowerCase();
  return uid === wanted;
}

function isTreasureBoxGift(gift) {
  const name = actionStr(gift && (gift.name || gift.nameInLocalized)).toLowerCase();
  return name.includes('treasure') || name.includes('chest') || name.includes('صندوق');
}

function actionMatchesEvent(action, kind, data) {
  const user = (data && data.user) || {};
  const type = actionStr(action.type);

  if (type === 'min_coins' || type === 'specific_gift' || type === 'treasure_box') {
    if (kind !== 'gift') return false;
    const gift = (data && data.gift) || {};
    const repeat = actionNum(gift.repeatCount, 1) || 1;
    const coins = actionNum(data && data.diamondCount, 0) || (actionNum(gift.diamondCount, 0) * repeat);

    if (type === 'min_coins') {
      return coins >= actionNum(action.min_coins, 0);
    }

    const wantedId = actionStr(action.gift_id).trim();
    const wantedName = actionStr(action.gift_name).trim().toLowerCase();
    const giftId = actionStr(gift.id).trim();
    const giftName = actionStr(gift.name || gift.nameInLocalized).trim().toLowerCase();

    if (type === 'specific_gift') {
      if (wantedId && giftId && wantedId === giftId) return true;
      if (wantedName && giftName && wantedName === giftName) return true;
      return false;
    }

    // treasure_box: honour an explicit gift filter when present, otherwise detect by name
    if (wantedId && giftId && wantedId === giftId) return true;
    if (wantedName && giftName && wantedName === giftName) return true;
    return isTreasureBoxGift(gift);
  }

  if (type === 'min_likes') {
    if (kind !== 'like') return false;
    // The SDK sends the likes of this batch in `likeCount` and the running
    // total of the room in `totalLikes` (older builds used `totalLikeCount`).
    const perEvent = actionNum(data && data.likeCount, 0);
    const total = actionNum(
      data && (data.totalLikeCount != null ? data.totalLikeCount
        : (data.totalLikes != null ? data.totalLikes : data.total)),
      0
    );
    const target = actionNum(action.min_likes, 0);
    if (!(target > 0)) return true;

    if (total > 0) {
      const milestone = Math.floor(total / target);
      const key = actionStr(action.id) || (type + ':' + target);
      const last = likeMilestones.get(key) || 0;
      if (milestone > last) {
        likeMilestones.set(key, milestone);
        return true;
      }
      return false;
    }
    return perEvent >= target;
  }

  if (type === 'follow') return kind === 'follow';
  if (type === 'superfan') return kind === 'subscribe';

  if (type === 'specific_comment' || type === 'comment_emote') {
    if (kind !== 'comment') return false;
    if (!actionActorMatches(action, user)) return false;
    const text = actionStr(data && (data.comment != null ? data.comment : data.text));

    if (type === 'specific_comment') {
      const wanted = actionStr(action.comment_text).trim();
      if (!wanted) return true;
      return text.toLowerCase().includes(wanted.toLowerCase());
    }

    const emoteId = actionStr(action.comment_emote_id).trim();
    const emotes = Array.isArray(data && data.emotes) ? data.emotes
      : (Array.isArray(data && data.commentEmotes) ? data.commentEmotes
      : (Array.isArray(data && data.user && data.user.emotes) ? data.user.emotes : []));
    if (emoteId) {
      if (emotes.some((e) => actionStr(e && (e.emoteId || e.id)) === emoteId)) return true;
      if (text.includes(emoteId)) return true;
      return false;
    }
    return emotes.length > 0;
  }

  if (type === 'specific_join_user') {
    if (kind !== 'join') return false;
    return actionActorMatches(action, user);
  }

  return false;
}

function buildActionAlert(action, kind, data) {
  const user = (data && data.user) || {};
  const gift = (data && data.gift) || {};
  const actionTypes = Array.isArray(action.action_types) && action.action_types.length
    ? action.action_types
    : ['message'];
  const includeMessage = actionTypes.includes('message');
  const repeat = actionNum(gift.repeatCount, 1) || 1;
  const coins = actionNum(data && data.diamondCount, 0) || (actionNum(gift.diamondCount, 0) * repeat);
  const likeCount = actionNum(data && data.likeCount, 0);
  const totalLikes = actionNum(
    data && (data.totalLikeCount != null ? data.totalLikeCount
      : (data.totalLikes != null ? data.totalLikes : data.total)),
    0
  ) || likeCount;

  const ctx = {
    user: user.nickname || user.uniqueId || '',
    username: user.uniqueId || '',
    nickname: user.nickname || '',
    gift: gift.name || gift.nameInLocalized || action.gift_name || '',
    count: kind === 'gift' ? coins : (kind === 'like' ? totalLikes : 1),
    coins,
    likes: kind === 'like' ? totalLikes : likeCount
  };

  return {
    uid: action.user_id || '',
    screen: normalizeScreen(action.screen),
    type: action.type,
    event_kind: kind,
    nickname: user.nickname || user.uniqueId || '',
    uniqueId: user.uniqueId || '',
    avatar: getUserAvatar(user) || '',
    message: includeMessage ? applyActionPlaceholders(action.message_text, ctx) : '',
    gift_name: gift.name || gift.nameInLocalized || action.gift_name || '',
    gift_coins: coins,
    gift_image_url: action.gift_image || gift.image || '',
    duration: actionNum(action.duration_seconds, 5) || 5,
    info_delay_seconds: actionNum(action.info_delay_seconds, 0),
    volume_level: actionNum(action.volume_level, 80),
    action_types: actionTypes,
    video_url: action.library_alert_id ? null : (action.video_url || null),
    library_alert_id: action.library_alert_id || null,
    audio_url: action.audio_url || null,
    audio_filename: action.audio_filename || null,
    avatar_size: actionNum(action.avatar_size, 150),
    avatar_shape: action.avatar_shape || 'circle',
    border_color: action.border_color || '#ff0000',
    name_color: action.name_color || '#ff0000',
    message_color: action.message_color || '#ffffff',
    name_font_size: actionNum(action.name_font_size, 28),
    message_font_size: actionNum(action.message_font_size, 22),
    name_font_family: action.name_font_family || "'Thmanyah Sans', sans-serif",
    message_font_family: action.message_font_family || "'Thmanyah Sans', sans-serif",
    overlay_show_avatar: action.overlay_show_avatar !== false,
    overlay_show_name: action.overlay_show_name !== false,
    overlay_show_gift_image: action.overlay_show_gift_image !== false,
    avatar_pos_x: action.avatar_pos_x,
    avatar_pos_y: action.avatar_pos_y,
    text_pos_x: action.text_pos_x,
    text_pos_y: action.text_pos_y,
    is_test: false
  };
}

const ACTION_EVENT_KINDS = {
  gift_overlay_update: 'gift',
  like: 'like',
  chat: 'comment',
  follow_overlay_update: 'follow',
  share_overlay_update: 'share',
  member_join_overlay_update: 'join',
  subscribe_overlay_update: 'subscribe'
};

function dispatchActionAlerts(broadcastType, data) {
  const kind = ACTION_EVENT_KINDS[broadcastType];
  if (!kind) return;
  if (kvGet(ACTIONS_ALERTS_ENABLED_KEY, true) === false) return;
  const actions = getActionsAlerts();
  if (!actions.length) return;

  for (const action of actions) {
    if (!action) continue;
    if (action.is_enabled === false || action.enabled === false) continue;
    let matched = false;
    try { matched = actionMatchesEvent(action, kind, data); } catch (e) { matched = false; }
    if (!matched) continue;
    try { broadcast('action_alert', buildActionAlert(action, kind, data)); } catch (e) {}
  }
}

// === Actions media upload (stored locally, served by this service) ===
const ACTIONS_UPLOAD_DIR = path.join(__dirname, 'uploads', 'actions');
const UPLOAD_MIME_EXT = {
  'video/mp4': '.mp4', 'video/webm': '.webm', 'video/quicktime': '.mov',
  'video/x-matroska': '.mkv', 'video/ogg': '.ogv', 'video/3gpp': '.3gp',
  'image/gif': '.gif', 'image/webp': '.webp', 'image/png': '.png',
  'image/jpeg': '.jpg', 'image/avif': '.avif', 'image/svg+xml': '.svg'
};

function ensureActionsUploadDir() {
  try { fs.mkdirSync(ACTIONS_UPLOAD_DIR, { recursive: true }); } catch (e) {}
}
function publicBaseUrl() {
  // Relative by default so uploaded files resolve against the origin the
  // dashboard/overlay was opened from (localhost or the public tunnel).
  return process.env.PUBLIC_BASE_URL || '';
}
ensureActionsUploadDir();

app.post('/api/actions/upload-video/sign', (req, res) => {
  const b = req.body || {};
  const contentType = String(b.contentType || 'video/mp4').toLowerCase().split(';')[0].trim();
  let ext = UPLOAD_MIME_EXT[contentType];
  if (!ext) ext = String(path.extname(String(b.filename || ''))).toLowerCase();
  if (!/^\.[a-z0-9]{1,6}$/.test(ext)) ext = '.mp4';

  const name = 'act_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8) + ext;
  const base = publicBaseUrl();
  const publicUrl = base + '/uploads/actions/' + encodeURIComponent(name);
  res.json({
    ok: true,
    uploadUrl: base + '/api/actions/upload-video/put?name=' + encodeURIComponent(name),
    videoUrl: publicUrl,
    video_url: publicUrl,
    key: 'actions/' + name
  });
});

app.put('/api/actions/upload-video/put', express.raw({ type: () => true, limit: '200mb' }), (req, res) => {
  const name = path.basename(String(req.query.name || ''));
  if (!name) return res.status(400).json({ ok: false, error: 'missing_name' });
  ensureActionsUploadDir();
  const buf = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
  if (!buf.length) return res.status(400).json({ ok: false, error: 'empty_body' });
  try {
    fs.writeFileSync(path.join(ACTIONS_UPLOAD_DIR, name), buf);
    res.json({ ok: true, name, size: buf.length, url: publicBaseUrl() + '/uploads/actions/' + encodeURIComponent(name) });
  } catch (e) {
    res.status(500).json({ ok: false, error: e.message });
  }
});

app.delete('/api/actions/upload-video', (req, res) => {
  const raw = String((req.body && (req.body.videoUrl || req.body.url)) || '');
  const name = path.basename(raw.split('?')[0]);
  if (name) {
    try { fs.unlinkSync(path.join(ACTIONS_UPLOAD_DIR, name)); } catch (e) {}
  }
  res.json({ ok: true });
});

app.use('/uploads', express.static(path.join(__dirname, 'uploads'), {
  maxAge: '1h',
  setHeaders: (res) => { res.setHeader('Access-Control-Allow-Origin', '*'); }
}));

// === Music player ===
app.get('/api/music/playlist', (req, res) => {
  res.json({ ok: true, playlist: kvGet('music:playlist', []), nowPlaying: kvGet('music:now', null), playing: kvGet('music:playing', false) });
});

app.post('/api/music/playlist', (req, res) => {
  const b = req.body || {};
  let playlist = kvGet('music:playlist', []) || [];
  if (b.track && b.track.title) {
    playlist.push({ id: 'm' + Date.now(), title: b.track.title, artist: b.track.artist || '', url: b.track.url || '' });
  } else if (b.removeId) {
    playlist = playlist.filter(t => t.id !== b.removeId);
  } else if (Array.isArray(b.playlist)) {
    playlist = b.playlist;
  }
  kvSet('music:playlist', playlist);
  broadcast('music_update', { playlist, nowPlaying: kvGet('music:now', null), playing: kvGet('music:playing', false) });
  res.json({ ok: true, playlist });
});

app.post('/api/music/play', (req, res) => {
  const b = req.body || {};
  const playlist = kvGet('music:playlist', []) || [];
  let track = null;
  if (b.title) track = b;
  else if (b.trackId) track = playlist.find(t => t.id === b.trackId) || null;
  else track = playlist[0] || null;
  kvSet('music:now', track);
  kvSet('music:playing', b.playing !== undefined ? !!b.playing : true);
  const state = { nowPlaying: track, playing: kvGet('music:playing', false), playlist };
  broadcast('music_update', state);
  res.json({ ok: true, ...state });
});

app.use('/api/tts', (_req, res) => {
  res.status(410).json({ ok: false, error: 'tts_disabled' });
});

// === Bot chat ===
app.get('/api/bot-chat/messages', (req, res) => {
  res.json({ ok: true, messages: getBotMessages(100), settings: getWidgetSettings('bot-chat', {}) });
});

app.get('/api/bot-chat/settings', (req, res) => {
  res.json({ ok: true, settings: getWidgetSettings('bot-chat', {}) });
});

app.post('/api/bot-chat/settings', (req, res) => {
  const settings = setWidgetSettings('bot-chat', req.body || {});
  res.json({ ok: true, settings });
});

app.post('/api/bot-chat/send', (req, res) => {
  const b = req.body || {};
  if (b.text) {
    const msg = { id: 'b' + Date.now(), text: String(b.text).slice(0, 500), fromBot: b.fromBot !== undefined ? b.fromBot : true, ts: Date.now() };
    pushBotMessage(msg.text, msg.fromBot);
    broadcast('bot_chat_message', { message: msg });
    res.json({ ok: true, message: msg });
  } else {
    res.status(400).json({ ok: false, error: 'text required' });
  }
});

// === Social links ===
app.get('/api/social-links', (req, res) => {
  res.json({ ok: true, links: kvGet('social:links', []) });
});

app.post('/api/social-links', (req, res) => {
  const b = req.body || {};
  let links = kvGet('social:links', []) || [];
  if (b.link && b.link.platform) {
    if (b.removeId) links = links.filter(l => l.id !== b.removeId);
    else links.push({ id: 's' + Date.now(), platform: b.link.platform, url: b.link.url || '', handle: b.link.handle || '' });
  } else if (Array.isArray(b.links)) links = b.links;
  kvSet('social:links', links);
  broadcast('social_update', { links });
  res.json({ ok: true, links });
});

app.delete('/api/social-links/:id', (req, res) => {
  let links = kvGet('social:links', []) || [];
  links = links.filter(l => l.id !== req.params.id);
  kvSet('social:links', links);
  broadcast('social_update', { links });
  res.json({ ok: true, links });
});

// === Link collection (تجميع الروابط) ===
app.get('/api/links', (req, res) => {
  res.json({ ok: true, links: kvGet('links', []) });
});

app.post('/api/links', (req, res) => {
  const b = req.body || {};
  let links = kvGet('links', []) || [];
  if (b.link && b.link.title) {
    if (b.removeId) links = links.filter(l => l.id !== b.removeId);
    else links.push({ id: 'l' + Date.now(), title: b.link.title, url: b.link.url || '', emoji: b.link.emoji || '🔗', ts: Date.now() });
  } else if (Array.isArray(b.links)) links = b.links;
  kvSet('links', links);
  broadcast('links_update', { links });
  res.json({ ok: true, links });
});

app.delete('/api/links/:id', (req, res) => {
  let links = kvGet('links', []) || [];
  links = links.filter(l => l.id !== req.params.id);
  kvSet('links', links);
  broadcast('links_update', { links });
  res.json({ ok: true, links });
});

// === Stats / badge ===
app.get('/api/stats', (req, res) => {
  const stats = kvGet('stats', { viewers: 0, likes: 0, follows: 0, gifts: 0, comments: 0, shares: 0, startedAt: Date.now() });
  res.json({ ok: true, stats });
});

// === Coin jar / Firework ===
app.get('/api/coin-jar', (req, res) => {
  res.json({ ok: true, coins: kvGet('coinjar:coins', 0), target: kvGet('coinjar:target', 1000), history: kvGet('coinjar:history', []) });
});

app.post('/api/coin-jar', (req, res) => {
  const b = req.body || {};
  const coins = Number(kvGet('coinjar:coins', 0)) + (Number(b.amount) || 0);
  kvSet('coinjar:coins', coins);
  if (b.target) kvSet('coinjar:target', Number(b.target));
  broadcast('coin_jar_update', { coins, target: kvGet('coinjar:target', 1000), user: b.user || null });
  res.json({ ok: true, coins, target: kvGet('coinjar:target', 1000) });
});

app.post('/api/coin-jar/reset', (req, res) => {
  kvSet('coinjar:coins', 0);
  broadcast('coin_jar_update', { coins: 0, target: kvGet('coinjar:target', 1000) });
  res.json({ ok: true });
});

// Alert Library
app.get('/api/alert-library', (req, res) => {
  const category = req.query.category;
  let alerts = loadAlertCatalog();
  if (category && category !== 'all') {
    alerts = alerts.filter(a => a.category === category);
  }
  res.json(alerts);
});

app.get('/api/alert-library/store/owned', (req, res) => {
  const alerts = loadAlertCatalog();
  const owned = alerts.filter(a => a.is_owned).map(a => a.id);
  res.json({ ok: true, owned });
});

app.get('/api/alert-library/store/orders', (req, res) => {
  res.json({ ok: true, orders: [] });
});

app.post('/api/alert-library/attach', (req, res) => {
  const alertId = req.body.alertId;
  const alerts = loadAlertCatalog();
  const alert = alerts.find(a => a.id === alertId);
  if (alert) {
    res.json({
      ok: true, attached: true, alertId,
      library_alert_id: alertId,
      video_filename: alert.name || 'Alert',
      duration_seconds: alert.duration_seconds || 5,
      preview_url: alert.preview_url || '',
      thumbnail_url: alert.thumbnail_url || '',
      name: alert.name || ''
    });
  } else {
    res.json({ ok: true, attached: true, alertId, library_alert_id: alertId });
  }
});

// === Test events - fire REAL broadcasts per section (dashboard preview buttons) ===
function fireTestEvent(widgetId, payload) {
  const id = widgetId.toLowerCase();
  const user = {
    uniqueId: 'viewer_' + Math.floor(Math.random() * 90000 + 10000),
    nickname: payload && payload.nickname ? payload.nickname : mockUserName(),
    avatar: payload && payload.avatar ? payload.avatar : '',
    profilePicture: null,
  };
  const b = payload || {};

  // Goal widget demo buttons (`like-goal-demo`, `follow-goal-demo`, ...).
  // These must be handled before the generic like/follow/gift/donation branches.
  if (id.endsWith('-goal-demo')) {
    const key = goalWidgetKeyFromParam(id.slice(0, -'-demo'.length));
    const meta = key ? GOAL_WIDGETS[key] : null;
    if (!meta) return { event: 'goal-demo', error: 'unknown goal widget' };
    const g = goalGetAll()[key] || {};
    const demo = {
      current_value: Number(g.current) || 0,
      goal_value: Number(g.target) || 0,
      mode: 'demo',
    };
    if (key === 'donation') demo.month_key = getGoalSettings(key).month_key;
    broadcast(meta.event + '_update', demo);
    return { event: key + '_goal_demo', goal: key, current_value: demo.current_value };
  }

  if (id.startsWith('like') || id.includes('top-likes') || id === 'heart-me-goal' || id === 'l'){
    const n = Number(b.likeCount) || Math.floor(Math.random() * 40 + 5);
    updateLikeLeaderboard(user, n);
    broadcast('like', { user, likeCount: n, total: [...likeLeaderboard.values()].reduce((s, e) => s + e.score, 0), mock: true });
    broadcast('like_overlay_update', {
      user,
      nickname: user.nickname,
      avatar: user.avatar || '',
      userId: user.uniqueId,
      likeCount: n,
      total: [...likeLeaderboard.values()].reduce((s, e) => s + e.score, 0),
      mock: true,
    });
    pushLatestEvent('like', { uniqueId: user.uniqueId, nickname: user.nickname, avatar: '', likeCount: n });
    goalAdd('like', n); broadcastGoals('like'); broadcastAllTops(); bumpStats('likes', n);
    return { event: 'like', user, likeCount: n };
  }
  if (id.startsWith('follow') || id.includes('top-follow')) {
    broadcast('follow_overlay_update', { user, action: 'follow', mock: true });
    pushLatestEvent('follow', { uniqueId: user.uniqueId, nickname: user.nickname, avatar: '' });
    goalAdd('follow', 1); broadcastGoals('follow'); bumpStats('follows');
    const info = kvGet('room:info', null) || {};
    const base = Number(info.followerCount) || 0;
    const nextTotal = (Number(kvGet('total_follow:count', base)) || 0) + 1;
    kvSet('total_follow:count', nextTotal);
    broadcast('total_follow_update', {
      totalFollowers: nextTotal,
      nickname: info.nickname || user.nickname || '',
      avatar: info.avatar || user.avatar || '',
      mock: true,
    });
    return { event: 'follow', user };
  }
  if (id.includes('gift') || id.includes('top-gifters') || id === 'g') {
    const d = Number(b.diamondCount) || Math.floor(Math.random() * 50 + 5);
    const repeatCount = Number(b.repeatCount) || 1;
    const giftId = b.giftId || '5655';
    const giftName = b.giftName || ['Rose', 'TikTok', 'Galaxy', 'Lion', 'Panda'][Math.floor(Math.random() * 5)];
    const giftImageUrl = b.giftImageUrl || '/widgets/coin-jar/assets/rose_5655.webp';
    updateGiftLeaderboard(user, d * repeatCount);
    broadcast('gift_overlay_update', {
      user,
      gift: { id: giftId, name: giftName, image: giftImageUrl, diamondCount: d, repeatCount },
      diamondCount: d * repeatCount,
      mock: true,
    });
    broadcast('gift', { sender: { uniqueId: user.uniqueId, nickname: user.nickname, avatar: '' }, giftId, giftName, giftCount: repeatCount, giftImageUrl });
    broadcast('gift_challenge_gift', { challengeType: 'gift_challenge', data: { sender: { uniqueId: user.uniqueId, nickname: user.nickname, avatar: '' }, giftId, giftName, giftCount: repeatCount, giftCoins: d } });
    broadcast('team_scores_gift', { data: { sender: { uniqueId: user.uniqueId, nickname: user.nickname, avatar: '' }, giftId, giftName, giftCount: repeatCount, giftCoins: d } });
    broadcastGiftOverlays({
      user,
      giftId,
      giftName,
      giftImageUrl,
      diamondCount: d,
      repeatCount,
      mock: true,
    });
    pushLatestEvent('gift', { uniqueId: user.uniqueId, nickname: user.nickname, avatar: '', giftName, diamondCount: d * repeatCount });
    goalAdd('gift', d * repeatCount); broadcastGoals('gift'); broadcastAllTops(); bumpStats('gifts');
    if (b.heartMe || isHeartMeGift(giftName, giftId)) {
      goalAdd('heart-me', repeatCount);
      broadcastGoals('heart-me');
    }
    return { event: 'gift', user, gift: { id: giftId, name: giftName, diamondCount: d, repeatCount } };
  }
  if (id.includes('chat') || id.includes('comment') || id === 'c') {
    const text = b.text || b.comment || ['مرحباً بالجميع! 🎉', 'بث رائع 🔥', 'أحسنت يا بطل 💪', 'من أوروبا 🇪🇺', 'أول مرة أشاهد!', 'مشاركة لاحقاً 👋'][Math.floor(Math.random() * 6)];
    const comment = { uniqueId: user.uniqueId, nickname: user.nickname, avatar: '', text };
    broadcast('chat', { user, comment: text, mock: true });
    pushLatestEvent('comment', { uniqueId: user.uniqueId, nickname: user.nickname, avatar: '', comment: text });
    pushComment(comment); bumpStats('comments');
    return { event: 'comment', user, comment: text };
  }
  if (id.includes('share')) {
    broadcast('share_overlay_update', { user, action: 'share', mock: true });
    pushLatestEvent('share', { uniqueId: user.uniqueId, nickname: user.nickname, avatar: '' });
    bumpStats('shares');
    return { event: 'share', user };
  }
  if (id.includes('join') || id.includes('member')) {
    broadcast('member_join_overlay_update', { user, action: 'join', mock: true });
    pushLatestEvent('join', { uniqueId: user.uniqueId, nickname: user.nickname, avatar: '' });
    bumpStats('views');
    return { event: 'join', user };
  }
  if (id.includes('subscribe') || id.includes('sub')) {
    broadcast('subscribe_overlay_update', { user, monthCount: Number(b.monthCount) || 1, mock: true });
    pushLatestEvent('subscribe', { uniqueId: user.uniqueId, nickname: user.nickname, avatar: '' });
    goalAdd('follow', 1); broadcastGoals('follow');
    return { event: 'subscribe', user };
  }
  if (id.includes('viewer') || id.includes('count') || id === 'v') {
    const stats = kvGet('stats', { views: 0, startedAt: Date.now() });
    stats.views = (stats.views || 0) + Math.floor(Math.random() * 20 + 3);
    kvSet('stats', stats);
    broadcast('room_viewers_update', {
      currentViewerCount: stats.views,
      viewerCount: stats.views,
      totalViewers: stats.views,
      total: stats.views,
      mock: true,
    });
    broadcast('stats_update', stats);
    return { event: 'viewers', count: stats.views };
  }
  if (id.includes('goal') || id === 'gv' || id === 'gp') {
    const key = b.goal || b.key || 'like';
    const amount = Number(b.amount) || Math.floor(Math.random() * 20 + 5);
    const g = goalAdd(key, amount);
    broadcastGoals(key);
    broadcast('goal_progress_update', { goals: goalGetAll(), changed: key, ts: Date.now() });
    return { event: 'goal', goal: g, amount };
  }
  if (id.includes('donation') || id.includes('donate')) {
    const amount = Number(b.amount) || (Math.random() * 40 + 5);
    const donation = { name: user.nickname, amount: Math.round(amount * 100) / 100, currency: b.currency || 'USD', note: b.note || '' };
    pushDonation(donation);
    broadcast('donation_overlay_update', { donation, mock: true });
    goalAdd('donation', amount); broadcastGoals('donation'); bumpStats('donations');
    return { event: 'donation', donation };
  }
  if (id.includes('bot')) {
    const msg = { id: 'b' + Date.now(), text: b.text || 'مرحباً ' + user.nickname + '! 👋 أهلاً بك في البث', fromBot: !b.fromUser, ts: Date.now() };
    pushBotMessage(msg.text, msg.fromBot);
    broadcast('bot_chat_message', { message: msg });
    return { event: 'bot', message: msg };
  }
  if (id.includes('music') || id.includes('song')) {
    const track = { id: 'm' + Date.now(), title: b.title || ['Smells Like Teen Spirit', 'Grace', 'Skyline', 'Midnight City'][Math.floor(Math.random() * 4)], artist: b.artist || 'Test Artist', url: b.url || '' };
    const playlist = kvGet('music:playlist', []) || [];
    playlist.push(track);
    kvSet('music:playlist', playlist);
    kvSet('music:now', track); kvSet('music:playing', true);
    broadcast('music_update', { nowPlaying: track, playing: true, playlist });
    return { event: 'music', track };
  }
  if (id.includes('supporter') || id.includes('leaderboard')) {
    const s = { id: 's' + Date.now(), name: user.nickname, diamonds: Number(b.diamonds) || Math.floor(Math.random() * 500 + 50), avatar: '', timestamp: Math.floor(Date.now() / 1000) };
    const data = loadSupporters();
    data.push(s); saveSupporters(data);
    broadcastAllTops();
    pushLatestEvent('supporter', { uniqueId: user.uniqueId, nickname: user.nickname, avatar: '', diamonds: s.diamonds });
    return { event: 'supporter', supporter: s };
  }
  if (id.includes('coin') || id.includes('jar')) {
    const amount = Number(b.amount) || Math.floor(Math.random() * 100 + 10);
    const coins = Number(kvGet('coinjar:coins', 0)) + amount;
    kvSet('coinjar:coins', coins);
    broadcast('coin_jar_update', { coins, target: kvGet('coinjar:target', 1000), user });
    broadcast('coin_jar_gift', {
      giftPictureUrl: b.giftImageUrl || '/widgets/coin-jar/assets/rose_5655.webp',
      value: amount,
      repeatCount: 1,
      giftName: b.giftName || 'Rose',
      username: user.nickname,
      avatarUrl: user.avatar || '',
      sender: { nickname: user.nickname, uniqueId: user.uniqueId, avatar: user.avatar || '' },
      user,
      roomId: currentStreamerId || null,
      mock: true,
    });
    return { event: 'coin', coins, amount };
  }
  if (id.includes('fire') || id.includes('burst')) {
    broadcast('firework_burst', { user, mock: true });
    return { event: 'firework', user };
  }
  if (id.includes('challenge') || id.includes('subathon')) {
    const list = kvGet('challenges', []) || [];
    const ch = list.find(x => x.type === (b.type || 'gift')) || list[0];
    if (ch) { ch.progress = Math.min(Number(ch.progress || 0) + (Number(b.amount) || 1), Number(ch.goal) || 1); kvSet('challenges', list); }
    broadcast('challenge_update', { challenges: list });
    return { event: 'challenge', challenge: ch };
  }
  if (id.includes('social') || id.includes('rotate')) {
    const links = kvGet('social:links', []) || [];
    broadcast('social_click', { link: links.find(x => x.platform === 'tiktok') || links[0] || null, user });
    return { event: 'social_click' };
  }
  if (id.includes('links')) {
    const links = [{ id: 'demo1', title: 'سيرفر ديسكورد', url: 'https://discord.gg/tikoverlay', emoji: '💬' }, { id: 'demo2', title: 'اشترك في القناة', url: 'https://tiktok.com/@demo', emoji: '📺' }];
    kvSet('links', links);
    broadcast('links_update', { links });
    return { event: 'links', links };
  }
  if (id.includes('latest-event') || id.includes('event') || id === 'e') {
    const types = ['like', 'follow', 'gift', 'comment', 'join', 'share'];
    const t = b.eventType || types[Math.floor(Math.random() * types.length)];
    pushLatestEvent(t, { uniqueId: user.uniqueId, nickname: user.nickname, avatar: '', mock: true });
    return { event: t, user };
  }
  // default: like
  return fireTestEvent('like', payload);
}

app.get('/api/widget/test-event/:id', (req, res) => {
  const result = fireTestEvent(req.params.id, req.query || {});
  res.json({ ok: true, success: true, ...result });
});

app.post('/api/widget/test-event/:id', (req, res) => {
  const result = fireTestEvent(req.params.id, req.body || {});
  res.json({ ok: true, success: true, ...result });
});

// Initial data - real snapshots per widget
function buildInitialData(rawId) {
  const id = String(rawId || '').toLowerCase();
  let data = null;
  if (id.includes('support')) data = { supporters: loadSupporters().sort((a, b) => (b.diamonds || 0) - (a.diamonds || 0)).slice(0, 50) };
  else if (id.includes('like')) data = { top10: [...likeLeaderboard.values()].sort((a, b) => b.score - a.score).slice(0, 10) };
  else if (id.includes('gift')) data = { top50: [...giftLeaderboard.values()].sort((a, b) => b.score - a.score).slice(0, 50) };
  else if (id.includes('event')) data = { events: getLatestEvents(50) };
  else if (id.includes('goal')) data = { goals: goalGetAll() };
  else if (id.includes('chat') || id.includes('comment')) data = { comments: getComments(100) };
  else if (id.includes('music')) data = { playlist: kvGet('music:playlist', []), nowPlaying: kvGet('music:now', null), playing: kvGet('music:playing', false) };
  else if (id.includes('action')) {
    let actions = kvGet('actions', null);
    if (!actions) {
      actions = [
        { id: 'love', name: '', icon: 'fa-heart', count: 0 },
        { id: 'follow', name: '   ', icon: 'fa-user-plus', count: 0 },
        { id: 'vote', name: '', icon: 'fa-check', count: 0 },
        { id: 'share', name: '    ', icon: 'fa-retweet', count: 0 },
      ];
      kvSet('actions', actions);
    }
    data = { actions };
  }
  else if (id.includes('bot')) data = { messages: getBotMessages(100), settings: getWidgetSettings('bot-chat', {}) };
  else if (id.includes('donation')) data = { donations: getDonations(50) };
  else if (id.includes('social')) data = { links: kvGet('social:links', []) };
  else if (id.includes('link-scenes') || id.includes('links')) data = { links: kvGet('links', []) };
  else if (id.includes('challenge')) data = { challenges: kvGet('challenges', []) };
  else if (id.includes('coin')) data = { coins: kvGet('coinjar:coins', 0), target: kvGet('coinjar:target', 1000) };
  else if (id.includes('viewer') || id.includes('count')) data = { stats: kvGet('stats', {}) };
  return data;
}

app.get('/api/widget/initial-data/:id', (req, res) => {
  res.json({ ok: true, success: true, data: buildInitialData(req.params.id) });
});

app.get('/api/widget/initial-data/:id/:widget', (req, res) => {
  const widget = (req.params.widget || '').toLowerCase();
  if (widget.includes('coin')) {
    return res.json({ ok: true, success: true, data: { coins: kvGet('coinjar:coins', 0), target: kvGet('coinjar:target', 1000) } });
  }
  return res.json({ ok: true, success: true, data: buildInitialData(req.params.id) });
});

// API endpoints for TikTok service
app.get('/api/status', (req, res) => res.json(getStatus()));

app.get('/api/stats/streamer-profile', (req, res) => {
  const info = kvGet('room:info', null) || {};
  const uniqueId = String(info.uniqueId || currentStreamerId || '').trim().replace(/^@/, '');
  const nickname = String(info.nickname || '').trim();
  const avatar = String(info.avatar || '').trim();
  res.json({
    ok: true,
    success: true,
    data: {
      ...info,
      uniqueId,
      nickname: nickname || uniqueId || '',
      avatar,
    },
  });
});

app.post('/api/stats/media-proxy', async (req, res) => {
  try {
    const raw = String(req.body?.url || '').trim();
    let url;
    try { url = new URL(raw); } catch (_) { url = null; }
    if (!url || !/^https?:$/i.test(url.protocol)) {
      return res.status(400).json({ ok: false, error: 'invalid_url' });
    }
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = controller ? setTimeout(() => { try { controller.abort(); } catch (_) {} }, 15000) : null;
    try {
      const upstream = await fetch(url.toString(), {
        method: 'GET',
        redirect: 'follow',
        headers: {
          'User-Agent': 'Mozilla/5.0',
          'Accept': 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8',
        },
        ...(controller ? { signal: controller.signal } : {}),
      });
      if (!upstream.ok) {
        return res.status(upstream.status || 502).json({ ok: false, error: 'upstream_error' });
      }
      const ct = String(upstream.headers.get('content-type') || 'application/octet-stream').split(';')[0].trim();
      if (!/^image\//i.test(ct)) {
        return res.status(415).json({ ok: false, error: 'not_image' });
      }
      const buf = Buffer.from(await upstream.arrayBuffer());
      if (!buf.length) return res.status(502).json({ ok: false, error: 'empty' });
      res.setHeader('Content-Type', ct);
      res.setHeader('Cache-Control', 'public, max-age=3600');
      return res.send(buf);
    } finally {
      if (timer) clearTimeout(timer);
    }
  } catch (e) {
    return res.status(502).json({ ok: false, error: 'proxy_failed' });
  }
});

// === KURD OVERLAY RACE X ==================================================
// The race engine lives in ./race-x.js and owns all simulation state. These
// routes are the only write path for the control panel; the overlay widgets
// are read-only and receive the same state through the WebSocket.
//
// ⚠ معطّلة بطلب المستخدم: الملفات باقية على القرص، ولإرجاع اللعبة بدّل
//   RACE_X_ENABLED إلى true وأعد تشغيل السيرفر.
const RACE_X_ENABLED = false;
const createRaceX = RACE_X_ENABLED ? require('./race-x') : null;
const raceX = RACE_X_ENABLED ? createRaceX({
  kvGet, kvSet, broadcast, getUserAvatar, proxyAvatarUrl, getStatus,
}) : null;

function raceXJson(res, fn) {
  try {
    const out = fn();
    if (out && typeof out === 'object') return res.json(out);
    return res.json({ ok: true, result: out });
  } catch (e) {
    console.error('[RACE X] api error:', e && e.message);
    return res.status(500).json({ ok: false, error: 'race_x_error', message: e && e.message });
  }
}

if (!RACE_X_ENABLED) {
  // Hard-off: the panel/overlay must not reach the engine at all.
  app.use('/api/race-x', (req, res) =>
    res.status(404).json({ ok: false, error: 'race_x_disabled' }));
}

app.get('/api/race-x/state', (req, res) => raceXJson(res, () => raceX.getPublicState()));
app.get('/api/race-x/config', (req, res) => raceXJson(res, () => ({ ok: true, config: raceX.getConfig() })));
app.post('/api/race-x/config', (req, res) => raceXJson(res, () => ({ ok: true, config: raceX.updateConfig(req.body || {}) })));
app.get('/api/race-x/history', (req, res) => raceXJson(res, () => raceX.getHistory()));
app.post('/api/race-x/history/clear', (req, res) => raceXJson(res, () => raceX.clearHistory()));
app.post('/api/race-x/vehicles', (req, res) => raceXJson(res, () => ({ ok: true, vehicle: raceX.saveVehicle(req.body || {}), config: raceX.getConfig() })));
app.delete('/api/race-x/vehicles/:id', (req, res) => raceXJson(res, () => ({ ...raceX.deleteVehicle(req.params.id), config: raceX.getConfig() })));
app.post('/api/race-x/gifts', (req, res) => raceXJson(res, () => ({ ok: true, gift: raceX.saveGift(req.body || {}), config: raceX.getConfig() })));
app.delete('/api/race-x/gifts/:id', (req, res) => raceXJson(res, () => ({ ...raceX.deleteGift(req.params.id), config: raceX.getConfig() })));
app.post('/api/race-x/autoswap', (req, res) => raceXJson(res, () => ({ ok: true, rule: raceX.saveAutoSwap(req.body || {}), config: raceX.getConfig() })));
app.delete('/api/race-x/autoswap/:id', (req, res) => raceXJson(res, () => ({ ...raceX.deleteAutoSwap(req.params.id), config: raceX.getConfig() })));
app.post('/api/race-x/control', (req, res) => {
  const body = req.body || {};
  raceXJson(res, () => ({ ...raceX.control(body.action, body), state: raceX.getPublicState() }));
});
app.post('/api/race-x/entrants', (req, res) => raceXJson(res, () => ({ ...raceX.join(req.body || {}, { via: 'panel', allowGuest: true }), state: raceX.getPublicState() })));
app.delete('/api/race-x/entrants/:id', (req, res) => raceXJson(res, () => ({ ...raceX.removeEntrant(req.params.id), state: raceX.getPublicState() })));
app.post('/api/race-x/test', (req, res) => {
  const body = req.body || {};
  raceXJson(res, () => ({ ok: true, result: raceX.testEvent(body.kind || 'gift', body), state: raceX.getPublicState() }));
});
app.get('/api/race-x/export', (req, res) => raceXJson(res, () => raceX.exportConfig()));
app.post('/api/race-x/import', (req, res) => raceXJson(res, () => raceX.importConfig(req.body || {})));
app.post('/api/race-x/reset', (req, res) => raceXJson(res, () => raceX.resetAll()));

function requestConnect(uniqueId) {
  const since = Date.now() - lastConnectAttemptAt;
  if (lastConnectAttemptAt && since < MIN_CONNECT_INTERVAL_MS && !isConnected) {
    return {
      throttled: true,
      waitSeconds: Math.ceil((MIN_CONNECT_INTERVAL_MS - since) / 1000),
      uniqueId
    };
  }
  return connectToTikTok(uniqueId);
}

app.post('/api/connect', async (req, res) => {
  const { uniqueId } = req.body;
  if (!uniqueId) return res.status(400).json({ error: 'uniqueId required' });
  const out = await requestConnect(uniqueId);
  if (out && out.throttled) {
    return res.status(429).json({ success: false, error: 'محاولة اتصال قبل قليل، انتظر ' + out.waitSeconds + ' ثانية', uniqueId });
  }
  res.json(out);
});

app.post('/api/disconnect', (req, res) => {
  res.json(disconnectFromTikTok());
});

app.post('/api/leaderboard/reset', (req, res) => {
  const widget = String(req.body?.widget || req.body?.type || req.query?.widget || req.query?.type || '').toLowerCase();
  if (widget.includes('shar')) {
    resetShareLeaderboard();
  } else if (widget.includes('gift')) {
    giftLeaderboard.clear();
    broadcastToAll('top_gifters_reset', { message: 'Leaderboard reset' });
  } else if (widget.includes('like') || !widget) {
    resetLikeLeaderboard();
  } else {
    resetLikeLeaderboard();
  }
  res.json({ success: true, ok: true, widget: widget || 'top_likes' });
});

app.post('/api/widget/reset', (req, res) => {
  const widget = String(req.body?.widget || req.body?.key || req.body?.type || req.query?.widget || '').toLowerCase();
  if (widget.includes('shar')) {
    resetShareLeaderboard();
  } else if (widget.includes('gift')) {
    giftLeaderboard.clear();
    broadcastToAll('top_gifters_reset', { message: 'Leaderboard reset' });
  } else if (widget.includes('like')) {
    resetLikeLeaderboard();
  } else if (widget) {
    const key = req.body?.widget || req.body?.key || req.body?.type;
    if (key && WIDGET_SETTINGS_STORE && Object.prototype.hasOwnProperty.call(WIDGET_SETTINGS_STORE, key)) {
      delete WIDGET_SETTINGS_STORE[key];
    }
  }
  res.json({ ok: true, success: true, widget: widget || null });
});

// /stream/* endpoints (frontend expects these - BEFORE static middleware)
app.get('/stream/status', (req, res) => res.json(getStatus()));
app.post('/stream/connect', async (req, res) => {
  const { uniqueId } = req.body;
  if (!uniqueId) return res.status(400).json({ error: 'uniqueId required' });
  const out = await requestConnect(uniqueId);
  if (out && out.throttled) {
    return res.status(429).json({ success: false, error: 'محاولة اتصال قبل قليل، انتظر ' + out.waitSeconds + ' ثانية', uniqueId });
  }
  res.json(out);
});
app.post('/stream/disconnect', (req, res) => {
  res.json(disconnectFromTikTok());
});

// Explicit demo mode (optional, NEVER automatic) - clearly labeled as mock
app.post('/api/demo/start', (req, res) => {
  const uniqueId = (req.body && req.body.uniqueId) || 'tikoverlay_demo';
  startAutoDemo(uniqueId);
  res.json({ ok: true, connected: true, mock: true, uniqueId });
});

app.post('/api/demo/stop', (req, res) => {
  stopAutoDemo();
  isConnected = false;
  currentStreamerId = null;
  broadcast('connection_status', { connected: false, error: 'demo stopped', mock: false });
  broadcastStreamState('disconnected', null);
  res.json({ ok: true, connected: false, mock: false });
});

// Catch-all API - truthful 404 (no fake success)
app.all('/api/*', (req, res) => {
  res.status(404).json({ ok: false, success: false, error: 'unknown_endpoint', path: req.path });
});

// === Avatar Proxy ===
app.get('/proxy/avatar', async (req, res) => {
  const url = String(req.query.url || '').trim();
  if (!url) return res.status(400).json({ error: 'missing url parameter' });
  if (!/^https?:\/\//i.test(url)) return res.status(400).json({ error: 'invalid url' });
  try {
    const response = await fetch(url, {
      redirect: 'follow',
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
        'Accept': 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8',
        'Accept-Language': 'en-US,en;q=0.9',
        'Referer': 'https://www.tiktok.com/',
        'Origin': 'https://www.tiktok.com',
      }
    });
    if (!response.ok) {
      return res.status(502).type('image/svg+xml').send('<svg xmlns="http://www.w3.org/2000/svg" width="48" height="48"><circle cx="24" cy="24" r="22" fill="#333"/></svg>');
    }
    const contentType = String(response.headers.get('content-type') || 'image/jpeg').split(';')[0].trim();
    if (contentType && !contentType.startsWith('image/')) {
      return res.status(502).type('image/svg+xml').send('<svg xmlns="http://www.w3.org/2000/svg" width="48" height="48"><circle cx="24" cy="24" r="22" fill="#333"/></svg>');
    }
    res.setHeader('Content-Type', contentType || 'image/jpeg');
    res.setHeader('Cache-Control', 'public, max-age=300');
    res.setHeader('Access-Control-Allow-Origin', '*');
    const buffer = Buffer.from(await response.arrayBuffer());
    if (!buffer.length) {
      return res.status(502).type('image/svg+xml').send('<svg xmlns="http://www.w3.org/2000/svg" width="48" height="48"><circle cx="24" cy="24" r="22" fill="#333"/></svg>');
    }
    res.send(buffer);
  } catch (e) {
    res.status(502).type('image/svg+xml').send('<svg xmlns="http://www.w3.org/2000/svg" width="48" height="48"><circle cx="24" cy="24" r="22" fill="#333"/></svg>');
  }
});

// === Static Files ===
const MIME_TYPES = {
  '.html': 'text/html',
  '.css': 'text/css',
  '.js': 'application/javascript',
  '.json': 'application/json',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.mp3': 'audio/mpeg',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.webp': 'image/webp',
  '.map': 'application/json',
  '.txt': 'text/plain',
};

function serveStatic(req, res) {
  let urlPath = decodeURIComponent(req.path).replace(/^\/+/, '');

  // RACE X معطّلة بطلب المستخدم (الملفات باقية على القرص).
  if (!RACE_X_ENABLED && (urlPath === 'race-x' || urlPath === 'race-x.html' || urlPath.startsWith('widgets/race-x/'))) {
    return res.status(404).json({ ok: false, error: 'race_x_disabled' });
  }

  if (!urlPath || urlPath === '.') {
    // الصفحة الرئيسية = اللاندنغ بيج. لو الملف غير موجود نرجع للوحة التحكم.
    urlPath = fs.existsSync(path.join(APP_DATA, 'index.html')) ? 'index.html' : 'goals.html';
  }
  
  const fullPath = path.join(APP_DATA, urlPath);
  const normalized = path.normalize(fullPath);
  
  if (!normalized.startsWith(APP_DATA)) {
    return res.status(403).end();
  }

  // Check if file exists
  if (fs.existsSync(normalized) && fs.statSync(normalized).isFile()) {
    const ext = path.extname(normalized).toLowerCase();
    const mime = MIME_TYPES[ext] || 'application/octet-stream';
    res.setHeader('Content-Type', mime);
    fs.createReadStream(normalized).pipe(res);
    return;
  }

  // Special standalone pages (before SPA fallback)
  const segments = urlPath.split('/');
  const SPECIAL_PAGES = { 'store': 'store.html', 'donation-alerts': 'donation-alerts.html', 'actions': 'actions.html' };
  if (RACE_X_ENABLED) SPECIAL_PAGES['race-x'] = 'race-x.html';
  if (SPECIAL_PAGES[segments[0]]) {
    const specialPath = path.join(APP_DATA, SPECIAL_PAGES[segments[0]]);
    if (fs.existsSync(specialPath)) {
      res.setHeader('Content-Type', 'text/html');
      fs.createReadStream(specialPath).pipe(res);
      return;
    }
  }

  // Download route - serve the desktop installer from releases/ only.
  // Personal folders (Desktop/Downloads) are deliberately ignored so an
  // unrelated or old installer can never be served by mistake.
  if (urlPath === 'download/file' || urlPath === 'download/installer') {
    const APP_VERSION = '1.5.9';
    const relDir = path.join(APP_DATA, 'releases');
    const candidates = [];
    try {
      for (const name of fs.readdirSync(relDir)) {
        if (!/\.(exe|msi)$/i.test(name)) continue;
        if (!/^KurdOverlay-Setup-/.test(name)) continue;
        const full = path.join(relDir, name);
        try {
          const st = fs.statSync(full);
          if (st.isFile()) candidates.push({ name, full, mtime: st.mtimeMs });
        } catch (e) { /* ignore */ }
      }
    } catch (e) { /* releases/ missing */ }

    const exact = candidates.filter((c) => c.name.includes(APP_VERSION));
    const pool = (exact.length ? exact : candidates).sort((a, b) => b.mtime - a.mtime);
    if (pool.length) {
      const chosen = pool[0];
      res.setHeader('Content-Type', 'application/octet-stream');
      res.setHeader('Content-Disposition', `attachment; filename="${chosen.name}"`);
      res.setHeader('Cache-Control', 'no-store');
      fs.createReadStream(chosen.full).pipe(res);
      return;
    }
    res.status(404).json({
      error: 'installer_not_found',
      version: APP_VERSION,
      message: `Put the installer in releases/ (e.g. KurdOverlay-Setup-${APP_VERSION}.exe)`,
    });
    return;
  }

  // SPA routes fallback
  if (SPA_ROUTES.has(urlPath) || SPA_ROUTES.has(urlPath.split('/')[0])) {
    const goalsPath = path.join(APP_DATA, 'goals.html');
    if (fs.existsSync(goalsPath)) {
      res.setHeader('Content-Type', 'text/html');
      fs.createReadStream(goalsPath).pipe(res);
      return;
    }
  }

  res.status(404).end();
}

// Serve static files
app.use(serveStatic);

// === HTTP Server + WebSocket ===
const server = http.createServer(app);
const wss = new WebSocketServer({ noServer: true });

// WebSocket handling (from tiktok-service)
let TikLiveConnection;
try {
  const sdk = require('@tiktool/live');
  TikLiveConnection = sdk.TikTokLive || sdk.default;
  if (TikLiveConnection) console.log('[SDK] Loaded @tiktool/live');
} catch (e) {
  console.warn('[WARN] @tiktool/live not installed, mock mode:', e.message);
  TikLiveConnection = null;
}

const API_KEY = process.env.TIKTOK_API_KEY || '';
const LOG_FILE = path.join(USER_DATA, 'events.log');
const LOG_MAX_BYTES = Number(process.env.EVENTS_LOG_MAX_BYTES || 50 * 1024 * 1024);
let lastLogRotateCheck = 0;

function rotateEventLog() {
  const now = Date.now();
  if (now - lastLogRotateCheck < 60000) return;
  lastLogRotateCheck = now;
  try {
    if (fs.statSync(LOG_FILE).size > LOG_MAX_BYTES) {
      fs.renameSync(LOG_FILE, LOG_FILE + '.1');
      console.log('[LOG] rotated events.log -> events.log.1');
    }
  } catch (e) {}
}

let connection = null;
let currentStreamerId = null;
let isConnected = false;
let mockMode = false;
let mockInterval = null;
let manualDisconnect = false;
let lastConnectError = null;
let stateRevision = 0;

const sessions = new Map();
const likeLeaderboard = new Map();
const giftLeaderboard = new Map();
const shareLeaderboard = new Map();

const avatarFields = ['avatar', 'avatarLargeUrl', 'avatarThumbUrl', 'avatarMediumUrl', 'profilePictureUrl', 'profilePicture', 'avatarUrl', 'roomAvatar'];

function logEvent(type, data) {
  const entry = `[${new Date().toISOString()}] ${type}: ${JSON.stringify(data)}\n`;
  rotateEventLog();
  try { fs.appendFileSync(LOG_FILE, entry); } catch (e) {}
  console.log(`[EVENT] ${type}`, JSON.stringify(data).slice(0, 200));
}

function getUserAvatar(user) {
  if (!user) return null;
  if (user.profilePicture) {
    if (typeof user.profilePicture === 'string') return user.profilePicture;
    if (user.profilePicture.url) return user.profilePicture.url;
  }
  for (const field of avatarFields) {
    if (user[field] && typeof user[field] === 'string') return user[field];
  }
  return null;
}

function proxyAvatarUrl(url) {
  if (!url || typeof url !== 'string') return url;
  if (url.startsWith('/proxy/avatar?')) return url;
  if (/^https?:\/\//i.test(url)) {
    // Proxy external avatars (TikTok CDNs often block hotlink/referrer in OBS/browser sources).
    return `/proxy/avatar?url=${encodeURIComponent(url)}`;
  }
  return url;
}

function rewriteAvatars(obj) {
  if (!obj || typeof obj !== 'object') return obj;
  if (Array.isArray(obj)) return obj.map(item => rewriteAvatars(item));
  const result = { ...obj };
  for (const field of avatarFields) {
    if (result[field]) {
      if (typeof result[field] === 'string') result[field] = proxyAvatarUrl(result[field]);
      else if (typeof result[field] === 'object') {
        if (result[field].url) result[field].url = proxyAvatarUrl(result[field].url);
        result[field] = rewriteAvatars(result[field]);
      }
    }
  }
  if (result.user) result.user = rewriteAvatars(result.user);
  if (result.sender) result.sender = rewriteAvatars(result.sender);
  if (result.gift) result.gift = rewriteAvatars(result.gift);
  return result;
}

function broadcast(type, data) {
  const msg = JSON.stringify({ type, data: rewriteAvatars(data), ts: Date.now() });
  sessions.forEach((clientSet) => {
    clientSet.forEach((client) => {
      if (client.readyState === WebSocket.OPEN) {
        try { client.send(msg); } catch (e) {}
      }
    });
  });
  // Live Actions matching: every incoming event is evaluated against the
  // actions synced by the dashboard (see /api/internal/actions-sync).
  try { dispatchActionAlerts(type, data); } catch (e) {}
}

function broadcastToAll(type, data) { broadcast(type, data); }

function broadcastStreamState(state, uniqueId) {
  stateRevision++;
  broadcast('stream-state-updated', {
    state, stateRevision, generation: 1, updatedAt: Date.now(), timestamp: Date.now(),
    uniqueId: uniqueId || currentStreamerId, connected: state === 'connected'
  });
}

function broadcastLeaderboard() {
  const top10Likes = [...likeLeaderboard.values()].sort((a, b) => b.score - a.score).slice(0, 10);
  const top50Gifts = [...giftLeaderboard.values()].sort((a, b) => b.score - a.score).slice(0, 50);
  const combined = new Map();
  for (const e of top10Likes) combined.set(e.uniqueId, { ...e, likeScore: e.score, giftScore: 0 });
  for (const e of top50Gifts) {
    if (combined.has(e.uniqueId)) combined.get(e.uniqueId).giftScore = e.score;
    else combined.set(e.uniqueId, { ...e, likeScore: 0, giftScore: e.score });
  }
  const top3 = [...combined.values()].sort((a, b) => (b.likeScore + b.giftScore) - (a.likeScore + a.giftScore)).slice(0, 3);
  broadcastToAll('top_likes_update', { top10: top10Likes });
  broadcastToAll('top_gifters_update', { top50: top50Gifts });
  broadcastToAll('leaderboard_update', { topLikes: top10Likes, topGifts: top50Gifts, topCombined: top3 });
}

function updateLikeLeaderboard(user, likeCount) {
  if (!user?.uniqueId) return;
  const entry = likeLeaderboard.get(user.uniqueId) || { uniqueId: user.uniqueId, nickname: user.nickname || user.uniqueId, avatar: getUserAvatar(user), score: 0 };
  entry.score += likeCount || 1;
  if (user.nickname) entry.nickname = user.nickname;
  const avatar = getUserAvatar(user);
  if (avatar) entry.avatar = avatar;
  likeLeaderboard.set(user.uniqueId, entry);
}

function updateGiftLeaderboard(user, diamondCount) {
  if (!user?.uniqueId) return;
  const entry = giftLeaderboard.get(user.uniqueId) || { uniqueId: user.uniqueId, nickname: user.nickname || user.uniqueId, avatar: getUserAvatar(user), score: 0 };
  entry.score += diamondCount || 0;
  if (user.nickname) entry.nickname = user.nickname;
  const avatar = getUserAvatar(user);
  if (avatar) entry.avatar = avatar;
  giftLeaderboard.set(user.uniqueId, entry);
}

function updateShareLeaderboard(user, count = 1) {
  if (!user?.uniqueId) return;
  const entry = shareLeaderboard.get(user.uniqueId) || { uniqueId: user.uniqueId, nickname: user.nickname || user.uniqueId, avatar: getUserAvatar(user), score: 0 };
  entry.score += count || 1;
  if (user.nickname) entry.nickname = user.nickname;
  const avatar = getUserAvatar(user);
  if (avatar) entry.avatar = avatar;
  shareLeaderboard.set(user.uniqueId, entry);
}

function resetLikeLeaderboard() {
  likeLeaderboard.clear();
  broadcastToAll('top_likes_reset', { message: 'Leaderboard reset' });
}

function resetShareLeaderboard() {
  shareLeaderboard.clear();
  broadcastToAll('top_sharers_reset', { message: 'Leaderboard reset' });
}

let gentleTimer = null;
let gentleReconnectAttempts = 0;
const GENTLE_BACKOFF_MS = [15000, 30000, 60000, 120000];
const MAX_GENTLE_RECONNECTS = 4;
let rateLimitTimer = null;
let rateLimitRetries = 0;
const RATE_LIMIT_RETRY_MS = 5 * 60 * 1000;
const MAX_RATE_LIMIT_RETRIES = 3;

// Direct mode talks to TikTok, not to the (suspended) TikTools relay, so the
// hourly relay quota no longer applies. Keep a short guard only to stop a
// double-click from opening two sockets at once.
let lastConnectAttemptAt = 0;
const MIN_CONNECT_INTERVAL_MS = 3000;

// Closing a socket that is still CONNECTING makes the ws library raise an
// uncaught "closed before the connection was established" error.
function safeDisconnect(conn) {
  if (!conn) return;
  try {
    const sock = conn.ws;
    if (sock && typeof sock.on === 'function') sock.on('error', () => {});
  } catch (e) {}
  try { conn.autoReconnect = false; } catch (e) {}
  try { conn.disconnect(); } catch (e) {}
}

function isRateLimitClose(code, reasonStr) {
  const r = String(reasonStr || '').toLowerCase();
  if (r.includes('rate limit') || r.includes('too many') || r.includes('quota')) return true;
  return Number(code) === 4429;
}

// Retrying these can never succeed and only burns the hourly quota.
function isFatalAuthClose(code, reasonStr) {
  const r = String(reasonStr || '').toLowerCase();
  if (Number(code) === 4401) return true;
  return r.includes('evaluation period ended') || r.includes('upgrade at')
    || r.includes('api key invalid') || r.includes('invalid api key')
    || r.includes('unauthorized') || r.includes('payment') || r.includes('subscription');
}

function scheduleGentleReconnect(uniqueId) {
  if (manualDisconnect || rateLimitTimer || !uniqueId) return;
  if (gentleReconnectAttempts >= MAX_GENTLE_RECONNECTS) {
    broadcast('connection_status', { connected: false, error: 'تم إيقاف إعادة الاتصال التلقائي بعد عدة محاولات. أعد الاتصال يدوياً.', uniqueId });
    broadcastStreamState('failed', uniqueId);
    return;
  }
  const delay = GENTLE_BACKOFF_MS[Math.min(gentleReconnectAttempts, GENTLE_BACKOFF_MS.length - 1)];
  gentleReconnectAttempts += 1;
  gentleTimer = setTimeout(() => {
    gentleTimer = null;
    Promise.resolve(connectToTikTok(uniqueId, true)).catch(() => {});
  }, delay);
}

function handleRateLimit(uniqueId, reasonStr) {
  if (rateLimitTimer) return;
  if (rateLimitRetries >= MAX_RATE_LIMIT_RETRIES) {
    lastConnectError = 'تجاوز TikTok حد المحاولات. تم إيقاف المحاولات التلقائية — أعد المحاولة بعد قليل.';
    broadcast('connection_status', { connected: false, error: lastConnectError, uniqueId });
    broadcastStreamState('failed', uniqueId);
    logEvent('rate_limited', { uniqueId, retry: rateLimitRetries, givingUp: true, reason: reasonStr });
    return;
  }
  rateLimitRetries += 1;
  lastConnectError = 'تجاوز TikTok حد المحاولات. المحاولة التالية بعد 5 دقائق — ' + (reasonStr || 'Rate Limit Exceeded');
  broadcast('connection_status', { connected: false, error: lastConnectError, uniqueId });
  broadcastStreamState('waiting', uniqueId);
  logEvent('rate_limited', { uniqueId, retry: rateLimitRetries, reason: reasonStr });
  rateLimitTimer = setTimeout(() => {
    rateLimitTimer = null;
    Promise.resolve(connectToTikTok(uniqueId, true)).catch(() => {});
  }, RATE_LIMIT_RETRY_MS);
}

// === Direct-mode resolver (works without a valid TikTools key) ===
// The TikTools account behind TIKTOK_API_KEY is suspended, so relayed mode can
// never connect. Resolve the room + visitor cookie from TikTok directly and
// open the WebSocket in direct mode instead.
const TIKTOK_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

async function resolveTikTokRoom(uniqueId) {
  const apiUrl = `https://www.tiktok.com/api-live/user/room/?aid=1988&uniqueId=${encodeURIComponent(uniqueId)}&sourceType=54`;
  try {
    const resp = await fetch(apiUrl, {
      headers: { 'User-Agent': TIKTOK_UA, Accept: 'application/json', Referer: 'https://www.tiktok.com/' },
      signal: AbortSignal.timeout(12000),
    });
    if (resp.ok) {
      const data = await resp.json().catch(() => null);
      const user = data && data.data && data.data.user;
      if (user && user.roomId) {
        const status = Number(user.status);
        const stats = (data.data && data.data.stats) || {};
        const liveRoom = (data.data && data.data.liveRoom) || {};
        const liveStats = liveRoom.liveRoomStats || {};
        return {
          ok: true,
          exists: true,
          roomId: String(user.roomId),
          live: status === 2,
          status,
          uniqueId: user.uniqueId || uniqueId,
          nickname: user.nickname || '',
          avatar: user.avatarLarger || user.avatarMedium || user.avatarThumb || '',
          followerCount: Number(stats.followerCount) || 0,
          viewerCount: Number(liveStats.userCount) || 0,
          enterCount: Number(liveStats.enterCount) || 0,
        };
      }
      if (data && data.statusCode === 19881007) {
        return { ok: true, exists: false, roomId: null, live: false, status: 4, uniqueId };
      }
      if (data && data.data && data.data.user === null) {
        return { ok: true, exists: true, roomId: null, live: false, status: 4, uniqueId };
      }
    }
  } catch (e) {}

  try {
    const resp = await fetch(`https://www.tiktok.com/@${encodeURIComponent(uniqueId)}/live`, {
      headers: { 'User-Agent': TIKTOK_UA, Accept: 'text/html,application/xhtml+xml' },
      signal: AbortSignal.timeout(12000),
      redirect: 'follow',
    });
    const html = await resp.text();
    const statusMatch = html.match(/"status":(\d+)/);
    const status = statusMatch ? Number(statusMatch[1]) : null;
    const roomMatch = html.match(/"roomId":"(\d+)"/);
    if (status === 2 && roomMatch) return { ok: true, exists: true, roomId: roomMatch[1], live: true, status };
    if (status !== null) return { ok: true, exists: true, roomId: null, live: false, status };
  } catch (e) {}
  return { ok: false, exists: null, roomId: null, live: false, status: null };
}

let cachedTtwid = '';
let cachedTtwidAt = 0;
const TTWID_TTL_MS = 30 * 60 * 1000;

async function fetchTikTokTtwid() {
  if (cachedTtwid && Date.now() - cachedTtwidAt < TTWID_TTL_MS) return cachedTtwid;

  // Try a few times: tiktok.com sometimes answers without Set-Cookie and the
  // keyless sign server occasionally hiccups (first call can take ~9s).
  // Without ttwid the library cannot open the socket at all.
  for (let attempt = 0; attempt < 4; attempt++) {
    const ttwid = await fetchTikTokTtwidOnce();
    if (ttwid) {
      cachedTtwid = ttwid;
      cachedTtwidAt = Date.now();
      return ttwid;
    }
    if (attempt < 3) await new Promise((resolve) => setTimeout(resolve, 700));
  }
  return '';
}

async function fetchTikTokTtwidOnce() {
  try {
    const resp = await fetch('https://www.tiktok.com/', {
      headers: { 'User-Agent': TIKTOK_UA, Accept: 'text/html,application/xhtml+xml' },
      signal: AbortSignal.timeout(12000),
      redirect: 'follow',
    });
    const cookies = typeof resp.headers.getSetCookie === 'function' ? resp.headers.getSetCookie() : [];
    for (const cookie of cookies) {
      const match = /(?:^|;\s*)ttwid=([^;]+)/.exec(cookie);
      if (match) return match[1];
    }
    const raw = resp.headers.get('set-cookie') || '';
    const match = /ttwid=([^;]+)/.exec(raw);
    if (match) return match[1];
  } catch (e) {}

  try {
    const resp = await fetch('https://api.tik.tools/webcast/sign_url', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: 'https://www.tiktok.com/' }),
      signal: AbortSignal.timeout(25000),
    });
    if (resp.ok) {
      const data = await resp.json().catch(() => null);
      const cookies = (data && data.data && data.data.cookies) || '';
      const match = /ttwid=([^;]+)/.exec(cookies);
      if (match) return match[1];
    }
  } catch (e) {}
  return '';
}

function tikTokNotLiveMessage(uniqueId, room) {
  if (room && room.exists === false) {
    return `ما لقيت حساب TikTok بهذا الاسم: @${uniqueId} — تأكد من اليوزر (بدون مسافات أو اسم العرض)`;
  }
  return `الحساب @${uniqueId} مو لايف الحين — شغّل البث ثم اضغط «اتصال» مرة ثانية`;
}

function friendlyTikTokError(msg, uniqueId) {
  const text = String(msg || '');
  if (/not currently live/i.test(text)) {
    return `الحساب @${uniqueId} مو لايف الحين — شغّل البث ثم اضغط «اتصال» مرة ثانية`;
  }
  if (/session cookie/i.test(text)) {
    return 'تعذر الحصول على جلسة TikTok (ttwid) — تحقق من اتصال الإنترنت بالسيرفر';
  }
  if (/fetch failed|ENOTFOUND|EAI_AGAIN|ECONNREFUSED|ECONNRESET|ETIMEDOUT|timeout|network/i.test(text)) {
    return 'تعذر الوصول إلى TikTok من السيرفر — تحقق من الإنترنت أو جرّب VPN';
  }
  return text || 'فشل الاتصال بالبث';
}

async function connectToTikTok(uniqueId, isRetry) {
  lastConnectAttemptAt = Date.now();
  resetLikeMilestones();
  if (gentleTimer) { clearTimeout(gentleTimer); gentleTimer = null; }
  if (!isRetry) {
    gentleReconnectAttempts = 0;
    rateLimitRetries = 0;
  }
  lastConnectError = null;
  safeDisconnect(connection);
  connection = null;
  if (mockInterval) { clearInterval(mockInterval); mockInterval = null; }
  currentStreamerId = uniqueId;
  isConnected = false;
  mockMode = false;
  manualDisconnect = false;

  if (!TikLiveConnection) {
    lastConnectError = 'TikTok SDK not available' + (API_KEY ? '' : ' (TIKTOK_API_KEY missing in .env)');
    broadcast('connection_status', { connected: false, error: lastConnectError, uniqueId });
    broadcastStreamState('failed', uniqueId);
    logEvent('connect_failed', { uniqueId, error: lastConnectError });
    return { success: false, error: lastConnectError, uniqueId };
  }

  // Pre-flight: TikTok itself must report the creator as live (status 2).
  // This also gives us the room id, so the library never talks to the
  // suspended TikTools account.
  let room = { ok: false, exists: null, roomId: null, live: false, status: null };
  try {
    room = await resolveTikTokRoom(uniqueId);
  } catch (e) {}

  if (room.ok && !room.live) {
    lastConnectError = tikTokNotLiveMessage(uniqueId, room);
    isConnected = false;
    broadcast('connection_status', { connected: false, error: lastConnectError, uniqueId });
    broadcastStreamState('failed', uniqueId);
    logEvent('connect_failed', { uniqueId, error: lastConnectError });
    return { success: false, error: lastConnectError, uniqueId, notLive: true };
  }

  if (room.ok && room.live) {
    const info = {
      uniqueId: room.uniqueId || uniqueId,
      nickname: room.nickname || '',
      avatar: room.avatar || '',
      followerCount: Number(room.followerCount) || 0,
      viewerCount: Number(room.viewerCount) || 0,
      updatedAt: Date.now(),
    };
    kvSet('room:info', info);
    if (info.followerCount > 0) kvSet('total_follow:count', info.followerCount);
  }

  let sessionId = '';
  if (room.ok && room.live) {
    try { sessionId = await fetchTikTokTtwid(); } catch (e) {}
  }

  try {
    let failedFor = false;
    const connectionOptions = { uniqueId, apiKey: API_KEY || 'public', mode: 'direct' };
    if (room.ok && room.live && room.roomId) {
      connectionOptions.roomId = room.roomId;
      if (sessionId) connectionOptions.sessionId = sessionId;
    }
    connection = new TikLiveConnection(connectionOptions);
    try { connection.autoReconnect = false; } catch (e) {}
    connection.on('connected', () => {
      isConnected = true;
      mockMode = false;
      lastConnectError = null;
      if (mockInterval) { clearInterval(mockInterval); mockInterval = null; }
      broadcast('connection_status', { connected: true, mock: false, uniqueId });
      broadcastStreamState('connected', uniqueId);
      logEvent('connected', { uniqueId });

      const info = kvGet('room:info', null);
      if (info) {
        const snapshot = getTotalFollowSnapshot();
        broadcast('total_follow_bootstrap', snapshot);
        broadcast('total_follow_room_info', {
          nickname: snapshot.nickname,
          avatar: snapshot.avatar,
          totalFollowers: snapshot.totalFollowers,
          roomId: room.roomId || null,
        });
        broadcast('room_info_update', {
          nickname: info.nickname || '',
          avatar: info.avatar || '',
          totalFollowers: snapshot.totalFollowers,
          viewerCount: Number(info.viewerCount) || 0,
          roomId: room.roomId || null,
        });
        if (Number(info.viewerCount) > 0) {
          broadcast('room_viewers_update', {
            currentViewerCount: Number(info.viewerCount) || 0,
            viewerCount: Number(info.viewerCount) || 0,
            totalViewers: Number(info.viewerCount) || 0,
          });
        }
      }
      broadcast('coin_jar_settings', getCoinJarSettings());
    });
    connection.on('disconnected', (code, reasonStr) => {
      isConnected = false;
      const reason = (() => {
        try { return Buffer.isBuffer(reasonStr) ? reasonStr.toString('utf8') : String(reasonStr || ''); } catch (e) { return ''; }
      })();
      logEvent('disconnected', { uniqueId, code, reason, error: lastConnectError || 'manual' });
      if (manualDisconnect) return;
      if (isRateLimitClose(code, reason)) {
        safeDisconnect(connection);
        connection = null;
        handleRateLimit(uniqueId, reason || 'Rate Limit Exceeded');
        return;
      }
      if (isFatalAuthClose(code, reason)) {
        safeDisconnect(connection);
        connection = null;
        lastConnectError = 'مفتاح API غير صالح أو انتهت فترة التقييم — يجب ترقية اشتراك TikTools. (' + (reason || 'code ' + code) + ')';
        broadcast('connection_status', { connected: false, error: lastConnectError, uniqueId });
        broadcastStreamState('failed', uniqueId);
        logEvent('auth_blocked', { uniqueId, code, reason });
        return;
      }
      lastConnectError = 'انقطع الاتصال بالبث (' + (code || 'no code') + ') - ' + (reason || 'سبب غير محدد');
      broadcast('connection_status', { connected: false, error: lastConnectError, uniqueId });
      broadcastStreamState('disconnected', uniqueId);
      scheduleGentleReconnect(uniqueId);
    });
    connection.on('error', (err) => {
      isConnected = false;
      lastConnectError = friendlyTikTokError((err && err.message) || 'relay error', uniqueId);
      logEvent('error', { message: lastConnectError });
      broadcast('connection_status', { connected: false, error: lastConnectError, uniqueId });
      broadcastStreamState('failed', uniqueId);
    });
    connection.on('like', (data) => {
      const user = data.user || data;
      const n = data.likeCount || data.like_count || 1;
      const totalLikes = actionNum(
        data.totalLikeCount != null ? data.totalLikeCount
          : (data.totalLikes != null ? data.totalLikes : data.total),
        0
      );
      updateLikeLeaderboard(user, n);
      broadcast('like', { user: rewriteAvatars(user), likeCount: n, total: totalLikes });
      broadcast('like_overlay_update', {
        user: rewriteAvatars(user),
        nickname: user.nickname || user.uniqueId || 'Anonymous',
        avatar: getUserAvatar(user) || '',
        userId: user.uniqueId || '',
        likeCount: n,
        total: totalLikes,
      });
      pushLatestEvent('like', { uniqueId: user.uniqueId, nickname: user.nickname, avatar: getUserAvatar(user) });
      goalAdd('like', n);
      rewardCoinsForEvent(user, n);
      broadcastGoals('like');
      bumpStats('likes', n);
      broadcastLeaderboard();
    });
    connection.on('chat', (data) => {
      const user = data.user || data;
      broadcast('chat', rewriteAvatars(data));
      pushLatestEvent('comment', { uniqueId: user.uniqueId, nickname: user.nickname, avatar: getUserAvatar(user) });
      pushComment({ uniqueId: user.uniqueId, nickname: user.nickname, avatar: getUserAvatar(user), text: data.comment || '' });
      bumpStats('comments');
      // KURD OVERLAY RACE X: join words (دخول / تم ...) come from the panel.
      if (raceX) { try { raceX.onChat({ user, comment: data.comment || '' }); } catch (e) {} }
    });
    connection.on('social', (data) => {
      const action = data.action || data.type;
      const user = data.user || data;
      if (action === 'follow' || action === 2) {
        broadcast('follow_overlay_update', rewriteAvatars(data));
        pushLatestEvent('follow', { uniqueId: user.uniqueId, nickname: user.nickname, avatar: getUserAvatar(user) });
        goalAdd('follow', 1);
        broadcastGoals('follow');
        bumpStats('follows');
        // KURD OVERLAY RACE X: optional "join on follow".
        if (raceX) { try { raceX.onSocial({ user, action }); } catch (e) {} }
        const info = kvGet('room:info', null) || {};
        const base = Number(info.followerCount) || 0;
        const nextTotal = (Number(kvGet('total_follow:count', base)) || 0) + 1;
        kvSet('total_follow:count', nextTotal);
        broadcast('total_follow_update', {
          totalFollowers: nextTotal,
          nickname: info.nickname || user.nickname || '',
          avatar: info.avatar || getUserAvatar(user) || '',
        });
      } else if (action === 'share' || action === 3) {
        broadcast('share_overlay_update', rewriteAvatars(data));
        pushLatestEvent('share', { uniqueId: user.uniqueId, nickname: user.nickname, avatar: getUserAvatar(user) });
        bumpStats('shares');
      }
    });
    connection.on('gift', (data) => {
      const user = data.user || data.sender || data;
      const diamonds = Number(data.diamondCount || data.diamond_count || 0) || 0;
      const repeatCount = Number(data.repeatCount || data.repeat_count || 1) || 1;
      const giftName = data.giftName
        || (data.gift && (data.gift.name || data.gift.nameInLocalized))
        || 'Gift';
      const giftId = data.giftId != null ? String(data.giftId)
        : (data.gift_id != null ? String(data.gift_id)
          : (data.gift && data.gift.id != null ? String(data.gift.id) : ''));
      updateGiftLeaderboard(user, diamonds * repeatCount);
      giftGalleryAdd(giftId, repeatCount);
      broadcast('gift_overlay_update', rewriteAvatars(data));
      broadcast('gift', { sender: { uniqueId: user.uniqueId, nickname: user.nickname, avatar: getUserAvatar(user) }, giftId, giftName, giftCount: repeatCount, giftImageUrl: (data.gift && data.gift.image) || data.giftImageUrl || '' });
      broadcast('gift_challenge_gift', { challengeType: 'gift_challenge', data: { sender: { uniqueId: user.uniqueId, nickname: user.nickname, avatar: getUserAvatar(user) }, giftId, giftName, giftCount: repeatCount, giftCoins: diamonds } });
      broadcast('team_scores_gift', { data: { sender: { uniqueId: user.uniqueId, nickname: user.nickname, avatar: getUserAvatar(user) }, giftId, giftName, giftCount: repeatCount, giftCoins: diamonds } });
      broadcastGiftOverlays(data);
      pushLatestEvent('gift', { uniqueId: user.uniqueId, nickname: user.nickname, avatar: getUserAvatar(user), giftName, diamondCount: diamonds * repeatCount });
      goalAdd('gift', diamonds * repeatCount);
      rewardCoinsForEvent(user, Math.floor(diamonds / 5) + 1);
      broadcastGoals('gift');
      if (isHeartMeGift(giftName, giftId)) {
        goalAdd('heart-me', repeatCount);
        broadcastGoals('heart-me');
      }
      bumpStats('gifts');
      broadcastLeaderboard();
      // KURD OVERLAY RACE X: a real gift can join the race and/or boost the
      // sender's vehicle. The engine decides using the panel's gift rules.
      if (raceX) {
        try {
          raceX.onGift({
            user,
            giftName,
            giftId,
            coins: diamonds * repeatCount,
            repeatCount,
            diamonds,
          });
        } catch (e) { console.error('[RACE X] gift hook:', e.message); }
      }
    });
    connection.on('subscribe', (data) => {
      broadcast('subscribe_overlay_update', rewriteAvatars(data));
      pushLatestEvent('subscribe', { uniqueId: (data.user || data).uniqueId, nickname: (data.user || data).nickname, avatar: getUserAvatar(data.user || data) });
      bumpStats('subscribes');
    });
    connection.on('member', (data) => {
      const action = data.action || data.type;
      const user = data.user || data;
      if (action === 'join' || action === 1) {
        broadcast('member_join_overlay_update', rewriteAvatars(data));
        pushLatestEvent('join', { uniqueId: user.uniqueId, nickname: user.nickname, avatar: getUserAvatar(user) });
        bumpStats('views');
      }
    });
    connection.on('roomUserSeq', (data) => {
      const viewerCount = Number(data && (data.viewerCount ?? data.currentViewerCount)) || 0;
      const totalViewers = Number(data && data.totalViewers) || viewerCount;
      const payload = {
        ...(data && typeof data === 'object' ? data : {}),
        currentViewerCount: viewerCount,
        viewerCount,
        totalViewers,
      };
      broadcastToAll('room_viewers_update', payload);
      const info = kvGet('room:info', null);
      if (info && viewerCount > 0) {
        info.viewerCount = viewerCount;
        info.updatedAt = Date.now();
        kvSet('room:info', info);
      }
    });
    connection.connect().catch((err) => {
      const msg = friendlyTikTokError((err && err.message) || 'relay connection failed', uniqueId);
      lastConnectError = msg;
      isConnected = false;
      broadcast('connection_status', { connected: false, error: msg, uniqueId });
      broadcastStreamState('failed', uniqueId);
      logEvent('connect_failed', { uniqueId, error: msg });
    });

    setTimeout(() => {
      if (!isConnected && !failedFor && !lastConnectError) {
        failedFor = true;
        try { connection.disconnect(); } catch (e) {}
        connection = null;
        broadcast('connection_status', { connected: false, error: lastConnectError || 'Connection timeout - streamer may not be live', uniqueId });
        broadcastStreamState('failed', uniqueId);
        logEvent('connect_failed', { uniqueId, error: 'Connection timeout' });
      }
    }, 35000);

    return { success: true, uniqueId };
  } catch (e) {
    connection = null;
    const msg = friendlyTikTokError(e.message, uniqueId);
    lastConnectError = msg;
    broadcast('connection_status', { connected: false, error: msg, uniqueId });
    broadcastStreamState('failed', uniqueId);
    logEvent('connect_failed', { uniqueId, error: msg });
    return { success: false, error: msg, uniqueId };
  }
}

function disconnectFromTikTok() {
  manualDisconnect = true;
  resetLikeMilestones();
  stopAutoDemo();
  if (gentleTimer) { clearTimeout(gentleTimer); gentleTimer = null; }
  if (rateLimitTimer) { clearTimeout(rateLimitTimer); rateLimitTimer = null; }
  rateLimitRetries = 0;
  gentleReconnectAttempts = 0;
  if (mockInterval) { clearInterval(mockInterval); mockInterval = null; }
  safeDisconnect(connection);
  connection = null;
  isConnected = false; mockMode = false; currentStreamerId = null;
  broadcast('connection_status', { connected: false });
  broadcastStreamState('disconnected', null);
  return { success: true };
}

// === Auto Demo Mode (visible live simulation when real TikTok cannot connect) ===
const DEMO_USERNAMES = ['Sara', 'Khaled', 'Lina', 'Omar', 'Nour', 'Yousef', 'Huda', 'Tariq', 'Mira', 'Ali', 'Dana', 'Zaid', 'Rana', 'Fahad', 'Salma', 'Leena', 'Hamza'];
const DEMO_COMMENTS = ['مرحباً بالجميع! 🎉', 'بث رائع 🔥 أحسنت', 'أحسنت يا بطل 💪', 'من أوروبا 🇪🇺', 'أول مرة أشاهد!', 'روعة 👏 متابعك الجديد', 'شكراً على الهدية!'];
const DEMO_GIFTS = ['Rose', 'TikTok', 'Galaxy', 'Lion', 'Panda', 'Crown', 'Diamond'];
let demoSeenUsers = new Set();

function mockUserName() {
  let u = DEMO_USERNAMES[Math.floor(Math.random() * DEMO_USERNAMES.length)];
  if (demoSeenUsers.has(u)) u = DEMO_USERNAMES[Math.floor(Math.random() * DEMO_USERNAMES.length)];
  demoSeenUsers.add(u);
  return u;
}

function demoLiveTotal() {
  const st = kvGet('stats', { views: 0 });
  return Number(st.views) || likeLeaderboard.size || 0;
}

function startAutoDemo(uniqueId) {
  if (mockInterval) { clearInterval(mockInterval); mockInterval = null; }
  const streamer = uniqueId || currentStreamerId || 'tikoverlay_demo';
  currentStreamerId = streamer;
  isConnected = true;
  mockMode = true;
  lastConnectError = null;
  demoSeenUsers = new Set();
  broadcast('connection_status', { connected: true, mock: true, uniqueId: streamer });
  broadcastStreamState('connected', streamer);
  broadcast('platform_snapshot', { total: demoLiveTotal(), startedAt: kvGet('stats:startedAt', Date.now()), mock: true });
  logEvent('auto_demo_start', { uniqueId: streamer });

  mockInterval = setInterval(() => {
    try {
      const roll = Math.random();
      const user = { uniqueId: mockUserName().toLowerCase() + '_' + Math.floor(Math.random() * 900 + 100), nickname: mockUserName(), avatar: '', profilePicture: null };
      if (roll < 0.30) {
        const n = Math.floor(Math.random() * 45 + 5);
        updateLikeLeaderboard(user, n);
        broadcast('like', { user, likeCount: n, total: [...likeLeaderboard.values()].reduce((s, e) => s + e.score, 0), mock: true });
        pushLatestEvent('like', { uniqueId: user.uniqueId, nickname: user.nickname, avatar: '', likeCount: n });
        goalAdd('like', n); broadcastGoals('like'); bumpStats('likes', n);
        rewardCoinsForEvent(user, Math.floor(n / 10) + 1);
      } else if (roll < 0.45) {
        const d = Math.floor(Math.random() * 60 + 5);
        const gift = { id: 'g' + Date.now(), name: DEMO_GIFTS[Math.floor(Math.random() * DEMO_GIFTS.length)], diamondCount: d, repeatCount: Math.floor(Math.random() * 3 + 1) };
        updateGiftLeaderboard(user, d * gift.repeatCount);
        giftGalleryAdd(gift.name, gift.repeatCount);
        broadcast('gift_overlay_update', { user, gift, diamondCount: d * gift.repeatCount, mock: true });
        broadcast('gift', { sender: { uniqueId: user.uniqueId, nickname: user.nickname, avatar: '' }, giftId: gift.id, giftName: gift.name, giftCount: gift.repeatCount, giftImageUrl: '' });
        broadcast('gift_challenge_gift', { challengeType: 'gift_challenge', data: { sender: { uniqueId: user.uniqueId, nickname: user.nickname, avatar: '' }, giftId: gift.id, giftName: gift.name, giftCount: gift.repeatCount, giftCoins: d } });
        broadcast('team_scores_gift', { data: { sender: { uniqueId: user.uniqueId, nickname: user.nickname, avatar: '' }, giftId: gift.id, giftName: gift.name, giftCount: gift.repeatCount, giftCoins: d } });
        broadcast('coin_jar_gift', { user, amount: d, coins: Number(kvGet('coinjar:coins', 0)) + Math.floor(d / 5) + 1, roomId: streamer });
        pushLatestEvent('gift', { uniqueId: user.uniqueId, nickname: user.nickname, avatar: '', giftName: gift.name, diamondCount: d * gift.repeatCount });
        goalAdd('gift', d * gift.repeatCount); broadcastGoals('gift'); bumpStats('gifts');
        rewardCoinsForEvent(user, Math.floor(d / 5) + 1);
      } else if (roll < 0.55) {
        broadcast('follow_overlay_update', { user, action: 'follow', mock: true });
        pushLatestEvent('follow', { uniqueId: user.uniqueId, nickname: user.nickname, avatar: '' });
        goalAdd('follow', 1); broadcastGoals('follow'); bumpStats('follows');
      } else if (roll < 0.72) {
        const text = DEMO_COMMENTS[Math.floor(Math.random() * DEMO_COMMENTS.length)];
        broadcast('chat', { user, comment: text, mock: true });
        pushComment({ uniqueId: user.uniqueId, nickname: user.nickname, avatar: '', text });
        pushLatestEvent('comment', { uniqueId: user.uniqueId, nickname: user.nickname, avatar: '', comment: text });
        bumpStats('comments');
      } else if (roll < 0.80) {
        broadcast('member_join_overlay_update', { user, action: 'join', mock: true });
        pushLatestEvent('join', { uniqueId: user.uniqueId, nickname: user.nickname, avatar: '' });
        bumpStats('views');
      } else if (roll < 0.88) {
        broadcast('share_overlay_update', { user, action: 'share', mock: true });
        pushLatestEvent('share', { uniqueId: user.uniqueId, nickname: user.nickname, avatar: '' });
        bumpStats('shares');
      } else if (roll < 0.94) {
        const amt = Math.floor(Math.random() * 40 + 5);
        const donation = { name: user.nickname, amount: amt, currency: 'USD', note: '' };
        pushDonation(donation);
        broadcast('donation_overlay_update', { donation, mock: true });
        goalAdd('donation', amt); broadcastGoals('donation');
        pushLatestEvent('donation', { uniqueId: user.uniqueId, nickname: user.nickname, avatar: '', amount: amt });
      } else {
        broadcast('subscribe_overlay_update', { user, monthCount: Math.floor(Math.random() * 3 + 1), mock: true });
        pushLatestEvent('subscribe', { uniqueId: user.uniqueId, nickname: user.nickname, avatar: '' });
      }
      broadcastAllTops();
      const stats = kvGet('stats', { views: 0 });
      broadcast('room_viewers_update', { viewerCount: stats.views || 0, total: stats.views || 0, mock: true });
      broadcast('supporters_leaderboard_tick', { ts: Date.now(), mock: true });
      broadcast('platform_pulse', { total: demoLiveTotal(), startedAt: kvGet('stats:startedAt', Date.now()), events: getLatestEvents(6).map(e => e.event), mock: true });
      if (Math.random() < 0.2) broadcast('firework_gift', { user, giftCount: Math.floor(Math.random() * 2 + 1), giftName: 'Demo', mock: true });
    } catch (e) { logEvent('auto_demo_error', { message: e.message }); }
  }, 8000);
}

function stopAutoDemo() {
  if (mockInterval) { clearInterval(mockInterval); mockInterval = null; }
  mockMode = false;
}

function getStatus() {
  return {
    connected: isConnected, mock: mockMode, streamerId: currentStreamerId,
    lastError: lastConnectError,
    sessions: sessions.size,
    totalClients: [...sessions.values()].reduce((sum, s) => sum + s.size, 0),
    likeLeaderboardSize: likeLeaderboard.size, giftLeaderboardSize: giftLeaderboard.size
  };
}

function sendTo(ws, type, data) {
  if (ws.readyState === WebSocket.OPEN) {
    try { ws.send(JSON.stringify({ type, data: rewriteAvatars(data), ts: Date.now() })); } catch (e) {}
  }
}

function hydrateClient(ws) {
  sendTo(ws, 'overlay_config_update', getOverlayConfig());
  const allGoals = goalGetAll();
  sendTo(ws, 'goal_progress_update', { goals: allGoals, ts: Date.now() });
  // Goal widget hydration (settings + live progress) so overlays render instantly.
  for (const [key, meta] of Object.entries(GOAL_WIDGETS)) {
    const settings = getGoalSettings(key);
    if (settings) sendTo(ws, meta.event + '_settings', { ...settings, roomId: currentStreamerId || null });
    const g = allGoals[key] || {};
    const update = { current_value: Number(g.current) || 0, goal_value: Number(g.target) || 0 };
    if (key === 'donation') update.month_key = settings ? settings.month_key : null;
    sendTo(ws, meta.event + '_update', update);
  }
  sendTo(ws, 'latest_event_history', { events: getLatestEvents(30) });
  sendTo(ws, 'chat_history', { comments: getComments(50) });
  sendTo(ws, 'donation_history', { donations: getDonations(20) });
  sendTo(ws, 'bot_history', { messages: getBotMessages(30) });
  sendTo(ws, 'stats_update', kvGet('stats', { viewers: 0, likes: 0, follows: 0, gifts: 0, comments: 0, shares: 0, startedAt: Date.now() }));
  sendTo(ws, 'music_update', { nowPlaying: kvGet('music:now', null), playing: kvGet('music:playing', false), playlist: kvGet('music:playlist', []) });
  sendTo(ws, 'challenge_update', { challenges: kvGet('challenges', []) });
  // Challenge widgets (subathon / team scores) hydrate from their own events.
  sendTo(ws, 'subathon_settings', { settings: subathonSettings() });
  sendTo(ws, 'subathon_state', { data: subathonState(), serverNowMs: Date.now() });
  sendTo(ws, 'team_scores_settings', { settings: getWidgetSettings('team-scores', {}) });
  sendTo(ws, 'team_scores_state', { data: teamScoresState() });
  sendTo(ws, 'actions_update', { actions: kvGet('actions', []) });
  sendTo(ws, 'social_update', { links: kvGet('social:links', []) });
  sendTo(ws, 'links_update', { links: kvGet('links', []) });
  sendTo(ws, 'coin_jar_update', { coins: kvGet('coinjar:coins', 0), target: kvGet('coinjar:target', 1000) });
  // Overlay widget hydration (total follow / viewers / coin jar / actions / highest gift)
  const followSnapshot = getTotalFollowSnapshot();
  sendTo(ws, 'total_follow_bootstrap', followSnapshot);
  sendTo(ws, 'total_follow_room_info', {
    nickname: followSnapshot.nickname,
    avatar: followSnapshot.avatar,
    totalFollowers: followSnapshot.totalFollowers,
  });
  const roomInfo = kvGet('room:info', null);
  if (roomInfo) {
    sendTo(ws, 'room_info_update', {
      nickname: roomInfo.nickname || '',
      avatar: roomInfo.avatar || '',
      totalFollowers: followSnapshot.totalFollowers,
      viewerCount: Number(roomInfo.viewerCount) || 0,
    });
    if (isConnected && Number(roomInfo.viewerCount) > 0) {
      sendTo(ws, 'room_viewers_update', {
        currentViewerCount: Number(roomInfo.viewerCount) || 0,
        viewerCount: Number(roomInfo.viewerCount) || 0,
        totalViewers: Number(roomInfo.viewerCount) || 0,
      });
    }
  }
  sendTo(ws, 'coin_jar_settings', getCoinJarSettings());
  const top10Likes = [...likeLeaderboard.values()].sort((a, b) => b.score - a.score).slice(0, 10);
  const top50Gifts = [...giftLeaderboard.values()].sort((a, b) => b.score - a.score).slice(0, 50);
  sendTo(ws, 'top_likes_update', { top10: top10Likes });
  sendTo(ws, 'top_gifters_update', { top50: top50Gifts });
  sendTo(ws, 'top_supporters_update', { top50: loadSupporters().sort((a, b) => (b.diamonds || 0) - (a.diamonds || 0)).slice(0, 50) });
  sendTo(ws, 'supporters_leaderboard_tick', { ts: Date.now() });
  // KURD OVERLAY RACE X (state + saved config + winners history)
  if (raceX) { try { raceX.hydrate(sendTo, ws); } catch (e) { console.error('[RACE X] hydrate:', e.message); } }
  sendTo(ws, 'stream-state-updated', { state: isConnected ? 'connected' : 'disconnected', stateRevision, generation: 1, updatedAt: Date.now(), timestamp: Date.now(), uniqueId: currentStreamerId, connected: isConnected, mock: mockMode });
  sendTo(ws, 'connection_status', { connected: isConnected, mock: mockMode, uniqueId: currentStreamerId, error: lastConnectError || undefined });
}

// WebSocket
server.on('upgrade', (request, socket, head) => {
  const parsedUrl = new URL(request.url, `http://localhost:${PORT}`);
  if (parsedUrl.pathname !== '/ws') { socket.destroy(); return; }
  wss.handleUpgrade(request, socket, head, (ws) => {
    wss.emit('connection', ws, request);
  });
});

wss.on('connection', (ws) => {
  const sessionId = Date.now().toString(36) + Math.random().toString(36).slice(2);
  if (!sessions.has(sessionId)) sessions.set(sessionId, new Set());
  sessions.get(sessionId).add(ws);

  ws.send(JSON.stringify({ type: 'connected', data: { sessionId, status: getStatus() }, ts: Date.now() }));

  if (isConnected) {
    ws.send(JSON.stringify({ type: 'connection_status', data: { connected: true, mock: mockMode, uniqueId: currentStreamerId }, ts: Date.now() }));
  }

  // Hydrate this client with current state (instant render after reconnect)
  hydrateClient(ws);

  ws.on('message', (raw) => {
    try {
      const msg = JSON.parse(raw.toString());
      if (msg.type === 'subscribe' || msg.action === 'subscribe') {
        ws.streamerId = msg.streamerId;
        ws.send(JSON.stringify({ type: 'subscribed', streamerId: msg.streamerId, ts: Date.now() }));
        ws.send(JSON.stringify({
          type: 'stream-state-updated', state: isConnected ? 'connected' : 'disconnected',
          stateRevision, generation: 1, updatedAt: Date.now(), timestamp: Date.now(),
          uniqueId: currentStreamerId, connected: isConnected, mock: mockMode, ts: Date.now()
        }));
        ws.send(JSON.stringify({ type: 'connection_status', connected: isConnected, mock: mockMode, uniqueId: currentStreamerId, ts: Date.now() }));
        hydrateClient(ws);
      } else if (msg.type === 'ping' || msg.action === 'ping') {
        ws.send(JSON.stringify({ type: 'pong', ts: Date.now() }));
      } else if (msg.type === 'hydrate' || msg.action === 'hydrate') {
        hydrateClient(ws);
      } else if (msg.type === 'dashboard-register' || msg.type === 'dashboard_register') {
        ws.send(JSON.stringify({ type: 'SESSION_ACTIVE', sessionId: msg.sessionId, ts: Date.now() }));
      }
    } catch (e) {}
  });

  ws.on('close', () => {
    const clientSet = sessions.get(sessionId);
    if (clientSet) { clientSet.delete(ws); if (clientSet.size === 0) sessions.delete(sessionId); }
  });
});

// === Start Server ===
server.listen(PORT, () => {
  console.log(`\n========================================`);
  console.log(`  KurdOverlay Desktop Server`);
  console.log(`  Port: ${PORT}`);
  console.log(`  App Data: ${APP_DATA}`);
  console.log(`  User Data: ${USER_DATA}`);
  console.log(`========================================\n`);
  logEvent('server_start', { port: PORT, appData: APP_DATA });

  // Periodic leaderboard broadcast
  setInterval(() => {
    if (isConnected && (likeLeaderboard.size > 0 || giftLeaderboard.size > 0)) {
      broadcastLeaderboard();
    }
  }, 10000);
});

// Graceful shutdown
process.on('SIGINT', () => {
  disconnectFromTikTok();
  wss.clients.forEach(c => c.close());
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 2000);
});

process.on('uncaughtException', (err) => {
  console.error('[FATAL]', err);
  logEvent('uncaught_exception', { message: err.message, stack: err.stack });
});
