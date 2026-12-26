import test from 'node:test';
import assert from 'node:assert/strict';
import { arrange } from '../public/rules.js';
import * as G from '../src/game.js';

// "7c" = 7 de paus; sufixo ' = segundo baralho; "*" = curinga
const R = 'A23456789TJQK', S = 'shcd';
const c = (t) => (t === '*' ? 104 : R.indexOf(t[0]) + 13 * S.indexOf(t[1]) + (t[2] ? 52 : 0));
const g = (t) => t.split(' ').map(c);
const T1 = 'a'.repeat(20), T2 = 'b'.repeat(20), T3 = 'c'.repeat(20);

test('trincas e sequências', () => {
  const ok = ['7s 7h 7c', '7s 7h 7c 7d', '3h 4h 5h', 'As 2s 3s', 'Qs Ks As', '5h 3h 4h',
    'As 2s 3s 4s 5s 6s 7s 8s 9s Ts Js Qs Ks', '7s 7h *', '3h * 5h', 'Qs Ks *', 'Ks As *',
    '7s 7h 7c 7c\'', '7s 7s\' 7h *', '7s * *', '7s 7h 7c 7d 7s\'', '7s 7h 7c 7d *', '7s 7h 7c 7d 7s\' 7h\' 7c\' 7d\''];
  const no = ['7s 7h', '7s 7h 8c', '7s 7h 7h\'', '7s 7s\' 7h 7h\'', '7s 7s\' *', '3h 4h 5s', '3h 4h 6h', 'Ks As 2s',
    '3h 3h\' 4h', '3h * 6h',
    '7s 7h 7c 7d 7s\' 7h\' 7c\' 7d\' *'];
  for (const t of ok) assert.ok(arrange(g(t)), t);
  for (const t of no) assert.equal(arrange(g(t)), null, t);
  assert.deepEqual(arrange(g('5h 3h *')), g('3h * 5h'));
  assert.deepEqual(arrange(g('As Ks Qs')), g('Qs Ks As'));
  assert.deepEqual(arrange(g('Ks As *')), g('* Ks As'));
});

function game(n = 2) {
  const s = G.newRoom('TESTE');
  const on = new Set();
  [T1, T2, T3].slice(0, n).forEach((t, i) => on.add(G.join(s, t, 'J' + i, on).id));
  G.start(s, 1, on, 0);
  return { s, on, cur: () => s.players.find((p) => p.id === s.turn) };
}

test('distribui 9 cartas e não mostra a mão dos outros', () => {
  const { s, on } = game();
  assert.deepEqual(s.players.map((p) => p.hand.length), [9, 9]);
  assert.equal(s.stock.length, 90);
  const v = JSON.stringify(G.view(s, 1, on, 0));
  assert.ok(!v.includes(T1) && !v.includes(T2));
  assert.ok(!v.includes(JSON.stringify(s.players[1].hand)));
});

test('mexer na mesa, sem roubar nem deixar jogo quebrado', () => {
  const { s, on, cur } = game();
  const p = cur();
  s.table = [g('3h 4h 5h 6h')];
  p.hand = g('6s 6c Kd');
  const bad = (t) => assert.throws(() => G.commit(s, p.id, t, on, 0), G.GameError);
  bad([g('3h 4h 5h 6h')]); // nada baixado
  bad([g('3h 4h 5h'), g('6h 6s')]); // incompleto
  bad([g('3h 4h 5h'), g('6s 6c 6d')]); // carta que não tem, e 6h sumiu
  bad([g('3h 4h 5h 6h'), g('6h 6s 6c')]); // carta duplicada
  G.commit(s, p.id, [g('3h 4h 5h'), g('6h 6s 6c')], on, 0);
  assert.deepEqual(p.hand, g('Kd'));
  assert.notEqual(s.turn, p.id);
});

test('ganha quem zera a mão', () => {
  const { s, on, cur } = game();
  const p = cur();
  p.hand = g('6s 6c 6d');
  G.commit(s, p.id, [g('6s 6c 6d')], on, 0);
  assert.equal(s.phase, 'over');
  assert.deepEqual(s.winners, [p.id]);
  assert.equal(p.wins, 1);
  G.start(s, 1, on, 0);
  assert.equal(s.phase, 'playing');
  assert.notEqual(s.turn, p.id); // a saída roda
});

