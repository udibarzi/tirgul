/**
 * snowbi-export.js — moves the progress of the browser game (english-practice, on this same
 * site address) into the Snowbi app. The browser keeps the game's data under this address, so
 * this page can read it; an app cannot. It builds the text the app accepts under
 * "העברת ההתקדמות למכשיר אחר" → "הדבקת טקסט". Nothing is sent anywhere.
 * Browser: window.SnowbiExport. Node: module.exports.
 */
(function () {
  'use strict';
  function parse(text) { try { return JSON.parse(text); } catch (e) { return null; } }
  function count(o) { return o && typeof o === 'object' && !Array.isArray(o) ? Object.keys(o).length : 0; }

  /**
   * storage: something with getItem (localStorage). now: a time in ms, for tests.
   * → { count, text, players: [{ name, xp, coins, stages }] }; count 0 and an empty text when there is no game data.
   */
  function build(storage, now) {
    const none = { count: 0, text: '', players: [] };
    let read = null;
    try { read = k => storage.getItem(k); read('wm_players'); } catch (e) { return none; }
    const list = parse(read('wm_players'));
    if (!Array.isArray(list)) return none;
    const players = [], lines = [];
    for (const x of list) {
      if (!x || typeof x !== 'object' || typeof x.name !== 'string' || !x.name) continue;
      let saved = parse(read('wm_player__' + x.name));
      if (!saved || typeof saved !== 'object' || Array.isArray(saved)) saved = {};
      players.push({ name: x.name, gender: x.gender === 'male' ? 'male' : 'female', player: saved });
      lines.push({ name: x.name, xp: Number(saved.xp) || 0, coins: Number(saved.coins) || 0, stages: count(saved.stages) });
    }
    if (!players.length) return none;
    const out = { format: 'word-monsters-progress', v: 1, app: 'english-practice-web',
      when: new Date(now === undefined ? Date.now() : now).toISOString(), players };
    const rate = Number(read('wm_rate'));
    if (rate >= 2 && rate <= 20) out.rate = Math.round(rate);
    return { count: players.length, text: JSON.stringify(out), players: lines };
  }

  const api = { build };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else window.SnowbiExport = api;
})();
