/**
 * insight.js — rebuilds what a learner did from her events alone (js/events.js writes them, the
 * server's "event" table keeps them). Pure functions: the dashboard, the checking tools and the
 * tests all use the same code.
 *   visits(events)            → each visit with its activities, answers, time, in order
 *   days(events, offsetMin)   → one summary per day of the learner (offsetMin: minutes east of UTC)
 *   timeline(events, offsetMin) → text, one line per thing that happened
 *
 * Event types and their data (version 1):
 *   enter {page}                         a page of the app opened with this learner
 *   app {what: hide|show}                the app left or returned to the screen
 *   nav {to, id}                         a tab or a world was chosen
 *   suggest {day, steps: [...]}          what the daily card proposed
 *   start {kind, id, world, tier, src, vary}   kind: stage|boss|escaped|blitz|scene|game; src: where it was started from
 *   answer {sid, en, sent, q, ok, ms, first, box}
 *   step {scene, i, mode, ok, score}     one line of a scene
 *   end {kind, id, tier, out, right, wrong, sec, stars0, stars1, xp, coins, score}   out: won|lost|done|over|quit
 *   time {c, id, tier, sec}              active seconds in one context
 *   gate {en, ok}                        a word asked inside a game
 *   buy {what, id, cost}
 *   lost {n}                             events dropped on the device after a long time without a connection
 * Old iPads: no `??`, no `?.`. Browser: window.WMInsight. Node: module.exports.
 */
