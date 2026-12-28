// Unit tests for js/srs.js (memory lab: schedulers, forgetting curve, SHA-256, exports, codec).
// Run: node tests/srs.test.js  (no dependencies)
const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const S = require('../js/srs.js');

let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('✓ ' + name); }
  catch (e) { failed++; console.log('✗ ' + name + '\n    ' + e.message); }
}
const near = (a, b, eps) => Math.abs(a - b) <= (eps || 1e-9);

/* ---------- SHA-256 (FIPS 180-4) ---------- */

test('sha256("") matches the FIPS 180-4 empty-message vector', () => {
  assert.strictEqual(S.sha256(''), 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
});
test('sha256("abc") matches the FIPS 180-4 known answer', () => {
  assert.strictEqual(S.sha256('abc'), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
});
test('sha256 two-block message matches the FIPS 180-4 known answer', () => {
  assert.strictEqual(S.sha256('abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq'),
    '248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1');
});
test('sha256("The quick brown fox jumps over the lazy dog") matches the known answer', () => {
  assert.strictEqual(S.sha256('The quick brown fox jumps over the lazy dog'),
    'd7a8fbb307d7809469ca9abcb0082e4f8d5651e46d3cdb762d02d0bf37c9e592');
});
test('sha256("The quick brown fox jumps over the lazy dog.") (with period) matches the known answer', () => {
  assert.strictEqual(S.sha256('The quick brown fox jumps over the lazy dog.'),
    'ef537f25c895bfa782526529a9b63d97aa631564d5d789c2b765448c8635fb6c');
});
test('sha256 agrees with Node crypto on 60 deterministic pseudo-random strings', () => {
  const rng = S.makeRng(20261122);
  for (let i = 0; i < 60; i++) {
    const len = 1 + Math.floor(rng() * 200);
    let s = '';
    for (let j = 0; j < len; j++) s += String.fromCharCode(32 + Math.floor(rng() * 95));
    assert.strictEqual(S.sha256(s), crypto.createHash('sha256').update(s, 'utf8').digest('hex'), 'mismatch on ' + JSON.stringify(s.slice(0, 40)));
  }
});
test('sha256 agrees with Node crypto at the 55/56/64-byte padding boundaries', () => {
  for (const n of [55, 56, 63, 64, 65, 119, 120, 127, 128, 129, 1000]) {
    const s = 'a'.repeat(n);
    assert.strictEqual(S.sha256(s), crypto.createHash('sha256').update(s, 'utf8').digest('hex'), 'length ' + n);
  }
});
test('sha256 digests UTF-8, so accented and astral text match crypto', () => {
  for (const s of ['café', 'naïve', '日本語', '🧠📚', 'é (combining accent)']) {
    assert.strictEqual(S.sha256(s), crypto.createHash('sha256').update(s, 'utf8').digest('hex'), s);
  }
});
test('sha256 accepts a Uint8Array of bytes', () => {
  const bytes = new TextEncoder().encode('tutorloop');
  assert.strictEqual(S.sha256(bytes), crypto.createHash('sha256').update(bytes).digest('hex'));
});
test('sha256 accepts a plain Array of bytes', () => {
  const bytes = Array.from(new TextEncoder().encode('tutorloop'));
  assert.strictEqual(S.sha256(bytes), crypto.createHash('sha256').update(Uint8Array.from(bytes)).digest('hex'));
});
test('sha256 accepts an ArrayBuffer', () => {
  const bytes = new TextEncoder().encode('tutorloop');
  assert.strictEqual(S.sha256(bytes.buffer), crypto.createHash('sha256').update(bytes).digest('hex'));
});
test('sha256 output is always 64 lowercase hex chars', () => {
  for (const s of ['', 'x', 'seed', '0']) assert.ok(/^[0-9a-f]{64}$/.test(S.sha256(s)));
});
test('sha256 differs for a one-bit input change (avalanche sanity)', () => {
  assert.notStrictEqual(S.sha256('plan A'), S.sha256('plan B'));
  assert.notStrictEqual(S.sha256('sha256: 0'), S.sha256('sha256: 1'));
});

/* ---------- seeded RNG ---------- */

test('makeRng reproduces the same stream for the same seed', () => {
  const a = S.makeRng(42), b = S.makeRng(42);
  for (let i = 0; i < 100; i++) assert.strictEqual(a(), b());
});
test('makeRng draws stay inside [0, 1)', () => {
  const rng = S.makeRng(7);
  for (let i = 0; i < 2000; i++) { const v = rng(); assert.ok(v >= 0 && v < 1, 'out of range: ' + v); }
});
test('different seeds give different streams', () => {
  const a = S.makeRng(1), b = S.makeRng(2);
  let same = 0;
  for (let i = 0; i < 20; i++) if (a() === b()) same++;
  assert.ok(same < 20, 'streams identical');
});
test('seed 0 is remapped, not a degenerate stream', () => {
  const rng = S.makeRng(0);
  const v = rng();
  assert.ok(v >= 0 && v < 1 && !Number.isNaN(v));
});
test('makeRng never returns NaN over a long stream', () => {
  const rng = S.makeRng(999999);
  for (let i = 0; i < 5000; i++) assert.ok(!Number.isNaN(rng()));
});

/* ---------- forgetting curve R(t, S) ---------- */

test('R(0, S) is exactly 1 for every stability', () => {
  for (const s of [0.2, 1, 9, 40, 365, 0.001]) assert.strictEqual(S.retrievability(0, s), 1);
});
test('R(t, S) hits the known half-life: t = 9*S gives R = 0.5', () => {
  for (const s of [0.5, 1, 2, 10]) assert.ok(near(S.retrievability(9 * s, s), 0.5, 1e-12));
});
test('R(t, S) stays in (0, 1] over a wide grid', () => {
  for (let s = 0.2; s <= 300; s *= 1.7) for (let d = 0; d <= 365; d += 5) {
    const r = S.retrievability(d, s);
    assert.ok(r > 0 && r <= 1, `R(${d}, ${s}) = ${r}`);
  }
});
test('R(t, S) decays monotonically in t', () => {
  for (const s of [0.3, 1, 5, 50]) {
    let prev = 2;
    for (let d = 0; d <= 300; d += 7) {
      const r = S.retrievability(d, s);
      assert.ok(r <= prev + 1e-12, `R(${d}, ${s})=${r} > ${prev}`);
      prev = r;
    }
  }
});
test('R(t, S) grows monotonically in S', () => {
  for (const d of [1, 10, 100]) {
    let prev = -1;
    for (let s = 0.3; s <= 200; s *= 1.5) {
      const r = S.retrievability(d, s);
      assert.ok(r >= prev - 1e-12);
      prev = r;
    }
  }
});
test('R(t, S) approaches but never reaches 0 as t grows', () => {
  const r = S.retrievability(100000, 0.2);
  assert.ok(r > 0 && r < 0.001, 'R far out: ' + r);
});
test('non-positive stability returns 0 (cannot recall)', () => {
  assert.strictEqual(S.retrievability(5, 0), 0);
  assert.strictEqual(S.retrievability(5, -3), 0);
  assert.strictEqual(S.retrievability(5, NaN), 0);
});
test('negative or NaN elapsed is clamped to day 0 (R = 1)', () => {
  assert.strictEqual(S.retrievability(-5, 2), 1);
  assert.strictEqual(S.retrievability(NaN, 2), 1);
});
test('intervalForRetention is the exact inverse of retrievability', () => {
  for (const s of [0.5, 1, 5, 40]) for (const d of [0.7, 0.8, 0.9, 0.95]) {
    assert.ok(near(S.retrievability(S.intervalForRetention(s, d), s), d, 1e-6), `S=${s} d=${d}`);
  }
});
test('intervalForRetention(S, 0.9) is exactly S days (9*S*(1/0.9 - 1))', () => {
  for (const s of [1, 3, 17]) assert.ok(near(S.intervalForRetention(s, 0.9), s, 1e-9));
});
test('intervalForRetention clamps absurd targets instead of returning garbage', () => {
  for (const d of [0, -1, 1, 1.5, NaN]) {
    const v = S.intervalForRetention(5, d);
    assert.ok(Number.isFinite(v) && v >= 0, 'd=' + d + ' -> ' + v);
  }
});
test('a lower desired retention yields a longer interval', () => {
  assert.ok(S.intervalForRetention(4, 0.8) > S.intervalForRetention(4, 0.9));
});
test('isMastered fires exactly at the 30-day/80% boundary (S >= 13.33)', () => {
  assert.ok(!S.isMastered(13));
  assert.ok(!S.isMastered(13.33));
  assert.ok(S.isMastered(13.34));
  assert.ok(S.isMastered(100));
});
test('model constants match the documented parameters', () => {
  assert.strictEqual(S.DECAY_WINDOW, 9);
  assert.strictEqual(S.DESIRED_RETENTION, 0.9);
  assert.strictEqual(S.MASTERY_RETENTION, 0.8);
  assert.strictEqual(S.MASTERY_HORIZON, 30);
  assert.strictEqual(S.SM2_MIN_EF, 1.3);
  assert.deepStrictEqual(S.LEITNER_INTERVALS, [1, 2, 4, 8, 16]);
  assert.strictEqual(S.FSRS_GAIN, 6);
});
test('the four schedulers are registered with honest labels and the spaced flag', () => {
  assert.deepStrictEqual(Object.keys(S.ALGORITHMS), ['cram', 'leitner', 'sm2', 'fsrs']);
  assert.strictEqual(S.ALGORITHMS.cram.spaced, false);
  for (const a of ['leitner', 'sm2', 'fsrs']) assert.strictEqual(S.ALGORITHMS[a].spaced, true);
  for (const a of Object.keys(S.ALGORITHMS)) {
    assert.ok(S.ALGORITHMS[a].label.length > 2 && S.ALGORITHMS[a].short.length > 1);
  }
});
test('the three difficulty tiers are ordered easy < medium < hard on initial stability', () => {
  assert.ok(S.DIFFICULTY.easy.s0 > S.DIFFICULTY.medium.s0);
  assert.ok(S.DIFFICULTY.medium.s0 > S.DIFFICULTY.hard.s0);
});

/* ---------- cleanOpts clamping ---------- */

test('cleanOpts fills every default when called empty', () => {
  assert.deepStrictEqual(S.cleanOpts(), {
    horizonDays: 90, deckSize: 40, dailyCap: 40, newPerDay: 4,
    difficulty: 'medium', seed: S.DEFAULTS.seed, desiredRetention: 0.9,
    minutesPerReview: 0.5, minutesPerNew: 2
  });
});
test('cleanOpts clamps horizonDays to 1..365 (0 and junk fall back to the default)', () => {
  assert.strictEqual(S.cleanOpts({ horizonDays: 0 }).horizonDays, 90);
  assert.strictEqual(S.cleanOpts({ horizonDays: -50 }).horizonDays, 1);
  assert.strictEqual(S.cleanOpts({ horizonDays: 99999 }).horizonDays, 365);
  assert.strictEqual(S.cleanOpts({ horizonDays: 'abc' }).horizonDays, 90);
});
test('cleanOpts clamps deckSize to 1..500 (0 and junk fall back to the default)', () => {
  assert.strictEqual(S.cleanOpts({ deckSize: 0 }).deckSize, 40);
  assert.strictEqual(S.cleanOpts({ deckSize: -7 }).deckSize, 1);
  assert.strictEqual(S.cleanOpts({ deckSize: 5000 }).deckSize, 500);
  assert.strictEqual(S.cleanOpts({ deckSize: 'x' }).deckSize, 40);
});
test('cleanOpts clamps dailyCap to 1..500 (0 falls back to the default)', () => {
  assert.strictEqual(S.cleanOpts({ dailyCap: 0 }).dailyCap, 40);
  assert.strictEqual(S.cleanOpts({ dailyCap: -9 }).dailyCap, 1);
  assert.strictEqual(S.cleanOpts({ dailyCap: 10 ** 6 }).dailyCap, 500);
});
test('cleanOpts keeps newPerDay inside 1..deckSize', () => {
  assert.strictEqual(S.cleanOpts({ deckSize: 3, newPerDay: 99 }).newPerDay, 3);
  assert.strictEqual(S.cleanOpts({ newPerDay: 0 }).newPerDay, 4);
});
test('cleanOpts rejects an unknown difficulty', () => {
  assert.strictEqual(S.cleanOpts({ difficulty: 'brutal' }).difficulty, 'medium');
  assert.strictEqual(S.cleanOpts({ difficulty: '' }).difficulty, 'medium');
});
test('cleanOpts coerces a numeric seed and remaps 0 to the default', () => {
  assert.strictEqual(S.cleanOpts({ seed: '77' }).seed, 77);
  assert.strictEqual(S.cleanOpts({ seed: 0 }).seed, S.DEFAULTS.seed);
});
test('cleanOpts clamps desiredRetention to 0.5..0.99', () => {
  assert.strictEqual(S.cleanOpts({ desiredRetention: 0.1 }).desiredRetention, 0.5);
  assert.strictEqual(S.cleanOpts({ desiredRetention: 2 }).desiredRetention, 0.99);
  assert.strictEqual(S.cleanOpts({ desiredRetention: 'bad' }).desiredRetention, 0.9);
});
test('cleanOpts clamps per-card minutes to sane bounds', () => {
  assert.strictEqual(S.cleanOpts({ minutesPerReview: 0 }).minutesPerReview, 0.5);
  assert.strictEqual(S.cleanOpts({ minutesPerReview: 0.001 }).minutesPerReview, 0.05);
  assert.strictEqual(S.cleanOpts({ minutesPerReview: 999 }).minutesPerReview, 60);
  assert.strictEqual(S.cleanOpts({ minutesPerNew: 0.001 }).minutesPerNew, 0.1);
});
test('cleanOpts never returns NaN in numeric fields', () => {
  const o = S.cleanOpts({ horizonDays: {}, deckSize: [], dailyCap: null, seed: {}, newPerDay: 'x' });
  for (const k of ['horizonDays', 'deckSize', 'dailyCap', 'newPerDay', 'seed', 'desiredRetention', 'minutesPerReview', 'minutesPerNew']) {
    assert.ok(Number.isFinite(o[k]), k + '=' + o[k]);
  }
});

/* ---------- initCard / reviewCard state machines ---------- */

test('initCard(leitner) starts at box 1 with a 1-day interval', () => {
  const c = S.initCard('leitner', 'medium', S.makeRng(1));
  assert.strictEqual(c.box, 1); assert.strictEqual(c.ivl, 1); assert.strictEqual(c.seq, 1);
});
test('initCard(sm2) starts with EF 2.5 and a 1-day interval', () => {
  const c = S.initCard('sm2', 'medium', S.makeRng(1));
  assert.strictEqual(c.ef, 2.5); assert.strictEqual(c.ivl, 1); assert.strictEqual(c.seq, 1);
});
test('initCard(fsrs) grades the first exposure and sets a positive stability', () => {
  for (let i = 0; i < 50; i++) {
    const c = S.initCard('fsrs', 'medium', S.makeRng(i));
    assert.ok(['again', 'hard', 'good', 'easy'].includes(c.grade), 'grade ' + c.grade);
    assert.ok(c.seq >= 0.2 && Number.isFinite(c.seq));
    assert.ok(c.ivl >= 1 && Number.isInteger(c.ivl));
  }
});
test('initCard(fsrs) honours a custom desiredRetention (0.5 lengthens, 0.99 shortens)', () => {
  const rng1 = S.makeRng(9), rng2 = S.makeRng(9);
  const loose = S.initCard('fsrs', 'medium', rng1, 0.5);
  const strict = S.initCard('fsrs', 'medium', rng2, 0.99);
  assert.ok(loose.ivl > strict.ivl, `loose ${loose.ivl} vs strict ${strict.ivl}`);
});
test('initCard(cram) masses three reps on day 0 and never schedules', () => {
  const c = S.initCard('cram', 'medium', S.makeRng(1));
  assert.strictEqual(c.reps, 3); assert.strictEqual(c.ivl, Infinity); assert.ok(c.seq >= 0.2);
});
test('initCard falls back to medium for an unknown difficulty', () => {
  const a = S.initCard('fsrs', 'bogus', S.makeRng(4));
  const b = S.initCard('fsrs', 'medium', S.makeRng(4));
  assert.deepStrictEqual(a, b);
});
test('leitner success walks boxes 1->5 with the published intervals', () => {
  const card = { box: 1, seq: 1, ivl: 1 };
  const okRng = () => 0;   // elapsed 0 -> R = 1 -> always success
  const seen = [];
  for (let i = 0; i < 6; i++) {
    S.reviewCard('leitner', card, 0, 'medium', okRng);
    seen.push(card.box + ':' + card.ivl);
  }
  assert.deepStrictEqual(seen, ['2:2', '3:4', '4:8', '5:16', '5:16', '5:16']);
});
test('leitner failure resets to box 1', () => {
  const card = { box: 4, seq: 8, ivl: 8 };
  const failRng = () => 0.999999;   // R after 1000d at S=1 -> ~0 -> failure
  S.reviewCard('leitner', card, 1000, 'medium', failRng);
  assert.strictEqual(card.box, 1); assert.strictEqual(card.ivl, 1); assert.strictEqual(card.seq, 1);
});
test('leitner seq always mirrors the current box interval', () => {
  const card = { box: 1, seq: 1, ivl: 1 };
  const rng = S.makeRng(3);
  for (let i = 0; i < 30; i++) {
    S.reviewCard('leitner', card, rng() * 40, 'medium', rng);
    assert.strictEqual(card.seq, S.LEITNER_INTERVALS[card.box - 1]);
    assert.strictEqual(card.ivl, card.seq);
  }
});
test('sm2 intervals go 1, 6, then EF-scaled on a success streak', () => {
  const card = { rep: 1, ef: 2.5, ivl: 1, seq: 1 };
  const okRng = () => 0;   // ok + q = 5
  S.reviewCard('sm2', card, 0, 'medium', okRng);
  assert.strictEqual(card.ivl, 6);
  const ef = card.ef;
  S.reviewCard('sm2', card, 0, 'medium', okRng);
  assert.strictEqual(card.ivl, Math.round(6 * ef));
});
test('sm2 EF rises on q=5 and holds on q=4', () => {
  const c5 = { rep: 1, ef: 2.5, ivl: 1, seq: 1 };
  S.reviewCard('sm2', c5, 0, 'medium', () => 0);          // ok, q=5
  assert.ok(near(c5.ef, 2.6, 1e-9), 'ef ' + c5.ef);
  const c4 = { rep: 1, ef: 2.5, ivl: 1, seq: 1 };
  S.reviewCard('sm2', c4, 0, 'medium', () => 0.6);        // ok (r=1), q=4 (0.6 !< 0.5)
  assert.ok(near(c4.ef, 2.5, 1e-9), 'ef ' + c4.ef);
});
test('sm2 failure (q<3) resets rep and interval to 1 day', () => {
  const card = { rep: 4, ef: 2.5, ivl: 40, seq: 40 };
  const failRng = () => 0.999;
  S.reviewCard('sm2', card, 365, 'medium', failRng);      // R ~ 0 -> fail, q=1
  assert.strictEqual(card.rep, 0); assert.strictEqual(card.ivl, 1); assert.strictEqual(card.seq, 1);
});
test('sm2 EF never drops below 1.3 under a hostile grade stream', () => {
  const rng = S.makeRng(1234);
  const c = { rep: 1, ef: 2.5, ivl: 1, seq: 1 };
  for (let i = 0; i < 500; i++) {
    S.reviewCard('sm2', c, 1 + rng() * 60, 'hard', rng);
    assert.ok(c.ef >= S.SM2_MIN_EF, 'ef dropped to ' + c.ef);
  }
});
test('sm2 floor is exactly 1.3 when the formula would go lower', () => {
  const c = { rep: 1, ef: 1.31, ivl: 1, seq: 1 };
  S.reviewCard('sm2', c, 365, 'hard', () => 0.999);       // fail, q=1 -> formula -0.54
  assert.strictEqual(c.ef, S.SM2_MIN_EF);
});
test('fsrs success strictly grows stability when recall is imperfect', () => {
  const card = { seq: 2, ivl: 3 };
  const before = card.seq;
  S.reviewCard('fsrs', card, 10, 'medium', () => 0);      // ok; r ~ 0.64 -> growth
  assert.ok(card.seq > before, `${before} -> ${card.seq}`);
});
test('fsrs success at r ~ 1 barely moves stability (little to relearn)', () => {
  const card = { seq: 2, ivl: 3 };
  S.reviewCard('fsrs', card, 0, 'medium', () => 0);       // elapsed 0 -> r = 1
  assert.ok(near(card.seq, 2, 1e-9));
});
test('fsrs lapse keeps 40% of stability, floored at 0.2, with a 1-day relearn', () => {
  const card = { seq: 10, ivl: 20 };
  S.reviewCard('fsrs', card, 1000, 'medium', () => 0.9999);
  assert.strictEqual(card.seq, 4); assert.strictEqual(card.ivl, 1);
  const weak = { seq: 0.3, ivl: 1 };
  S.reviewCard('fsrs', weak, 1000, 'medium', () => 0.9999);
  assert.strictEqual(weak.seq, 0.2);
});
test('fsrs stability is capped at 36500 days', () => {
  const card = { seq: 36000, ivl: 300 };
  S.reviewCard('fsrs', card, 1000, 'easy', () => 0);      // may still succeed? r at S=36000 ~ 0.997 -> ok
  assert.ok(card.seq <= 36500);
});
test('reviewCard returns { ok, r } with r in (0, 1]', () => {
  const rng = S.makeRng(5);
  for (const algo of ['leitner', 'sm2', 'fsrs']) {
    const c = S.initCard(algo, 'medium', S.makeRng(2));
    const res = S.reviewCard(algo, c, 3, 'medium', rng);
    assert.ok(typeof res.ok === 'boolean' && res.r > 0 && res.r <= 1);
  }
});
test('every algo state machine keeps ivl finite and >= 1 after any review', () => {
  for (const algo of ['leitner', 'sm2', 'fsrs']) {
    const rng = S.makeRng(8);
    const c = S.initCard(algo, 'hard', S.makeRng(1));
    for (let i = 0; i < 40; i++) {
      S.reviewCard(algo, c, rng() * 50, 'hard', rng);
      assert.ok(Number.isFinite(c.ivl) && c.ivl >= 1, algo + ' ivl ' + c.ivl);
      assert.ok(Number.isFinite(c.seq) && c.seq > 0, algo + ' seq ' + c.seq);
    }
  }
});

/* ---------- simulate / compare ---------- */

test('simulate throws on an unknown algorithm', () => {
  assert.throws(() => S.simulate('quantum', {}), /unknown algorithm/);
});
test('simulate returns the documented result shape', () => {
  const r = S.simulate('fsrs', { horizonDays: 30 });
  for (const k of ['algo', 'label', 'spaced', 'horizonDays', 'deckSize', 'difficulty', 'dailyCap', 'seed',
    'retention30', 'retention90', 'retentionEnd', 'totalMinutes', 'reviews', 'mastered', 'masteredPerHour',
    'backlogPeak', 'dailyRetention', 'dailyBacklog', 'dailyMinutes']) assert.ok(k in r, 'missing ' + k);
  assert.strictEqual(r.algo, 'fsrs');
  assert.strictEqual(r.dailyRetention.length, 30);
  assert.strictEqual(r.dailyBacklog.length, 30);
  assert.strictEqual(r.dailyMinutes.length, 30);
});
test('simulation is deterministic: same seed, identical numbers', () => {
  const a = S.simulate('sm2', { horizonDays: 45, seed: 11 });
  const b = S.simulate('sm2', { horizonDays: 45, seed: 11 });
  assert.strictEqual(S.canonicalJSON(a), S.canonicalJSON(b));
});
test('different seeds change a stochastic run', () => {
  const a = S.simulate('fsrs', { horizonDays: 60, seed: 1 });
  const b = S.simulate('fsrs', { horizonDays: 60, seed: 2 });
  assert.notStrictEqual(S.canonicalJSON(a.dailyRetention), S.canonicalJSON(b.dailyRetention));
});
test('cram metrics are seed-independent (its initial state consumes no randomness)', () => {
  const a = S.simulate('cram', { horizonDays: 30, seed: 1 });
  const b = S.simulate('cram', { horizonDays: 30, seed: 999 });
  // Only the echoed seed field differs; the simulated numbers are identical.
  assert.strictEqual(S.canonicalJSON(a.dailyRetention), S.canonicalJSON(b.dailyRetention));
  assert.strictEqual(a.reviews, b.reviews);
  assert.strictEqual(a.totalMinutes, b.totalMinutes);
});
test('cram reviews exactly deckSize * 3 and spends every minute on day 0', () => {
  const r = S.simulate('cram', { horizonDays: 60, deckSize: 10 });
  assert.strictEqual(r.reviews, 30);
  assert.ok(r.dailyMinutes[0] > 0);
  for (let i = 1; i < 60; i++) assert.strictEqual(r.dailyMinutes[i], 0);
  for (const b of r.dailyBacklog) assert.strictEqual(b, 0);
});
test('cram recall decays strictly monotonically from the first end-of-day sample', () => {
  const r = S.simulate('cram', { horizonDays: 60, deckSize: 10 });
  assert.ok(r.dailyRetention[0] < 1);
  for (let i = 1; i < 60; i++) assert.ok(r.dailyRetention[i] < r.dailyRetention[i - 1], 'day ' + i);
});
test('retention30 / retention90 are null only when the horizon is too short', () => {
  const h20 = S.simulate('fsrs', { horizonDays: 20 });
  assert.strictEqual(h20.retention30, null); assert.strictEqual(h20.retention90, null);
  const h45 = S.simulate('fsrs', { horizonDays: 45 });
  assert.ok(h45.retention30 > 0); assert.strictEqual(h45.retention90, null);
  const h100 = S.simulate('fsrs', { horizonDays: 100 });
  assert.ok(h100.retention90 > 0);
});
test('retentionEnd equals the last daily sample', () => {
  const r = S.simulate('sm2', { horizonDays: 50 });
  assert.strictEqual(r.retentionEnd, r.dailyRetention[49]);
});
test('every daily retention sample sits in [0, 1]', () => {
  for (const algo of Object.keys(S.ALGORITHMS)) {
    const r = S.simulate(algo, { horizonDays: 90, seed: 77 });
    for (const v of r.dailyRetention) assert.ok(v >= 0 && v <= 1, algo + ' ' + v);
  }
});
test('daily backlog entries are non-negative integers and peak matches', () => {
  const r = S.simulate('fsrs', { horizonDays: 90, dailyCap: 3, deckSize: 80, newPerDay: 2 });
  for (const b of r.dailyBacklog) assert.ok(Number.isInteger(b) && b >= 0);
  assert.strictEqual(r.backlogPeak, Math.max(...r.dailyBacklog));
});
test('a starved daily cap builds a real backlog', () => {
  const r = S.simulate('leitner', { horizonDays: 90, dailyCap: 1, deckSize: 40 });
  assert.ok(r.backlogPeak >= 1, 'peak ' + r.backlogPeak);
});
test('a generous cap keeps the backlog at zero', () => {
  const r = S.simulate('fsrs', { horizonDays: 30, dailyCap: 500, deckSize: 10 });
  assert.strictEqual(r.backlogPeak, 0);
});
test('dailyMinutes per day never exceeds dailyCap items at the expensive rate', () => {
  const cap = 12;
  const r = S.simulate('sm2', { horizonDays: 60, dailyCap: cap, deckSize: 60 });
  for (const m of r.dailyMinutes) assert.ok(m <= cap * 2 + 1e-9, m);
});
test('dailyMinutes sums to totalMinutes', () => {
  const r = S.simulate('fsrs', { horizonDays: 60, deckSize: 30 });
  assert.ok(near(r.dailyMinutes.reduce((a, b) => a + b, 0), r.totalMinutes, 0.01));
});
test('mastered stays inside [0, deckSize]', () => {
  for (const algo of Object.keys(S.ALGORITHMS)) {
    const r = S.simulate(algo, { horizonDays: 90, deckSize: 25 });
    assert.ok(r.mastered >= 0 && r.mastered <= 25, algo + ' ' + r.mastered);
  }
});
test('masteredPerHour is mastered divided by study hours (within rounding)', () => {
  const r = S.simulate('sm2', { horizonDays: 90, deckSize: 30 });
  const expect = r.mastered / (r.totalMinutes / 60);
  assert.ok(Math.abs(r.masteredPerHour - expect) < 0.5, `${r.masteredPerHour} vs ${expect}`);
});
test('spaced schedulers beat massed cramming on day-30 recall across seeds', () => {
  for (const seed of [1, 7, 42, 123]) {
    const o = { horizonDays: 30, deckSize: 30, dailyCap: 30, difficulty: 'medium', seed };
    const cram = S.simulate('cram', o).retention30;
    for (const a of ['leitner', 'sm2', 'fsrs']) {
      const v = S.simulate(a, o).retention30;
      assert.ok(v > cram, `seed ${seed} ${a}: ${v} <= ${cram}`);
    }
  }
});
test('spaced schedulers beat massed cramming on day-90 recall across seeds', () => {
  for (const seed of [1, 7, 42, 123]) {
    const o = { horizonDays: 90, deckSize: 30, dailyCap: 30, difficulty: 'medium', seed };
    const cram = S.simulate('cram', o).retention90;
    for (const a of ['leitner', 'sm2', 'fsrs']) {
      const v = S.simulate(a, o).retention90;
      assert.ok(v > cram, `seed ${seed} ${a}: ${v} <= ${cram}`);
    }
  }
});
test('harder material decays faster under cramming', () => {
  const o = { horizonDays: 60, deckSize: 30 };
  assert.ok(S.simulate('cram', Object.assign({ difficulty: 'easy' }, o)).retentionEnd >
    S.simulate('cram', Object.assign({ difficulty: 'hard' }, o)).retentionEnd);
});
test('a 1-day horizon runs without errors', () => {
  for (const algo of Object.keys(S.ALGORITHMS)) {
    const r = S.simulate(algo, { horizonDays: 1 });
    assert.strictEqual(r.dailyRetention.length, 1);
    assert.ok(r.dailyRetention[0] >= 0 && r.dailyRetention[0] <= 1);
  }
});
test('a 1-card deck runs without errors', () => {
  const r = S.simulate('fsrs', { deckSize: 1, horizonDays: 30 });
  assert.ok(r.mastered <= 1 && r.reviews >= 0);
});
test('opts with junk values are clamped or defaulted, never crashed on', () => {
  const r = S.simulate('fsrs', { horizonDays: -5, deckSize: 'x', dailyCap: 1e9, difficulty: '??', seed: 'abc' });
  assert.strictEqual(r.horizonDays, 1); assert.strictEqual(r.deckSize, 40); assert.strictEqual(r.dailyCap, 500);
});
test('desiredRetention actually changes a scheduled run', () => {
  const loose = S.simulate('fsrs', { horizonDays: 90, desiredRetention: 0.5, seed: 9 });
  const strict = S.simulate('fsrs', { horizonDays: 90, desiredRetention: 0.99, seed: 9 });
  assert.ok(strict.reviews > loose.reviews, `${strict.reviews} <= ${loose.reviews}`);
});
test('simulate takes well under a second for a big deck', () => {
  const t0 = Date.now();
  S.simulate('fsrs', { horizonDays: 365, deckSize: 500, dailyCap: 200 });
  assert.ok(Date.now() - t0 < 1500, 'too slow');
});
test('compare returns one result per algorithm in order', () => {
  const rs = S.compare({ horizonDays: 30 }, ['sm2', 'cram']);
  assert.deepStrictEqual(rs.map(r => r.algo), ['sm2', 'cram']);
});
test('compare with no list runs all four schedulers', () => {
  const rs = S.compare({ horizonDays: 30 });
  assert.deepStrictEqual(rs.map(r => r.algo), ['cram', 'leitner', 'sm2', 'fsrs']);
});
test('compare filters unknown algorithm names', () => {
  const rs = S.compare({ horizonDays: 30 }, ['fsrs', 'quantum']);
  assert.deepStrictEqual(rs.map(r => r.algo), ['fsrs']);
});
test('compare is deterministic per seed', () => {
  const a = S.compare({ horizonDays: 30, seed: 5 }, ['sm2']);
  const b = S.compare({ horizonDays: 30, seed: 5 }, ['sm2']);
  assert.strictEqual(S.canonicalJSON(a), S.canonicalJSON(b));
});

/* ---------- trajectory (forgetting-curve data) ---------- */

test('trajectory throws on an unknown algorithm', () => {
  assert.throws(() => S.trajectory('nope'), /unknown algorithm/);
});
test('trajectory samples span day 0..days inclusive and stay in (0, 1]', () => {
  const t = S.trajectory('fsrs', { horizonDays: 60 });
  assert.strictEqual(t.samples.length, 61);
  assert.strictEqual(t.samples[0], 1);
  for (const v of t.samples) assert.ok(v > 0 && v <= 1, v);
});
test('trajectory review days are strictly increasing and inside the horizon', () => {
  const t = S.trajectory('sm2', { horizonDays: 60 });
  let last = -1;
  for (const r of t.reviews) {
    assert.ok(r.day > last && r.day <= 60);
    last = r.day;
  }
});
test('every spaced review resamples the curve at recall 1.0', () => {
  for (const algo of ['leitner', 'sm2', 'fsrs']) {
    const t = S.trajectory(algo, { horizonDays: 60 });
    for (const r of t.reviews) {
      if (r.learn) continue;
      assert.strictEqual(t.samples[r.day], 1, algo + ' day ' + r.day);
    }
  }
});
test('cram trajectory has only the day-0 learning event', () => {
  const t = S.trajectory('cram', { horizonDays: 60 });
  assert.strictEqual(t.reviews.length, 1);
  assert.ok(t.reviews[0].learn);
  assert.ok(t.samples[30] < t.samples[1], 'massed decay');
});
test('spaced trajectories log more than one review in 60 days', () => {
  for (const algo of ['leitner', 'sm2', 'fsrs']) {
    assert.ok(S.trajectory(algo, { horizonDays: 60 }).reviews.length > 1, algo);
  }
});
test('trajectory seqEnd equals the stability after the last review', () => {
  const t = S.trajectory('fsrs', { horizonDays: 60 });
  assert.strictEqual(t.seqEnd, t.reviews[t.reviews.length - 1].seq);
});
test('trajectory is deterministic per seed', () => {
  const a = S.trajectory('sm2', { horizonDays: 45, seed: 3 });
  const b = S.trajectory('sm2', { horizonDays: 45, seed: 3 });
  assert.strictEqual(S.canonicalJSON(a), S.canonicalJSON(b));
});
test('some seed produces a lapse, proving failures are modelled', () => {
  let sawFail = false;
  for (let seed = 1; seed <= 60 && !sawFail; seed++) {
    sawFail = S.trajectory('fsrs', { horizonDays: 60, seed }).reviews.some(r => r.ok === false);
  }
  assert.ok(sawFail, 'no lapse in 60 seeds');
});
test('a lapse day never grows the following stability', () => {
  for (let seed = 1; seed <= 60; seed++) {
    const t = S.trajectory('fsrs', { horizonDays: 60, seed });
    const i = t.reviews.findIndex(r => r.ok === false);
    if (i > 0) { assert.ok(t.reviews[i].seq <= t.reviews[i - 1].seq, `seed ${seed}: ${t.reviews[i - 1].seq} -> ${t.reviews[i].seq}`); return; }
  }
  assert.fail('no lapse found in 60 seeds');
});
test('the first review after learning happens inside the first week', () => {
  for (const algo of ['leitner', 'sm2', 'fsrs']) {
    const t = S.trajectory(algo, { horizonDays: 60 });
    assert.ok(t.reviews[1].day <= 7, algo + ' day ' + t.reviews[1].day);
  }
});

/* ---------- canonicalJSON / exportPayload / digest ---------- */

test('canonicalJSON sorts object keys recursively', () => {
  assert.strictEqual(S.canonicalJSON({ b: { d: 1, c: 2 }, a: 3 }), '{"a":3,"b":{"c":2,"d":1}}');
});
test('canonicalJSON keeps array order', () => {
  assert.strictEqual(S.canonicalJSON([3, 1, 2]), '[3,1,2]');
});
test('canonicalJSON handles primitives like JSON.stringify', () => {
  assert.strictEqual(S.canonicalJSON('x'), '"x"');
  assert.strictEqual(S.canonicalJSON(4.5), '4.5');
  assert.strictEqual(S.canonicalJSON(null), 'null');
  assert.strictEqual(S.canonicalJSON(true), 'true');
});
test('key order does not change the canonical form', () => {
  assert.strictEqual(S.canonicalJSON({ a: 1, b: 2, c: 3 }), S.canonicalJSON({ c: 3, b: 2, a: 1 }));
});
test('exportPayload carries config and one metric row per run', () => {
  const cfg = S.cleanOpts({ horizonDays: 45 });
  const rs = S.compare({ horizonDays: 45 }, ['sm2', 'fsrs']);
  const p = S.exportPayload(cfg, rs);
  assert.strictEqual(p.app, 'TutorLoop Memory Lab');
  assert.strictEqual(p.kind, 'study-analytics');
  assert.strictEqual(p.version, 1);
  assert.deepStrictEqual(p.config.algorithms, ['sm2', 'fsrs']);
  assert.strictEqual(p.metrics.length, 2);
  for (const m of p.metrics) {
    for (const k of ['algo', 'label', 'retention30', 'retention90', 'totalMinutes', 'reviews', 'mastered', 'masteredPerHour', 'backlogPeak']) {
      assert.ok(k in m, 'missing ' + k);
    }
  }
});
test('exportDigest is sha256 over the canonical payload', () => {
  const p = { b: [1, 2], a: 'x' };
  assert.strictEqual(S.exportDigest(p), S.sha256(S.canonicalJSON(p)));
});
test('exportDigest changes when any payload field changes', () => {
  const cfg = S.cleanOpts({}); const rs = S.compare({}, ['sm2']);
  const p = S.exportPayload(cfg, rs);
  const d0 = S.exportDigest(p);
  p.metrics[0].reviews += 1;
  assert.notStrictEqual(S.exportDigest(p), d0);
});
test('exportDigest is stable across repeated calls', () => {
  const p = S.exportPayload(S.cleanOpts({}), S.compare({}, ['fsrs']));
  assert.strictEqual(S.exportDigest(p), S.exportDigest(p));
});

/* ---------- JSON export + verify ---------- */

test('exportJSON produces parseable JSON with format, note, payload and sha256', () => {
  const p = S.exportPayload(S.cleanOpts({}), S.compare({}, ['fsrs']));
  const doc = JSON.parse(S.exportJSON(p));
  assert.ok(doc.format.includes('TutorLoop'));
  assert.ok(/unkeyed/i.test(doc.note) && /not a signature/i.test(doc.note));
  assert.deepStrictEqual(Object.keys(doc).sort(), ['format', 'note', 'payload', 'sha256']);
  assert.strictEqual(doc.sha256, S.exportDigest(p));
});
test('JSON export honestly labels the digest as unkeyed tamper detection, not a signature', () => {
  const p = S.exportPayload(S.cleanOpts({}), S.compare({}, ['fsrs']));
  const text = S.exportJSON(p);
  assert.ok(/unkeyed/i.test(text) && /not a signature/i.test(text));
});
test('a clean JSON export verifies', () => {
  const p = S.exportPayload(S.cleanOpts({}), S.compare({}, ['sm2', 'fsrs']));
  const v = S.verifyExport(S.exportJSON(p));
  assert.strictEqual(v.ok, true); assert.strictEqual(v.format, 'json');
  assert.strictEqual(v.actual, v.expected);
});
test('a JSON export with a tampered metric fails verification', () => {
  const p = S.exportPayload(S.cleanOpts({}), S.compare({}, ['sm2']));
  const doc = JSON.parse(S.exportJSON(p));
  doc.payload.metrics[0].reviews += 1;
  const v = S.verifyExport(JSON.stringify(doc, null, 2));
  assert.strictEqual(v.ok, false); assert.strictEqual(v.format, 'json');
});
test('a JSON export missing the digest field is rejected', () => {
  const v = S.verifyExport('{"payload": {}}');
  assert.strictEqual(v.ok, false); assert.ok(/missing/.test(v.error));
});
test('malformed JSON is reported, not thrown', () => {
  const v = S.verifyExport('{ "broken": ');
  assert.strictEqual(v.ok, false); assert.ok(/invalid JSON/i.test(v.error));
});
test('JSON verification survives key reordering (canonical digest)', () => {
  const p = S.exportPayload(S.cleanOpts({}), S.compare({}, ['fsrs']));
  const doc = JSON.parse(S.exportJSON(p));
  const shuffled = JSON.stringify({ sha256: doc.sha256, note: doc.note, payload: doc.payload, format: doc.format });
  assert.ok(S.verifyExport(shuffled).ok);
});

/* ---------- CSV export + verify ---------- */

test('exportCSV ends with a "sha256: <hex>" digest line', () => {
  const p = S.exportPayload(S.cleanOpts({}), S.compare({}, ['sm2', 'fsrs']));
  const csv = S.exportCSV(p);
  assert.ok(/\nsha256: [0-9a-f]{64}$/.test(csv), csv.slice(-90));
});
test('CSV export honestly labels the digest as unkeyed tamper detection', () => {
  const p = S.exportPayload(S.cleanOpts({}), S.compare({}, ['sm2']));
  assert.ok(/unkeyed/i.test(S.exportCSV(p)) && /not a signature/i.test(S.exportCSV(p)));
});
test('a clean CSV export verifies', () => {
  const p = S.exportPayload(S.cleanOpts({}), S.compare({}, ['leitner', 'sm2']));
  const v = S.verifyExport(S.exportCSV(p));
  assert.strictEqual(v.ok, true); assert.strictEqual(v.format, 'csv');
});
test('a CSV export with a tampered label fails verification', () => {
  const p = S.exportPayload(S.cleanOpts({}), S.compare({}, ['sm2']));
  const csv = S.exportCSV(p);
  assert.ok(csv.includes('SM-2'));
  assert.strictEqual(S.verifyExport(csv.replace('SM-2', 'SM-3')).ok, false);
});
test('a CSV export with a flipped digit fails verification', () => {
  const p = S.exportPayload(S.cleanOpts({}), S.compare({}, ['fsrs']));
  const csv = S.exportCSV(p);
  const i = csv.indexOf('FSRS-Lite');
  assert.ok(i > 0);
  const bad = csv.slice(0, i) + 'X' + csv.slice(i + 1);
  assert.strictEqual(S.verifyExport(bad).ok, false);
});
test('CSV rows use CRLF line endings', () => {
  const p = S.exportPayload(S.cleanOpts({}), S.compare({}, ['sm2']));
  assert.ok(S.exportCSV(p).includes('\r\n'));
});
test('CSV header row names every exported metric column', () => {
  const p = S.exportPayload(S.cleanOpts({}), S.compare({}, ['sm2', 'fsrs']));
  const head = S.exportCSV(p).split('\r\n')[2];
  for (const col of ['algorithm', 'retention_day30_pct', 'retention_day90_pct', 'review_minutes', 'reviews', 'mastered_cards', 'mastered_per_hour', 'backlog_peak']) {
    assert.ok(head.includes(col), col);
  }
});
test('CSV has one metric row per algorithm plus three header lines', () => {
  const p = S.exportPayload(S.cleanOpts({}), S.compare({}));
  const lines = S.exportCSV(p).split('\r\n');
  assert.strictEqual(lines.length, 3 + 4, '3 headers + 4 algos');
  assert.ok(/\nsha256: [0-9a-f]{64}$/.test(lines[6]), 'digest line rides on the last row');
});

/* ---------- Markdown export + verify ---------- */

test('exportMarkdown opens with the export title and a pipe table', () => {
  const p = S.exportPayload(S.cleanOpts({}), S.compare({}, ['sm2']));
  const md = S.exportMarkdown(p);
  assert.ok(md.startsWith('# TutorLoop'));
  assert.ok(md.includes('| ---'));
});
test('Markdown export honestly labels the digest as unkeyed tamper detection', () => {
  const p = S.exportPayload(S.cleanOpts({}), S.compare({}, ['sm2']));
  assert.ok(/unkeyed/i.test(S.exportMarkdown(p)) && /not a signature/i.test(S.exportMarkdown(p)));
});
test('a clean Markdown export verifies and sniffs as markdown', () => {
  const p = S.exportPayload(S.cleanOpts({}), S.compare({}, ['leitner']));
  const v = S.verifyExport(S.exportMarkdown(p));
  assert.strictEqual(v.ok, true); assert.strictEqual(v.format, 'markdown');
});
test('a Markdown export with a tampered row fails verification', () => {
  const p = S.exportPayload(S.cleanOpts({}), S.compare({}, ['leitner']));
  const md = S.exportMarkdown(p);
  assert.strictEqual(S.verifyExport(md.replace('Leitner', 'LeitnerX')).ok, false);
});
test('Markdown table has one data row per algorithm', () => {
  const p = S.exportPayload(S.cleanOpts({}), S.compare({}));
  const md = S.exportMarkdown(p);
  assert.strictEqual(md.split('\n').filter(l => l.startsWith('| ') && !l.startsWith('| ---')).length, 4 + 1); // header + 4 algos
});

/* ---------- verifyExport edge cases ---------- */

test('verifyExport rejects empty and whitespace-only input', () => {
  for (const v of [S.verifyExport(''), S.verifyExport('   \n  ')]) {
    assert.strictEqual(v.ok, false); assert.ok(/empty/i.test(v.error));
  }
});
test('verifyExport rejects non-string input', () => {
  for (const x of [null, undefined, 42, {}, []]) {
    assert.strictEqual(S.verifyExport(x).ok, false);
  }
});
test('verifyExport rejects text with no digest line', () => {
  const v = S.verifyExport('just some text\nmore text');
  assert.strictEqual(v.ok, false); assert.ok(/sha256/i.test(v.error));
});
test('verifyExport accepts an uppercase hex digest', () => {
  const p = S.exportPayload(S.cleanOpts({}), S.compare({}, ['sm2']));
  const csv = S.exportCSV(p);
  const up = csv.replace(/sha256: ([0-9a-f]{64})/, (m, h) => 'sha256: ' + h.toUpperCase());
  assert.ok(S.verifyExport(up).ok);
});
test('verifyExport tolerates trailing whitespace after the digest line', () => {
  const p = S.exportPayload(S.cleanOpts({}), S.compare({}, ['sm2']));
  assert.ok(S.verifyExport(S.exportCSV(p) + '\n  \n').ok);
});
test('verifyExport reports format "unknown"/"text" for non-export input', () => {
  assert.ok(['unknown', 'text'].includes(S.verifyExport('garbage').format));
  assert.strictEqual(S.verifyExport('').format, 'unknown');
});
test('a digest line with wrong length is not accepted', () => {
  const p = S.exportPayload(S.cleanOpts({}), S.compare({}, ['sm2']));
  const csv = S.exportCSV(p);
  const short = csv.replace(/sha256: [0-9a-f]{64}/, 'sha256: abc123');
  assert.strictEqual(S.verifyExport(short).ok, false);
});
test('each format round-trips through verifyExport unchanged', () => {
  const p = S.exportPayload(S.cleanOpts({}), S.compare({}));
  assert.strictEqual(S.verifyExport(S.exportJSON(p)).format, 'json');
  assert.strictEqual(S.verifyExport(S.exportCSV(p)).format, 'csv');
  assert.strictEqual(S.verifyExport(S.exportMarkdown(p)).format, 'markdown');
});

/* ---------- csvEscape (formula-injection guard) ---------- */

test('csvEscape leaves plain text and numbers untouched', () => {
  assert.strictEqual(S.csvEscape('plain text'), 'plain text');
  assert.strictEqual(S.csvEscape(42), '42');
  assert.strictEqual(S.csvEscape(0), '0');
  assert.strictEqual(S.csvEscape(-5), '-5');   // a real number is not a formula
});
test('csvEscape prefixes formula triggers =, +, -, @', () => {
  for (const f of ['=1+1', '+2', '-3', '@SUM(A1)']) {
    assert.ok(S.csvEscape(f).startsWith("'"), f + ' -> ' + S.csvEscape(f));
  }
});
test('csvEscape prefixes formula triggers hidden behind whitespace', () => {
  for (const f of ['  =cmd', '\t=1+1', '   -9']) {
    assert.ok(S.csvEscape(f).startsWith("'"), JSON.stringify(f));
  }
  // A leading CR is both a trigger and a quoting character: prefixed AND quoted.
  assert.strictEqual(S.csvEscape('\r=1+1'), '"\'\r=1+1"');
});
test('csvEscape quotes cells containing commas, quotes, CR or LF', () => {
  assert.strictEqual(S.csvEscape('a,b'), '"a,b"');
  assert.strictEqual(S.csvEscape('say "hi"'), '"say ""hi"""');
  assert.strictEqual(S.csvEscape('x\ny'), '"x\ny"');
  assert.strictEqual(S.csvEscape('x\ry'), '"x\ry"');
});
test('csvEscape doubles embedded quotes', () => {
  assert.strictEqual(S.csvEscape('"'), '""""');
  assert.strictEqual(S.csvEscape('a"b"c'), '"a""b""c"');
});
test('csvEscape treats null/undefined as empty', () => {
  assert.strictEqual(S.csvEscape(null), '');
  assert.strictEqual(S.csvEscape(undefined), '');
});
test('a formula cell is quoted AND prefixed when it also contains a comma', () => {
  const v = S.csvEscape('=A1,B1');
  assert.ok(v.startsWith('"\'') || v.startsWith('\'"'), v);
  assert.ok(v.includes("'"));
});

/* ---------- base64url codec ---------- */

test('b64encode uses only URL-safe characters (no +, / or =)', () => {
  for (const s of ['hello', 'a'.repeat(100), '✓✓✓', '\x00\x01\xff']) {
    assert.ok(/^[A-Za-z0-9\-_]*$/.test(S.b64encode(s)), s.slice(0, 20));
  }
});
test('b64decode(b64encode(s)) round-trips ASCII', () => {
  for (const s of ['', 'a', 'ab', 'abc', 'abcd', 'hello world', '{"v":1,"seed":42}']) {
    assert.strictEqual(S.b64decode(S.b64encode(s)), s, JSON.stringify(s));
  }
});
test('b64decode(b64encode(s)) round-trips UTF-8', () => {
  for (const s of ['café', '日本語', '🧠', 'Ñoño']) {
    assert.strictEqual(S.b64decode(S.b64encode(s)), s, s);
  }
});
test('b64decode rejects characters outside base64', () => {
  assert.strictEqual(S.b64decode('!!!'), null);
  assert.strictEqual(S.b64decode('a b c'), null);
  assert.strictEqual(S.b64decode('a\tb'), null);
});
test('b64decode accepts standard base64 padding too', () => {
  assert.strictEqual(S.b64decode('aGVsbG8='), 'hello');
});
test('b64decode never throws on hostile input', () => {
  for (const s of ['', 'x', 'xy', '====', '-', '_', 'A'.repeat(500), null, undefined, 42]) {
    S.b64decode(s);   // must not throw
  }
});

/* ---------- #tl= preset codec ---------- */

test('encodePreset output is URL-safe after #tl=', () => {
  for (const cfg of [{ seed: 1 }, { seed: 999999, deckSize: 500 }, { algos: ['cram'], difficulty: 'hard', focus: 'leitner' }]) {
    assert.ok(/^[A-Za-z0-9\-_]+$/.test(S.encodePreset(cfg)));
  }
});
test('preset codec round-trips every field', () => {
  const cfg = { algos: ['sm2', 'fsrs'], horizonDays: 60, deckSize: 25, dailyCap: 15, difficulty: 'hard', seed: 9, focus: 'sm2' };
  const back = S.decodePreset(S.encodePreset(cfg));
  assert.deepStrictEqual(back.algos, ['sm2', 'fsrs']);
  assert.strictEqual(back.horizonDays, 60);
  assert.strictEqual(back.deckSize, 25);
  assert.strictEqual(back.dailyCap, 15);
  assert.strictEqual(back.difficulty, 'hard');
  assert.strictEqual(back.seed, 9);
  assert.strictEqual(back.focus, 'sm2');
});
test('decodePreset filters out unknown algorithm names', () => {
  const back = S.decodePreset(S.encodePreset({ algos: ['fsrs', 'quantum', 'cram'] }));
  assert.deepStrictEqual(back.algos, ['fsrs', 'cram']);
});
test('decodePreset with an empty algo list falls back to all four', () => {
  const back = S.decodePreset(S.encodePreset({ algos: [] }));
  assert.deepStrictEqual(back.algos, ['cram', 'leitner', 'sm2', 'fsrs']);
});
test('decodePreset clamps out-of-range numbers instead of trusting them', () => {
  const back = S.decodePreset(S.encodePreset({ horizonDays: 99999, deckSize: -4, dailyCap: 1e9 }));
  assert.strictEqual(back.horizonDays, 365);
  assert.strictEqual(back.deckSize, 1);
  assert.strictEqual(back.dailyCap, 500);
});
test('decodePreset falls back on bogus difficulty and focus', () => {
  const back = S.decodePreset(S.encodePreset({ difficulty: 'nightmare', focus: 'quantum' }));
  assert.strictEqual(back.difficulty, 'medium');
  assert.strictEqual(back.focus, 'fsrs');
});
test('decodePreset rejects garbage strings', () => {
  for (const s of ['!!!not-base64!!!', '', 'a b', '%%%%', '####', 'null', '12', '"x"', 'true']) {
    assert.strictEqual(S.decodePreset(s), null, JSON.stringify(s));
  }
});
test('decodePreset rejects non-string input', () => {
  for (const x of [null, undefined, 42, {}, []]) assert.strictEqual(S.decodePreset(x), null);
});
test('decodePreset tolerates a JSON array payload by returning defaults', () => {
  const arr = S.b64encode('[1,2,3]');
  const back = S.decodePreset(arr);
  assert.ok(back !== null);
  assert.deepStrictEqual(back.algos, ['cram', 'leitner', 'sm2', 'fsrs']);
  assert.strictEqual(back.horizonDays, 90);
});
test('encodePreset then decodePreset then simulate stays deterministic', () => {
  const cfg = S.decodePreset(S.encodePreset({ horizonDays: 30, seed: 77 }));
  const a = S.simulate('fsrs', cfg);
  const b = S.simulate('fsrs', cfg);
  assert.strictEqual(S.canonicalJSON(a), S.canonicalJSON(b));
});
test('a hand-edited base64 body that still parses gets clamped, not trusted', () => {
  const back = S.decodePreset(S.b64encode('{"v":1,"horizon":40000,"diff":"evil","algos":["fsrs",{"x":1},null]}'));
  assert.strictEqual(back.horizonDays, 365);
  assert.strictEqual(back.difficulty, 'medium');
  assert.deepStrictEqual(back.algos, ['fsrs']);
});
test('decodePreset survives a truncated/corrupt base64 body', () => {
  const good = S.encodePreset({ horizonDays: 45 });
  for (const cut of [1, 3, good.length - 1]) {
    const v = S.decodePreset(good.slice(0, cut));   // null or a clamped default, never a throw
    if (v !== null) assert.ok(v.horizonDays >= 1 && v.horizonDays <= 365);
  }
});

/* ---------- selfTests (in-page runner contract) ---------- */

test('selfTests returns a non-empty list of {name, ok} results', () => {
  const T = S.selfTests();
  assert.ok(T.length >= 20);
  for (const t of T) {
    assert.ok(typeof t.name === 'string' && t.name.length > 3);
    assert.ok(typeof t.ok === 'boolean');
  }
});
test('every in-page self-test passes in this build', () => {
  const T = S.selfTests();
  const fails = T.filter(t => !t.ok);
  assert.deepStrictEqual(fails.map(f => f.name), [], 'in-page failures');
});
test('selfTests is deterministic across runs', () => {
  const a = S.selfTests().map(t => t.name + ':' + t.ok).join('|');
  const b = S.selfTests().map(t => t.name + ':' + t.ok).join('|');
  assert.strictEqual(a, b);
});

/* ---------- wiring guards (source-level) ---------- */

test('index.html loads js/srs.js and js/lab.js before js/app.js and links #lab', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  const iSrs = html.indexOf('js/srs.js'), iLab = html.indexOf('js/lab.js'), iApp = html.indexOf('js/app.js');
  assert.ok(iSrs > 0 && iLab > iSrs && iApp > iLab, 'script order');
  assert.ok(html.includes('href="#lab"'), 'nav link');
});
test('app.js routes #tl= presets to the lab view', () => {
  const app = fs.readFileSync(path.join(__dirname, '..', 'js', 'app.js'), 'utf8');
  assert.ok(app.includes("=== 'tl='") || app.includes("tl="), 'tl= handling');
  assert.ok(app.includes('TutorLab.mount'), 'mount call');
});
test('sw.js precaches the new lab modules', () => {
  const sw = fs.readFileSync(path.join(__dirname, '..', 'sw.js'), 'utf8');
  assert.ok(sw.includes('js/srs.js') && sw.includes('js/lab.js'), 'precache list');
});
test('srs.js exposes no DOM access (pure logic), so Node tests cover it', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'js', 'srs.js'), 'utf8');
  for (const bad of ['document.', 'window.', 'localStorage', 'fetch(', 'XMLHttpRequest']) {
    assert.ok(!src.includes(bad), 'found ' + bad);
  }
});
test('lab.js escapes every dynamic label and self-test line it interpolates', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'js', 'lab.js'), 'utf8');
  for (const want of ['esc(S.ALGORITHMS[a].label)', 'esc(S.DIFFICULTY[d].label)', 'esc(r.label)', 'esc(best.label)', 'esc(traj.label)', 'esc(curve.label)', 'esc(t.name)', 'esc(t.detail)']) {
    assert.ok(src.includes(want), 'missing escape ' + want);
  }
});

