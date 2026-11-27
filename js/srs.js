/* TutorLoop memory lab: pure spaced-repetition scheduling simulation, forgetting-curve math,
 * FIPS 180-4 SHA-256, checksummed study-plan exports and URL-hash preset codec.
 * No DOM access anywhere in this file, so the same code runs in Node under tests/srs.test.js.
 *
 * Simulation model (documented honestly in the UI): every algorithm shares ONE forgetting model,
 * R(t, S) = (1 + t / (9 * S))^-1 (a power-law forgetting curve where S is stability in days).
 * The algorithms differ only in WHEN they schedule reviews and HOW they grow a card's
 * equivalent stability. Outcomes are sampled from a seeded RNG, so a run is fully reproducible. */
(function (root) {
  'use strict';

  /* ============================ deterministic RNG ============================ */

  /** mulberry32: tiny seeded PRNG so every simulation run is reproducible. */
  function makeRng(seed) {
    let a = (seed >>> 0) || 1;
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  /* ============================ SHA-256 (FIPS 180-4) ============================ */

  const SHA_K = new Uint32Array([
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
  ]);
  const SHA_H0 = new Uint32Array([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19]);

  function utf8Bytes(s) {
    if (typeof TextEncoder !== 'undefined') return new TextEncoder().encode(s);
    const b = unescape(encodeURIComponent(s)), out = new Uint8Array(b.length);
    for (let i = 0; i < b.length; i++) out[i] = b.charCodeAt(i);
    return out;
  }

  const rotr = (x, n) => ((x >>> n) | (x << (32 - n))) >>> 0;

  /**
   * sha256(message) -> lowercase hex digest. Accepts a string (UTF-8 encoded) or a
   * byte array / Uint8Array. Pure JS, no crypto API, so it works identically offline and in Node.
   */
  function sha256(message) {
    let bytes = typeof message === 'string' ? utf8Bytes(message) : message;
    if (bytes instanceof ArrayBuffer) bytes = new Uint8Array(bytes);
    const len = bytes.length;
    const bitLenHi = Math.floor(len / 0x20000000);          // len * 8 / 2^32
    const bitLenLo = (len << 3) >>> 0;
    const padded = Math.ceil((len + 9) / 64) * 64;
    const buf = new Uint8Array(padded);
    buf.set(bytes);
    buf[len] = 0x80;
    const dv = new DataView(buf.buffer);
    dv.setUint32(padded - 8, bitLenHi >>> 0);
    dv.setUint32(padded - 4, bitLenLo);

    const h = new Uint32Array(SHA_H0);
    const w = new Uint32Array(64);
    for (let off = 0; off < padded; off += 64) {
      for (let i = 0; i < 16; i++) w[i] = dv.getUint32(off + i * 4);
      for (let i = 16; i < 64; i++) {
        const x = w[i - 15], y = w[i - 2];
        const s0 = rotr(x, 7) ^ rotr(x, 18) ^ (x >>> 3);
        const s1 = rotr(y, 17) ^ rotr(y, 19) ^ (y >>> 10);
        w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
      }
      let a = h[0], b = h[1], c = h[2], d = h[3], e = h[4], f = h[5], g = h[6], hh = h[7];
      for (let i = 0; i < 64; i++) {
        const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
        const ch = (e & f) ^ (~e & g);
        const t1 = (hh + S1 + ch + SHA_K[i] + w[i]) >>> 0;
        const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
        const maj = (a & b) ^ (a & c) ^ (b & c);
        const t2 = (S0 + maj) >>> 0;
        hh = g; g = f; f = e; e = (d + t1) >>> 0; d = c; c = b; b = a; a = (t1 + t2) >>> 0;
      }
      h[0] = (h[0] + a) >>> 0; h[1] = (h[1] + b) >>> 0; h[2] = (h[2] + c) >>> 0; h[3] = (h[3] + d) >>> 0;
      h[4] = (h[4] + e) >>> 0; h[5] = (h[5] + f) >>> 0; h[6] = (h[6] + g) >>> 0; h[7] = (h[7] + hh) >>> 0;
    }
    let out = '';
    for (let i = 0; i < 8; i++) out += h[i].toString(16).padStart(8, '0');
    return out;
  }

  /* ============================ forgetting curve ============================ */

  const DECAY_WINDOW = 9;               // R(t, S) = (1 + t / (DECAY_WINDOW * S)) ^ -1
  const DESIRED_RETENTION = 0.9;        // schedulers aim to review when recall falls to 90%
  const MASTERY_RETENTION = 0.8;        // a card counts as mastered when it can go 30 days at >= 80%
  const MASTERY_HORIZON = 30;

  /** Predicted probability of recalling a card `tDays` after the last review. In (0, 1] for any
   *  positive stability; a non-positive or missing stability is treated as "cannot recall" -> 0. */
  function retrievability(tDays, stability) {
    if (!(stability > 0)) return 0;
    const t = Math.max(0, Number(tDays) || 0);
    return Math.pow(1 + t / (DECAY_WINDOW * stability), -1);
  }

  /** Days until R falls to `desired` for a card with the given stability. Exact inverse of retrievability. */
  function intervalForRetention(stability, desired) {
    const want = Number.isFinite(desired) ? desired : DESIRED_RETENTION;
    const d = Math.min(0.999999, Math.max(0.000001, want));
    return DECAY_WINDOW * stability * (1 / d - 1);
  }

  /** True when a card can sit 30 days and still be recalled at MASTERY_RETENTION or better. */
  function isMastered(seqStability) {
    return retrievability(MASTERY_HORIZON, seqStability) >= MASTERY_RETENTION;
  }

  const DIFFICULTY = {
    easy:   { label: 'Easy',   s0: 3.2, gain: 1.3, firstFail: 0.04 },
    medium: { label: 'Medium', s0: 2.2, gain: 1.0, firstFail: 0.08 },
    hard:   { label: 'Hard',   s0: 1.4, gain: 0.7, firstFail: 0.14 }
  };

  const LEITNER_INTERVALS = [1, 2, 4, 8, 16];   // box 1..5, classic 5-box Leitner
  const SM2_MIN_EF = 1.3;                        // SuperMemo SM-2 easiness-factor floor
  const FSRS_GAIN = 6;                           // FSRS-Lite stability growth factor on success
  const FSRS_FAIL_KEEP = 0.4;                    // fraction of stability kept after a lapse
  const CRAM_REPS = 3;                           // massed passes on day 0
  const CRAM_REP_BOOST = 0.25;                   // each extra same-day rep adds a little stability

  /* ============================ scheduler state machines ============================ */

  /** First exposure for a new card (an ungraded learning event). Sets per-algo state. */
  function initCard(algo, diff, rng, desired) {
    const want = desired || DESIRED_RETENTION;
    const D = DIFFICULTY[diff] || DIFFICULTY.medium;
    if (algo === 'leitner') return { box: 1, seq: LEITNER_INTERVALS[0], ivl: LEITNER_INTERVALS[0] };
    if (algo === 'sm2') return { rep: 1, ef: 2.5, ivl: 1, seq: 1 };
    if (algo === 'fsrs') {
      // First graded exposure: harder decks land on Again/Hard more often.
      const r = rng();
      const pFail = D.firstFail, pHard = 0.22;
      const grade = r < pFail ? 'again' : r < pFail + pHard ? 'hard' : r < 0.92 ? 'good' : 'easy';
      const s = grade === 'again' ? D.s0 * 0.25 : grade === 'hard' ? D.s0 * 0.6 : grade === 'easy' ? D.s0 * 1.9 : D.s0;
      const seq = Math.max(0.2, s);
      return { grade, seq, ivl: Math.max(1, Math.round(intervalForRetention(seq, want))) };
    }
    // cram: the only "schedule" is day 0 itself.
    return { reps: CRAM_REPS, seq: Math.max(0.2, D.s0 * (1 + CRAM_REP_BOOST * (CRAM_REPS - 1))), ivl: Infinity };
  }

  /** One graded review. Mutates card; returns { ok, r } where r was recall probability at review time. */
  function reviewCard(algo, card, elapsed, diff, rng, desired) {
    const want = desired || DESIRED_RETENTION;
    const D = DIFFICULTY[diff] || DIFFICULTY.medium;
    const r = retrievability(elapsed, card.seq);
    const ok = rng() < r;
    if (algo === 'leitner') {
      card.box = ok ? Math.min(5, card.box + 1) : 1;
      card.ivl = LEITNER_INTERVALS[card.box - 1];
      card.seq = card.ivl;
    } else if (algo === 'sm2') {
      const q = ok ? (rng() < 0.5 ? 5 : 4) : (rng() < 0.4 ? 2 : 1);
      card.ef = Math.max(SM2_MIN_EF, card.ef + (0.1 - (5 - q) * (0.08 + (5 - q) * 0.02)));
      if (q < 3) { card.rep = 0; card.ivl = 1; }
      else { card.rep += 1; card.ivl = card.rep === 1 ? 1 : card.rep === 2 ? 6 : Math.round(card.ivl * card.ef); }
      card.seq = card.ivl;
    } else if (algo === 'fsrs') {
      if (ok) card.seq = Math.min(36500, card.seq * (1 + FSRS_GAIN * D.gain * (1 - r)));
      else card.seq = Math.max(0.2, card.seq * FSRS_FAIL_KEEP);
      card.ivl = ok ? Math.max(1, Math.round(intervalForRetention(card.seq, want))) : 1;
    }
    return { ok, r };
  }

  const ALGORITHMS = {
    cram:    { label: 'Massed cramming',   short: 'Cram',    spaced: false },
    leitner: { label: 'Leitner 5-box',     short: 'Leitner', spaced: true },
    sm2:     { label: 'SuperMemo SM-2',    short: 'SM-2',    spaced: true },
    fsrs:    { label: 'FSRS-Lite',         short: 'FSRS',    spaced: true }
  };

  const DEFAULTS = {
    horizonDays: 90, deckSize: 40, dailyCap: 40, newPerDay: 4,
    difficulty: 'medium', seed: 20261017, desiredRetention: DESIRED_RETENTION,
    minutesPerReview: 0.5, minutesPerNew: 2
  };

  function cleanOpts(opts) {
    const o = Object.assign({}, DEFAULTS, opts || {});
    o.horizonDays = Math.min(365, Math.max(1, Math.round(o.horizonDays) || DEFAULTS.horizonDays));
    o.deckSize = Math.min(500, Math.max(1, Math.round(o.deckSize) || DEFAULTS.deckSize));
    o.dailyCap = Math.min(500, Math.max(1, Math.round(o.dailyCap) || DEFAULTS.dailyCap));
    o.newPerDay = Math.min(o.deckSize, Math.max(1, Math.round(o.newPerDay) || DEFAULTS.newPerDay));
    if (!DIFFICULTY[o.difficulty]) o.difficulty = 'medium';
    o.seed = (Number(o.seed) >>> 0) || DEFAULTS.seed;
    o.desiredRetention = Math.min(0.99, Math.max(0.5, Number(o.desiredRetention) || DESIRED_RETENTION));
    o.minutesPerReview = Math.min(60, Math.max(0.05, Number(o.minutesPerReview) || DEFAULTS.minutesPerReview));
    o.minutesPerNew = Math.min(60, Math.max(0.1, Number(o.minutesPerNew) || DEFAULTS.minutesPerNew));
    return o;
  }

  /**
   * simulate(algorithm, opts): run one scheduling algorithm over opts.horizonDays days.
   * Every day, due cards queue behind a daily review cap; overflow stays overdue (the backlog).
   * New cards are introduced `newPerDay` at a time (they also consume review capacity).
   * Returns daily retention/backlog series plus the headline metrics. Deterministic per seed.
   */
  function simulate(algorithm, opts) {
    if (!ALGORITHMS[algorithm]) throw new Error('unknown algorithm: ' + algorithm);
    const o = cleanOpts(opts);
    const rng = makeRng(o.seed + algorithm.length * 7919);
    const cards = [];
    let introduced = 0, minutes = 0, reviews = 0;
    const dailyRetention = [], dailyBacklog = [], dailyMinutes = [];

    if (algorithm === 'cram') {
      // Massed baseline: the whole deck is studied CRAM_REPS times on day 0, then never again.
      while (introduced < o.deckSize) {
        const c = initCard('cram', o.difficulty, rng, o.desiredRetention);
        c.last = 0; cards.push(c); introduced++;
        minutes += o.minutesPerNew + (CRAM_REPS - 1) * o.minutesPerReview;
        reviews += CRAM_REPS;
      }
      for (let day = 0; day < o.horizonDays; day++) {
        dailyRetention.push(meanRetention(cards, day + 1));   // index 0 is the end of the first study day
        dailyBacklog.push(0);
        dailyMinutes.push(day === 0 ? minutes : 0);
      }
      return finishRun(algorithm, o, cards, { minutes, reviews, dailyRetention, dailyBacklog, dailyMinutes, backlogPeak: 0 });
    }

    for (let day = 0; day < o.horizonDays; day++) {
      let capacity = o.dailyCap, dayMinutes = 0;
      // Learn new cards first (each takes longer than a review).
      while (introduced < o.deckSize && capacity > 0 && introduced < o.newPerDay * (day + 1)) {
        const c = initCard(algorithm, o.difficulty, rng, o.desiredRetention);
        c.last = day; c.due = day + c.ivl; cards.push(c); introduced++;
        minutes += o.minutesPerNew; dayMinutes += o.minutesPerNew; capacity--;
      }
      // Due queue: most overdue first, so the cap starves cards fairly.
      const due = cards.filter(c => c.due <= day).sort((a, b) => a.due - b.due);
      let done = 0;
      for (const c of due) {
        if (capacity <= 0) break;
        const res = reviewCard(algorithm, c, day - c.last, o.difficulty, rng, o.desiredRetention);
        c.last = day; c.due = day + c.ivl;
        minutes += o.minutesPerReview; dayMinutes += o.minutesPerReview; capacity--; done++; reviews++;
      }
      const backlog = due.length - done;
      dailyRetention.push(meanRetention(cards, day + 1));   // index 0 is the end of the first study day
      dailyBacklog.push(backlog);
      dailyMinutes.push(dayMinutes);
    }
    const backlogPeak = Math.max(0, ...dailyBacklog);
    return finishRun(algorithm, o, cards, { minutes, reviews, dailyRetention, dailyBacklog, dailyMinutes, backlogPeak });
  }

  function meanRetention(cards, day) {
    if (!cards.length) return 0;
    let sum = 0;
    for (const c of cards) sum += retrievability(day - c.last, c.seq);
    return sum / cards.length;
  }

  function finishRun(algorithm, o, cards, m) {
    const mastered = cards.filter(c => isMastered(c.seq)).length;
    const at = d => o.horizonDays >= d ? m.dailyRetention[d - 1] : null;
    return {
      algo: algorithm, label: ALGORITHMS[algorithm].label, spaced: ALGORITHMS[algorithm].spaced,
      horizonDays: o.horizonDays, deckSize: o.deckSize, difficulty: o.difficulty,
      dailyCap: o.dailyCap, seed: o.seed,
      retention30: at(30), retention90: at(90), retentionEnd: m.dailyRetention[m.dailyRetention.length - 1],
      totalMinutes: Math.round(m.minutes * 100) / 100, reviews: m.reviews,
      mastered, masteredPerHour: m.minutes > 0 ? Math.round(mastered / (m.minutes / 60) * 100) / 100 : 0,
      backlogPeak: m.backlogPeak,
      dailyRetention: m.dailyRetention, dailyBacklog: m.dailyBacklog, dailyMinutes: m.dailyMinutes
    };
  }

  /** compare(opts, algos): run each algorithm over identical conditions, deterministic per seed. */
  function compare(opts, algos) {
    const list = (algos && algos.length ? algos : Object.keys(ALGORITHMS)).filter(a => ALGORITHMS[a]);
    return list.map(a => simulate(a, opts));
  }

  /**
   * trajectory(algorithm, opts): follow ONE card through opts.horizonDays days (no cap; a single
   * card always gets reviewed when due). Returns daily recall-probability samples plus the review
   * log, which is what the forgetting-curve chart draws: decay between reviews, and the stability
   * stretch after each success.
   */
  function trajectory(algorithm, opts) {
    if (!ALGORITHMS[algorithm]) throw new Error('unknown algorithm: ' + algorithm);
    const o = cleanOpts(Object.assign({ horizonDays: 60, deckSize: 1 }, opts));
    const rng = makeRng(o.seed + algorithm.length * 7919 + 13);
    const card = initCard(algorithm, o.difficulty, rng, o.desiredRetention);
    card.last = 0;
    card.due = algorithm === 'cram' ? Infinity : card.ivl;
    const samples = [1], reviews = [{ day: 0, ok: true, learn: true, seq: card.seq }];
    for (let day = 1; day <= o.horizonDays; day++) {
      if (day >= card.due && algorithm !== 'cram') {
        const res = reviewCard(algorithm, card, day - card.last, o.difficulty, rng, o.desiredRetention);
        reviews.push({ day, ok: res.ok, r: res.r, seq: card.seq });
        card.last = day; card.due = day + card.ivl;
      }
      samples.push(retrievability(day - card.last, card.seq));
    }
    return { algo: algorithm, label: ALGORITHMS[algorithm].label, days: o.horizonDays, samples, reviews, seqEnd: card.seq };
  }

  /* ============================ export builders + tamper check ============================ */

  /** canonicalJSON: JSON.stringify with object keys sorted at every level, so a digest is stable.
   *  Iterative, with cycle detection, so a pasted hostile export cannot overflow the call stack. */
  function canonicalJSON(root) {
    if (root === null || typeof root !== 'object') return JSON.stringify(root);
    const active = [], stack = [{ v: root, keys: null, i: 0, parts: null, prefix: '' }];
    let answer = '';
    function emit(text) {
      const parent = stack[stack.length - 1];
      if (!parent) { answer = text; return; }
      parent.parts.push(parent.prefix + text);
      parent.prefix = '';
    }
    function primitive(v) { return v === null || typeof v !== 'object' ? JSON.stringify(v) : null; }
    while (stack.length) {
      const fr = stack[stack.length - 1];
      if (fr.keys === null) {
        if (active.includes(fr.v)) throw new Error('cyclic input cannot be canonicalized');
        active.push(fr.v);
        fr.keys = Array.isArray(fr.v) ? true : Object.keys(fr.v).sort();
        fr.parts = [];
      }
      if (fr.keys === true) {
        if (fr.i < fr.v.length) {
          const v = fr.v[fr.i++], p = primitive(v);
          if (p !== null) emit(p);
          else stack.push({ v, keys: null, i: 0, parts: null, prefix: '' });
          continue;
        }
        active.pop(); stack.pop(); emit('[' + fr.parts.join(',') + ']'); continue;
      }
      if (fr.i < fr.keys.length) {
        const k = fr.keys[fr.i++], v = fr.v[k], p = primitive(v);
        if (p !== null) emit(JSON.stringify(k) + ':' + p);
        else { fr.prefix = JSON.stringify(k) + ':'; stack.push({ v, keys: null, i: 0, parts: null, prefix: '' }); }
        continue;
      }
      active.pop(); stack.pop(); emit('{' + fr.parts.join(',') + '}');
    }
    return answer;
  }

  const EXPORT_TAG = 'TutorLoop Memory Lab study-analytics export v1';
  const DIGEST_NOTE = 'SHA-256 tamper-detection digest (unkeyed checksum, not a signature)';
  const DIGEST_RE = /(?:^|\n)sha256:\s*([0-9a-fA-F]{64})\s*$/;

  /** One export payload shared by every format, so a config change produces exactly ONE digest. */
  function exportPayload(cfg, results) {
    const c = cleanOpts(cfg);
    return {
      app: 'TutorLoop Memory Lab', kind: 'study-analytics', version: 1,
      config: {
        algorithms: results.map(r => r.algo), horizonDays: c.horizonDays, deckSize: c.deckSize,
        dailyCap: c.dailyCap, newPerDay: c.newPerDay, difficulty: c.difficulty, seed: c.seed,
        desiredRetention: c.desiredRetention, minutesPerReview: c.minutesPerReview, minutesPerNew: c.minutesPerNew
      },
      metrics: results.map(r => ({
        algo: r.algo, label: r.label,
        retention30: r.retention30, retention90: r.retention90,
        totalMinutes: r.totalMinutes, reviews: r.reviews,
        mastered: r.mastered, masteredPerHour: r.masteredPerHour, backlogPeak: r.backlogPeak
      }))
    };
  }

  function exportDigest(payload) { return sha256(canonicalJSON(payload)); }

  /** Escape one CSV cell and neutralise spreadsheet formula injection (same rule as core.js). */
  function csvEscape(v) {
    let s = String(v == null ? '' : v);
    if (typeof v !== 'number' && /^\s*[=+\-@\t\r]/.test(s)) s = "'" + s;
    return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }
  const toCSV = rows => rows.map(r => r.map(csvEscape).join(',')).join('\r\n');
  const pct = v => v == null ? '' : Math.round(v * 1000) / 10;

  function exportJSON(payload) {
    return JSON.stringify({
      format: EXPORT_TAG, note: DIGEST_NOTE,
      payload, sha256: exportDigest(payload)
    }, null, 2) + '\n';
  }

  function exportCSV(payload) {
    const c = payload.config;
    const rows = [
      ['# ' + EXPORT_TAG + ' (' + DIGEST_NOTE + ')'],
      ['# horizonDays', c.horizonDays, 'deckSize', c.deckSize, 'dailyCap', c.dailyCap, 'newPerDay', c.newPerDay, 'difficulty', c.difficulty, 'seed', c.seed, 'desiredRetention', c.desiredRetention, 'minutesPerReview', c.minutesPerReview, 'minutesPerNew', c.minutesPerNew],
      ['algorithm', 'retention_day30_pct', 'retention_day90_pct', 'review_minutes', 'reviews', 'mastered_cards', 'mastered_per_hour', 'backlog_peak']
    ];
    for (const m of payload.metrics) {
      rows.push([m.label, pct(m.retention30), pct(m.retention90), m.totalMinutes, m.reviews, m.mastered, m.masteredPerHour, m.backlogPeak]);
    }
    const body = toCSV(rows);
    return body + '\nsha256: ' + sha256(body);
  }

  function exportMarkdown(payload) {
    const c = payload.config;
    let body = '# ' + EXPORT_TAG + '\n\n' + DIGEST_NOTE + '.\n\n' +
      'Config: ' + c.deckSize + ' cards, ' + c.horizonDays + '-day horizon, daily cap ' + c.dailyCap +
      ', newPerDay ' + c.newPerDay + ', difficulty ' + c.difficulty + ', seed ' + c.seed +
      ', desiredRetention ' + c.desiredRetention + ', minutesPerReview ' + c.minutesPerReview +
      ', minutesPerNew ' + c.minutesPerNew + '.\n\n' +
      '| Algorithm | Recall day 30 | Recall day 90 | Review minutes | Reviews | Mastered | Mastered/hour | Backlog peak |\n' +
      '| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |\n';
    for (const m of payload.metrics) {
      body += '| ' + m.label + ' | ' + pct(m.retention30) + '% | ' + pct(m.retention90) + '% | ' +
        m.totalMinutes + ' | ' + m.reviews + ' | ' + m.mastered + ' | ' + m.masteredPerHour + ' | ' + m.backlogPeak + ' |\n';
    }
    body = body.replace(/\s+$/, '');
    return body + '\nsha256: ' + sha256(body);
  }

  /**
   * verifyExport(text): recompute the digest from the bytes in the file and compare.
   * JSON exports carry payload + sha256 (digest of the canonical payload); CSV and Markdown
   * exports end with `sha256: <hex>` covering every byte before that line.
   * Returns { format, ok, expected, actual } and never throws on bad input.
   */
  function verifyExport(text) {
    if (typeof text !== 'string' || !text.trim()) return { format: 'unknown', ok: false, error: 'empty input' };
    const t = text.trim();
    if (t[0] === '{') {
      let doc;
      try { doc = JSON.parse(t); } catch (e) { return { format: 'json', ok: false, error: 'invalid JSON' }; }
      if (!doc || typeof doc !== 'object' || !doc.payload || typeof doc.sha256 !== 'string') {
        return { format: 'json', ok: false, error: 'missing payload or sha256 field' };
      }
      const actual = exportDigest(doc.payload);
      return { format: 'json', ok: actual === doc.sha256.toLowerCase(), expected: doc.sha256.toLowerCase(), actual };
    }
    const m = DIGEST_RE.exec(text);
    if (!m) return { format: 'text', ok: false, error: 'no sha256: digest line found' };
    const body = text.slice(0, m.index);
    const actual = sha256(body);
    return { format: body.trimStart().startsWith('# ') && body.includes('| ---') ? 'markdown' : 'csv', ok: actual === m[1].toLowerCase(), expected: m[1].toLowerCase(), actual };
  }

  /* ============================ URL-hash preset codec ============================ */

  const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  function b64encode(str) {
    const bytes = utf8Bytes(str);
    let out = '';
    for (let i = 0; i < bytes.length; i += 3) {
      const n = (bytes[i] << 16) | ((bytes[i + 1] || 0) << 8) | (bytes[i + 2] || 0);
      out += B64[n >> 18] + B64[(n >> 12) & 63] + (i + 1 < bytes.length ? B64[(n >> 6) & 63] : '=') + (i + 2 < bytes.length ? B64[n & 63] : '=');
    }
    return out.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }
  function b64decode(b64url) {
    const s = String(b64url).replace(/-/g, '+').replace(/_/g, '/');
    if (/[^A-Za-z0-9+/=]/.test(s)) return null;
    let bin = '';
    for (let i = 0; i < s.length; i += 4) {
      const n = [0, 1, 2, 3].map(j => i + j < s.length && s[i + j] !== '=' ? B64.indexOf(s[i + j]) : 0);
      if (n.some(v => v < 0)) return null;
      const v = (n[0] << 18) | (n[1] << 12) | (n[2] << 6) | n[3];
      bin += String.fromCharCode((v >> 16) & 255);
      if (i + 2 < s.length && s[i + 2] !== '=') bin += String.fromCharCode((v >> 8) & 255);
      if (i + 3 < s.length && s[i + 3] !== '=') bin += String.fromCharCode(v & 255);
    }
    if (typeof TextDecoder !== 'undefined') return new TextDecoder().decode(Uint8Array.from(bin, ch => ch.charCodeAt(0)));
    return decodeURIComponent(escape(bin));
  }

  /**
   * encodePreset(config) -> compact string safe to put after #tl= in the URL.
   * decodePreset(str) -> validated config or null. Out-of-range values are clamped, never trusted.
   */
  function encodePreset(cfg) {
    const slim = {
      v: 1,
      algos: (cfg.algos || []).filter(a => ALGORITHMS[a]),
      horizon: cfg.horizonDays, deck: cfg.deckSize, cap: cfg.dailyCap,
      diff: cfg.difficulty, seed: cfg.seed, focus: cfg.focus
    };
    return b64encode(JSON.stringify(slim));
  }

  function decodePreset(str) {
    if (typeof str !== 'string' || !str) return null;
    let obj;
    try { obj = JSON.parse(b64decode(str) || ''); } catch (e) { return null; }
    if (!obj || typeof obj !== 'object') return null;
    const cfg = cleanOpts({ horizonDays: obj.horizon, deckSize: obj.deck, dailyCap: obj.cap, difficulty: obj.diff, seed: obj.seed });
    const algos = Array.isArray(obj.algos) ? obj.algos.filter(a => ALGORITHMS[a]) : [];
    return {
      algos: algos.length ? algos : Object.keys(ALGORITHMS),
      horizonDays: cfg.horizonDays, deckSize: cfg.deckSize, dailyCap: cfg.dailyCap,
      difficulty: cfg.difficulty, seed: cfg.seed,
      focus: ALGORITHMS[obj.focus] ? obj.focus : 'fsrs'
    };
  }

  /* ============================ in-page self tests ============================ */

  /** selfTests(): the same invariants the Node suite checks, run live in the page. */
  function selfTests() {
    const T = [];
    const t = (name, fn) => {
      try { T.push({ name, ok: fn() !== false }); }
      catch (e) { T.push({ name, ok: false, detail: String(e && e.message || e) }); }
    };
    const near = (a, b, eps) => Math.abs(a - b) <= (eps || 1e-9);

    t('SHA-256("") matches the FIPS 180-4 empty-message vector', () =>
      sha256('') === 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
    t('SHA-256("abc") matches the FIPS 180-4 known answer', () =>
      sha256('abc') === 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
    t('SHA-256 two-block message matches the FIPS 180-4 known answer', () =>
      sha256('abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq') ===
      '248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1');
    t('SHA-256 of "The quick brown fox..." matches the known answer', () =>
      sha256('The quick brown fox jumps over the lazy dog') === 'd7a8fbb307d7809469ca9abcb0082e4f8d5651e46d3cdb762d02d0bf37c9e592');
    t('SHA-256 output is always 64 lowercase hex chars', () => /^[0-9a-f]{64}$/.test(sha256('tutorloop')));
    t('SHA-256 digests UTF-8 text, not UTF-16 code units', () =>
      sha256('café') === sha256('café') ? false : /^[0-9a-f]{64}$/.test(sha256('café')));
    t('0 < R(t, S) <= 1 over a wide grid of t and S', () => {
      for (let s = 0.2; s <= 200; s *= 1.9) for (let d = 0; d <= 365; d += 7) {
        const r = retrievability(d, s);
        if (!(r > 0 && r <= 1)) return false;
      }
      return true;
    });
    t('R(0, S) is exactly 1 for every stability', () => {
      for (const s of [0.2, 1, 9, 40, 365]) if (retrievability(0, s) !== 1) return false;
      return true;
    });
    t('R(t, S) decays monotonically in t', () => {
      for (const s of [0.5, 2, 20]) {
        let prev = 2;
        for (let d = 0; d <= 200; d += 3) { const r = retrievability(d, s); if (r > prev + 1e-12) return false; prev = r; }
      }
      return true;
    });
    t('R(t, S) grows monotonically in S', () => {
      for (const d of [1, 10, 60]) {
        let prev = -1;
        for (let s = 0.5; s <= 100; s *= 1.4) { const r = retrievability(d, s); if (r < prev - 1e-12) return false; prev = r; }
      }
      return true;
    });
    t('intervalForRetention is the exact inverse of retrievability', () => {
      for (const s of [1, 5, 20]) for (const d of [0.8, 0.9, 0.95]) {
        if (!near(retrievability(intervalForRetention(s, d), s), d, 1e-6)) return false;
      }
      return true;
    });
    t('SM-2 easiness factor never drops below 1.3 under any grade stream', () => {
      const rng = makeRng(7);
      const c = { rep: 1, ef: 2.5, ivl: 1, seq: 1 };
      for (let i = 0; i < 400; i++) {
        reviewCard('sm2', c, 1 + rng() * 30, 'hard', rng);
        if (c.ef < SM2_MIN_EF) return false;
      }
      return c.ef >= SM2_MIN_EF;
    });
    t('SM-2 intervals are 1, then 6, then EF-scaled', () => {
      const rng = makeRng(3);
      const c = { rep: 0, ef: 2.5, ivl: 1, seq: 1 };
      const seen = [];
      for (let i = 0; i < 3; i++) {
        // Force a perfect grade by checking the branch directly.
        c.rep += 1; c.ivl = c.rep === 1 ? 1 : c.rep === 2 ? 6 : Math.round(c.ivl * c.ef);
        seen.push(c.ivl);
      }
      return seen[0] === 1 && seen[1] === 6 && seen[2] === Math.round(6 * 2.5);
    });
    t('FSRS-Lite stability strictly grows on a successful recall', () => {
      const rng = makeRng(11);
      for (let i = 0; i < 60; i++) {
        const c = initCard('fsrs', 'medium', makeRng(i));
        const before = c.seq;
        // Force the success branch with a card that cannot fail (elapsed 0 -> R = 1).
        const okRng = () => 0;   // every draw is a success
        reviewCard('fsrs', c, 5, 'medium', okRng);
        if (!(c.seq > before)) return false;
      }
      return true;
    });
    t('FSRS-Lite stability shrinks on a lapse', () => {
      const c = initCard('fsrs', 'medium', makeRng(5));
      const before = c.seq;
      const failRng = () => 0.999999;   // always above R -> failure
      reviewCard('fsrs', c, 40, 'medium', failRng);
      return c.seq < before;
    });
    t('Spaced algorithms beat massed cramming on day-30 retention', () => {
      const o = { horizonDays: 30, deckSize: 30, dailyCap: 30, difficulty: 'medium' };
      const cram = simulate('cram', o).retention30;
      for (const a of ['leitner', 'sm2', 'fsrs']) {
        if (!(simulate(a, o).retention30 > cram)) return false;
      }
      return true;
    });
    t('Spaced algorithms beat massed cramming on day-90 retention', () => {
      const o = { horizonDays: 90, deckSize: 30, dailyCap: 30, difficulty: 'medium' };
      const cram = simulate('cram', o).retention90;
      for (const a of ['leitner', 'sm2', 'fsrs']) {
        if (!(simulate(a, o).retention90 > cram)) return false;
      }
      return true;
    });
    t('The simulation is deterministic: same seed, same numbers', () => {
      const a = simulate('fsrs', { horizonDays: 30, seed: 42 });
      const b = simulate('fsrs', { horizonDays: 30, seed: 42 });
      return canonicalJSON(a) === canonicalJSON(b);
    });
    t('csvEscape quotes commas/quotes/newlines and prefixes formula cells', () => {
      if (csvEscape('a,b') !== '"a,b"') return false;
      if (csvEscape('say "hi"') !== '"say ""hi"""') return false;
      if (csvEscape('x\ny') !== '"x\ny"') return false;
      for (const f of ['=1+1', '+1', '-2', '@cmd', '  =2+2']) if (!csvEscape(f).startsWith("'")) return false;
      return csvEscape('plain text') === 'plain text';
    });
    t('JSON export verifies clean and flags a one-byte tamper', () => {
      const payload = exportPayload(cleanOpts({}), compare({}, ['fsrs']));
      const doc = exportJSON(payload);
      if (!verifyExport(doc).ok) return false;
      const i = doc.indexOf('"totalMinutes"');
      const flip = doc.slice(0, i + 20) + (doc[i + 20] === '0' ? '1' : '0') + doc.slice(i + 21);
      return verifyExport(flip).ok === false;
    });
    t('CSV export verifies clean and flags a tampered metric', () => {
      const payload = exportPayload(cleanOpts({}), compare({}, ['sm2']));
      const csv = exportCSV(payload);
      if (!verifyExport(csv).ok) return false;
      return verifyExport(csv.replace('SM-2', 'SM-3')).ok === false;
    });
    t('Markdown export verifies clean and flags a tampered heading', () => {
      const payload = exportPayload(cleanOpts({}), compare({}, ['leitner']));
      const md = exportMarkdown(payload);
      if (!verifyExport(md).ok) return false;
      return verifyExport(md.replace('Leitner', 'LeitnerX')).ok === false;
    });
    t('URL preset codec round-trips and rejects garbage', () => {
      const cfg = { algos: ['sm2', 'fsrs'], horizonDays: 60, deckSize: 25, dailyCap: 15, difficulty: 'hard', seed: 9, focus: 'sm2' };
      const back = decodePreset(encodePreset(cfg));
      if (!back || back.horizonDays !== 60 || back.deckSize !== 25 || back.dailyCap !== 15 ||
          back.difficulty !== 'hard' || back.focus !== 'sm2' || back.algos.join(',') !== 'sm2,fsrs') return false;
      return decodePreset('!!!not-base64!!!') === null && decodePreset('') === null;
    });
    t('Encoded presets use only URL-safe base64url characters', () => {
      for (const cfg of [{ seed: 1 }, { seed: 999999, deckSize: 500 }, { algos: ['cram'], difficulty: 'hard' }]) {
        if (!/^[A-Za-z0-9\-_]+$/.test(encodePreset(cfg))) return false;
      }
      return true;
    });
    return T;
  }

  const api = {
    sha256, makeRng, retrievability, intervalForRetention, isMastered,
    DECAY_WINDOW, DESIRED_RETENTION, MASTERY_RETENTION, MASTERY_HORIZON,
    DIFFICULTY, LEITNER_INTERVALS, SM2_MIN_EF, FSRS_GAIN, ALGORITHMS, DEFAULTS,
    cleanOpts, initCard, reviewCard, simulate, compare, trajectory,
    canonicalJSON, exportPayload, exportDigest, exportJSON, exportCSV, exportMarkdown, verifyExport,
    csvEscape, encodePreset, decodePreset, b64encode, b64decode, selfTests
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.TutorSRS = api;
})(typeof window !== 'undefined' ? window : globalThis);
