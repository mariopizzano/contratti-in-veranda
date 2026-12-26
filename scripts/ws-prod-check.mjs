// Verifica post-deploy: HTTPS, cookie sessione, handshake Socket.IO e creazione stanza.
import { io } from 'socket.io-client';

const BASE = process.env.BASE_URL ?? 'https://game.example.com';
const meRes = await fetch(`${BASE}/api/me`, { headers: { Accept: 'application/json' } });
const setCookie = meRes.headers.getSetCookie?.() ?? [meRes.headers.get('set-cookie')].filter(Boolean);
const cookie = setCookie.map((c) => c.split(';')[0]).join('; ');
const me = await meRes.json();
console.log('GET /api/me', meRes.status, { playerId: me.playerId, name: me.name, account: me.account, cookie: cookie ? 'presente' : 'assente' });

const socket = io(BASE, {
  transports: ['websocket', 'polling'],
  extraHeaders: { Cookie: cookie },
  timeout: 15000,
});
const result = await new Promise((resolve) => {
  const timer = setTimeout(() => resolve({ ok: false, error: 'timeout' }), 20000);
  socket.on('connect', () => {
    socket.emit('room:create', { name: 'DeployCheck', tokenId: 'tophat' }, (ack) => {
      clearTimeout(timer);
      resolve({ ok: ack?.ok === true, ack, socketId: socket.id, transport: socket.io.engine.transport.name });
    });
  });
  socket.on('connect_error', (err) => {
    clearTimeout(timer);
    resolve({ ok: false, error: `connect_error: ${err.message}` });
  });
});
console.log('Socket.IO room:create', JSON.stringify(result));
socket.disconnect();
process.exit(result.ok ? 0 : 1);