/* ---------- full-pipeline integration ---------- */

test('the full compare -> export -> verify -> tamper pipeline works end to end', () => {
  const cfg = S.cleanOpts({ horizonDays: 90, seed: 314 });
  const rs = S.compare(cfg, ['cram', 'sm2', 'fsrs']);
  const payload = S.exportPayload(cfg, rs);
  for (const make of [S.exportJSON, S.exportCSV, S.exportMarkdown]) {
    const text = make(payload);
    assert.ok(S.verifyExport(text).ok, 'clean export failed');
    // A single-character edit anywhere inside the body must be caught.
    const i = Math.floor(text.length / 2);
    const flip = text.slice(0, i) + (text[i] === '0' ? '1' : '0') + text.slice(i + 1);
    assert.strictEqual(S.verifyExport(flip).ok, false, 'tamper missed at ' + i);
  }
});
test('a decoded #tl= preset reproduces identical metrics', () => {
  const cfg = S.decodePreset(S.encodePreset({ algos: ['sm2', 'fsrs'], horizonDays: 60, deckSize: 30, dailyCap: 20, difficulty: 'easy', seed: 8 }));
  const a = S.compare(cfg, cfg.algos);
  const b = S.compare(cfg, cfg.algos);
  assert.strictEqual(S.canonicalJSON(a), S.canonicalJSON(b));
  assert.deepStrictEqual(a.map(r => r.algo), ['sm2', 'fsrs']);
});
test('exports embed the same config the run used', () => {
  const cfg = S.cleanOpts({ horizonDays: 60, deckSize: 33, dailyCap: 17, difficulty: 'hard', seed: 99 });
  const p = S.exportPayload(cfg, S.compare(cfg, ['fsrs']));
  const doc = JSON.parse(S.exportJSON(p));
  assert.strictEqual(doc.payload.config.horizonDays, 60);
  assert.strictEqual(doc.payload.config.deckSize, 33);
  assert.strictEqual(doc.payload.config.dailyCap, 17);
  assert.strictEqual(doc.payload.config.difficulty, 'hard');
  assert.strictEqual(doc.payload.config.seed, 99);
});
test('the whole four-algorithm comparison stays fast enough for an in-page run', () => {
  const t0 = Date.now();
  S.compare({ horizonDays: 90, deckSize: 100, dailyCap: 40 });
  assert.ok(Date.now() - t0 < 2000, 'too slow for the lab page');
});

