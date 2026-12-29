import { DurableObject } from 'cloudflare:workers';
import * as G from './game.js';

const LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
const IDLE_MS = 24 * 60 * 60 * 1000; // sala parada some depois de um dia
const MAX_MSG = 4096;
const REACTIONS = 8;
const REACT_MS = 1200;
const CHAT_MS = 600;

const randomCode = () =>
  [...crypto.getRandomValues(new Uint8Array(5))].map((b) => LETTERS[b % LETTERS.length]).join('');

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (url.pathname === '/api/rooms' && req.method === 'POST') {
      for (let i = 0; i < 5; i++) {
        const code = randomCode();
        if (await env.ROOMS.getByName(code).create(code)) return Response.json({ code });
      }
      return new Response('Tente de novo.', { status: 503 });
    }
    const ws = url.pathname.match(/^\/ws\/([A-Z]{5})$/);
    if (ws) {
      if (req.headers.get('Upgrade') !== 'websocket') return new Response(null, { status: 426 });
      if (req.headers.get('Origin') !== url.origin) return new Response(null, { status: 403 });
      return env.ROOMS.getByName(ws[1]).fetch(req);
    }
    return new Response('Não encontrado', { status: 404 });
  },
};

export class Room extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.reacted = new Map(); // id -> hora da última reação
    this.chatted = new Map(); // id -> hora da última mensagem
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
    ctx.blockConcurrencyWhile(async () => {
      this.s = (await ctx.storage.get('state')) ?? null;
    });
  }

  async create(code) {
    if (this.s) return false;
    this.s = G.newRoom(code);
    await this.save();
    return true;
  }

  async fetch() {
    const [client, server] = Object.values(new WebSocketPair());
    this.ctx.acceptWebSocket(server);
    if (!this.s) {
      server.send(JSON.stringify({ type: 'gone' }));
      server.close(4004, 'Sala não existe');
    }
    return new Response(null, { status: 101, webSocket: client });
  }

  sockets(except) {
    return this.ctx.getWebSockets()
      .filter((ws) => ws !== except && ws.readyState === WebSocket.OPEN)
      .map((ws) => [ws, ws.deserializeAttachment()?.id])
      .filter(([, id]) => id !== undefined);
  }

  online(except) {
    // Robôs só contam enquanto há gente: sem ninguém, a partida espera.
    const ids = new Set(this.sockets(except).map(([, id]) => id));
    if (ids.size) for (const p of this.s.players) if (p.bot) ids.add(p.id);
    return ids;
  }

  async save() {
    await this.ctx.storage.put('state', this.s);
    await this.ctx.storage.setAlarm(this.s.deadline ?? Date.now() + IDLE_MS);
  }

  broadcast(online, except) {
    const now = Date.now();
    for (const [ws, id] of this.sockets(except)) {
      try {
        ws.send(JSON.stringify(G.view(this.s, id, online, now)));
      } catch { /* conexão morrendo: o close cuida */ }
    }
  }

  async webSocketMessage(ws, raw) {
    if (!this.s || typeof raw !== 'string' || raw.length > MAX_MSG) return;
    let m;
    try { m = JSON.parse(raw); } catch { return; }
    if (!m || typeof m !== 'object') return;
    const s = this.s;
    const now = Date.now();
    const id = ws.deserializeAttachment()?.id;
    try {
      if (m.type === 'join') {
        const p = G.join(s, m.token, m.name, this.online());
        ws.serializeAttachment({ id: p.id });
        G.syncClock(s, this.online(), now);
        ws.send(JSON.stringify({ type: 'chat', all: s.chat ?? [] }));
      } else {
        if (id === undefined) return;
        if (m.type === 'react') {
          if (!Number.isInteger(m.n) || m.n < 0 || m.n >= REACTIONS) return;
          if (now - (this.reacted.get(id) ?? 0) < REACT_MS) return;
          this.reacted.set(id, now);
          for (const [other] of this.sockets()) other.send(JSON.stringify({ type: 'react', id, n: m.n }));
          return;
        }
        if (m.type === 'chat') {
          if (now - (this.chatted.get(id) ?? 0) < CHAT_MS) return;
          const msg = G.chat(s, id, m.text);
          if (!msg) return;
          this.chatted.set(id, now);
          await this.save();
          for (const [other] of this.sockets()) other.send(JSON.stringify({ type: 'chat', msg }));
          return;
        }
        let online = this.online();
        // Jogada que chegou depois da vez acabar não pode valer para a vez seguinte.
        const stale = ['draft', 'commit', 'draw', 'pass'].includes(m.type) && m.turnNo !== s.turnNo;
        if (stale) {
          ws.send(JSON.stringify({ ...G.view(s, id, online, now), sync: true }));
          return;
        }
        if (m.type === 'draft') {
          G.draft(s, id, m.table);
          await this.save();
          this.broadcast(online, ws);
          return;
        }
        if (m.type === 'commit') G.commit(s, id, m.table, online, now);
        else if (m.type === 'draw') G.draw(s, id, online, now);
        else if (m.type === 'pass') G.pass(s, id, online, now);
        else if (m.type === 'start') G.start(s, id, online, now);
        else if (m.type === 'opts') G.setOpts(s, id, m.opts, online);
        else if (m.type === 'bot') {
          if (m.remove !== undefined) G.removeBot(s, id, m.remove, online);
          else G.addBot(s, id, online);
        } else if (m.type === 'leave') {
          for (const [other, oid] of this.sockets()) {
            if (oid === id) { other.serializeAttachment(null); other.close(1000, 'Saiu'); }
          }
          online = this.online();
          G.leave(s, id, online, now);
          G.syncClock(s, online, now);
        } else return;
      }
    } catch (e) {
      if (!(e instanceof G.GameError)) throw e;
      ws.send(JSON.stringify({ type: 'error', msg: e.message }));
      return;
    }
    await this.save();
    this.broadcast(this.online());
  }

  async webSocketClose(ws) { await this.dropped(ws); }
  async webSocketError(ws) { await this.dropped(ws); }

  async dropped(ws) {
    if (!this.s || ws.deserializeAttachment()?.id === undefined) return;
    const online = this.online(ws);
    G.syncClock(this.s, online, Date.now());
    await this.save();
    this.broadcast(online, ws);
  }

  async alarm() {
    if (!this.s) return;
    const now = Date.now();
    const online = this.online();
    if (this.s.deadline === null) {
      if (online.size) return this.save();
      this.s = null;
      await this.ctx.storage.deleteAll();
      return;
    }
    if (now >= this.s.deadline) {
      G.timeout(this.s, online, now);
      this.broadcast(online);
    }
    await this.save();
  }
}
