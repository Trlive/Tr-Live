// Veriyi okumayan bağlantı sunucu belleğini doldurmasın — gerçek HTTP sunucusu + gerçek WebSocket istemcileri.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import crypto from 'node:crypto';
import { WebSocket } from 'ws';
import { attachRealtime, hub } from '../src/infrastructure/websocket/realtime.js';

const server = http.createServer();
const sockets = new Map(); // kullanıcı -> sunucu tarafındaki soket (bellek ölçümü için)
attachRealtime(server, {
  authenticate: async (token) => ({ id: token, session_id: `s-${token}` }),
  isRoomMember: async () => true,
  presenceSnapshot: async () => [],
  isPresenceVisible: async () => true,
  maxSocketsPerIp: 10,
});
server.on('connection', (s) => sockets.set(sockets.size, s));
await new Promise((r) => server.listen(0, '127.0.0.1', r));
after(() => { hub.closeAll(); server.close(); server.closeAllConnections(); });
const url = `ws://127.0.0.1:${server.address().port}/ws`;
const U = (n) => `00000000-0000-4000-8000-00000000000${n}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function connect(user) {
  const ws = new WebSocket(url, { headers: { Authorization: `Bearer ${user}` } });
  const inbox = [];
  const first = new Promise((r) => { ws.on('message', (raw) => { const m = JSON.parse(String(raw)); inbox.push(m); if (m.type === 'connected') r(); }); });
  await first;
  return { ws, inbox };
}

test('okumayı bırakan bağlantı sınırda kesilir, diğerleri etkilenmez', async () => {
  const stuck = await connect(U(1)); const ok = await connect(U(2));
  for (const c of [stuck, ok]) c.ws.send(JSON.stringify({ type: 'room_subscribe', roomId: 'r1' }));
  await sleep(50);
  assert.equal(hub.isUserInRoom(U(1), 'r1') && hub.isUserInRoom(U(2), 'r1'), true);
  stuck.ws._socket.pause(); // telefon donmuş: TCP penceresi doldukça veri sunucuda birikir
  const body = crypto.randomBytes(48 * 1024).toString('base64'); // 64 KB, sıkıştırılamayan
  let peak = 0;
  const total = 240; // 15 MB
  for (let i = 0; i < total; i += 1) {
    hub.broadcastRoom('r1', { type: 'room_message', n: i, body });
    peak = Math.max(peak, ...[...sockets.values()].map((s) => s.writableLength));
    await sleep(5);
  }
  await sleep(100);
  assert.equal(hub.isUserInRoom(U(1), 'r1'), false, 'takılan bağlantı kapatıldı ve dizinden çıktı');
  assert.equal(hub.isUserInRoom(U(2), 'r1'), true);
  assert.equal(ok.inbox.filter((m) => m.type === 'room_message').length, total, 'okuyan kişi bütün mesajları alır');
  assert.ok(peak < 4 * 1024 * 1024, `bir bağlantı için biriken en çok veri ${(peak / 1048576).toFixed(1)} MB`);
  ok.ws.terminate(); stuck.ws.terminate();
});

test('"null", sayı ve düz metin gönderen bağlantı sunucuda hata üretmez', async () => {
  const errors = [];
  const onErr = (e) => errors.push(e);
  process.on('unhandledRejection', onErr);
  const c = await connect(U(3));
  for (const raw of ['null', '5', '"metin"', 'bozuk{', '[]']) c.ws.send(raw);
  c.ws.send(JSON.stringify({ type: 'ping' }));
  await sleep(80);
  process.off('unhandledRejection', onErr);
  assert.deepEqual(errors.map((e) => e.message), []);
  assert.equal(c.inbox.filter((m) => m.type === 'pong').length, 1, 'bağlantı çalışmaya devam eder');
  c.ws.terminate();
});