/* ---------- second pass: extra coverage ---------- */

test('R matches the published formula at hand-computed points', () => {
  assert.ok(near(S.retrievability(9, 3), 0.75, 1e-12));     // 1 + 9/27 = 4/3 -> 3/4
  assert.ok(near(S.retrievability(18, 1), 1 / 3, 1e-12));   // 1 + 18/9 = 3 -> 1/3
  assert.ok(near(S.retrievability(45, 5), 0.5, 1e-12));     // t = 9S -> 1/2
});
test('simulate echoes the cleaned config it actually ran', () => {
  const r = S.simulate('fsrs', { horizonDays: 60, deckSize: 33, dailyCap: 25, seed: 5 });
  assert.strictEqual(r.horizonDays, 60); assert.strictEqual(r.deckSize, 33);
  assert.strictEqual(r.dailyCap, 25); assert.strictEqual(r.seed, 5);
});
test('simulate marks cram as the only non-spaced scheduler', () => {
  const rs = S.compare({ horizonDays: 30 });
  assert.deepStrictEqual(rs.map(r => r.spaced), [false, true, true, true]);
});
test('simulate labels match the ALGORITHMS table', () => {
  for (const a of Object.keys(S.ALGORITHMS)) {
    assert.strictEqual(S.simulate(a, { horizonDays: 10 }).label, S.ALGORITHMS[a].label);
  }
});
test('trajectory honours a custom horizon', () => {
  assert.strictEqual(S.trajectory('sm2', { horizonDays: 20 }).samples.length, 21);
  assert.strictEqual(S.trajectory('sm2', { horizonDays: 20 }).days, 20);
});
test('makeRng draws look uniform (mean near 0.5 over 10k draws)', () => {
  const rng = S.makeRng(31415);
  let sum = 0;
  for (let i = 0; i < 10000; i++) sum += rng();
  const mean = sum / 10000;
  assert.ok(mean > 0.47 && mean < 0.53, 'mean ' + mean);
});
test('leitner box never escapes 1..5 across a long random walk', () => {
  const rng = S.makeRng(2026);
  const c = { box: 1, seq: 1, ivl: 1 };
  for (let i = 0; i < 300; i++) {
    S.reviewCard('leitner', c, rng() * 45, 'medium', rng);
    assert.ok(c.box >= 1 && c.box <= 5, 'box ' + c.box);
  }
});
test('sm2 intervals stay positive integers after every review', () => {
  const rng = S.makeRng(99);
  const c = { rep: 1, ef: 2.5, ivl: 1, seq: 1 };
  for (let i = 0; i < 200; i++) {
    S.reviewCard('sm2', c, rng() * 40, 'medium', rng);
    assert.ok(Number.isInteger(c.ivl) && c.ivl >= 1, 'ivl ' + c.ivl);
  }
});
test('fsrs intervals stay positive integers after every review', () => {
  const rng = S.makeRng(77);
  const c = { seq: 2, ivl: 2 };
  for (let i = 0; i < 200; i++) {
    S.reviewCard('fsrs', c, rng() * 40, 'medium', rng);
    assert.ok(Number.isInteger(c.ivl) && c.ivl >= 1, 'ivl ' + c.ivl);
  }
});
test('canonicalJSON serialises an array of objects with sorted keys', () => {
  assert.strictEqual(S.canonicalJSON([{ b: 1, a: 0 }]), '[{"a":0,"b":1}]');
});
test('exportCSV config row carries the run parameters', () => {
  const cfg = S.cleanOpts({ horizonDays: 60, deckSize: 33, dailyCap: 17, difficulty: 'hard', seed: 99 });
  const csv = S.exportCSV(S.exportPayload(cfg, S.compare(cfg, ['fsrs'])));
  const configLine = csv.split('\r\n')[1];
  for (const piece of ['# horizonDays', '60', 'deckSize', '33', 'dailyCap', '17', 'difficulty', 'hard', 'seed', '99']) {
    assert.ok(configLine.includes(piece), piece);
  }
});
test('encodePreset is deterministic for the same config', () => {
  const cfg = { algos: ['fsrs'], horizonDays: 45, deckSize: 20, dailyCap: 10, difficulty: 'easy', seed: 3, focus: 'fsrs' };
  assert.strictEqual(S.encodePreset(cfg), S.encodePreset(cfg));
});
test('decodePreset keeps a valid focus scheduler', () => {
  for (const f of ['cram', 'leitner', 'sm2', 'fsrs']) {
    assert.strictEqual(S.decodePreset(S.encodePreset({ focus: f })).focus, f);
  }
});
test('a JSON export with the digest line deleted is rejected', () => {
  const p = S.exportPayload(S.cleanOpts({}), S.compare({}, ['sm2']));
  const doc = JSON.parse(S.exportJSON(p));
  delete doc.sha256;
  assert.strictEqual(S.verifyExport(JSON.stringify(doc)).ok, false);
});
test('an empty payload still produces a verifiable export', () => {
  const p = S.exportPayload(S.cleanOpts({}), []);
  assert.strictEqual(p.metrics.length, 0);
  assert.strictEqual(S.verifyExport(S.exportJSON(p)).ok, true);
});


