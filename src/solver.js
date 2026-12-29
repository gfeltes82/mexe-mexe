// Acha a melhor remontagem da mesa: usa todas as cartas da mesa e o máximo de cartas da mão.
//
// Percorre os valores do Ás ao Ás alto. Por naipe, guarda até duas sequências abertas (o tamanho
// só importa até 3) e, por valor, o que sobra vai para uma trinca. Guarda o melhor caminho por situação.
import { arrange, isJoker, points, rankOf, suitOf } from '../public/rules.js';

const HIGH = 13; // posição do Ás depois do Rei
const WIDTH = 400; // situações guardadas por passo: limita o tempo quando há muitos curingas
const CARD = 1000; // peso de baixar uma carta; os pontos dela só desempatam

/** Devolve [{ jokers, cards, build }]: o melhor resultado para cada quantidade de curingas gastos. */
function search(table, hand) {
  const flat = table.flat();
  const grid = (cards) => {
    const g = Array.from({ length: 4 }, () => Array.from({ length: 13 }, () => []));
    for (const c of cards) if (!isJoker(c)) g[suitOf(c)][rankOf(c)].push(c);
    return g;
  };
  const T = grid(flat), H = grid(hand);
  const tableJokers = flat.filter(isJoker), handJokers = hand.filter(isJoker);
  const max = tableJokers.length + handJokers.length;

  // runs: dois tamanhos (0-3) por naipe; kept: ases guardados para depois do Rei.
  let states = new Map([[0, { runs: [0, 0, 0, 0, 0, 0, 0, 0], kept: [0, 0, 0, 0], jokers: 0, suits: 0, val: 0, prev: null, act: null }]]);
  const put = (map, s) => {
    let key = 0;
    for (const n of s.runs) key = key * 4 + n;
    for (const n of s.kept) key = key * 3 + n;
    key = (key * 5 + s.jokers) * 4 + s.suits;
    const was = map.get(key);
    if (!was || was.val < s.val) map.set(key, s);
  };

  const trim = (map) => {
    if (map.size <= WIDTH) return map;
    const rank = (s) => s.val - s.jokers * CARD * 1.5;
    return new Map([...map].sort((a, b) => rank(b[1]) - rank(a[1])).slice(0, WIDTH));
  };

  for (let pos = 0; pos <= HIGH; pos++) {
    for (let suit = 0; suit < 4; suit++) {
      const next = new Map();
      for (const s of states.values()) {
        const a = s.runs[suit * 2], b = s.runs[suit * 2 + 1];
        const must = pos === HIGH ? s.kept[suit] : T[suit][pos].length;
        const all = pos === HIGH ? must : must + H[suit][pos].length;
        for (let ext = 0; ext < 4; ext++) {
          const ea = ext & 1, eb = ext >> 1;
          if (a === b && eb && !ea) continue; // dá no mesmo
          if ((!ea && a % 3) || (!eb && b % 3)) continue; // largaria uma sequência curta
          const need = ea + eb;
          for (let wild = 0; wild <= need && s.jokers + wild <= max; wild++) {
            // O curinga vai primeiro na sequência mais longa. Só começa uma se for a Dama de "Q K A".
            const wa = ea && wild > 0, wb = eb && wild > (ea ? 1 : 0);
            if (pos !== HIGH - 2 && ((wa && !a) || (wb && !b))) continue;
            const inRun = need - wild;
            if (inRun > all) continue;
            const left = all - inRun;
            for (let keep = 0; keep <= (pos === 0 ? left : 0); keep++) {
              for (let set = 0; set <= (pos === HIGH ? 0 : left - keep); set++) {
                const used = inRun + keep + set;
                if (used < must) continue;
                let na = ea ? Math.min(3, a + 1) : 0, nb = eb ? Math.min(3, b + 1) : 0;
                if (na < nb) [na, nb] = [nb, na];
                const runs = s.runs.slice(), kept = s.kept.slice();
                runs[suit * 2] = na;
                runs[suit * 2 + 1] = nb;
                kept[suit] = keep;
                if (pos > 0 && pos < HIGH) kept[suit] = s.kept[suit];
                put(next, {
                  runs, kept, jokers: s.jokers + wild, suits: Math.min(3, s.suits + (set > 0)),
                  val: s.val + (pos === HIGH ? 0 : (used - must) * (CARD + points(pos))),
                  prev: s, act: [pos, suit, ea, eb, wa, wb, set, keep],
                });
              }
            }
          }
        }
      }
      states = trim(next);
    }
    // Fecha a trinca deste valor: cada naipe que falta custa um curinga.
    const closed = new Map();
    for (const s of states.values()) {
      const wild = s.suits ? 3 - s.suits : 0;
      if (s.jokers + wild > max) continue;
      put(closed, { ...s, suits: 0, jokers: s.jokers + wild, prev: s, act: [pos, -1, wild] });
    }
    states = closed;
  }

  const best = new Map();
  for (const s of states.values()) {
    if (s.runs.some((n) => n % 3)) continue;
    const spent = Math.max(0, s.jokers - tableJokers.length);
    if (!best.has(spent) || best.get(spent).val < s.val) best.set(spent, s);
  }

  const build = (end, everyJoker) => {
    const path = [];
    for (let s = end; s.act; s = s.prev) path.push(s.act);
    const pool = T.map((row, s) => row.map((cell, r) => [...cell, ...H[s][r]]));
    const wilds = [...tableJokers, ...handJokers];
    const open = Array.from({ length: 4 }, () => [[], []]);
    const high = [[], [], [], []];
    const out = [];
    let set = [];
    const close = (run) => {
      if (run.length > 13) out.push(run.slice(0, 7), run.slice(7));
      else if (run.length) out.push(run);
    };
    for (const [pos, suit, ...x] of path.reverse()) {
      if (suit < 0) {
        for (let i = 0; i < x[0]; i++) set.push(wilds.shift());
        if (set.length) out.push(set);
        set = [];
        continue;
      }
      const [ea, eb, wa, wb, inSet, keep] = x;
      const from = pos === HIGH ? high[suit] : pool[suit][pos];
      const o = open[suit];
      [[ea, wa], [eb, wb]].forEach(([on, wild], i) => {
        if (on) o[i].push(wild ? wilds.shift() : from.shift());
        else { close(o[i]); o[i] = []; }
      });
      if (Math.min(3, o[0].length) < Math.min(3, o[1].length)) o.reverse();
      set.push(...from.splice(0, inSet));
      if (pos === 0) high[suit] = from.splice(0, keep);
    }
    for (const o of open) o.forEach(close);
    // Curinga da mesa que ficou livre (ou da mão, na hora de bater) encosta em qualquer jogo.
    const spare = wilds.filter((c) => everyJoker || tableJokers.includes(c));
    for (const c of spare) {
      const i = out.findIndex((g) => arrange([...g, c]));
      if (i < 0) return null;
      out[i].push(c);
    }
    const done = out.map(arrange);
    return done.every(Boolean) ? done : null;
  };
  return [...best].map(([jokers, s]) => ({ jokers, cards: Math.floor(s.val / CARD), build: (every) => build(s, every) }));
}

