'use strict';

/**
 * KURD OVERLAY RACE X — server-authoritative race engine.
 *
 * The engine owns the whole race simulation (join, physics, gifts, vehicles,
 * winner) and is deliberately independent from Express/WebSocket details:
 * everything it needs is injected through `deps` by server.js. The browser
 * widgets only render the state they receive, so the race can never drift
 * between the control panel and the OBS overlay.
 *
 * Persistence (SQLite kv store):
 *   race-x:config   -> settings, vehicles, gift rules, auto-swap rules, effects
 *   race-x:history  -> finished race results (winner + standings)
 *   race-x:session  -> lightweight snapshot of the lobby (survives restarts)
 */

const KV_CONFIG = 'race-x:config';
const KV_HISTORY = 'race-x:history';
const KV_SESSION = 'race-x:session';
const KV_RACE_ID = 'race-x:raceId';

const TICK_MS = 50;
const BROADCAST_MS = 100;
const MAX_HISTORY = 60;

// ---------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------

function clamp(n, a, b) {
  n = Number(n);
  if (!Number.isFinite(n)) n = a;
  return Math.min(b, Math.max(a, n));
}

function num(v, def) {
  const n = Number(v);
  return Number.isFinite(n) ? n : def;
}

function str(v, def) {
  if (typeof v === 'string') return v;
  if (v == null) return def == null ? '' : String(def);
  return String(v);
}

function norm(s) {
  return String(s == null ? '' : s)
    .toLowerCase()
    .replace(/[\u064B-\u0652\u0670\u0640]/g, '') // Arabic diacritics + tatweel
    .replace(/\s+/g, ' ')
    .trim();
}

function nameMatches(needle, hay) {
  const a = norm(needle);
  const b = norm(hay);
  if (!a || !b) return false;
  return b === a || b.includes(a) || a.includes(b);
}

function uid(prefix) {
  return (prefix || 'id') + '_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
}

function safeId(value, fallback) {
  const raw = str(value || fallback || '').trim();
  return raw.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 40) || uid('id');
}

