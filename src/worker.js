// Real Deal on Cloudflare.
// The page itself is plain files (see /public). Everything under /api is here: every game is a Room with a small database of its own,
// and everybody in that game keeps one line open to it. A Desk per visitor address counts new games and wrong codes.
import { DurableObject } from 'cloudflare:workers';

const CODE = /^\d{6}$/, WHO = /^[\w-]{24,80}$/, PATH = /^(meta\/game|games\/[A-Za-z0-9]{1,40}\/(players|tx)\/[\w~@#.:-]{1,90})$/;
const DAY = 864e5, KEEP = 60 * DAY;      // a game nobody has touched for 60 days is cleared away
const MAX_DOC = 8000, MAX_DOCS = 20000, MAX_LIST = 400, MAX_SOCKETS = 40, MAX_LIVE = 9000, CHUNK = 400;
const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
const hex = b => [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('');
// what a browser keeps to itself is a secret; the others only ever see this fingerprint of it
const uidOf = async who => hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode('real-deal:' + who))).slice(0, 24);

// what a text message shows for an invite, and then straight on to the game
function invite(url, code) {
  const to = `/?room=${code}`, t = 'Join my game of Real Deal', d = `The game code is ${code.slice(0, 3)} ${code.slice(3)}.`, pic = `${url.origin}/img/share.jpg`;
  return new Response(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${t}</title>
<meta property="og:title" content="${t}"><meta property="og:description" content="${d}"><meta property="og:type" content="website"><meta property="og:image" content="${pic}"><meta property="og:image:width" content="1200"><meta property="og:image:height" content="630"><meta name="twitter:card" content="summary_large_image">
<meta name="robots" content="noindex"><style>body{background:#2a1633;color:#fff6df;font:600 18px/1.5 system-ui;text-align:center;padding:30vh 20px}a{color:#ffc845}</style><script>location.replace(${JSON.stringify(to)})</script><noscript><meta http-equiv="refresh" content="0;url=${to}"></noscript></head><body><a href="${to}">Open the game</a></body></html>`,
    { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } });
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url), p = url.pathname;
    // the short address you can read out to somebody: realdeal.example/123456
    if (/^\/\d{6}$/.test(p)) return invite(url, p.slice(1));
    if (!p.startsWith('/api/')) return env.ASSETS.fetch(req);
    const from = req.headers.get('origin');
    if (from && new URL(from).host !== url.host) return json({ error: 'origin' }, 403);
    const ip = req.headers.get('cf-connecting-ip') || 'here', desk = env.DESK.get(env.DESK.idFromName(ip.includes(':') ? ip.split(':').slice(0, 4).join(':') : ip));
    if (p === '/api/rooms' && req.method === 'POST') {
      const b = await req.json().catch(() => null);
      if (!b || !WHO.test(b.who)) return json({ error: 'who' }, 400);
      if (!await desk.take('make', 40, 36e5)) return json({ error: 'busy' }, 429);
      const uid = await uidOf(b.who);
      for (let i = 0; i < 20; i++) {
        const code = String(100000 + crypto.getRandomValues(new Uint32Array(1))[0] % 900000);
        if (await env.ROOM.get(env.ROOM.idFromName(code)).make(code, uid)) return json({ code });
      }
      return json({ error: 'full' }, 503);
    }
    const m = /^\/api\/rooms\/(\d{6})$/.exec(p);
    if (!m || req.method !== 'GET' || !CODE.test(m[1])) return json({ error: 'none' }, 404);
    if (!await desk.take('miss', 60, 6e5, true)) return json({ error: 'tries' }, 429);
    const room = env.ROOM.get(env.ROOM.idFromName(m[1]));
    if (req.headers.get('upgrade')?.toLowerCase() === 'websocket') return room.fetch(req);
    if (await room.there()) return json({ code: m[1] });
    await desk.take('miss', 60, 6e5);
    return json({ error: 'none' }, 404);
  }
};

export class Desk extends DurableObject {
  log = {};
  // may this one go ahead? With look, it only asks and nothing is counted
  take(kind, max, span, look) {
    const now = Date.now(), l = this.log[kind] = (this.log[kind] || []).filter(t => now - t < span);
    if (l.length >= max) return false;
    if (!look) l.push(now);
    return true;
  }
}