/** Desfaz mudanças à toa: onde nenhuma carta da mão entrou, os jogos da mesa ficam como estavam. */
function settle(table, next) {
  const old = new Set(table.flat());
  const home = new Map(table.flatMap((g, i) => g.map((c) => [c, i])));
  const link = next.map((_, i) => i); // une jogos novos que dividem um jogo antigo
  const root = (i) => (link[i] === i ? i : (link[i] = root(link[i])));
  const seen = new Map();
  next.forEach((g, i) => g.forEach((c) => {
    if (!home.has(c)) return;
    const h = home.get(c);
    if (seen.has(h)) link[root(i)] = root(seen.get(h));
    else seen.set(h, i);
  }));
  const moved = new Set(next.flatMap((g, i) => (g.every((c) => old.has(c)) ? [] : [root(i)])));
  return [
    ...table.filter((_, h) => !moved.has(root(seen.get(h)))),
    ...next.filter((_, i) => moved.has(root(i))),
  ];
}

/** Mesa depois da melhor jogada, ou null. close: algum adversário está com poucas cartas. */
export function solve(table, hand, close) {
  const cards = new Set([...table.flat(), ...hand]);
  const safe = (t) => {
    const all = t.flat(), on = new Set(all);
    return on.size === all.length && all.every((c) => cards.has(c)) && table.flat().every((c) => on.has(c)) ? t : null;
  };
  const plain = hand.filter((c) => !isJoker(c)).length;
  const found = search(table, hand);
  const out = found.filter((f) => f.cards === plain).sort((a, b) => a.jokers - b.jokers);
  for (const f of out) {
    const t = f.build(true);
    if (t) return safe(settle(table, t));
  }
  // Sem bater, curinga só sai da mão quando rende várias cartas; com alguém quase batendo, rende menos.
  const cost = close ? 1 : 2.5;
  const worth = (f) => f.cards - f.jokers * cost;
  for (const f of found.filter((x) => x.cards && worth(x) > 0).sort((a, b) => worth(b) - worth(a))) {
    const t = f.build(false);
    if (t) return safe(settle(table, t));
  }
  return null;
}
