// Jogador do computador: escolhe a jogada olhando só a própria mão e a mesa.
import { arrange, isJoker, rankOf, suitOf } from '../public/rules.js';
import { solve } from './solver.js';

/** Tira uma carta da mesa se o que sobra continua valendo (podendo partir a sequência em duas). */
function steal(table, card) {
  const i = table.findIndex((g) => g.includes(card));
  const g = table[i];
  const at = g.indexOf(card);
  const others = table.filter((_, k) => k !== i);
  const rest = arrange(g.filter((c) => c !== card));
  if (rest) return [...others, rest];
  const a = arrange(g.slice(0, at)), b = arrange(g.slice(at + 1));
  return a && b ? [...others, a, b] : null;
}

/** Monta um jogo novo: cada vaga usa carta da mão, ou da mesa se der para tirar, ou um curinga da mão. */
function build(table, hand, slots) {
  const meld = [], used = [];
  let jokers = hand.filter(isJoker), t = table, stolen = 0, wild = 0;
  for (const fits of slots) {
    const mine = hand.find((c) => !isJoker(c) && !meld.includes(c) && fits(c));
    if (mine !== undefined) { meld.push(mine); used.push(mine); continue; }
    let taken = false;
    for (const c of t.flat()) {
      if (isJoker(c) || !fits(c)) continue;
      const next = steal(t, c);
      if (next) { t = next; meld.push(c); stolen++; taken = true; break; }
    }
    if (taken) continue;
    if (!jokers.length || wild) return null;
    used.push(jokers[0]);
    meld.push(jokers[0]);
    jokers = jokers.slice(1);
    wild++;
  }
  const done = used.length > wild && arrange(meld);
  return done ? { table: [...t, done], used, score: (used.length - wild) * 10 - wild * 12 - stolen } : null;
}

function options(table, hand) {
  const out = [];
  const cards = hand.filter((c) => !isJoker(c));
  // Encostar em um jogo da mesa, abrindo a sequência em duas se preciso.
  for (const c of hand) {
    const score = isJoker(c) ? -2 : 10;
    for (let i = 0; i < table.length; i++) {
      const g = table[i], others = () => table.filter((_, k) => k !== i);
      const whole = arrange([...g, c]);
      if (whole) { out.push({ table: [...others(), whole], used: [c], score }); continue; }
      for (let k = 2; k <= g.length - 2; k++) {
        const l = g.slice(0, k), r = g.slice(k);
        const pair = [arrange([...l, c]), arrange(r)], other = [arrange(l), arrange([...r, c])];
        const ok = pair.every(Boolean) ? pair : other.every(Boolean) ? other : null;
        if (ok) { out.push({ table: [...others(), ...ok], used: [c], score }); break; }
      }
    }
  }
  // Trincas.
  for (const r of new Set(cards.map(rankOf))) {
    for (let skip = 0; skip < 4; skip++) {
      out.push(build(table, hand, [0, 1, 2, 3].filter((s) => s !== skip)
        .map((s) => (c) => rankOf(c) === r && suitOf(c) === s)));
    }
  }
  // Sequências de 3; as próximas voltas do laço esticam.
  const starts = new Set();
  for (const c of cards) {
    for (const p of rankOf(c) === 0 ? [0, 13] : [rankOf(c)]) {
      for (let a = p - 2; a <= p; a++) if (a >= 0 && a <= 11) starts.add(suitOf(c) * 16 + a);
    }
  }
  for (const k of starts) {
    const s = k >> 4, a = k & 15;
    out.push(build(table, hand, [a, a + 1, a + 2].map((p) => (c) => suitOf(c) === s && rankOf(c) === p % 13)));
  }
  return out.filter(Boolean);
}

/** Médio: vai baixando a melhor carta que enxerga, uma jogada de cada vez. */
function medium(table, hand) {
  let t = table, h = hand, played = 0;
  while (h.length) {
    const best = options(t, h).sort((a, b) => b.score - a.score)[0];
    // Curinga sozinho só sai da mão se for para bater.
    if (!best || (best.score < 0 && h.length > best.used.length && !h.every(isJoker))) break;
    t = best.table;
    h = h.filter((c) => !best.used.includes(c));
    played += best.used.length;
  }
  return played ? t : null;
}

/** Fácil: um jogo por vez, só com a própria mão; encosta uma carta na mesa de vez em quando e às vezes nem percebe que dava. */
function easy(table, hand, canDraw) {
  if (canDraw && Math.random() < 0.15) return null;
  const best = options([], hand).sort((a, b) => b.score - a.score)[0];
  if (best) return [...table, ...best.table];
  if (canDraw && Math.random() < 0.25) return null;
  for (const c of hand) {
    if (isJoker(c) && hand.length > 1) continue;
    const i = table.findIndex((g) => arrange([...g, c]));
    if (i >= 0) return table.map((g, k) => (k === i ? arrange([...g, c]) : g));
  }
  return null;
}

/** Difícil: a melhor remontagem possível; quando dá no mesmo, prefere a jogada simples do médio. */
function hard(table, hand, close) {
  const top = solve(table, hand, close);
  if (!top) return null;
  const spent = (t) => {
    const all = new Set(t.flat()), used = hand.filter((c) => all.has(c));
    const wild = used.filter(isJoker).length;
    return [used.length - wild, wild];
  };
  const plain = medium(table, hand);
  if (!plain) return top;
  const [n, j] = spent(top), [pn, pj] = spent(plain);
  return pn >= n && pj <= j ? plain : top;
}

/**
 * Devolve a mesa depois da jogada, ou null se não há o que baixar.
 * O robô só conhece a mão dele, a mesa e o que todos veem: se há monte e se alguém está quase batendo.
 */
export function think(table, hand, { level = 'medium', canDraw = true, close = false } = {}) {
  if (level === 'easy') return easy(table, hand, canDraw);
  return level === 'hard' ? hard(table, hand, close) : medium(table, hand);
}
