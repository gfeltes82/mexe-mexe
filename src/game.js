// Estado e regras de uma sala. Sem rede e sem relógio: tudo entra por parâmetro.
import { arrange, tidy, handPoints, problem } from '../public/rules.js';
import { think } from './bot.js';

export const MAX_PLAYERS = 8;
export const HAND_SIZE = 9;
export const MAX_CHAT = 120;
const KEEP_CHAT = 40;
const AWAY_MS = 20_000; // tempo de quem caiu da conexão
const BOT_MS = 2200; // o robô "pensa" um pouco para dar para acompanhar
export const LEVELS = ['easy', 'medium', 'hard'];
const BOT_NAMES = ['Zé', 'Bia', 'Tonho', 'Lia', 'Chico', 'Nena', 'Juca'];

export class GameError extends Error {}
const fail = (msg) => { throw new GameError(msg); };

function shuffle(a) {
  for (let i = a.length - 1; i > 0; i--) {
    // Rejeição para não enviesar o sorteio.
    const lim = Math.floor(2 ** 32 / (i + 1)) * (i + 1);
    let r;
    do r = crypto.getRandomValues(new Uint32Array(1))[0]; while (r >= lim);
    const j = r % (i + 1);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

export const newRoom = (code) => ({
  code,
  phase: 'lobby', // lobby | playing | over
  opts: { timer: 90, jokers: true, playAfterDraw: false, level: 'medium' },
  players: [], // { id, token, name, wins, points, round, in, hand }
  nextId: 1,
  stock: [],
  table: [], // mesa no início da vez
  draft: null, // mesa sendo mexida agora
  turn: null,
  turnNo: 0,
  drew: null, // carta comprada nesta vez
  passes: 0,
  last: [], // cartas baixadas na última jogada
  replay: null, // { id, name, before }: quem fez a última jogada e como estava a mesa
  winners: [],
  starter: null,
  deadline: null,
  short: false, // prazo reduzido porque o jogador caiu
  event: null,
  seq: 0,
  chat: [], // últimas mensagens: { n, id, name, text }
});

const byId = (s, id) => s.players.find((p) => p.id === id);
const say = (s, kind, id, n) => {
  s.event = { seq: ++s.seq, kind, name: byId(s, id)?.name, id, n };
};
export const hostId = (s, online) =>
  (s.players.find((p) => !p.bot && online.has(p.id)) || s.players.find((p) => !p.bot))?.id ?? null;

export function join(s, token, rawName, online) {
  if (typeof token !== 'string' || token.length < 16 || token.length > 64) fail('Entrada inválida.');
  const name = String(rawName ?? '').replace(/\s+/g, ' ').trim().slice(0, 16);
  let p = s.players.find((q) => q.token === token);
  if (p) {
    if (name) p.name = name;
    return p;
  }
  if (!name) fail('Digite seu nome.');
  if (s.players.length >= MAX_PLAYERS) {
    // Abre lugar tirando quem saiu do ar; fora da partida, um robô também cede a cadeira.
    const free = (q) => !(s.phase === 'playing' && q.in);
    let gone = s.players.findIndex((q) => !q.bot && !online.has(q.id) && free(q));
    if (gone < 0) gone = s.players.findIndex((q) => q.bot && free(q));
    if (gone < 0) fail('A sala está cheia.');
    s.players.splice(gone, 1);
  }
  p = { id: s.nextId++, token, name, wins: 0, points: 0, round: null, in: false, hand: [] };
  s.players.push(p);
  say(s, 'join', p.id);
  return p;
}

/** Guarda uma mensagem e a devolve, ou null se veio vazia. */
export function chat(s, id, raw) {
  if (typeof raw !== 'string') return null;
  // Quebra de linha, caractere invisível e texto invertido viram espaço.
  const text = [...raw.replace(/[\p{Cc}\p{Zl}\p{Zp}\u200B\u202A-\u202E\u2066-\u2069]+/gu, ' ').replace(/\s+/g, ' ').trim()].slice(0, MAX_CHAT).join('');
  const p = byId(s, id);
  if (!text || !p) return null;
  s.chat ??= [];
  const msg = { n: (s.chat.at(-1)?.n ?? 0) + 1, id, name: p.name, text };
  s.chat = [...s.chat, msg].slice(-KEEP_CHAT);
  return msg;
}

export function addBot(s, id, online) {
  if (id !== hostId(s, online)) fail('Só quem criou a sala chama robôs.');
  if (s.phase === 'playing') fail('A partida já começou.');
  if (s.players.length >= MAX_PLAYERS) fail('A sala está cheia.');
  const name = BOT_NAMES.find((n) => !s.players.some((p) => p.name === n)) ?? 'Robô';
  const p = { id: s.nextId++, token: null, bot: true, name, wins: 0, points: 0, round: null, in: false, hand: [] };
  s.players.push(p);
  online.add(p.id);
}

export function removeBot(s, id, botId, online) {
  if (id !== hostId(s, online)) fail('Só quem criou a sala tira robôs.');
  if (s.phase === 'playing') fail('A partida já começou.');
  s.players = s.players.filter((p) => !(p.bot && p.id === botId));
}

export function setOpts(s, id, o, online) {
  if (id !== hostId(s, online)) fail('Só quem criou a sala muda as regras.');
  if (s.phase === 'playing') fail('A partida já começou.');
  const flag = (k) => (typeof o?.[k] === 'boolean' ? o[k] : s.opts[k]);
  s.opts = {
    timer: [0, 60, 90, 180].includes(o?.timer) ? o.timer : s.opts.timer,
    jokers: flag('jokers'),
    playAfterDraw: flag('playAfterDraw'),
    level: LEVELS.includes(o?.level) ? o.level : s.opts.level ?? 'medium',
  };
}

export function start(s, id, online, now) {
  if (s.phase === 'playing') fail('A partida já começou.');
  if (id !== hostId(s, online)) fail('Só quem criou a sala começa a partida.');
  const seats = s.players.filter((p) => online.has(p.id));
  if (seats.length < 2) fail('Precisa de pelo menos 2 pessoas.');
  s.stock = shuffle(Array.from({ length: s.opts.jokers ? 108 : 104 }, (_, i) => i));
  for (const p of s.players) {
    p.in = online.has(p.id);
    p.round = null;
    p.hand = p.in ? s.stock.splice(-HAND_SIZE) : [];
  }
  const prev = s.players.findIndex((p) => p.id === s.starter);
  const first = prev < 0
    ? seats[crypto.getRandomValues(new Uint32Array(1))[0] % seats.length]
    : after(s, prev);
  Object.assign(s, {
    phase: 'playing', table: [], last: [], replay: null, winners: [], passes: 0, starter: first.id,
  });
  beginTurn(s, first.id, online, now);
  say(s, 'start', first.id);
}

/** Próximo jogador na roda, depois da posição i. */
function after(s, i) {
  for (let k = 1; k <= s.players.length; k++) {
    const p = s.players[(i + k) % s.players.length];
    if (p.in) return p;
  }
  return null;
}

function beginTurn(s, id, online, now) {
  s.turn = id;
  s.turnNo++;
  s.draft = null;
  s.drew = null;
  s.deadline = null;
  syncClock(s, online, now);
}

/** Ajusta o prazo quando alguém entra, cai ou a vez muda. */
export function syncClock(s, online, now) {
  if (s.phase !== 'playing' || online.size === 0) {
    s.deadline = null; // ninguém olhando: o jogo espera
    s.short = false;
    return;
  }
  if (byId(s, s.turn).bot) {
    s.deadline ??= now + BOT_MS;
    s.short = false;
    return;
  }
  const full = s.opts.timer ? now + s.opts.timer * 1000 : null;
  if (!online.has(s.turn)) {
    if (!s.short || s.deadline === null) {
      s.deadline = Math.min(now + AWAY_MS, s.deadline ?? Infinity);
      s.short = true;
    }
  } else if (s.short || s.deadline === null) {
    s.deadline = full;
    s.short = false;
  }
}

function nextTurn(s, online, now) {
  const i = s.players.findIndex((p) => p.id === s.turn);
  beginTurn(s, after(s, i).id, online, now);
}

function finish(s, winners, kind) {
  s.phase = 'over';
  s.winners = winners.map((p) => p.id);
  for (const p of winners) p.wins++;
  // Quem bateu está com a mão vazia e soma zero; os outros somam o que sobrou.
  for (const p of s.players) {
    if (!p.in) continue;
    p.round = kind === 'alone' ? 0 : handPoints(p.hand);
    p.points += p.round;
  }
  s.turn = s.draft = s.deadline = s.drew = null;
  s.short = false;
  say(s, kind, winners[0].id);
}

const myTurn = (s, id) => {
  if (s.phase !== 'playing' || s.turn !== id) fail('Não é a sua vez.');
  return byId(s, id);
};

/** Confere se a mesa proposta só usa as cartas da mesa + as da mão do jogador. */
function checkCards(s, p, table) {
  if (!Array.isArray(table) || table.length > 60 || !table.every((g) => Array.isArray(g) && g.length)) {
    fail('Jogada inválida.');
  }
  const cards = table.flat();
  const seen = new Set(cards);
  if (seen.size !== cards.length) fail('Jogada inválida.');
  const base = new Set(s.table.flat());
  for (const c of base) if (!seen.has(c)) fail('As cartas da mesa têm que continuar na mesa.');
  const played = cards.filter((c) => !base.has(c));
  if (!played.every((c) => p.hand.includes(c))) fail('Jogada inválida.');
  return played;
}

export function draft(s, id, table) {
  const p = myTurn(s, id);
  checkCards(s, p, table);
  s.draft = table.map(tidy);
}

export function commit(s, id, table, online, now) {
  const p = myTurn(s, id);
  const played = checkCards(s, p, table);
  if (!played.length) fail('Baixe pelo menos uma carta da sua mão.');
  const done = table.map(arrange);
  const bad = table.find((g) => !arrange(g));
  if (bad) {
    fail(problem(bad) === 'Incompleto'
      ? 'Tem jogo incompleto na mesa.'
      : 'Jogada ilegal: a trinca precisa de 3 naipes diferentes.');
  }
  s.replay = { id, name: p.name, before: s.table };
  s.table = done;
  s.last = played;
  s.passes = 0;
  p.hand = p.hand.filter((c) => !played.includes(c));
  if (!p.hand.length) {
    s.draft = null;
    finish(s, [p], 'win');
    return;
  }
  nextTurn(s, online, now);
  say(s, 'play', id, played.length);
}

export function draw(s, id, online, now) {
  const p = myTurn(s, id);
  if (s.drew !== null) fail('Você já comprou nesta vez.');
  if (!s.stock.length) fail('O monte acabou.');
  const card = s.stock.pop();
  p.hand.push(card);
  s.passes = 0;
  s.draft = null;
  if (s.opts.playAfterDraw) s.drew = card;
  else nextTurn(s, online, now);
  say(s, 'draw', id);
  return card;
}

export function pass(s, id, online, now) {
  myTurn(s, id);
  if (s.drew === null && s.stock.length) fail('Compre uma carta antes de passar.');
  if (s.drew === null) s.passes++;
  const seats = s.players.filter((p) => p.in);
  if (s.passes >= seats.length) {
    // Monte vazio e ninguém joga: ganha quem tem menos cartas; no empate, menos pontos.
    const min = Math.min(...seats.map((p) => p.hand.length));
    const few = seats.filter((p) => p.hand.length === min);
    const low = Math.min(...few.map((p) => handPoints(p.hand)));
    finish(s, few.filter((p) => handPoints(p.hand) === low), 'stuck');
    return;
  }
  nextTurn(s, online, now);
  say(s, 'pass', id);
}

function botTurn(s, p, online, now) {
  const plan = () => think(s.table, p.hand, {
    level: p.level ?? s.opts.level,
    canDraw: s.drew === null && s.stock.length > 0,
    close: s.players.some((q) => q.in && q !== p && q.hand.length <= 3),
  });
  let table = plan();
  if (!table && s.stock.length) {
    draw(s, p.id, online, now);
    if (s.turn !== p.id) return;
    table = plan();
  }
  if (table) commit(s, p.id, table, online, now);
  else pass(s, p.id, online, now);
}

/** O tempo acabou: vale o que já estiver certo na mesa; senão, compra e passa. */
export function timeout(s, online, now) {
  const id = s.turn;
  if (byId(s, id).bot) {
    botTurn(s, byId(s, id), online, now);
    return;
  }
  if (s.draft) {
    try {
      commit(s, id, s.draft, online, now);
      return;
    } catch (e) {
      if (!(e instanceof GameError)) throw e;
    }
  }
  if (s.drew === null && s.stock.length) draw(s, id, online, now);
  if (s.phase === 'playing' && s.turn === id) pass(s, id, online, now);
  if (s.phase === 'playing') say(s, 'timeout', id);
}

export function leave(s, id, online, now) {
  const i = s.players.findIndex((p) => p.id === id);
  if (i < 0) return;
  const p = s.players[i];
  const wasIn = s.phase === 'playing' && p.in;
  say(s, 'leave', id);
  if (wasIn) {
    s.stock.unshift(...shuffle(p.hand));
    p.in = false;
    s.passes = 0;
    const left = s.players.filter((q) => q.in);
    if (left.length === 1 || left.every((q) => q.bot)) finish(s, left, 'alone');
    else if (s.turn === id) nextTurn(s, online, now);
  }
  if (s.starter === id) s.starter = s.players[(i - 1 + s.players.length) % s.players.length].id;
  s.players.splice(i, 1);
}

/** O que um jogador pode ver. Nunca inclui a mão dos outros nem o monte. */
export function view(s, id, online, now) {
  const me = byId(s, id);
  const table = s.draft || s.table;
  const base = new Set(s.table.flat());
  const fresh = table.flat().filter((c) => !base.has(c));
  return {
    type: 'state',
    code: s.code,
    phase: s.phase,
    opts: s.opts,
    me: id,
    host: hostId(s, online),
    players: s.players.map((p) => ({
      id: p.id,
      name: p.name,
      wins: p.wins,
      points: p.points,
      round: p.round,
      in: p.in,
      bot: !!p.bot,
      online: !!p.bot || online.has(p.id),
      count: p.hand.length - (p.id === s.turn ? fresh.length : 0),
    })),
    turn: s.turn,
    turnNo: s.turnNo,
    left: s.deadline === null || (s.phase === 'playing' && byId(s, s.turn).bot) ? null : Math.max(0, s.deadline - now),
    stock: s.stock.length,
    base: s.table,
    table,
    fresh: fresh.length ? fresh : s.last,
    hand: me?.hand ?? [],
    drew: s.turn === id ? s.drew : null,
    drewThisTurn: s.drew !== null,
    winners: s.winners,
    // A mesa depois da jogada é a própria base: só baixar carta muda a mesa.
    replay: s.replay ? { ...s.replay, played: s.last } : null,
    event: s.event,
  };
}
