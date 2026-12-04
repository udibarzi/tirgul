// Moving the game's progress from the browser to the Snowbi app: node --test tests/snowbi-export.test.js
const test = require('node:test');
const assert = require('node:assert');
const SnowbiExport = require('../app/snowbi-export.js');

const storage = o => ({ getItem: k => (Object.prototype.hasOwnProperty.call(o, k) ? o[k] : null) });
const noa = { name: 'נועה', gender: 'female', coins: 150, xp: 340, play: 600, stages: { 'a1-1': { stars: 3 } }, stats: { cat: { ok: 4, bad: 1 } }, arcade: { skin: 'pink', owned: { pink: 1 } } };

test('the text holds every player with the saved data exactly as it is', () => {
  const r = SnowbiExport.build(storage({
    wm_players: JSON.stringify([{ name: 'נועה', gender: 'female' }, { name: 'אורי', gender: 'male' }]),
    'wm_player__נועה': JSON.stringify(noa),
    'wm_player__אורי': JSON.stringify({ name: 'אורי', gender: 'male', coins: 5, xp: 0 }),
    wm_rate: '6',
  }), Date.UTC(2026, 11, 4));
  assert.strictEqual(r.count, 2);
  const o = JSON.parse(r.text);
  assert.deepStrictEqual(Object.keys(o).sort(), ['app', 'format', 'players', 'rate', 'v', 'when']);
  assert.strictEqual(o.format, 'word-monsters-progress');
  assert.strictEqual(o.v, 1);
  assert.strictEqual(o.when, '2026-12-04T00:00:00.000Z');
  assert.strictEqual(o.rate, 6);
  assert.deepStrictEqual(o.players[0], { name: 'נועה', gender: 'female', player: noa });
  assert.deepStrictEqual(o.players[1].player, { name: 'אורי', gender: 'male', coins: 5, xp: 0 });
});

test('a short line for each player, so the adult sees it is the right data', () => {
  const r = SnowbiExport.build(storage({ wm_players: JSON.stringify([{ name: 'נועה', gender: 'female' }]), 'wm_player__נועה': JSON.stringify(noa) }), 0);
  assert.deepStrictEqual(r.players, [{ name: 'נועה', xp: 340, coins: 150, stages: 1 }]);
});

test('a player whose saved data is missing or broken still moves, as a new player with that name', () => {
  const r = SnowbiExport.build(storage({ wm_players: JSON.stringify([{ name: 'א', gender: 'male' }, { name: 'ב' }]), 'wm_player__א': '{broken' }), 0);
  const o = JSON.parse(r.text);
  assert.deepStrictEqual(o.players, [{ name: 'א', gender: 'male', player: {} }, { name: 'ב', gender: 'female', player: {} }]);
  assert.deepStrictEqual(r.players[0], { name: 'א', xp: 0, coins: 0, stages: 0 });
});

test('no game data in this browser: no text', () => {
  for (const s of [storage({}), storage({ wm_players: 'junk' }), storage({ wm_players: '[]' }), storage({ wm_players: JSON.stringify([{ gender: 'male' }, null, 5]) }), null,
    { getItem() { throw new Error('storage is blocked'); } }]) {
    assert.deepStrictEqual(SnowbiExport.build(s, 0), { count: 0, text: '', players: [] });
  }
});

test('the speed of the play clock is added only when it is a sensible number', () => {
  const base = { wm_players: JSON.stringify([{ name: 'א', gender: 'male' }]) };
  for (const bad of [undefined, '', 'fast', '1', '99']) {
    const o = JSON.parse(SnowbiExport.build(storage(Object.assign({}, base, bad === undefined ? {} : { wm_rate: bad })), 0).text);
    assert.strictEqual('rate' in o, false, String(bad));
  }
  assert.strictEqual(JSON.parse(SnowbiExport.build(storage(Object.assign({}, base, { wm_rate: '8' })), 0).text).rate, 8);
});