test('export payload carries every simulation parameter needed to reproduce a run', () => {
  const raw = { horizonDays: 45, deckSize: 33, dailyCap: 17, newPerDay: 3, difficulty: 'hard', seed: 99, desiredRetention: 0.85, minutesPerReview: 0.75, minutesPerNew: 1.5 };
  const cfg = S.cleanOpts(raw);
  const payload = S.exportPayload(cfg, S.compare(cfg, ['fsrs']));
  for (const key of ['horizonDays', 'deckSize', 'dailyCap', 'newPerDay', 'difficulty', 'seed', 'desiredRetention', 'minutesPerReview', 'minutesPerNew']) {
    assert.strictEqual(payload.config[key], cfg[key], key);
  }
});
test('CSV and Markdown exports carry the full reproducibility config', () => {
  const cfg = S.cleanOpts({ horizonDays: 45, deckSize: 33, dailyCap: 17, newPerDay: 3, difficulty: 'hard', seed: 99, desiredRetention: 0.85, minutesPerReview: 0.75, minutesPerNew: 1.5 });
  const payload = S.exportPayload(cfg, S.compare(cfg, ['fsrs']));
  const configLine = S.exportCSV(payload).split('\r\n')[1];
  const md = S.exportMarkdown(payload);
  for (const piece of ['newPerDay', 'desiredRetention', 'minutesPerReview', 'minutesPerNew']) {
    assert.ok(configLine.includes(piece), 'CSV missing ' + piece);
    assert.ok(md.includes(piece), 'Markdown missing ' + piece);
  }
});

