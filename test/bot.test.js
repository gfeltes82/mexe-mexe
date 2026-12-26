import test from 'node:test';
import assert from 'node:assert/strict';
import { arrange } from '../public/rules.js';
import { think } from '../src/bot.js';
import * as G from '../src/game.js';

const R = 'A23456789TJQK', S = 'shcd';
const g = (x) => x.split(' ').map((t) => (t === '*' ? 104 : R.indexOf(t[0]) + 13 * S.indexOf(t[1]) + (t[2] ? 52 : 0)));

test('robô baixa, encosta e mexe na mesa', () => {
  const left = (table, hand) => {
    const t = think(table, hand);
    if (!t) return hand.length;
    assert.ok(t.every(arrange));
    const all = t.flat();
    assert.equal(new Set(all).size, all.length);
    for (const c of table.flat()) assert.ok(all.includes(c));
    return hand.filter((c) => !all.includes(c)).length;
  };
  assert.equal(left([], g('7s 7h 7c 2d')), 1);
  assert.equal(left([], g('2s 9h Kc 5d')), 4);
  assert.equal(left([g('3h 4h 5h')], g('6h 7h')), 0);
  assert.equal(left([g("3h 4h 5h 6h 7h")], g("5h'")), 0); // parte a sequência em duas
  assert.equal(left([g('6h 7h 8h 9h')], g('9s 9c')), 0); // tira o 9 da ponta
  assert.equal(left([], g("7s 7h 7h'")), 3); // só 2 naipes
  assert.equal(left([], g('7s 7h *')), 0);
});

test('partidas só de robôs terminam, com 108 cartas e mesa sempre válida', () => {
  let out = 0, slow = 0;
  for (let n = 0; n < 40; n++) {
    const s = G.newRoom('TESTE'), on = new Set();
    on.add(G.join(s, 'a'.repeat(20), 'Ana', on).id);
    for (let i = 0; i < 1 + (n % 4); i++) G.addBot(s, 1, on);
    s.opts.playAfterDraw = n % 2 === 0;
    G.start(s, 1, on, 0);
    s.players[0].bot = true; // a Ana também joga pelo computador
    let k = 0;
    for (; s.phase === 'playing' && k < 2000; k++) {
      const t0 = performance.now();
      G.timeout(s, on, 0);
      slow = Math.max(slow, performance.now() - t0);
      assert.ok(s.table.every(arrange));
      assert.equal(s.stock.length + s.table.flat().length + s.players.reduce((a, p) => a + p.hand.length, 0), 108);
    }
    assert.equal(s.phase, 'over');
    if (s.event.kind === 'win') out++;
  }
  assert.ok(out > 20, `bateu em ${out} de 40`);
  console.log(`robô bateu em ${out}/40; jogada mais lenta ${slow.toFixed(0)}ms`);
});

test('robô: relógio curto, não comanda a sala e pausa sem gente', () => {
  const s = G.newRoom('TESTE'), on = new Set();
  on.add(G.join(s, 'a'.repeat(20), 'Ana', on).id);
  G.addBot(s, 1, on);
  assert.equal(G.hostId(s, new Set([2])), 1);
  assert.throws(() => G.addBot(s, 2, on));
  G.start(s, 1, on, 0);
  if (s.turn === 1) G.timeout(s, on, 0);
  assert.ok(s.deadline < 5000);
  assert.equal(G.view(s, 1, on, 0).left, null);
  G.syncClock(s, new Set(), 0);
  assert.equal(s.deadline, null);
  G.leave(s, 1, new Set(), 0);
  assert.equal(s.phase, 'over');
});
