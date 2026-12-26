// Regras das cartas. Usado pelo servidor (que decide) e pelo navegador (que só mostra).
//
// Cada carta é um número: 0-103 são dois baralhos de 52; 104-107 são curingas.

export const isJoker = (c) => c >= 104;
export const rankOf = (c) => c % 13; // 0 = Ás, 12 = Rei
export const suitOf = (c) => Math.floor(c / 13) % 4; // 0 ♠, 1 ♥, 2 ♣, 3 ♦

/** Pontos de uma carta que sobrou na mão. */
export function points(c) {
  if (isJoker(c)) return 20;
  const r = rankOf(c);
  return r === 0 ? 15 : r >= 10 ? 10 : r + 1;
}
export const handPoints = (hand) => hand.reduce((n, c) => n + points(c), 0);

function arrangeSet(cards, jokers) {
  if (cards.length + jokers.length > 8) return null; // só existem 8 de cada valor
  if (cards.some((c) => rankOf(c) !== rankOf(cards[0]))) return null;
  // Sempre 3 naipes diferentes; o curinga conta como um naipe que falta. Repetidos só além disso.
  if (new Set(cards.map(suitOf)).size + jokers.length < 3) return null;
  return [...cards.sort((a, b) => suitOf(a) - suitOf(b)), ...jokers];
}

function arrangeRun(cards, jokers, aceHigh) {
  const total = cards.length + jokers.length;
  if (total > 13) return null;
  if (cards.some((c) => suitOf(c) !== suitOf(cards[0]))) return null;
  const pos = (c) => (aceHigh && rankOf(c) === 0 ? 13 : rankOf(c));
  const at = new Map(cards.map((c) => [pos(c), c]));
  if (at.size !== cards.length) return null;
  const min = Math.min(...at.keys());
  const max = Math.max(...at.keys());
  const spare = [...jokers];
  const out = [];
  for (let p = min; p <= max; p++) {
    if (at.has(p)) out.push(at.get(p));
    else if (spare.length) out.push(spare.pop());
    else return null;
  }
  // Curingas que sobraram esticam a sequência: primeiro para cima, depois para baixo.
  for (let p = max; spare.length && p < 13; p++) out.push(spare.pop());
  while (spare.length) out.unshift(spare.pop());
  return out;
}

/** Devolve as cartas na ordem certa se formam trinca ou sequência; senão, null. */
export function arrange(group) {
  if (group.length < 3) return null;
  const jokers = group.filter(isJoker);
  const cards = group.filter((c) => !isJoker(c));
  if (!cards.length) return null;
  return (
    arrangeSet([...cards], jokers) ||
    arrangeRun(cards, jokers, false) ||
    arrangeRun(cards, jokers, true)
  );
}

/** Por que o grupo não vale, para mostrar na tela. */
export function problem(group) {
  if (arrange(group)) return null;
  const cards = group.filter((c) => !isJoker(c));
  const sameRank = cards.length && cards.every((c) => rankOf(c) === rankOf(cards[0]));
  return group.length >= 3 && group.length <= 8 && sameRank ? 'Precisa de 3 naipes' : 'Incompleto';
}

export const bySuit = (a, b) =>
  isJoker(a) - isJoker(b) || suitOf(a) - suitOf(b) || rankOf(a) - rankOf(b) || a - b;
export const byRank = (a, b) =>
  isJoker(a) - isJoker(b) || rankOf(a) - rankOf(b) || suitOf(a) - suitOf(b) || a - b;

/** Ordem de exibição: a da jogada, se vale; senão, por naipe. */
export const tidy = (group) => arrange(group) || [...group].sort(bySuit);