test('retention day labels measure elapsed days after the first study session', () => {
  const r = S.simulate('cram', { horizonDays: 30, deckSize: 1, difficulty: 'medium', seed: 4 });
  const stability = S.DIFFICULTY.medium.s0 * (1 + 0.25 * 2);   // cram: three massed passes on day 0
  assert.ok(Math.abs(r.retention30 - S.retrievability(30, stability)) < 1e-12,
    'retention30 was ' + r.retention30 + ', expected ' + S.retrievability(30, stability));
  assert.ok(Math.abs(r.dailyRetention[0] - S.retrievability(1, stability)) < 1e-12,
    'the first end-of-day sample should be after one elapsed day');
});

test('canonicalJSON deep input cannot overflow the verifier stack', () => {
  const deep = '{"a":'.repeat(5000) + '0' + '}'.repeat(5000);
  const text = '{"payload":' + deep + ',"sha256":"' + '0'.repeat(64) + '"}';
  const r = S.verifyExport(text);
  assert.strictEqual(r.format, 'json');
  assert.strictEqual(r.ok, false);
});

test('canonicalJSON cyclic input is rejected without a stack overflow', () => {
  const x = {}; x.self = x;
  assert.throws(() => S.canonicalJSON(x), /cyclic/i);
});

console.log(`\n${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