(function () {
  'use strict';
  const LEARN = { stage: 1, boss: 1, escaped: 1, blitz: 1, scene: 1, study: 1 };
  const DONE = { won: 1, lost: 1, done: 1, over: 1 };
  const isObj = v => !!v && typeof v === 'object' && !Array.isArray(v);
  const num = v => (typeof v === 'number' && isFinite(v) ? v : 0);

  /** Usable events, each once, in the order they happened: by the device's own counter inside a device, by time between devices. */
  function ordered(events) {
    const seen = {}, byDevice = {};
    for (const e of Array.isArray(events) ? events : []) {
      if (!isObj(e) || typeof e.type !== 'string' || !e.type) continue;
      const ms = Date.parse(e.t);
      if (!isFinite(ms) || typeof e.seq !== 'number') continue;
      const key = e.id || (e.device_id + ':' + e.seq);
      if (seen[key]) continue;
      seen[key] = 1;
      const dev = String(e.device_id || '');
      (byDevice[dev] = byDevice[dev] || []).push({ ms, seq: e.seq, dev, session: String(e.session || ''), type: e.type, d: isObj(e.data) ? e.data : {} });
    }
    const lists = Object.keys(byDevice).sort().map(k => byDevice[k].sort((a, b) => a.seq - b.seq));
    const out = [];
    for (;;) {
      let best = -1;
      for (let i = 0; i < lists.length; i++) if (lists[i].length && (best < 0 || lists[i][0].ms < lists[best][0].ms)) best = i;
      if (best < 0) break;
      out.push(lists[best].shift());
    }
    return out;
  }
  const iso = ms => new Date(ms).toISOString();

  function visits(events) {
    const out = [], open = {};
    for (const e of ordered(events)) {
      const key = e.dev + '|' + e.session;
      let v = open[key];
      if (!v) {
        v = open[key] = { session: e.session, device: e.dev, from: iso(e.ms), to: iso(e.ms), page: '', activities: [], time: { learn: 0, game: 0, other: 0 }, nav: [], gates: [], buys: [], suggested: [], lost: 0, _cur: null, _ms: e.ms };
        out.push(v);
      }
      v.to = iso(e.ms);
      const d = e.d, close = how => { if (v._cur) { finish(v._cur, how, null); v._cur = null; } };
      if (e.type === 'enter') { close('left'); if (!v.page) v.page = String(d.page || ''); }
      else if (e.type === 'start') {
        close('left');
        v._cur = { kind: String(d.kind || ''), id: String(d.id || ''), tier: num(d.tier), src: String(d.src || ''), world: String(d.world || ''), vary: String(d.vary || ''), at: iso(e.ms), out: '', right: 0, wrong: 0, sec: 0, stars0: 0, stars1: 0, score: 0, answers: [], steps: [] };
        v.activities.push(v._cur);
      } else if (e.type === 'answer') {
        if (v._cur) v._cur.answers.push({ sid: String(d.sid || ''), en: String(d.en || ''), sent: d.sent ? 1 : 0, q: String(d.q || ''), ok: d.ok ? 1 : 0, first: d.first ? 1 : 0, ms: num(d.ms), box: num(d.box) });
      } else if (e.type === 'step') {
        if (v._cur) v._cur.steps.push({ i: num(d.i), mode: String(d.mode || ''), ok: d.ok ? 1 : 0, score: num(d.score) });
      } else if (e.type === 'end') {
        if (!v._cur || v._cur.kind !== String(d.kind || '')) {
          close('left');
          v._cur = { kind: String(d.kind || ''), id: String(d.id || ''), tier: num(d.tier), src: '', world: '', vary: '', at: iso(e.ms), out: '', right: 0, wrong: 0, sec: 0, stars0: 0, stars1: 0, score: 0, answers: [], steps: [] };
          v.activities.push(v._cur);
        }
        finish(v._cur, String(d.out || 'done'), d);
        v._cur = null;
      } else if (e.type === 'time') {
        const c = String(d.c || '');
        v.time[LEARN[c] ? 'learn' : c === 'games' ? 'game' : 'other'] += num(d.sec);
      } else if (e.type === 'nav') v.nav.push(String(d.to || '') + (d.id ? ':' + d.id : ''));
      else if (e.type === 'gate') v.gates.push({ en: String(d.en || ''), ok: d.ok ? 1 : 0 });
      else if (e.type === 'buy') v.buys.push({ what: String(d.what || ''), id: String(d.id || ''), cost: num(d.cost) });
      else if (e.type === 'suggest') v.suggested.push({ day: String(d.day || ''), steps: Array.isArray(d.steps) ? d.steps.length : 0 });
      else if (e.type === 'lost') v.lost += num(d.n);
    }
    for (const v of out) { if (v._cur) finish(v._cur, 'left', null); delete v._cur; delete v._ms; }
    return out;
  }
  /** Closes an activity. With the app's own "end" its numbers are taken; without one they are counted from what was answered. */
  function finish(a, out, d) {
    a.out = out;
    const seen = a.answers.concat(a.steps);
    a.right = d && typeof d.right === 'number' ? d.right : seen.filter(x => x.ok).length;
    a.wrong = d && typeof d.wrong === 'number' ? d.wrong : seen.filter(x => !x.ok).length;
    if (d) { a.sec = num(d.sec); a.stars0 = num(d.stars0); a.stars1 = num(d.stars1); a.score = num(d.score); if (!a.tier) a.tier = num(d.tier); }
  }

  const dayOf = (ms, offsetMin) => iso(ms + (Number(offsetMin) || 0) * 60000).slice(0, 10);
  const bump = (o, k, n) => { o[k] = (o[k] || 0) + (n === undefined ? 1 : n); };
  const tally = (o, ok) => { o.n++; if (ok) o.right++; };

  function days(events, offsetMin) {
    const by = {};
    const day = ms => {
      const k = dayOf(ms, offsetMin);
      if (!by[k]) by[k] = { day: k, learnSec: 0, gameSec: 0, otherSec: 0, visits: 0, started: {}, finished: {}, left: {}, bySource: {}, answers: 0, right: 0, newItems: 0, repeatItems: 0,
        first: { n: 0, right: 0 }, later: { n: 0, right: 0 }, byQuestion: {}, words: { n: 0, right: 0 }, sentences: { n: 0, right: 0 }, scenes: {}, suggested: { shown: 0, taken: 0 }, _v: {} };
      return by[k];
    };
    for (const e of ordered(events)) {
      const d = day(e.ms);
      d._v[e.dev + '|' + e.session] = 1;
      if (e.type === 'time') { const c = String(e.d.c || ''); d[LEARN[c] ? 'learnSec' : c === 'games' ? 'gameSec' : 'otherSec'] += num(e.d.sec); }
      if (e.type === 'suggest' && Array.isArray(e.d.steps)) d.suggested.shown = Math.max(d.suggested.shown, e.d.steps.length);
    }
    for (const v of visits(events)) for (const a of v.activities) {
      const d = day(Date.parse(a.at));
      bump(d.started, a.kind);
      if (DONE[a.out]) bump(d.finished, a.kind); else bump(d.left, a.kind);
      if (a.src) { bump(d.bySource, a.src); if (a.src === 'daily') d.suggested.taken++; }
      for (const x of a.answers) {
        d.answers++; if (x.ok) d.right++;
        if (x.first) d.newItems++; else d.repeatItems++;
        tally(x.first ? d.first : d.later, x.ok);
        if (x.q) tally(d.byQuestion[x.q] = d.byQuestion[x.q] || { n: 0, right: 0 }, x.ok);
        tally(x.sent ? d.sentences : d.words, x.ok);
      }
      if (a.kind === 'scene') {
        const s = d.scenes[a.id] = d.scenes[a.id] || { started: 0, finished: 0, steps: 0, right: 0 };
        s.started++; if (DONE[a.out]) s.finished++;
        s.steps += a.steps.length; s.right += a.steps.filter(x => x.ok).length;
      }
    }
    return Object.keys(by).sort().map(k => { const d = by[k]; d.visits = Object.keys(d._v).length; delete d._v; return d; });
  }

  const mmss = sec => Math.floor(sec / 60) + ':' + (sec % 60 < 10 ? '0' : '') + (sec % 60);
  function timeline(events, offsetMin) {
    const lines = [], at = isoT => { const s = iso(Date.parse(isoT) + (Number(offsetMin) || 0) * 60000); return s.slice(0, 10) + ' ' + s.slice(11, 16); };
    for (const v of visits(events)) {
      lines.push(at(v.from) + '  visit' + (v.page ? ' (' + v.page + ')' : '') + ' until ' + at(v.to).slice(11));
      for (const a of v.activities) {
        lines.push('    ' + at(a.at).slice(11) + '  ' + a.kind + ' ' + a.id + (a.tier ? ' · tier ' + a.tier : '') + (a.vary ? ' · ' + a.vary : '') + (a.src ? ' · from ' + a.src : '') + ' → ' + a.out +
          ' · ' + a.right + ' right, ' + a.wrong + ' wrong' + (a.sec ? ' · ' + mmss(a.sec) : '') + (a.stars1 > a.stars0 ? ' · stars ' + a.stars0 + '→' + a.stars1 : '') + (a.score ? ' · score ' + a.score : '') +
          (a.answers.length ? ' · new items ' + a.answers.filter(x => x.first).length + ' of ' + a.answers.length : ''));
      }
      if (v.nav.length) lines.push('    went to: ' + v.nav.join(', '));
      if (v.gates.length) lines.push('    words inside games: ' + v.gates.filter(g => g.ok).length + ' right of ' + v.gates.length);
      for (const b of v.buys) lines.push('    bought ' + b.what + ' ' + b.id + ' for ' + b.cost);
      if (v.lost) lines.push('    ' + v.lost + ' events were lost on the device');
      lines.push('    time: learning ' + mmss(v.time.learn) + ', games ' + mmss(v.time.game) + ', other ' + mmss(v.time.other));
    }
    return lines.join('\n');
  }

  /** The items answered wrong most often: [{ sid, en, wrong, right }], at most n. */
  function missed(events, n) {
    const by = {};
    for (const e of ordered(events)) {
      if (e.type !== 'answer' || !e.d.en) continue;
      const k = String(e.d.sid || '') + '|' + e.d.en;
      const x = by[k] = by[k] || { sid: String(e.d.sid || ''), en: String(e.d.en), wrong: 0, right: 0 };
      if (e.d.ok) x.right++; else x.wrong++;
    }
    return Object.keys(by).map(k => by[k]).filter(x => x.wrong > 0).sort((a, b) => b.wrong - a.wrong || a.right - b.right).slice(0, n || 10);
  }
  /**
   * How much of each stage the learner has met. player: the saved game. stages: [{ world, id, name, total }].
   * seen: items answered at least once; weak: of those, the ones that still need work. Stars are beside it, not part of it.
   */
  function coverage(player, stages) {
    const stats = isObj(player) && isObj(player.stats) ? player.stats : {}, won = isObj(player) && isObj(player.stages) ? player.stages : {};
    return (Array.isArray(stages) ? stages : []).map(s => {
      const st = isObj(stats[s.id]) ? stats[s.id] : {};
      let seen = 0, weak = 0;
      for (const k of Object.keys(st)) { const x = st[k]; if (!isObj(x)) continue; seen++; if (x.last === 0 || num(x.w) > num(x.r)) weak++; }
      return { world: s.world, id: s.id, name: s.name, total: num(s.total), seen: Math.min(seen, num(s.total) || seen), weak, stars: isObj(won[s.id]) ? Math.min(3, num(won[s.id].stars)) : 0 };
    });
  }

  const api = { visits, days, timeline, missed, coverage };
  if (typeof window !== 'undefined') window.WMInsight = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})();
