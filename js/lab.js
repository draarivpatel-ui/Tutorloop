/* TutorLoop memory lab view: scheduler comparator, forgetting-curve SVG, checksummed
 * export/verify UI, self-test panel and #tl= URL bookmarking. All math lives in js/srs.js;
 * this file only renders and wires events. Mounted by the router in js/app.js. */
(function () {
  'use strict';
  const S = window.TutorSRS;
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));

  const ALGO_ORDER = ['cram', 'leitner', 'sm2', 'fsrs'];
  let cfg = { algos: ALGO_ORDER.slice(), horizonDays: 90, deckSize: 40, dailyCap: 40, difficulty: 'medium', seed: S.DEFAULTS.seed, focus: 'fsrs' };
  let results = null, payload = null, digest = '', curve = null;

  const pct1 = v => v == null ? 'n/a' : (v * 100).toFixed(1) + '%';
  const num = v => v == null ? 'n/a' : Number(v).toLocaleString('en-US');

  function applyPreset(params) {
    if (!params || !params[0]) return false;
    const p = S.decodePreset(params[0]);
    if (!p) return false;
    cfg = {
      algos: p.algos && p.algos.length ? p.algos : ALGO_ORDER.slice(),
      horizonDays: p.horizonDays, deckSize: p.deckSize, dailyCap: p.dailyCap,
      difficulty: p.difficulty, seed: p.seed || S.DEFAULTS.seed, focus: p.focus || 'fsrs'
    };
    return true;
  }

  /* ---------- view skeleton (rendered by the router) ---------- */
  function view(params) {
    applyPreset(params);
    return `
      <h1 tabindex="-1">Memory lab</h1>
      <section class="card lab-controls">
        <form id="labForm" novalidate>
          <fieldset class="lab-algos"><legend>Schedulers to compare</legend>
            ${ALGO_ORDER.map(a => `<label class="check"><input type="checkbox" name="algo" value="${a}"${cfg.algos.includes(a) ? ' checked' : ''}> ${esc(S.ALGORITHMS[a].label)}${a === 'cram' ? ' <span class="muted small">(baseline)</span>' : ''}</label>`).join('')}
          </fieldset>
          <div class="row">
            <div><label for="lab-horizon">Study horizon</label>
              <select id="lab-horizon" name="horizon">
                ${(() => { const hs = [30, 60, 90]; if (!hs.includes(cfg.horizonDays)) hs.push(cfg.horizonDays); return hs.sort((a, b) => a - b); })()
                  .map(h => `<option value="${h}"${cfg.horizonDays === h ? ' selected' : ''}>${h} days</option>`).join('')}
              </select></div>
            <div><label for="lab-diff">Material difficulty</label>
              <select id="lab-diff" name="difficulty">
                ${Object.keys(S.DIFFICULTY).map(d => `<option value="${d}"${cfg.difficulty === d ? ' selected' : ''}>${esc(S.DIFFICULTY[d].label)}</option>`).join('')}
              </select></div>
            <div><label for="lab-deck">Cards in deck</label>
              <input id="lab-deck" name="deck" type="number" inputmode="numeric" min="5" max="200" step="1" value="${cfg.deckSize}"></div>
            <div><label for="lab-cap">Daily review cap</label>
              <input id="lab-cap" name="cap" type="number" inputmode="numeric" min="5" max="200" step="1" value="${cfg.dailyCap}"></div>
            <div><label for="lab-focus">Curve follows</label>
              <select id="lab-focus" name="focus">
                ${ALGO_ORDER.map(a => `<option value="${a}"${cfg.focus === a ? ' selected' : ''}>${esc(S.ALGORITHMS[a].label)}</option>`).join('')}
              </select></div>
          </div>
          <div class="actions">
            <button class="btn" type="submit">Run simulation</button>
            <button class="btn ghost" type="button" id="labBookmark">Copy bookmark link</button>
          </div>
        </form>
        <p class="muted small lab-note">A deterministic seeded simulation: identical settings always reproduce identical numbers.
          All four schedulers share one forgetting model, R(t, S) = (1 + t / (9&middot;S))<sup>-1</sup>, and differ only in when they
          schedule reviews and how a successful recall stretches stability&nbsp;S. Retention figures are model estimates, not measured human data.</p>
      </section>

      <section class="card"><h2>Retention comparator</h2>
        <div id="labResults" aria-live="polite"><p class="sub">Running the simulation&hellip;</p></div>
      </section>

      <section class="card"><h2>Forgetting curve</h2>
        <div id="labCurve"></div>
        <details class="lab-revlog"><summary>Review log for the plotted card</summary><div id="labRevLog"></div></details>
      </section>

      <section class="card"><h2>Checksummed export</h2>
        <p>The study-plan audit export carries a SHA-256 digest of its own contents, so any edited number is caught on replay.
          It is an unkeyed tamper-detection checksum, not a signature: anyone can recompute it, which is exactly what the verify box below does.</p>
        <div class="actions">
          <button class="btn small" type="button" id="labDlJson">Download JSON</button>
          <button class="btn small" type="button" id="labDlCsv">Download CSV</button>
          <button class="btn small" type="button" id="labDlMd">Download Markdown</button>
        </div>
        <p class="lab-digestline">SHA-256: <code id="labDigest" class="lab-digest"></code></p>
        <details class="lab-exportview"><summary>View the JSON export</summary><pre id="labExportText" tabindex="0"></pre></details>
        <h3 class="h-s">Replay / tamper check</h3>
        <p class="sub tight">Paste any TutorLoop export (JSON, CSV or Markdown) and the digest is recomputed over the bytes in the file.</p>
        <label for="labVerifyIn">Export to verify</label>
        <textarea id="labVerifyIn" rows="4" spellcheck="false" placeholder="Paste a checksummed export here"></textarea>
        <div class="actions"><button class="btn small ghost" type="button" id="labVerifyBtn">Verify digest</button>
          <button class="btn small ghost" type="button" id="labVerifyFill">Fill with current export</button></div>
        <p id="labVerifyOut" class="lab-verify" role="status"></p>
      </section>

      <section class="card"><h2>In-page self-tests</h2>
        <p class="sub tight">Runs the scheduler, forgetting-curve, SHA-256, export and codec invariants live in this browser.</p>
        <div class="actions"><button class="btn small" type="button" id="labSelfTest">Run self-tests</button></div>
        <div id="labTestOut"></div>
      </section>`;
  }

  /* ---------- forgetting-curve SVG ---------- */
  function curveSVG(traj) {
    const W = 720, H = 300, L = 46, R = 12, T = 16, B = 34;
    const iw = W - L - R, ih = H - T - B;
    const x = t => L + (t / traj.days) * iw;
    const y = r => T + (1 - Math.max(0, Math.min(1, r))) * ih;
    const pts = traj.samples.map((r, t) => (t === 0 ? 'M' : 'L') + x(t).toFixed(1) + ',' + y(r).toFixed(1)).join(' ');
    const y90 = y(0.9);
    let marks = '', fails = '';
    for (const rev of traj.reviews) {
      if (rev.learn) continue;
      const cx = x(rev.day), cy = y(1);
      if (rev.ok) marks += `<circle class="rev" cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="4"><title>Day ${rev.day}: reviewed, recall held (stability now ${rev.seq.toFixed(1)}d)</title></circle>`;
      else fails += `<circle class="revfail" cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="4"><title>Day ${rev.day}: forgot; card reset (stability now ${rev.seq.toFixed(1)}d)</title></circle>`;
    }
    const ticks = [0, 25, 50, 75, 100].map(v => {
      const yy = y(v / 100);
      return `<line class="grid" x1="${L}" y1="${yy}" x2="${W - R}" y2="${yy}"></line><text class="tick" x="${L - 6}" y="${(yy + 4).toFixed(1)}">${v}%</text>`;
    }).join('');
    const xticks = [0, 15, 30, 45, 60].filter(d => d <= traj.days).map(d =>
      `<text class="xtick" x="${x(d).toFixed(1)}" y="${H - 10}">${d}d</text>`).join('');
    return `<svg class="labcurve" viewBox="0 0 ${W} ${H}" role="img" aria-labelledby="lc-t lc-d">
      <title id="lc-t">Forgetting curve for ${esc(traj.label)}</title>
      <desc id="lc-d">Predicted recall over ${traj.days} days. The curve decays between reviews and jumps back to 100% at each review; spacing widens as stability grows. A dashed line marks the 90% desired-retention threshold.</desc>
      ${ticks}
      <line class="thresh" x1="${L}" y1="${y90}" x2="${W - R}" y2="${y90}"></line>
      <text class="threshlabel" x="${W - R - 4}" y="${(y90 - 5).toFixed(1)}">90% target</text>
      ${xticks}
      <path class="curve" d="${pts}" fill="none"></path>
      ${marks}${fails}
    </svg>`;
  }

  /* ---------- results ---------- */
  function bestTakeaway(rs) {
    const spaced = rs.filter(r => r.spaced);
    const cram = rs.find(r => r.algo === 'cram');
    if (!spaced.length) return '';
    const horizon = rs[0].horizonDays;
    const k = horizon >= 90 ? 'retention90' : horizon >= 30 ? 'retention30' : 'retentionEnd';
    const day = k === 'retentionEnd' ? horizon : (k === 'retention90' ? 90 : 30);
    const best = spaced.slice().sort((a, b) => (b[k] || 0) - (a[k] || 0))[0];
    const thrifty = spaced.slice().sort((a, b) => b.masteredPerHour - a.masteredPerHour)[0];
    let out = `Day-${day} recall leader: <b>${esc(best.label)}</b> at ${pct1(best[k])}`;
    if (cram && cram[k] != null) out += ` versus ${pct1(cram[k])} for massed cramming`;
    out += `. Most mastered per study hour: <b>${esc(thrifty.label)}</b> (${thrifty.masteredPerHour}/hr).`;
    return `<p class="lab-takeaway">${out}</p>`;
  }

  function resultsTable(rs) {
    return `<div class="lab-scroll"><table class="stack lab-table"><thead><tr>
        <th scope="col">Scheduler</th><th scope="col" class="num">Recall day 30</th><th scope="col" class="num">Recall day 90</th>
        <th scope="col" class="num">Review minutes</th><th scope="col" class="num">Reviews</th>
        <th scope="col" class="num">Mastered</th><th scope="col" class="num">Mastered/hr</th><th scope="col" class="num">Backlog peak</th>
      </tr></thead><tbody>
      ${rs.map(r => `<tr>
        <td data-label="Scheduler"><b>${esc(r.label)}</b>${r.spaced ? '' : ' <span class="pill">baseline</span>'}</td>
        <td data-label="Recall day 30" class="num">${pct1(r.retention30)}</td>
        <td data-label="Recall day 90" class="num">${pct1(r.retention90)}</td>
        <td data-label="Review minutes" class="num">${num(r.totalMinutes)}</td>
        <td data-label="Reviews" class="num">${num(r.reviews)}</td>
        <td data-label="Mastered" class="num">${num(r.mastered)}</td>
        <td data-label="Mastered/hr" class="num">${r.masteredPerHour}</td>
        <td data-label="Backlog peak" class="num">${num(r.backlogPeak)}</td>
      </tr>`).join('')}
      </tbody></table></div>`;
  }

  function run() {
    const algos = cfg.algos.filter(a => S.ALGORITHMS[a]);
    const resEl = document.getElementById('labResults');
    if (!algos.length) {
      resEl.innerHTML = '<p class="sub">Pick at least one scheduler to compare.</p>';
      results = null; payload = null; digest = ''; curve = null;
      document.getElementById('labCurve').innerHTML = '';
      document.getElementById('labRevLog').innerHTML = '';
      document.getElementById('labDigest').textContent = '';
      document.getElementById('labExportText').textContent = '';
      for (const id of ['labDlJson', 'labDlCsv', 'labDlMd']) document.getElementById(id).disabled = true;
      return;
    }
    const opts = { horizonDays: cfg.horizonDays, deckSize: cfg.deckSize, dailyCap: cfg.dailyCap, difficulty: cfg.difficulty, seed: cfg.seed };
    results = S.compare(opts, algos);
    payload = S.exportPayload(S.cleanOpts(opts), results);
    digest = S.exportDigest(payload);
    curve = S.trajectory(algos.includes(cfg.focus) ? cfg.focus : algos[algos.length - 1], { horizonDays: 60, difficulty: cfg.difficulty, seed: cfg.seed });

    resEl.innerHTML = resultsTable(results) + bestTakeaway(results);
    document.getElementById('labCurve').innerHTML = curveSVG(curve) +
      `<p class="muted small">One card under ${esc(curve.label)}: recall decays between reviews and each success stretches stability&nbsp;S
        (now ${curve.seqEnd.toFixed(1)} days), so the next dip is shallower. Deterministic seed ${cfg.seed}.</p>`;
    document.getElementById('labRevLog').innerHTML = revLog(curve);
    document.getElementById('labDigest').textContent = digest;
    document.getElementById('labExportText').textContent = S.exportJSON(payload);
    for (const id of ['labDlJson', 'labDlCsv', 'labDlMd']) document.getElementById(id).disabled = false;
  }

  function revLog(traj) {
    if (traj.reviews.length <= 1) return '<p class="sub">No scheduled reviews: every rep was massed on day 0.</p>';
    return `<table class="stack lab-table"><thead><tr><th scope="col">Day</th><th scope="col">Result</th><th scope="col" class="num">Stability after</th></tr></thead><tbody>
      ${traj.reviews.map(r => `<tr><td data-label="Day">${r.day}${r.learn ? ' (learned)' : ''}</td>
        <td data-label="Result">${r.learn ? 'first exposure' : r.ok ? 'recalled' : 'forgot, rescheduled'}</td>
        <td data-label="Stability after" class="num">${r.seq.toFixed(1)}d</td></tr>`).join('')}
      </tbody></table>`;
  }

  /* ---------- controls ---------- */
  function readControls() {
    const f = document.getElementById('labForm');
    cfg.algos = [...f.querySelectorAll('input[name=algo]:checked')].map(i => i.value);
    cfg.horizonDays = Math.min(365, Math.max(1, +f.elements.horizon.value || 90));
    cfg.difficulty = S.DIFFICULTY[f.elements.difficulty.value] ? f.elements.difficulty.value : 'medium';
    cfg.deckSize = Math.min(200, Math.max(5, Math.round(+f.elements.deck.value) || 40));
    cfg.dailyCap = Math.min(200, Math.max(5, Math.round(+f.elements.cap.value) || 40));
    cfg.focus = S.ALGORITHMS[f.elements.focus.value] ? f.elements.focus.value : 'fsrs';
  }

  function bookmarkURL() {
    // file:// pages report origin "null"; fall back to the address bar's own base.
    const base = location.origin && location.origin !== 'null' ? location.origin + location.pathname : location.href.split('#')[0];
    return base + '#tl=' + S.encodePreset(cfg);
  }

  function download(name, text, type) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type: type || 'text/plain' }));
    a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  function copyText(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) return navigator.clipboard.writeText(text).then(() => true, () => false);
    const ta = document.createElement('textarea');
    ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
    document.body.appendChild(ta); ta.select();
    let ok = false; try { ok = document.execCommand('copy'); } catch (e) { /* ignore */ }
    ta.remove(); return Promise.resolve(ok);
  }

  function verifyNow() {
    const out = document.getElementById('labVerifyOut');
    const res = S.verifyExport(document.getElementById('labVerifyIn').value);
    if (res.ok) {
      out.className = 'lab-verify pass';
      out.innerHTML = '<b>Digest verifies.</b> The ' + esc(res.format) + ' export matches its embedded SHA-256 digest (sha256 <code>' + esc(res.actual.slice(0, 16)) + '&hellip;</code>).';
    } else {
      out.className = 'lab-verify fail';
      out.innerHTML = '<b>Tampered or unreadable.</b> ' + (res.error ? esc(res.error) :
        'Digest mismatch: the file claims <code>' + esc((res.expected || '').slice(0, 16)) + '&hellip;</code> but its bytes recompute to <code>' + esc((res.actual || '').slice(0, 16)) + '&hellip;</code>.');
    }
  }

  function runSelfTests() {
    const out = document.getElementById('labTestOut');
    const list = S.selfTests();
    const passed = list.filter(t => t.ok).length;
    out.innerHTML = `<p id="labTestSummary" class="lab-testsum ${passed === list.length ? 'pass' : 'fail'}">Self-tests: ${passed}/${list.length} passed</p>
      <ol class="lab-tests">${list.map(t => `<li class="${t.ok ? 'pass' : 'fail'}">${t.ok ? 'PASS' : 'FAIL'} ${esc(t.name)}${t.detail ? ' <span class="muted">(' + esc(t.detail) + ')</span>' : ''}</li>`).join('')}</ol>`;
  }

  /* ---------- mount (called by the router after render) ---------- */
  function mount(params) {
    if (!S) return;
    applyPreset(params);
    // Reflect the preset in the controls (view() already painted them, this covers same-route presets).
    const f = document.getElementById('labForm');
    if (f) {
      f.querySelectorAll('input[name=algo]').forEach(i => { i.checked = cfg.algos.includes(i.value); });
      f.elements.horizon.value = String(cfg.horizonDays);   // view() always renders an option for the active horizon
      f.elements.difficulty.value = cfg.difficulty;
      f.elements.deck.value = cfg.deckSize; f.elements.cap.value = cfg.dailyCap; f.elements.focus.value = cfg.focus;
      f.addEventListener('submit', e => { e.preventDefault(); readControls(); run(); });
    }
    document.getElementById('labBookmark').addEventListener('click', () => {
      readControls();
      const url = bookmarkURL();
      try { history.replaceState(null, '', '#tl=' + S.encodePreset(cfg)); } catch (e) { /* file:// */ }
      copyText(url).then(ok => {
        const b = document.getElementById('labBookmark');
        b.textContent = ok ? 'Link copied' : 'Copy failed';
        setTimeout(() => { b.textContent = 'Copy bookmark link'; }, 1600);
      });
    });
    document.getElementById('labDlJson').addEventListener('click', () => { if (payload) download('tutorloop-memory-lab.json', S.exportJSON(payload), 'application/json'); });
    document.getElementById('labDlCsv').addEventListener('click', () => { if (payload) download('tutorloop-memory-lab.csv', S.exportCSV(payload), 'text/csv'); });
    document.getElementById('labDlMd').addEventListener('click', () => { if (payload) download('tutorloop-memory-lab.md', S.exportMarkdown(payload), 'text/markdown'); });
    document.getElementById('labVerifyBtn').addEventListener('click', verifyNow);
    document.getElementById('labVerifyFill').addEventListener('click', () => {
      if (payload) document.getElementById('labVerifyIn').value = S.exportJSON(payload);
    });
    document.getElementById('labSelfTest').addEventListener('click', runSelfTests);
    run();
  }

  window.TutorLab = { view, mount };
})();