test('comprar passa a vez, ou deixa jogar se a sala permitir', () => {
  const { s, on, cur } = game();
  let p = cur();
  G.draw(s, p.id, on, 0);
  assert.equal(p.hand.length, 10);
  assert.notEqual(s.turn, p.id);
  s.opts.playAfterDraw = true;
  p = cur();
  assert.throws(() => G.pass(s, p.id, on, 0));
  G.draw(s, p.id, on, 0);
  assert.equal(s.turn, p.id);
  assert.throws(() => G.draw(s, p.id, on, 0));
  G.pass(s, p.id, on, 0);
  assert.notEqual(s.turn, p.id);
});

test('tempo esgotado: vale a mesa certa, senão compra', () => {
  const { s, on, cur } = game();
  let p = cur();
  p.hand = g('6s 6c 6d 2h');
  G.draft(s, p.id, [g('6s 6c 6d')]);
  G.timeout(s, on, 0);
  assert.deepEqual(p.hand, g('2h'));
  p = cur();
  p.hand = g('9s 9c 2d');
  G.draft(s, p.id, [...s.table, g('9s 9c')]);
  G.timeout(s, on, 0);
  assert.equal(p.hand.length, 4);
  assert.equal(s.table.length, 1);
});

test('monte vazio e todos passam: ganha quem tem menos', () => {
  const { s, on, cur } = game();
  s.stock = [];
  s.players[0].hand = g('2s 5h');
  s.players[1].hand = g('2s\' 5h\' 9c');
  G.pass(s, cur().id, on, 0);
  G.pass(s, cur().id, on, 0);
  assert.equal(s.phase, 'over');
  assert.deepEqual(s.winners, [1]);
});

test('sair no meio devolve as cartas e o jogo segue', () => {
  const { s, on, cur } = game(3);
  const id = cur().id;
  on.delete(id);
  G.leave(s, id, on, 0);
  assert.equal(s.phase, 'playing');
  assert.equal(s.stock.length + s.players.reduce((n, p) => n + p.hand.length, 0), 108);
  const id2 = cur().id;
  G.leave(s, id2, on, 0);
  assert.equal(s.phase, 'over');
  assert.equal(s.players.length, 1);
});

test('relógio: quem cai tem 20s; sala vazia pausa', () => {
  const { s, on } = game();
  assert.equal(s.deadline, 90_000);
  const t = s.turn;
  on.delete(t);
  G.syncClock(s, on, 1000);
  assert.equal(s.deadline, 21_000);
  on.add(t);
  G.syncClock(s, on, 2000);
  assert.equal(s.deadline, 92_000);
  G.syncClock(s, new Set(), 3000);
  assert.equal(s.deadline, null);
});

test('pontos: quem bate soma zero e o placar acumula', () => {
  const { s, on, cur } = game();
  const p = cur(), q = s.players.find((x) => x !== p);
  p.hand = g('6s 6c 6d');
  q.hand = g('* As Kh Qd Jc 7s Td'); // 20+15+10+10+10+7+10
  q.points = 5;
  G.commit(s, p.id, [g('6s 6c 6d')], on, 0);
  assert.deepEqual([p.round, p.points, q.round, q.points], [0, 0, 82, 87]);
});

test('monte vazio: empate em cartas decide nos pontos', () => {
  const { s, on, cur } = game();
  s.stock = [];
  s.players[0].hand = g('Ks');
  s.players[1].hand = g('3h');
  G.pass(s, cur().id, on, 0);
  G.pass(s, cur().id, on, 0);
  assert.deepEqual(s.winners, [2]);
  assert.deepEqual(s.players.map((p) => p.points), [10, 3]);
});

test('mexer não pode deixar a trinca com menos de 3 naipes', () => {
  const { s, on, cur } = game();
  const p = cur();
  s.table = [g("7s 7h 7h' 7c"), g('8c 9c Tc')];
  p.hand = g('Jc 2d');
  // tira o 7 de paus da trinca para a sequência: sobram só espadas e copas
  assert.throws(() => G.commit(s, p.id, [g("7s 7h 7h'"), g('7c 8c 9c Tc Jc')], on, 0), /3 naipes/);
  assert.equal(p.hand.length, 2);
  // tirar o repetido pode
  s.table = [g("7s 7h 7h' 7c"), g('8h 9h Th')];
  p.hand = g('Jh 2d');
  G.commit(s, p.id, [g('7s 7h 7c'), g("7h' 8h 9h Th Jh")], on, 0);
  assert.deepEqual(p.hand, g('2d'));
});
