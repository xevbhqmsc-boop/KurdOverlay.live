const { TikLiveConnection } = require('@tiktool/live');

const conn = new TikLiveConnection({
  uniqueId: 'c6w.x',
  apiKey: 'tk_846fc85f8dc264e9b7885b526f5b9980b0edd0ab56eb0d02'
});

conn.on('connected', () => {
  console.log('[OK] CONNECTED!');
  process.exit(0);
});

conn.on('error', (err) => {
  console.error('[ERROR]', err.message || err);
  console.error('[ERROR] Full:', JSON.stringify(err));
  process.exit(1);
});

conn.on('chat', (data) => {
  console.log('[CHAT]', data.user?.uniqueId, ':', data.comment);
});

conn.on('like', (data) => {
  console.log('[LIKE]', data.user?.uniqueId, 'x', data.likeCount);
});

conn.on('gift', (data) => {
  console.log('[GIFT]', data.user?.uniqueId, data.giftName);
});

console.log('[INFO] Connecting to TikTok LIVE...');
conn.connect();

setTimeout(() => {
  console.log('[TIMEOUT] No connection after 15s');
  process.exit(1);
}, 15000);