function deepMerge(base, patch) {
  const out = Array.isArray(base) ? base.slice() : { ...(base || {}) };
  if (!patch || typeof patch !== 'object') return out;
  for (const key of Object.keys(patch)) {
    const pv = patch[key];
    const bv = out[key];
    if (pv && typeof pv === 'object' && !Array.isArray(pv) && bv && typeof bv === 'object' && !Array.isArray(bv)) {
      out[key] = deepMerge(bv, pv);
    } else if (pv !== undefined) {
      out[key] = pv;
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// defaults
// ---------------------------------------------------------------------------

const DEFAULT_VEHICLES = [
  { id: 'street', name: 'سيارة شارع', kind: 'car', color: '#ef4444', accent: '#fecaca', baseSpeed: 100, accel: 100, tier: 1, builtin: true },
  { id: 'sport', name: 'سيارة رياضية', kind: 'sport', color: '#3b82f6', accent: '#bfdbfe', baseSpeed: 112, accel: 118, tier: 2, builtin: true },
  { id: 'bike', name: 'دراجة نارية', kind: 'bike', color: '#22d3ee', accent: '#a5f3fc', baseSpeed: 108, accel: 132, tier: 2, builtin: true },
  { id: 'truck', name: 'شاحنة', kind: 'truck', color: '#f59e0b', accent: '#fde68a', baseSpeed: 92, accel: 86, tier: 1, builtin: true },
  { id: 'rocket', name: 'صاروخ', kind: 'rocket', color: '#f97316', accent: '#fed7aa', baseSpeed: 136, accel: 150, tier: 3, builtin: true },
  { id: 'tank', name: 'دبابة', kind: 'tank', color: '#84cc16', accent: '#d9f99d', baseSpeed: 122, accel: 112, tier: 4, builtin: true },
  { id: 'ufo', name: 'طائرة فضائية', kind: 'ufo', color: '#a855f7', accent: '#e9d5ff', baseSpeed: 152, accel: 162, tier: 5, builtin: true },
];

const DEFAULT_GIFTS = [
  {
    id: 'rose', label: 'وردة', matchType: 'name', giftName: 'Rose', giftId: '',
    minCoins: 0, maxCoins: 0, priority: 10, effect: 'boost',
    speedPct: 12, accelPct: 10, durationMs: 3500, vehicleId: '', advancePct: 0,
    sound: 'boost', visual: 'nitro', message: 'دفعة سرعة! 🌹', enabled: true,
  },
  {
    id: 'rose5', label: '5 ورود', matchType: 'coins', giftName: '', giftId: '',
    minCoins: 5, maxCoins: 99, priority: 20, effect: 'boost',
    speedPct: 35, accelPct: 25, durationMs: 5000, vehicleId: '', advancePct: 0,
    sound: 'boost', visual: 'nitro', message: 'نيترو قوي! 🔥', enabled: true,
  },
  {
    id: 'rocket100', label: '100 عملة → صاروخ', matchType: 'coins', giftName: '', giftId: '',
    minCoins: 100, maxCoins: 299, priority: 30, effect: 'vehicle',
    speedPct: 10, accelPct: 10, durationMs: 1500, vehicleId: 'rocket', advancePct: 0,
    sound: 'upgrade', visual: 'upgrade', message: 'تحوّل إلى صاروخ! 🚀', enabled: true,
  },
  {
    id: 'tank300', label: '300 عملة → دبابة', matchType: 'coins', giftName: '', giftId: '',
    minCoins: 300, maxCoins: 0, priority: 40, effect: 'vehicle',
    speedPct: 15, accelPct: 10, durationMs: 1800, vehicleId: 'tank', advancePct: 0,
    sound: 'upgrade', visual: 'upgrade', message: 'تحوّل إلى دبابة! 🛡️', enabled: true,
  },
];

const DEFAULT_AUTOSWAP = [
  { id: 'swap100', coins: 100, vehicleId: 'rocket', enabled: true },
  { id: 'swap300', coins: 300, vehicleId: 'tank', enabled: true },
];

function defaultConfig() {
  return {
    version: 1,
    updatedAt: 0,
    settings: {
      enabled: true,
      laps: 3,
      trackLength: 1200,
      baseSpeed: 46,
      accelRate: 1.35,
      maxEntrants: 24,
      lanes: 3,
      countdownSec: 3,
      autoStart: false,
      autoStartDelayMs: 6000,
      minEntrants: 2,
      allowLateJoin: false,
      endOnFirst: false,
      finishGraceMs: 9000,
      resultHoldMs: 14000,
      autoRestart: true,
      clearOnRestart: true,
      maxBoostPct: 120,
      boostStackMode: 'add',
      defaultVehicleId: 'street',
      varyVehicles: true,
      showNames: true,
      showAvatars: true,
      showLeaderboard: true,
      leaderboardSize: 6,
      showSpeed: true,
      accent: '#f59e0b',
      trackTheme: 'night',
      unitsLabel: 'م',
      title: 'KURD OVERLAY RACE X',
      join: {
        giftEnabled: true,
        giftId: '',
        giftName: 'Rose',
        giftMinCoins: 0,
        chatEnabled: true,
        words: ['دخول', 'تم', 'انضم', 'join'],
        chatCommandPrefix: '',
        followEnabled: false,
        uniquePerRace: true,
      },
      fallbackBoost: { enabled: true, speedPct: 10, accelPct: 5, durationMs: 3000 },
      autoSwapEnabled: true,
    },
    effects: {
      sound: true,
      volume: 0.7,
      confetti: true,
      nitroParticles: true,
      cameraShake: true,
      winnerFanfare: true,
      boostScreenFlash: true,
      showJoinToast: true,
    },
    vehicles: DEFAULT_VEHICLES.map((v) => ({ ...v })),
    gifts: DEFAULT_GIFTS.map((g) => ({ ...g })),
    autoSwap: DEFAULT_AUTOSWAP.map((r) => ({ ...r })),
  };
}

// ---------------------------------------------------------------------------
// engine
// ---------------------------------------------------------------------------

module.exports = function createRaceX(deps) {
  const kvGet = deps.kvGet;
  const kvSet = deps.kvSet;
  const broadcast = deps.broadcast || function () {};
  const getUserAvatar = deps.getUserAvatar || function () { return null; };
  const proxyAvatarUrl = deps.proxyAvatarUrl || function (u) { return u; };
  const getConnectionStatus = deps.getStatus || function () { return { connected: false }; };

  let config = loadConfig();
  let history = loadHistory();
  let session = kvGet(KV_SESSION, null) || null;

  let phase = 'waiting';
  let raceId = num(kvGet(KV_RACE_ID, 0), 0);
  let entrants = [];
  let winner = null;
  let standings = [];
  let startedAt = 0;
  let endedAt = 0;
  let countdownEndsAt = 0;
  let lastCountdownValue = null;
  let autoStartAt = 0;
  let graceEndsAt = 0;
  let restartAt = 0;
  let lastTick = 0;
  let lastBroadcast = 0;
  let timer = null;
  let dirty = false;

  restoreSession();

  // --- config -------------------------------------------------------------

  function loadConfig() {
    const stored = kvGet(KV_CONFIG, null);
    const cfg = deepMerge(defaultConfig(), stored && typeof stored === 'object' ? stored : {});
    cfg.vehicles = Array.isArray(cfg.vehicles) && cfg.vehicles.length ? cfg.vehicles : DEFAULT_VEHICLES.map((v) => ({ ...v }));
    cfg.gifts = Array.isArray(cfg.gifts) ? cfg.gifts : DEFAULT_GIFTS.map((g) => ({ ...g }));
    cfg.autoSwap = Array.isArray(cfg.autoSwap) ? cfg.autoSwap : DEFAULT_AUTOSWAP.map((r) => ({ ...r }));
    sanitizeSettings(cfg);
    return cfg;
  }

  function sanitizeSettings(cfg) {
    const s = cfg.settings;
    s.laps = Math.round(clamp(s.laps, 1, 12));
    s.trackLength = Math.round(clamp(s.trackLength, 100, 20000));
    s.baseSpeed = clamp(s.baseSpeed, 5, 400);
    s.accelRate = clamp(s.accelRate, 0.1, 8);
    s.maxEntrants = Math.round(clamp(s.maxEntrants, 1, 200));
    s.lanes = Math.round(clamp(s.lanes, 1, 8));
    s.countdownSec = Math.round(clamp(s.countdownSec, 0, 15));
    s.autoStartDelayMs = Math.round(clamp(s.autoStartDelayMs, 0, 600000));
    s.minEntrants = Math.round(clamp(s.minEntrants, 1, s.maxEntrants));
    s.finishGraceMs = Math.round(clamp(s.finishGraceMs, 0, 120000));
    s.resultHoldMs = Math.round(clamp(s.resultHoldMs, 1000, 600000));
    s.maxBoostPct = clamp(s.maxBoostPct, 0, 1000);
    s.leaderboardSize = Math.round(clamp(s.leaderboardSize, 1, 20));
    s.boostStackMode = s.boostStackMode === 'max' ? 'max' : 'add';
    s.accent = /^#[0-9a-f]{6}$/i.test(str(s.accent)) ? s.accent : '#f59e0b';
    s.trackTheme = ['night', 'sunset', 'neon'].includes(s.trackTheme) ? s.trackTheme : 'night';
    s.join = s.join || {};
    if (!Array.isArray(s.join.words)) s.join.words = ['دخول', 'تم'];
    s.join.words = s.join.words.map((w) => str(w).trim()).filter(Boolean).slice(0, 20);
    s.fallbackBoost = s.fallbackBoost || { enabled: true, speedPct: 10, accelPct: 5, durationMs: 3000 };
    cfg.effects = cfg.effects || {};
    cfg.effects.volume = clamp(cfg.effects.volume, 0, 1);
    // NOTE: sanitizeSettings runs while `config`/`phase` are still in their TDZ
    // (it is called from loadConfig()), so it must only use `cfg`.
    if (!cfg.vehicles.some((v) => v.id === s.defaultVehicleId)) {
      s.defaultVehicleId = cfg.vehicles[0] ? cfg.vehicles[0].id : 'street';
    }
  }

  function saveConfig() {
    config.updatedAt = Date.now();
    kvSet(KV_CONFIG, config);
    broadcast('race_x_config', config);
  }

  function getConfig() {
    return config;
  }

  function updateConfig(patch) {
    if (!patch || typeof patch !== 'object') return config;
    const next = deepMerge(config, patch);
    next.vehicles = config.vehicles;
    next.gifts = config.gifts;
    next.autoSwap = config.autoSwap;
    config = next;
    sanitizeSettings(config);
    saveConfig();
    broadcastState(true);
    return config;
  }

  // --- vehicles / gifts / auto-swap CRUD ----------------------------------

  function vehicleById(id) {
    return config.vehicles.find((v) => v.id === id) || null;
  }

  function sanitizeVehicle(input, previous) {
    const prev = previous || {};
    const out = {
      id: safeId(input.id || prev.id, uid('veh')),
      name: str(input.name, prev.name || 'مركبة').slice(0, 40),
      kind: ['car', 'sport', 'bike', 'truck', 'rocket', 'tank', 'ufo'].includes(input.kind) ? input.kind : (prev.kind || 'car'),
      color: /^#[0-9a-f]{6}$/i.test(str(input.color)) ? input.color : (prev.color || '#ef4444'),
      accent: /^#[0-9a-f]{6}$/i.test(str(input.accent)) ? input.accent : (prev.accent || '#fecaca'),
      baseSpeed: clamp(num(input.baseSpeed, prev.baseSpeed || 100), 10, 400),
      accel: clamp(num(input.accel, prev.accel || 100), 10, 400),
      tier: Math.round(clamp(num(input.tier, prev.tier || 1), 1, 9)),
      builtin: !!prev.builtin,
    };
    if (out.id !== prev.id) out.builtin = false;
    return out;
  }

  function saveVehicle(input) {
    const id = input && input.id ? safeId(input.id) : '';
    const idx = id ? config.vehicles.findIndex((v) => v.id === id) : -1;
    const vehicle = sanitizeVehicle(input || {}, idx >= 0 ? config.vehicles[idx] : null);
    if (idx >= 0) config.vehicles[idx] = vehicle;
    else config.vehicles.push(vehicle);
    saveConfig();
    return vehicle;
  }

  function deleteVehicle(id) {
    const idx = config.vehicles.findIndex((v) => v.id === id);
    if (idx < 0) return { ok: false, error: 'vehicle_not_found' };
    if (config.vehicles.length <= 1) return { ok: false, error: 'last_vehicle' };
    config.vehicles.splice(idx, 1);
    for (const e of entrants) {
      if (e.vehicleId === id) e.vehicleId = config.vehicles[0].id;
    }
    if (config.settings.defaultVehicleId === id) config.settings.defaultVehicleId = config.vehicles[0].id;
    saveConfig();
    broadcastState(true);
    return { ok: true };
  }

  function sanitizeGift(input, previous) {
    const prev = previous || {};
    const effect = ['boost', 'vehicle', 'nitro', 'advance'].includes(input.effect) ? input.effect : (prev.effect || 'boost');
    const matchType = ['name', 'id', 'coins'].includes(input.matchType) ? input.matchType : (prev.matchType || 'name');
    return {
      id: safeId(input.id || prev.id, uid('gift')),
      label: str(input.label, prev.label || 'هدية').slice(0, 60),
      matchType,
      giftName: str(input.giftName, prev.giftName || '').slice(0, 60),
      giftId: str(input.giftId, prev.giftId || '').slice(0, 40),
      minCoins: Math.round(clamp(num(input.minCoins, prev.minCoins || 0), 0, 1000000)),
      maxCoins: Math.round(clamp(num(input.maxCoins, prev.maxCoins || 0), 0, 1000000)),
      priority: Math.round(clamp(num(input.priority, prev.priority || 10), 0, 1000)),
      effect,
      speedPct: clamp(num(input.speedPct, prev.speedPct || 0), 0, 1000),
      accelPct: clamp(num(input.accelPct, prev.accelPct || 0), 0, 1000),
      durationMs: Math.round(clamp(num(input.durationMs, prev.durationMs || 0), 0, 120000)),
      vehicleId: str(input.vehicleId, prev.vehicleId || '').slice(0, 40),
      advancePct: clamp(num(input.advancePct, prev.advancePct || 0), 0, 100),
      sound: ['none', 'boost', 'nitro', 'upgrade', 'coin', 'alert'].includes(input.sound) ? input.sound : (prev.sound || 'boost'),
      visual: ['none', 'nitro', 'upgrade', 'spark', 'flash'].includes(input.visual) ? input.visual : (prev.visual || 'nitro'),
      message: str(input.message, prev.message || '').slice(0, 120),
      enabled: input.enabled === undefined ? (prev.enabled !== false) : !!input.enabled,
    };
  }

  function saveGift(input) {
    const id = input && input.id ? safeId(input.id) : '';
    const idx = id ? config.gifts.findIndex((g) => g.id === id) : -1;
    const gift = sanitizeGift(input || {}, idx >= 0 ? config.gifts[idx] : null);
    if (idx >= 0) config.gifts[idx] = gift;
    else config.gifts.push(gift);
    saveConfig();
    return gift;
  }

  function deleteGift(id) {
    const idx = config.gifts.findIndex((g) => g.id === id);
    if (idx < 0) return { ok: false, error: 'gift_not_found' };
    config.gifts.splice(idx, 1);
    saveConfig();
    return { ok: true };
  }

  function sanitizeSwap(input, previous) {
    const prev = previous || {};
    return {
      id: safeId(input.id || prev.id, uid('swap')),
      coins: Math.round(clamp(num(input.coins, prev.coins || 0), 0, 1000000)),
      vehicleId: str(input.vehicleId, prev.vehicleId || config.vehicles[0].id).slice(0, 40),
      enabled: input.enabled === undefined ? (prev.enabled !== false) : !!input.enabled,
    };
  }

  function saveAutoSwap(input) {
    const id = input && input.id ? safeId(input.id) : '';
    const idx = id ? config.autoSwap.findIndex((r) => r.id === id) : -1;
    const rule = sanitizeSwap(input || {}, idx >= 0 ? config.autoSwap[idx] : null);
    if (idx >= 0) config.autoSwap[idx] = rule;
    else config.autoSwap.push(rule);
    config.autoSwap.sort((a, b) => a.coins - b.coins);
    saveConfig();
    return rule;
  }

  function deleteAutoSwap(id) {
    const idx = config.autoSwap.findIndex((r) => r.id === id);
    if (idx < 0) return { ok: false, error: 'rule_not_found' };
    config.autoSwap.splice(idx, 1);
    saveConfig();
    return { ok: true };
  }

  // --- entrants -----------------------------------------------------------

  function makeEntrant(user, via) {
    const uniqueId = str(user.uniqueId || user.userId || user.id || '', '').trim();
    let vehicle = vehicleById(config.settings.defaultVehicleId) || config.vehicles[0];
    if (config.settings.varyVehicles && config.vehicles.length) {
      const pool = config.vehicles.filter((v) => (v.tier || 1) <= 2);
      const basePool = pool.length ? pool : config.vehicles;
      vehicle = basePool[entrants.length % basePool.length] || vehicle;
    }
    return {
      id: norm(uniqueId) || uid('guest'),
      uniqueId,
      nickname: str(user.nickname || user.nickName || user.name || uniqueId, 'متسابق').slice(0, 40),
      avatar: proxyAvatarUrl(getUserAvatar(user) || '') || '',
      vehicleId: vehicle ? vehicle.id : 'street',
      lane: entrants.length % Math.max(1, config.settings.lanes),
      distance: 0,
      speed: 0,
      progress: 0,
      lap: 1,
      finished: false,
      finishTime: null,
      rank: 0,
      giftCoins: 0,
      buffs: [],
      autoSwapLevel: 0,
      variance: 0.97 + Math.random() * 0.06,
      joinedAt: Date.now(),
      via: via || 'chat',
      isMock: !!user.__mock,
    };
  }

  function join(user, meta) {
    if (!config.settings.enabled) return { ok: false, error: 'race_disabled' };
    if (!user) return { ok: false, error: 'no_user' };
    const uniqueId = str(user.uniqueId || user.userId || user.id || '', '').trim();
    if (!uniqueId && !meta?.allowGuest) return { ok: false, error: 'no_user' };
    const id = norm(uniqueId) || uid('guest');

    const existing = entrants.find((e) => e.id === id);
    if (existing) {
      // Same person cannot join twice in one round; refresh their profile instead.
      existing.nickname = str(user.nickname || existing.nickname, existing.nickname).slice(0, 40);
      const av = proxyAvatarUrl(getUserAvatar(user) || '');
      if (av) existing.avatar = av;
      emitEvent('duplicate', { entrant: publicEntrant(existing), via: meta?.via || 'chat' });
      return { ok: false, error: 'duplicate', entrant: publicEntrant(existing) };
    }

    const openForJoin = phase === 'waiting' || phase === 'idle' ||
      (phase === 'racing' && config.settings.allowLateJoin);
    if (!openForJoin) {
      emitEvent('join_rejected', {
        user: { uniqueId, nickname: str(user.nickname || uniqueId, '') },
        reason: phase,
      });
      return { ok: false, error: 'race_in_progress' };
    }

    if (entrants.length >= config.settings.maxEntrants) {
      emitEvent('join_rejected', {
        user: { uniqueId, nickname: str(user.nickname || uniqueId, '') },
        reason: 'full',
      });
      return { ok: false, error: 'race_full' };
    }

    const entrant = makeEntrant(user, meta?.via);
    entrant.id = id;
    entrants.push(entrant);
    if (phase === 'idle') phase = 'waiting';
    emitEvent('join', { entrant: publicEntrant(entrant), via: meta?.via || 'chat' });
    persistSession();
    maybeAutoStart();
    broadcastState(true);
    return { ok: true, entrant: publicEntrant(entrant) };
  }

  function removeEntrant(id) {
    const key = norm(id);
    const idx = entrants.findIndex((e) => e.id === key || norm(e.uniqueId) === key);
    if (idx < 0) return { ok: false, error: 'entrant_not_found' };
    const [removed] = entrants.splice(idx, 1);
    emitEvent('leave', { entrant: publicEntrant(removed) });
    persistSession();
    broadcastState(true);
    return { ok: true, entrant: publicEntrant(removed) };
  }

  function setEntrantVehicle(id, vehicleId) {
    const e = findEntrant(id);
    if (!e) return { ok: false, error: 'entrant_not_found' };
    const v = vehicleById(vehicleId);
    if (!v) return { ok: false, error: 'vehicle_not_found' };
    e.vehicleId = v.id;
    emitEvent('vehicle', { entrant: publicEntrant(e), vehicle: v, message: 'تم تغيير المركبة' });
    broadcastState(true);
    return { ok: true, entrant: publicEntrant(e) };
  }

  function findEntrant(id) {
    const key = norm(id);
    return entrants.find((e) => e.id === key || norm(e.uniqueId) === key) || null;
  }

  function publicEntrant(e) {
    const v = vehicleById(e.vehicleId) || config.vehicles[0] || {};
    const total = totalDistance();
    return {
      id: e.id,
      uniqueId: e.uniqueId,
      nickname: e.nickname,
      avatar: e.avatar,
      vehicleId: e.vehicleId,
      vehicleName: v.name || '',
      vehicleKind: v.kind || 'car',
      color: v.color || '#ef4444',
      accent: v.accent || '#fecaca',
      tier: v.tier || 1,
      lane: e.lane,
      distance: Math.round(e.distance * 10) / 10,
      progress: total > 0 ? clamp(e.distance / total, 0, 1) : 0,
      lap: Math.min(config.settings.laps, e.lap),
      speed: Math.round(e.speed * 10) / 10,
      rank: e.rank || 0,
      finished: !!e.finished,
      finishTime: e.finishTime,
      boostPct: activeBoostPct(e, Date.now()),
      nitro: e.buffs.some((b) => b.until > Date.now()),
      giftCoins: e.giftCoins,
      joinedAt: e.joinedAt,
      isMock: !!e.isMock,
    };
  }

  function rankedEntrants() {
    const list = entrants.slice().sort((a, b) => {
      if (a.finished && b.finished) return (a.finishTime || 0) - (b.finishTime || 0);
      if (a.finished) return -1;
      if (b.finished) return 1;
      return b.distance - a.distance;
    });
    list.forEach((e, i) => { e.rank = i + 1; });
    return list;
  }

  function totalDistance() {
    return Math.max(1, config.settings.trackLength * config.settings.laps);
  }

  // --- boost / effects ----------------------------------------------------

  function activeBoostPct(e, t) {
    const live = e.buffs.filter((b) => b.until > t);
    if (!live.length) return 0;
    let pct = config.settings.boostStackMode === 'max'
      ? Math.max(...live.map((b) => b.speedPct || 0))
      : live.reduce((sum, b) => sum + (b.speedPct || 0), 0);
    return Math.min(pct, config.settings.maxBoostPct);
  }

  function activeAccelPct(e, t) {
    const live = e.buffs.filter((b) => b.until > t);
    if (!live.length) return 0;
    return live.reduce((sum, b) => sum + (b.accelPct || 0), 0);
  }

  function applyBoost(e, opts) {
    const speedPct = clamp(num(opts.speedPct, 0), 0, 1000);
    const accelPct = clamp(num(opts.accelPct, 0), 0, 1000);
    const durationMs = Math.round(clamp(num(opts.durationMs, 3000), 100, 120000));
    if (speedPct <= 0 && accelPct <= 0) return null;
    const buff = {
      id: opts.id || uid('buff'),
      speedPct,
      accelPct,
      until: Date.now() + durationMs,
    };
    e.buffs.push(buff);
    if (e.buffs.length > 24) e.buffs = e.buffs.slice(-24);
    return buff;
  }

  function applyAutoSwap(e) {
    if (!config.settings.autoSwapEnabled) return;
    const rules = config.autoSwap
      .filter((r) => r.enabled && r.coins <= e.giftCoins)
      .sort((a, b) => b.coins - a.coins);
    for (const rule of rules) {
      const v = vehicleById(rule.vehicleId);
      if (!v) continue;
      if (rule.coins <= e.autoSwapLevel) continue;
      const current = vehicleById(e.vehicleId);
      if (current && v.tier <= current.tier) continue;
      e.autoSwapLevel = rule.coins;
      e.vehicleId = v.id;
      emitEvent('vehicle', { entrant: publicEntrant(e), vehicle: v, message: `ترقية تلقائية: ${v.name}`, auto: true });
      return;
    }
  }

  function matchGiftRule(giftName, giftId, coins) {
    const matches = [];
    for (const rule of config.gifts) {
      if (!rule.enabled) continue;
      let hit = false;
      if (rule.matchType === 'id') {
        hit = !!rule.giftId && String(rule.giftId) === String(giftId);
      } else if (rule.matchType === 'name') {
        hit = !!rule.giftName && nameMatches(rule.giftName, giftName);
      } else {
        const min = num(rule.minCoins, 0);
        const max = num(rule.maxCoins, 0);
        hit = coins >= min && (max <= 0 || coins <= max);
      }
      if (hit) matches.push(rule);
    }
    matches.sort((a, b) => (b.priority || 0) - (a.priority || 0) || (b.minCoins || 0) - (a.minCoins || 0));
    return matches[0] || null;
  }

  function applyGiftRule(e, rule, payload) {
    const giftName = payload.giftName || '';
    let acted = false;

    if (rule.effect === 'vehicle' && rule.vehicleId) {
      const v = vehicleById(rule.vehicleId);
      if (v) {
        e.vehicleId = v.id;
        emitEvent('vehicle', {
          entrant: publicEntrant(e),
          vehicle: v,
          ruleId: rule.id,
          giftName,
          coins: payload.coins || 0,
          message: rule.message || `مركبة جديدة: ${v.name}`,
          sound: rule.sound,
          visual: rule.visual,
        });
        acted = true;
      }
    }

    if (rule.effect === 'advance' && rule.advancePct > 0) {
      const step = (config.settings.trackLength * rule.advancePct) / 100;
      e.distance += step;
      checkFinish(e, Date.now());
      emitEvent('advance', {
        entrant: publicEntrant(e),
        ruleId: rule.id,
        giftName,
        coins: payload.coins || 0,
        message: rule.message || `تقدم ${rule.advancePct}% من اللفة!`,
        sound: rule.sound,
        visual: rule.visual,
      });
      acted = true;
    }

    if ((rule.effect === 'boost' || rule.effect === 'nitro' || rule.speedPct > 0 || rule.accelPct > 0) &&
        (rule.speedPct > 0 || rule.accelPct > 0)) {
      applyBoost(e, rule);
      emitEvent('boost', {
        entrant: publicEntrant(e),
        ruleId: rule.id,
        giftName,
        coins: payload.coins || 0,
        speedPct: rule.speedPct,
        durationMs: rule.durationMs,
        message: rule.message || `+${Math.round(rule.speedPct)}% سرعة`,
        sound: rule.sound,
        visual: rule.effect === 'nitro' ? 'nitro' : rule.visual,
      });
      acted = true;
    }

    if (!acted) {
      emitEvent('gift_ignored', { entrant: publicEntrant(e), giftName, reason: 'rule_no_effect' });
    }
    return acted;
  }

  // --- gift / chat / social hooks -----------------------------------------

  function onGift(payload) {
    if (!payload) return { ok: false };
    const user = payload.user || {};
    const coins = Math.max(0, num(payload.coins, 0));
    const giftName = str(payload.giftName, '');
    const giftId = str(payload.giftId, '');

    const joinCfg = config.settings.join;
    let isJoinGift = false;
    if (joinCfg.giftEnabled) {
      if (joinCfg.giftId) isJoinGift = String(joinCfg.giftId) === giftId;
      else if (joinCfg.giftName) isJoinGift = nameMatches(joinCfg.giftName, giftName);
      if (!isJoinGift && num(joinCfg.giftMinCoins, 0) > 0 && coins >= num(joinCfg.giftMinCoins, 0)) isJoinGift = true;
    }

    let joined = false;
    if (isJoinGift) joined = join(user, { via: 'gift' }).ok;

    const e = findEntrant(user.uniqueId || user.userId || '');
    if (!e) {
      if (!joined) {
        emitEvent('gift_ignored', {
          user: { uniqueId: str(user.uniqueId, ''), nickname: str(user.nickname, '') },
          giftName,
          coins,
          reason: 'not_in_race',
        });
      }
      return { ok: joined, joined };
    }

    e.giftCoins += coins;
    if (config.settings.autoSwapEnabled) applyAutoSwap(e);

    const rule = matchGiftRule(giftName, giftId, coins);
    if (rule) applyGiftRule(e, rule, { giftName, giftId, coins });
    else if (config.settings.fallbackBoost.enabled) {
      const fb = config.settings.fallbackBoost;
      applyBoost(e, { id: 'fallback', speedPct: fb.speedPct, accelPct: fb.accelPct, durationMs: fb.durationMs });
      emitEvent('boost', {
        entrant: publicEntrant(e),
        giftName,
        coins,
        speedPct: fb.speedPct,
        durationMs: fb.durationMs,
        message: `+${Math.round(fb.speedPct)}% سرعة`,
        sound: 'boost',
        visual: 'nitro',
        fallback: true,
      });
    }

    persistSession();
    broadcastState(true);
    return { ok: true, entrant: publicEntrant(e), ruleId: rule ? rule.id : null };
  }

  function onChat(payload) {
    if (!payload) return { ok: false };
    const joinCfg = config.settings.join;
    if (!joinCfg.chatEnabled) return { ok: false };
    const user = payload.user || {};
    let text = norm(payload.comment || payload.text || '');
    if (!text) return { ok: false };
    const prefix = str(joinCfg.chatCommandPrefix, '').trim().toLowerCase();
    if (prefix) {
      if (!text.startsWith(prefix)) return { ok: false };
      text = text.slice(prefix.length).trim();
    }
    const tokens = text.split(/[\s,!،.؟?]+/).filter(Boolean);
    const hit = (joinCfg.words || []).some((w) => {
      const word = norm(w);
      return word && tokens.includes(word);
    });
    if (!hit) return { ok: false };
    return join(user, { via: 'chat' });
  }

  function onSocial(payload) {
    if (!payload) return { ok: false };
    const joinCfg = config.settings.join;
    if (!joinCfg.followEnabled) return { ok: false };
    const action = payload.action || payload.type;
    if (!(action === 'follow' || action === 2 || action === 'share' || action === 3)) return { ok: false };
    return join(payload.user || {}, { via: 'follow' });
  }

  // --- race lifecycle -----------------------------------------------------

  function maybeAutoStart() {
    if (phase !== 'waiting' && phase !== 'idle') return;
    if (!config.settings.autoStart) { autoStartAt = 0; return; }
    if (entrants.length >= config.settings.minEntrants) {
      if (!autoStartAt) autoStartAt = Date.now() + config.settings.autoStartDelayMs;
    } else {
      autoStartAt = 0;
    }
  }

  function beginCountdown() {
    if (phase === 'countdown') return { ok: true };
    if (!entrants.length) return { ok: false, error: 'no_entrants' };
    autoStartAt = 0;
    raceId += 1;
    kvSet(KV_RACE_ID, raceId);
    phase = 'countdown';
    winner = null;
    standings = [];
    startedAt = 0;
    endedAt = 0;
    graceEndsAt = 0;
    restartAt = 0;
    countdownEndsAt = Date.now() + config.settings.countdownSec * 1000;
    lastCountdownValue = null;
    resetEntrantsForRace();
    emitEvent('countdown_start', { raceId, seconds: config.settings.countdownSec, entrants: entrants.length });
    persistSession();
    broadcastState(true);
    if (config.settings.countdownSec <= 0) startRace();
    return { ok: true, raceId };
  }

  function resetEntrantsForRace() {
    const pool = config.vehicles.filter((v) => (v.tier || 1) <= 2);
    const basePool = pool.length ? pool : config.vehicles;
    const fallback = vehicleById(config.settings.defaultVehicleId) || config.vehicles[0];
    entrants.forEach((e, i) => {
      e.distance = 0;
      e.speed = 0;
      e.progress = 0;
      e.lap = 1;
      e.finished = false;
      e.finishTime = null;
      e.rank = 0;
      e.giftCoins = 0;
      e.buffs = [];
      e.autoSwapLevel = 0;
      e.variance = 0.97 + Math.random() * 0.06;
      if (config.settings.varyVehicles && basePool.length) {
        // Distinct starting vehicle per racer so the grid never looks cloned.
        e.vehicleId = basePool[i % basePool.length].id;
      } else if (fallback) {
        e.vehicleId = fallback.id;
      }
    });
  }

  function startRace() {
    phase = 'racing';
    startedAt = Date.now();
    lastTick = startedAt;
    lastBroadcast = 0;
    graceEndsAt = 0;
    restartAt = 0;
    emitEvent('go', { raceId, startedAt, laps: config.settings.laps, totalDistance: totalDistance() });
    persistSession();
    broadcastState(true);
    ensureTimer();
    return { ok: true };
  }

  function checkFinish(e, t) {
    if (e.finished) return false;
    const total = totalDistance();
    if (e.distance < total) return false;
    e.distance = total;
    e.progress = 1;
    e.lap = config.settings.laps;
    e.speed = 0;
    e.finished = true;
    e.finishTime = startedAt ? Math.max(0, t - startedAt) : 0;
    e.rank = entrants.filter((x) => x.finished).length;

    const finisher = publicEntrant(e);
    standings.push(finisher);

    if (!winner) {
      winner = finisher;
      emitEvent('winner', {
        entrant: finisher,
        finishTime: e.finishTime,
        laps: config.settings.laps,
        message: `${e.nickname} وصل أولاً! 🏆`,
      });
      if (config.settings.endOnFirst) {
        endRace(t);
      } else {
        graceEndsAt = t + config.settings.finishGraceMs;
      }
    } else {
      emitEvent('finish', { entrant: finisher, finishTime: e.finishTime, rank: e.rank });
    }

    if (entrants.every((x) => x.finished)) endRace(t);
    persistSession();
    broadcastState(true);
    return true;
  }

  function endRace(t) {
    if (phase === 'finished') return;
    const stamp = t || Date.now();
    phase = 'finished';
    endedAt = stamp;
    graceEndsAt = 0;
    // Anybody still on track is ranked by covered distance.
    const rest = entrants.filter((e) => !e.finished).sort((a, b) => b.distance - a.distance);
    for (const e of rest) {
      e.rank = standings.length + 1;
      standings.push(publicEntrant(e));
    }
    const ranked = rankedEntrants().map((e) => publicEntrant(e));
    if (!winner && ranked.length) winner = ranked[0];
    const entry = {
      id: uid('race'),
      raceId,
      finishedAt: stamp,
      laps: config.settings.laps,
      trackLength: config.settings.trackLength,
      totalDistance: totalDistance(),
      durationMs: startedAt ? stamp - startedAt : 0,
      winner: winner || null,
      standings: ranked.slice(0, 10),
      entrantCount: entrants.length,
      mock: entrants.some((e) => e.isMock),
    };
    history.unshift(entry);
    history = history.slice(0, MAX_HISTORY);
    kvSet(KV_HISTORY, history);
    restartAt = config.settings.autoRestart ? stamp + config.settings.resultHoldMs : 0;
    emitEvent('race_end', { raceId, winner, durationMs: entry.durationMs, historyId: entry.id });
    persistSession();
    broadcastState(true);
  }

  function restartRound() {
    phase = 'waiting';
    if (config.settings.clearOnRestart) entrants = [];
    for (const e of entrants) {
      e.distance = 0; e.speed = 0; e.progress = 0; e.lap = 1;
      e.finished = false; e.finishTime = null; e.rank = 0;
      e.giftCoins = 0; e.buffs = []; e.autoSwapLevel = 0;
    }
    winner = null;
    standings = [];
    startedAt = 0;
    endedAt = 0;
    graceEndsAt = 0;
    restartAt = 0;
    autoStartAt = 0;
    emitEvent('reset', { raceId, next: 'waiting' });
    persistSession();
    broadcastState(true);
    return { ok: true };
  }

  function pauseRace() {
    if (phase !== 'racing') return { ok: false, error: 'not_racing' };
    phase = 'paused';
    emitEvent('pause', { raceId });
    broadcastState(true);
    return { ok: true };
  }

  function resumeRace() {
    if (phase !== 'paused') return { ok: false, error: 'not_paused' };
    phase = 'racing';
    lastTick = Date.now();
    emitEvent('resume', { raceId });
    broadcastState(true);
    ensureTimer();
    return { ok: true };
  }

  function control(action, payload) {
    const body = payload || {};
    switch (action) {
      case 'start':
        return beginCountdown();
      case 'countdown':
        return beginCountdown();
      case 'finish':
        endRace(Date.now());
        return { ok: true };
      case 'reset':
        return restartRound();
      case 'pause':
        return pauseRace();
      case 'resume':
        return resumeRace();
      case 'add':
        return join(body.user || body, { via: 'panel', allowGuest: true });
      case 'kick':
        return removeEntrant(body.id || body.uniqueId);
      case 'clear':
        entrants = [];
        winner = null;
        standings = [];
        phase = 'waiting';
        startedAt = 0;
        endedAt = 0;
        restartAt = 0;
        autoStartAt = 0;
        emitEvent('clear', {});
        persistSession();
        broadcastState(true);
        return { ok: true };
      case 'boost': {
        const e = findEntrant(body.id || body.uniqueId);
        if (!e) return { ok: false, error: 'entrant_not_found' };
        const buff = applyBoost(e, {
          id: 'manual',
          speedPct: num(body.speedPct, 25),
          accelPct: num(body.accelPct, 15),
          durationMs: num(body.durationMs, 4000),
        });
        emitEvent('boost', {
          entrant: publicEntrant(e),
          speedPct: num(body.speedPct, 25),
          durationMs: num(body.durationMs, 4000),
          message: body.message || 'دفعة سرعة تجريبية',
          sound: 'boost',
          visual: 'nitro',
          manual: true,
        });
        broadcastState(true);
        return { ok: true, buff };
      }
      case 'vehicle':
        return setEntrantVehicle(body.id || body.uniqueId, body.vehicleId);
      default:
        return { ok: false, error: 'unknown_action' };
    }
  }

  // --- physics ------------------------------------------------------------

  function stepRace(dt, t) {
    const s = config.settings;
    const total = totalDistance();
    let allDone = true;
    for (const e of entrants) {
      if (e.finished) continue;
      allDone = false;
      const v = vehicleById(e.vehicleId) || { baseSpeed: 100, accel: 100 };
      const pct = activeBoostPct(e, t);
      const accelPct = activeAccelPct(e, t);
      const target = s.baseSpeed * (v.baseSpeed / 100) * (1 + pct / 100) * e.variance;
      const accel = (v.accel / 100) * (1 + accelPct / 100) * s.accelRate;
      e.speed += (target - e.speed) * Math.min(1, dt * accel);
      e.distance += e.speed * dt;
      e.progress = clamp(e.distance / total, 0, 1);
      e.lap = Math.min(s.laps, Math.floor(e.distance / s.trackLength) + 1);
      if (e.distance >= total) checkFinish(e, t);
    }
    if (allDone) { endRace(t); return; }
    if (graceEndsAt && t >= graceEndsAt) { endRace(t); return; }
  }

  // --- broadcasting -------------------------------------------------------

  function publicSettings() {
    const s = config.settings;
    return {
      enabled: s.enabled,
      laps: s.laps,
      trackLength: s.trackLength,
      maxEntrants: s.maxEntrants,
      lanes: s.lanes,
      accent: s.accent,
      trackTheme: s.trackTheme,
      unitsLabel: s.unitsLabel,
      title: s.title,
      showNames: s.showNames,
      showAvatars: s.showAvatars,
      showLeaderboard: s.showLeaderboard,
      leaderboardSize: s.leaderboardSize,
      showSpeed: s.showSpeed,
      countdownSec: s.countdownSec,
    };
  }

  function getPublicState() {
    const ranked = rankedEntrants();
    return {
      ok: true,
      phase,
      raceId,
      laps: config.settings.laps,
      trackLength: config.settings.trackLength,
      totalDistance: totalDistance(),
      startedAt,
      endedAt,
      serverNow: Date.now(),
      countdown: phase === 'countdown' ? Math.max(0, Math.ceil((countdownEndsAt - Date.now()) / 1000)) : 0,
      autoStartAt: autoStartAt || 0,
      restartAt: restartAt || 0,
      entrants: ranked.map(publicEntrant),
      winner,
      standings: standings.slice(0, 10),
      settings: publicSettings(),
      effects: config.effects,
      connection: getConnectionStatus(),
      historyCount: history.length,
    };
  }

  function broadcastState(force) {
    const t = Date.now();
    if (!force && t - lastBroadcast < BROADCAST_MS) return;
    lastBroadcast = t;
    broadcast('race_x_state', getPublicState());
  }

  function emitEvent(kind, data) {
    broadcast('race_x_event', { kind, ...(data || {}), serverNow: Date.now() });
  }

  function hydrate(sendTo, ws) {
    if (typeof sendTo !== 'function' || !ws) return;
    sendTo(ws, 'race_x_config', config);
    sendTo(ws, 'race_x_state', getPublicState());
    sendTo(ws, 'race_x_history', { history: history.slice(0, 20) });
  }

  // --- persistence --------------------------------------------------------

  function persistSession() {
    try {
      kvSet(KV_SESSION, {
        savedAt: Date.now(),
        phase: phase === 'racing' || phase === 'countdown' || phase === 'paused' ? 'waiting' : phase,
        raceId,
        entrants: entrants.map((e) => ({
          uniqueId: e.uniqueId,
          nickname: e.nickname,
          avatar: e.avatar,
          vehicleId: e.vehicleId,
          lane: e.lane,
          joinedAt: e.joinedAt,
          isMock: e.isMock,
        })),
        winner,
      });
    } catch (err) {
      // Persistence must never take the race down.
    }
  }

  function restoreSession() {
    if (!session || typeof session !== 'object') return;
    const age = Date.now() - num(session.savedAt, 0);
    if (age > 6 * 60 * 60 * 1000) return; // stale lobby, ignore
    if (!Array.isArray(session.entrants)) return;
    entrants = session.entrants.map((e, i) => ({
      id: norm(e.uniqueId) || uid('guest'),
      uniqueId: str(e.uniqueId, ''),
      nickname: str(e.nickname, 'متسابق').slice(0, 40),
      avatar: str(e.avatar, ''),
      vehicleId: vehicleById(e.vehicleId) ? e.vehicleId : (config.settings.defaultVehicleId || 'street'),
      lane: Math.round(clamp(num(e.lane, i % Math.max(1, config.settings.lanes)), 0, 7)),
      distance: 0, speed: 0, progress: 0, lap: 1,
      finished: false, finishTime: null, rank: 0,
      giftCoins: 0, buffs: [], autoSwapLevel: 0,
      variance: 0.97 + Math.random() * 0.06,
      joinedAt: num(e.joinedAt, Date.now()),
      via: 'restore',
      isMock: !!e.isMock,
    }));
    phase = 'waiting';
  }

  function loadHistory() {
    const stored = kvGet(KV_HISTORY, []);
    return Array.isArray(stored) ? stored : [];
  }

  function clearHistory() {
    history = [];
    kvSet(KV_HISTORY, history);
    broadcast('race_x_history', { history: [] });
    return { ok: true };
  }

  function resetAll() {
    config = defaultConfig();
    saveConfig();
    entrants = [];
    winner = null;
    standings = [];
    phase = 'waiting';
    startedAt = 0;
    endedAt = 0;
    countdownEndsAt = 0;
    autoStartAt = 0;
    graceEndsAt = 0;
    restartAt = 0;
    raceId = 0;
    kvSet(KV_RACE_ID, 0);
    kvSet(KV_SESSION, null);
    emitEvent('reset_all', {});
    broadcastState(true);
    return { ok: true, config };
  }

  function exportConfig() {
    return {
      exportedAt: Date.now(),
      app: 'KURD OVERLAY RACE X',
      version: 1,
      config,
      history,
    };
  }

  function importConfig(payload) {
    if (!payload || typeof payload !== 'object') return { ok: false, error: 'invalid_payload' };
    const source = payload.config && typeof payload.config === 'object' ? payload.config : payload;
    const next = deepMerge(defaultConfig(), source);
    next.vehicles = Array.isArray(source.vehicles) && source.vehicles.length
      ? source.vehicles.map((v) => sanitizeVehicle(v, null))
      : DEFAULT_VEHICLES.map((v) => ({ ...v }));
    next.gifts = Array.isArray(source.gifts) ? source.gifts.map((g) => sanitizeGift(g, null)) : DEFAULT_GIFTS.map((g) => ({ ...g }));
    next.autoSwap = Array.isArray(source.autoSwap) ? source.autoSwap.map((r) => sanitizeSwap(r, null)) : DEFAULT_AUTOSWAP.map((r) => ({ ...r }));
    config = next;
    sanitizeSettings(config);
    saveConfig();
    if (Array.isArray(payload.history)) {
      history = payload.history.slice(0, MAX_HISTORY);
      kvSet(KV_HISTORY, history);
      broadcast('race_x_history', { history });
    }
    broadcastState(true);
    return { ok: true, config };
  }

  // --- timer --------------------------------------------------------------

  function ensureTimer() {
    if (timer) return;
    timer = setInterval(onTick, TICK_MS);
    if (timer.unref) timer.unref();
  }

  function onTick() {
    try {
      const t = Date.now();

      if (phase === 'countdown') {
        const left = Math.max(0, Math.ceil((countdownEndsAt - t) / 1000));
        if (left !== lastCountdownValue) {
          lastCountdownValue = left;
          if (left > 0) emitEvent('countdown', { value: left, raceId });
        }
        if (t >= countdownEndsAt) {
          startRace();
        } else {
          broadcastState();
        }
        return;
      }

      if (phase === 'waiting' || phase === 'idle') {
        if (autoStartAt && t >= autoStartAt) {
          autoStartAt = 0;
          beginCountdown();
        }
        return;
      }

      if (phase === 'paused') return;

      if (phase === 'finished') {
        if (restartAt && t >= restartAt) restartRound();
        return;
      }

      if (phase === 'racing') {
        const dt = Math.min(0.2, Math.max(0.001, (t - (lastTick || t)) / 1000));
        lastTick = t;
        stepRace(dt, t);
        broadcastState();
      }
    } catch (err) {
      // Never let a physics hiccup kill the interval.
      console.error('[RACE X] tick error:', err && err.message);
    }
  }

  ensureTimer();

  // --- public API ---------------------------------------------------------

  return {
    // state / config
    getConfig,
    getPublicState,
    updateConfig,
    getHistory: () => ({ ok: true, history }),
    clearHistory,
    resetAll,
    exportConfig,
    importConfig,
    // vehicles / gifts / auto-swap
    saveVehicle,
    deleteVehicle,
    saveGift,
    deleteGift,
    saveAutoSwap,
    deleteAutoSwap,
    // race control
    control,
    join,
    removeEntrant,
    setEntrantVehicle,
    // live hooks
    onGift,
    onChat,
    onSocial,
    // websocket
    hydrate,
    // testing helper (never presented as real traffic)
    testEvent(kind, payload) {
      const body = payload || {};
      if (kind === 'gift') {
        return onGift({
          user: {
            uniqueId: body.uniqueId || 'test_viewer',
            nickname: body.nickname || 'متسابق تجريبي',
            avatar: body.avatar || '',
            __mock: true,
          },
          giftName: body.giftName || 'Rose',
          giftId: body.giftId || '',
          coins: num(body.coins, 1),
        });
      }
      if (kind === 'chat') {
        return onChat({
          user: {
            uniqueId: body.uniqueId || 'test_viewer',
            nickname: body.nickname || 'متسابق تجريبي',
            avatar: body.avatar || '',
            __mock: true,
          },
          comment: body.comment || (config.settings.join.words[0] || 'دخول'),
        });
      }
      if (kind === 'join') {
        return join({
          uniqueId: body.uniqueId || 'test_viewer',
          nickname: body.nickname || 'متسابق تجريبي',
          avatar: body.avatar || '',
          __mock: true,
        }, { via: 'test', allowGuest: true });
      }
      return { ok: false, error: 'unknown_test_kind' };
    },
  };
};