export class Room extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql; this.info = null; this.seq = 0; this.count = 0; this.alarm0 = undefined; this.pace = new Map();
    // the "are you there" of a quiet phone is answered without waking this up
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
    if (this.sql.exec(`select 1 from sqlite_master where type='table' and name='room'`).toArray().length) this.load();
  }
  load() {
    this.info = this.sql.exec('select code, host, ep from room').toArray()[0] || null;
    const r = this.sql.exec('select coalesce(max(seq),0) s, count(*) n from docs').one(); this.seq = r.s; this.count = r.n;
  }
  there() { return !!this.info }
  async make(code, host) {
    if (this.info) return false;
    this.sql.exec(`create table room (id integer primary key check (id = 1), code text not null, host text not null, made integer not null, ep integer not null);
      create table docs (path text primary key, data text not null, author text not null, seq integer not null) without rowid;
      create index docs_seq on docs (seq);`);
    this.sql.exec('insert into room values (1, ?, ?, ?, 1)', code, host, Date.now());
    this.load(); await this.stay(); return true;
  }
  // still in use: put off the clearing away
  async stay() {
    if (this.alarm0 === undefined) this.alarm0 = await this.ctx.storage.getAlarm();
    const now = Date.now();
    if (!this.alarm0 || this.alarm0 < now + KEEP - 5 * DAY) { this.alarm0 = now + KEEP; await this.ctx.storage.setAlarm(this.alarm0) }
  }
  async alarm() {
    for (const ws of this.ctx.getWebSockets()) try { ws.close(4004, 'gone') } catch {}
    await this.ctx.storage.deleteAll(); this.info = null; this.seq = this.count = 0; this.alarm0 = null;
  }

  async fetch() {
    if (!this.info) return json({ error: 'none' }, 404);
    this.sweep();
    if (this.ctx.getWebSockets().length >= MAX_SOCKETS) return json({ error: 'full' }, 503);
    const { 0: a, 1: b } = new WebSocketPair();
    this.ctx.acceptWebSocket(b);
    b.serializeAttachment({ p: crypto.randomUUID().slice(0, 8), u: null, at: Date.now() });
    return new Response(null, { status: 101, webSocket: a });
  }
  say(ws, o) { try { ws.send(typeof o === 'string' ? o : JSON.stringify(o)) } catch {} }
  // to everybody else in the room
  tell(not, o) { const s = JSON.stringify(o); for (const ws of this.ctx.getWebSockets()) if (ws !== not && ws.deserializeAttachment()?.u) this.say(ws, s) }
  // lines that went dead without a goodbye
  sweep() {
    const now = Date.now();
    for (const ws of this.ctx.getWebSockets()) {
      const a = ws.deserializeAttachment() || {}, heard = Math.max(a.at || 0, this.ctx.getWebSocketAutoResponseTimestamp(ws)?.getTime() || 0);
      if (now - heard > 7e4) { this.bye(ws); try { ws.close(4008, 'quiet') } catch {} }
    }
  }
  bye(ws) { const a = ws.deserializeAttachment(); if (!a || a.out) return; ws.serializeAttachment({ ...a, out: true, u: null }); if (a.u) this.tell(ws, { k: 'bye', p: a.p }) }
  webSocketClose(ws) { this.bye(ws); this.pace.delete(ws); try { ws.close() } catch {} }
  webSocketError(ws) { this.bye(ws); this.pace.delete(ws) }

  async webSocketMessage(ws, raw) {
    if (typeof raw !== 'string' || raw.length > 1e6) return;
    const now = Date.now(), pc = this.pace.get(ws) || { t: now, n: 0 };
    if (now - pc.t > 5000) { pc.t = now; pc.n = 0 } pc.n++; this.pace.set(ws, pc);
    if (pc.n > 400) { ws.close(4029, 'too fast'); return }
    let m; try { m = JSON.parse(raw) } catch { return }
    if (!m || typeof m !== 'object' || !this.info) return;
    const a = ws.deserializeAttachment();
    if (m.k === 'hello') return this.hello(ws, a, m);
    if (!a || !a.u) return;
    if (m.k === 'p') { if (m.v && typeof m.v === 'object' && raw.length < MAX_LIVE) this.tell(ws, { k: 'p', p: a.p, v: m.v }); return }
    if (m.k === 'm') { if (typeof m.t === 'string' && raw.length < MAX_LIVE) this.tell(ws, { k: 'm', p: a.p, t: m.t.slice(0, 20), d: m.d }); return }
    if (m.k === 'set') return this.set(ws, a, m);
    if (m.k === 'del') return this.del(ws, a, m);
  }
  async hello(ws, a, m) {
    if (typeof m.who !== 'string' || !WHO.test(m.who)) { ws.close(4001, 'who'); return }
    const u = await uidOf(m.who); ws.serializeAttachment({ ...a, u });
    // somebody who was only away for a moment gets what they missed, anybody else gets everything
    const part = m.ep === this.info.ep && Number.isInteger(m.since) && m.since <= this.seq;
    const L = this.sql.exec('select path, data, seq from docs where seq > ? order by seq', part ? m.since : 0).toArray();
    this.say(ws, { k: 'hi', p: a.p, uid: u, host: u === this.info.host, now: Date.now(), ep: this.info.ep, all: !part, n: L.length, seq: this.seq });
    for (let i = 0; i < L.length; i += CHUNK) this.say(ws, `{"k":"d","seq":${L[Math.min(i + CHUNK, L.length) - 1].seq},"l":[${L.slice(i, i + CHUNK).map(r => `[${JSON.stringify(r.path)},${r.data}]`).join()}]}`);
    this.tell(ws, { k: 'who', p: a.p }); this.stay();
  }
  // who may write what: the host starts games, a seat belongs to whoever sits in it, and a move can be added but never changed
  async set(ws, a, m) {
    const no = c => this.say(ws, { k: 'no', i: m.i, c }), host = a.u === this.info.host, L = m.l;
    if (!Array.isArray(L) || !L.length || L.length > MAX_LIST) return no('bad');
    const todo = [], had = [];
    for (const e of L) {
      if (!Array.isArray(e) || typeof e[0] !== 'string' || !PATH.test(e[0]) || !e[1] || typeof e[1] !== 'object' || Array.isArray(e[1])) return no('bad');
      const [path, d] = e, s = JSON.stringify(d), kind = path === 'meta/game' ? 'meta' : path.split('/')[2];
      if (s.length > MAX_DOC) return no('bad');
      const was = this.sql.exec('select data from docs where path = ?', path).toArray()[0];
      if (kind === 'meta') { if (!host) return no('denied') }
      else if (kind === 'tx') { if (was) { had.push([path, JSON.parse(was.data)]); continue } if (d.k === 'begin' && !host) return no('denied') }
      else if (!host) { const o = was && JSON.parse(was.data); if (o && o.uid && o.uid !== a.u || d.uid && d.uid !== a.u && d.uid !== o?.uid) return no('denied') }
      if (!was && this.count + todo.length >= MAX_DOCS) return no('quota_exceeded');
      todo.push([path, s, !was]);
    }
    this.ctx.storage.transactionSync(() => { for (const [path, s, fresh] of todo) { this.sql.exec(`insert into docs (path, data, author, seq) values (?, ?, ?, ?) on conflict (path) do update set data = excluded.data, seq = excluded.seq`, path, s, a.u, ++this.seq); if (fresh) this.count++ } });
    // the others hear it once it is safely stored: output waits for the write
    if (todo.length) { const s = `{"k":"d","seq":${this.seq},"l":[${todo.map(t => `[${JSON.stringify(t[0])},${t[1]}]`).join()}]}`; for (const o of this.ctx.getWebSockets()) if (o !== ws && o.deserializeAttachment()?.u) this.say(o, s) }
    this.say(ws, { k: 'ok', i: m.i, seq: this.seq, had }); this.stay();
  }
  async del(ws, a, m) {
    const no = c => this.say(ws, { k: 'no', i: m.i, c }), host = a.u === this.info.host; let L = m.l;
    if (typeof m.g === 'string') { // a whole game at once, when the host starts a new one
      if (!host || !/^[A-Za-z0-9]{1,40}$/.test(m.g)) return no('denied');
      L = this.sql.exec('select path from docs where path >= ? and path < ?', `games/${m.g}/`, `games/${m.g}0`).toArray().map(r => r.path);
    } else {
      if (!Array.isArray(L) || L.length > MAX_LIST || L.some(p => typeof p !== 'string' || !PATH.test(p))) return no('bad');
      if (!host) for (const p of L) { const r = this.sql.exec('select data, author from docs where path = ?', p).toArray()[0]; if (r && !(r.author === a.u && (p.split('/')[2] === 'players' || JSON.parse(r.data).k === 'start'))) return no('denied') }
    }
    this.ctx.storage.transactionSync(() => { for (const p of L) this.sql.exec('delete from docs where path = ?', p); this.info.ep++; this.sql.exec('update room set ep = ?', this.info.ep) });
    this.count = this.sql.exec('select count(*) n from docs').one().n;
    if (typeof m.g === 'string') { this.tell(ws, { k: 'x', g: m.g, ep: this.info.ep }); this.say(ws, { k: 'ok', i: m.i, seq: this.seq, ep: this.info.ep, g: m.g }) }
    else { this.tell(ws, { k: 'x', l: L, ep: this.info.ep }); this.say(ws, { k: 'ok', i: m.i, seq: this.seq, ep: this.info.ep, x: L }) }
  }
}
