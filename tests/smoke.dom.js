// Fast DOM smoke test with jsdom (no browser needed). Run: npm i && npm run test:dom
// Renders every route, drives the main forms, and checks XSS escaping and persistence.
// Real-browser checks (native validation, offline, layout, axe) live in tests/e2e.py.
const { JSDOM } = require('jsdom');
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const dir = path.join(__dirname, '..') + '/';

const html = fs.readFileSync(dir + 'index.html', 'utf8').replace(/<script src="[^"]+"[^>]*><\/script>/g, '');
const dom = new JSDOM(html, { runScripts: 'outside-only', url: 'https://example.github.io/Tutorloop/' });
const w = dom.window;
w.HTMLCanvasElement.prototype.getContext = () => null;
w.confirm = () => true; w.scrollTo = () => {}; w.print = () => {};
w.URL.createObjectURL = () => 'blob:x'; w.URL.revokeObjectURL = () => {};
const errors = [];
w.addEventListener('error', e => errors.push(e.message));
w.eval(fs.readFileSync(dir + 'js/core.js', 'utf8'));
w.eval(fs.readFileSync(dir + 'js/app.js', 'utf8'));

const d = w.document;
const text = () => d.getElementById('app').textContent.replace(/\s+/g, ' ');
const go = h => { w.location.hash = h; w.dispatchEvent(new w.HashChangeEvent('hashchange')); };
const submit = f => f.dispatchEvent(new w.Event('submit', { cancelable: true, bubbles: true }));
const saved = () => JSON.parse(w.localStorage.getItem('tutorloop.v1'));
const C2 = () => JSON.parse(w.localStorage.getItem('tutorloop.v1'));
let n = 0; const ok = (name, cond) => { assert.ok(cond, name); n++; console.log('✓ ' + name); };

ok('empty state renders onboarding with a quick-start form', text().includes('Or set up step by step') && !!d.getElementById('quickForm'));
// Quick start: one form creates the student and the first session, then shows what TutorLoop made.
const q = d.getElementById('quickForm');
submit(q);
ok('quick start requires a student name', d.querySelector('#quickForm .form-errors').textContent.includes('Student name is required'));
q.querySelector('[name=name]').value = 'Riya Shah'; q.querySelector('[name=topics]').value = 'fractions';
q.querySelector('[name=notes]').value = 'Improved on fractions';
d.querySelector('#quickForm [data-min="45"]').click();
submit(q);
ok('quick start saves one student and one 45-minute session', saved().clients.length === 1 && saved().sessions.length === 1 && saved().sessions[0].minutes === 45);
ok('first-run callout shows the drafted parent update and a $18.75 invoice', !!d.querySelector('.firstrun') && text().includes('Riya is making clear progress') && text().includes('$18.75'));
ok('first run says what is free and links to how TutorLoop makes money', /free for up to 3 students, with no account/.test(d.querySelector('.firstrun').textContent) && !!d.querySelector('.firstrun a[href="#about"]'));
go('about');
{ const be = d.getElementById('breakeven'), t = be ? be.textContent.replace(/\s+/g, ' ') : '';
  ok('Why TutorLoop: break-even table from the fee math ($5/mo sync: 2 monthly Pro, 2 annual Pro, 1 Club covers 19 months), sourced',
     t.includes('$5.00 a month') && t.includes('$3.56/mo') && t.includes('$34.40/yr') && t.includes('$95.14/school yr') && (t.match(/2 tutors/g) || []).length === 2 && t.includes('1 chapter covers 19 months') &&
     !!be.querySelector('a[href="https://developers.cloudflare.com/workers/platform/pricing/"]') && t.includes('Not counted'));
  ok('Why TutorLoop: the 50-tutor Club is described as planned, and the page still says no paying customers', /meant to cover up to 50 tutors.*today TutorLoop is single-tutor/.test(text()) && text().includes('No paying customers yet')); }
go('settings');
{ const cards = [...d.querySelectorAll('.plan')].map(c => c.textContent.replace(/\s+/g, ' '));
  ok('Settings plans: Pro shows the $36/yr option as not on sale; Club marks 50 tutors as roadmap', /\$36 a year not on sale yet/.test(cards[1]) && /Up to 50 tutors roadmap/.test(cards[2])); }
go('dashboard');
// Toast: has a close button, and closing removes it completely (hidden + emptied), not just faded out.
const toastBox = d.getElementById('toast');
ok('toast shows with Undo and a close button', toastBox.classList.contains('show') && !toastBox.hidden && !!toastBox.querySelector('.toast-close') && !!toastBox.querySelector('.toast-undo'));
toastBox.querySelector('.toast-close').click();
ok('closing the toast hides it right away', !toastBox.classList.contains('show'));
go('settings');
d.querySelector('[data-act=demo]').click();
ok('sample data loads into the dashboard', text().includes('Who owes you') && text().includes('$115.00'));

for (const r of ['log', 'students', 'reports', 'invoices', 'hours', 'settings', 'about']) {
  go(r);
  ok('route #' + r + ' renders a heading', !!d.querySelector('#app h1'));
}

go('about');
ok('pitch page is honest about traction', text().includes('No paying customers yet') && text().includes('Checkout in the app is a simulation'));
ok('pitch page fee math matches published Stripe rates', text().includes('$0.44') && text().includes('$3.56') && text().includes('$95.14'));
{ const r = [...d.querySelectorAll('#app tr')].find(tr => tr.textContent.includes('Pro (annual)'));
  ok('Business model table has a concrete Annual Pro row with computed fees and % kept', !!r && [...r.cells].map(td => td.textContent.trim()).join('|') === 'Pro (annual)|$36.00/yr|$1.60|$34.40 (96%)');
  ok('pitch page says who pays for Free, Pro and Club and that annual Pro is not on sale yet', text().includes('Who pays:') && text().includes('Club is paid by a school club or NHS chapter') && text().includes('4% of a $36 year') && text().includes('It is not on sale yet')); }

go('reports');
ok('parent update auto-generates', d.getElementById('reportOut').value.startsWith('Hi Mrs. Chen,'));
{ const rf = d.getElementById('reportForm');
  rf.querySelector('[name=from]').value = '2026-11-20'; rf.querySelector('[name=to]').value = '2026-11-01';
  submit(rf);
  const bad = [...rf.querySelectorAll('[aria-invalid=true]')].map(x => x.name).sort().join(',');
  ok('report custom date range refuses a From date after the To date and marks both fields', rf.querySelector('.form-errors').textContent.includes('From date') && bad === 'from,to');
  rf.querySelector('[name=to]').value = '2026-11-21'; submit(rf);
  ok('report custom date range clears the error once valid', !rf.querySelector('.form-errors').textContent.includes('From date') && !rf.querySelector('[aria-invalid=true]'));
}

go('students');
const f = d.getElementById('clientForm');
f.querySelector('[name=name]').value = 'Test Kid'; f.querySelector('[name=rate]').value = '20';
submit(f);
ok('free plan blocks a 4th student', d.querySelector('.form-errors').textContent.includes('Free plan includes 3'));

go('log');
const s = d.getElementById('sessionForm');
s.querySelector('[name=minutes]').value = '45';
s.querySelector('[name=topics]').value = 'fractions, <img src=x onerror=alert(1)>';
submit(s);
go('dashboard');
ok('user input is escaped in the DOM (XSS)', !d.querySelector('#app img') && d.getElementById('app').innerHTML.includes('&lt;img'));
ok('new session persisted to localStorage', saved().sessions.length === 13);

d.querySelector('[data-act=markPaidAll]').click();
ok('mark paid persists', saved().sessions.filter(x => x.clientId === 'c_ethan' && !x.paid).length === 0);
d.querySelector('.toast-undo').click();
ok('undo restores the previous state', saved().sessions.filter(x => x.clientId === 'c_ethan' && !x.paid).length === 2);

const lastMonth = (() => { const t = new Date(); t.setDate(1); t.setMonth(t.getMonth() - 1); return t.getFullYear() + '-' + String(t.getMonth() + 1).padStart(2, '0'); })();
const st = () => w.TutorCore.importState(w.localStorage.getItem('tutorloop.v1'));
go('summary/' + lastMonth + '/c_maya');
ok('monthly summary renders a family statement', text().includes('Maya Chen: tutoring summary') && text().includes(w.TutorCore.fmtMonth(lastMonth)) && d.getElementById('summaryText').value.startsWith('Hi Mrs. Chen,'));
go('summary/' + lastMonth);
ok('monthly summary for all students totals the month', text().includes('Ethan Brooks') && text().includes(w.TutorCore.money(w.TutorCore.monthSummary(st(), lastMonth).totals.billed)));
go('settings');
ok('settings shows plan usage and Pro in minutes of tutoring', text().includes('3 of 3') && /about \d+ minutes of tutoring/.test(text()));

go('invoices/does-not-exist');
ok('unknown invoice id does not crash', text().includes('not found'));

// Record a payment: part payment on the invoices page.
go('invoices/c_maya');
const maya0 = w.TutorCore.balances(st()).find(b => b.client.id === 'c_maya').owed;
ok('invoices page has a Record a payment form when money is owed', !!d.getElementById('payForm') && maya0 > 25);
const pf = d.getElementById('payForm');
pf.querySelector('[name=amount]').value = String(maya0 + 15); submit(pf);
ok('a payment above the balance is refused with the balance named', d.querySelector('#payForm .form-errors').textContent.includes('more than the ' + w.TutorCore.money(maya0) + ' owed') && (saved().payments || []).length === 0);
pf.querySelector('[name=amount]').value = ''; submit(pf);
ok('an empty payment asks for an amount', d.querySelector('#payForm .form-errors').textContent.includes('Enter an amount'));
pf.querySelector('[name=amount]').value = '10.50'; submit(pf);
ok('a $10.50 payment lowers the balance by exactly $10.50 and is logged', w.TutorCore.balances(st()).find(b => b.client.id === 'c_maya').owed === w.TutorCore.cents(maya0 - 10.5) && saved().payments.length === 1 && saved().payments[0].amount === 10.5);
ok('invoice shows the part-paid line, the new total, and the payment history', text().includes('$10.50 of $25.00 already paid') && text().includes(w.TutorCore.money(maya0 - 10.5)) && text().includes('Payments recorded for Maya Chen (1)'));
go('dashboard');
ok('dashboard "Who owes you" row shows the part-paid state', [...d.querySelectorAll('#app .part-paid')].some(x => x.textContent === '$10.50 of ' + w.TutorCore.money(maya0) + ' paid'));
go('invoices/c_maya');
ok('the toast names the amount and what is still owed', toastBox.textContent.includes('$10.50 recorded for Maya. ' + w.TutorCore.money(maya0 - 10.5) + ' still owed.'));
d.querySelector('.toast-undo').click();
ok('undo takes the payment back', w.TutorCore.balances(st()).find(b => b.client.id === 'c_maya').owed === maya0 && (saved().payments || []).length === 0);
go('invoices/c_maya');
d.getElementById('payForm').querySelector('[name=amount]').value = String(maya0); submit(d.getElementById('payForm'));
ok('paying the exact balance clears it and removes the form', w.TutorCore.balances(st()).find(b => b.client.id === 'c_maya').owed === 0 && !d.getElementById('payForm'));
{ const thisMonth = saved().payments[0].date.slice(0, 7);
  go('summary/' + thisMonth + '/c_maya');
  const sec = d.querySelector('.statement-payments');
  ok('family statement has a Payments section with the date and amount received this month', !!sec && sec.textContent.includes('Payments received in ' + w.TutorCore.fmtMonth(thisMonth)) && sec.textContent.includes(w.TutorCore.money(maya0)) && d.getElementById('summaryText').value.includes('Payments received in ' + w.TutorCore.fmtMonth(thisMonth)));
  go('summary/' + thisMonth + '/c_ethan');
  ok('a family with no recorded payments gets no Payments section', !d.querySelector('.statement-payments')); }

// Escape dismisses a toast, and after the fade it is fully removed (hidden + emptied).
go('reports');
submit(d.getElementById('reportForm'));
ok('a plain toast is showing', toastBox.classList.contains('show') && toastBox.textContent.includes('Update generated') && !toastBox.querySelector('.toast-undo'));
d.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
ok('Escape dismisses the toast', !toastBox.classList.contains('show'));
setTimeout(() => {
  ok('a dismissed toast is removed from the page (hidden, no leftover Undo button)', toastBox.hidden && toastBox.innerHTML === '');
  // Empty app: "Start with my own students" (Why page) and "Add a student" go to the dashboard quick-start form.
  go('settings'); d.querySelector('[data-act=reset]').click();
  go('about'); d.querySelector('#app [data-act=startOwn]').click();
  setTimeout(() => {
    ok('empty app: Why page "Start with my own students" lands on the quick-start form', w.location.hash === '#dashboard' && d.activeElement && d.activeElement.id === 'q-name');
    go('invoices'); d.querySelector('#app [data-act=startOwn]').click();
    setTimeout(() => {
      ok('empty app: "Add a student" also lands on the quick-start form', w.location.hash === '#dashboard' && d.activeElement && d.activeElement.id === 'q-name');
      // Restore a backup that has two students with one name (made before the form refused that):
      // both are kept, the confirm and the toast say so, the Students page keeps the warning, pickers tell them apart.
      const dupBackup = JSON.stringify({ version: 1, profile: { plan: 'pro' }, clients: [
        { id: 'a', name: 'Maya Chen', subject: 'Algebra 1', grade: '8', rate: 25 }, { id: 'b', name: 'maya chen', subject: 'Geometry', rate: 30 }],
        sessions: [{ id: 's1', clientId: 'a', date: '2026-10-01', minutes: 60 }, { id: 's2', clientId: 'b', date: '2026-10-02', minutes: 60 }] });
      // load sample data first so the "replace your data?" confirm appears
      go('settings'); d.querySelector('[data-act=demo]').click();
      let asked = '';
      w.confirm = m => { asked = m; return true; };
      go('settings');
      const inp = d.getElementById('importFile');
      Object.defineProperty(inp, 'files', { configurable: true, get: () => [{ size: dupBackup.length, text: () => Promise.resolve(dupBackup) }] });
      inp.dispatchEvent(new w.Event('change', { bubbles: true }));
      setTimeout(() => {
        ok('restoring a backup with duplicate names keeps both students and their sessions', saved().clients.length === 2 && saved().sessions.length === 2);
        ok('the replace-data confirm warns about the duplicate names', /2 students named Maya Chen/.test(asked) && /All were kept/.test(asked));
        ok('the restore toast says so too', /Backup restored\. This data has 2 students named Maya Chen/.test(toastBox.textContent));
        ok('after the restore the Students page shows a lasting duplicate-name notice', w.location.hash === '#students' && !!d.getElementById('dupNote') && /add a last initial/.test(d.getElementById('dupNote').textContent));
        go('invoices');
        const opts = [...d.querySelectorAll('#invPick option')].map(o => o.textContent);
        ok('the invoice picker tells the twins apart', opts.includes('Maya Chen (Algebra 1, grade 8)') && opts.includes('maya chen (Geometry)'));
        go('students/a');
        const cf = d.getElementById('clientForm'); cf.querySelector('[name=rate]').value = '41'; submit(cf);
        ok('one twin can still be edited (rate) without renaming', C2().clients.find(c => c.id === 'a').rate === 41);
        go('students/b');
        const cf2 = d.getElementById('clientForm'); cf2.querySelector('[name=name]').value = 'Maya Chen G.'; submit(cf2);
        go('students');
        ok('renaming one twin clears the notice', !d.getElementById('dupNote'));
        // Archive -> restore -> pay: a part payment, then the student is archived (still owes, shown as archived on
        // the dashboard), restored, and paid off; Mark paid on a part-paid student leaves no stale partPaid behind.
        go('settings'); d.querySelector('[data-act=demo]').click();
        const mid = C2().clients.find(c => /Maya/.test(c.name)).id;
        go('invoices/' + mid); d.getElementById('pay-amount').value = '10'; submit(d.getElementById('payForm'));
        go('students/' + mid); d.querySelector('[data-act=archiveClient]').click();
        go('dashboard');
        const mrow = [...d.querySelectorAll('#app table.stack tbody tr')].find(tr => tr.textContent.includes('Maya Chen'));
        ok('an archived student who still owes is listed in Who owes you, tagged archived', !!mrow && /archived/.test(mrow.textContent));
        go('students'); d.querySelector('[data-act=restoreClient][data-id="' + mid + '"]').click();
        go('invoices/' + mid); const rest = w.TutorCore.balances(C2()).find(b => b.client.id === mid).owed;
        d.getElementById('pay-amount').value = String(rest); submit(d.getElementById('payForm'));
        ok('after archive and restore, paying the rest clears the balance and logs both payments',
           w.TutorCore.balances(C2()).find(b => b.client.id === mid).owed === 0 && C2().payments.filter(x => x.clientId === mid).map(x => x.amount).join() === '10,' + rest);
        d.querySelector('.toast-undo').click();
        go('dashboard'); d.querySelector('[data-act=markPaidAll][data-id="' + mid + '"]').click();
        ok('Mark paid on a part-paid student leaves no part payment on paid sessions', C2().sessions.filter(x => x.clientId === mid && x.paid && x.partPaid).length === 0);
        // Delete is for "please remove our data": the family's recorded payments go too (they used to stay in storage and backups).
        go('students/' + mid); d.querySelector('[data-act=archiveClient]').click();
        go('students'); d.querySelector('[data-act=deleteClient][data-id="' + mid + '"]').click();
        ok('deleting a student removes their recorded payments too, so a backup no longer names them',
           !C2().clients.some(c => c.id === mid) && !(C2().payments || []).some(x => x.clientId === mid) && !w.localStorage.getItem('tutorloop.v1').includes(mid));
        // Money already received is never dropped: part-pay Ethan $40 (oldest first: $40 of his older 90-min $45
        // session), then edit that session down to 30 min ($15). It becomes paid and the extra $25
        // counts toward his next unpaid session; the toast says so; the balance falls by exactly the session's price cut.
        go('settings'); d.querySelector('[data-act=demo]').click();
        const eid = 'c_ethan', owed0 = w.TutorCore.balances(C2()).find(b => b.client.id === eid).owed;
        go('invoices/' + eid); d.getElementById('pay-amount').value = '40'; submit(d.getElementById('payForm'));
        const part = C2().sessions.find(x => x.clientId === eid && x.partPaid === 40);
        go('log/' + part.id); const sf = d.getElementById('sessionForm'); sf.querySelector('[name=minutes]').value = '30'; submit(sf);
        const after = C2(), ps = after.sessions.find(x => x.id === part.id);
        ok('editing a part-paid session below what was paid marks it paid and carries the extra to the next session',
           ps.paid === true && ps.partPaid === undefined && after.sessions.filter(x => x.clientId === eid && x.partPaid === 25).length === 1 &&
           w.TutorCore.balances(after).find(b => b.client.id === eid).owed === w.TutorCore.cents(owed0 - 40 - 30));
        ok('the toast says the money already paid now counts toward other sessions', /\$25\.00 already paid now counts toward other unpaid sessions/.test(d.getElementById('toast').textContent));
        // Mark paid then Mark unpaid on a part-paid session gives back exactly the balance from before (the part
        // payment is held while it is marked paid; it used to be dropped, so Unpaid billed the full price again).
        go('settings'); d.querySelector('[data-act=demo]').click();
        const owedE = () => w.TutorCore.balances(C2()).find(b => b.client.id === eid).owed;
        go('invoices/' + eid); d.getElementById('pay-amount').value = String(w.TutorCore.cents(owedE() - 5)); submit(d.getElementById('payForm'));
        const pp = C2().sessions.find(x => x.clientId === eid && !x.paid && x.partPaid > 0), owedP = owedE();
        go('dashboard'); const tp = () => d.querySelector('[data-act=togglePaid][data-id="' + pp.id + '"]');
        ok('the part-paid session has a Paid toggle on the dashboard', !!tp());
        if (tp()) {
          tp().click(); const held = C2().sessions.find(x => x.id === pp.id);
          ok('Mark paid holds the part payment instead of dropping it', held.paid === true && held.partPaid === undefined && held.heldPaid === pp.partPaid && owedE() === 0);
          tp().click(); const back = C2().sessions.find(x => x.id === pp.id);
          ok('Mark unpaid restores the part payment and the exact balance, matching the payments log', back.paid === false && back.partPaid === pp.partPaid && back.heldPaid === undefined && owedE() === owedP && owedP === 5);
        }
        // A student with no sessions yet: the invoice page says there is nothing to bill and offers to log one
        go('settings'); d.querySelector('[data-act=reset]').click();
        go('students'); const nf = d.getElementById('clientForm'); nf.querySelector('[name=name]').value = 'Nina Fresh'; nf.querySelector('[name=rate]').value = '20'; submit(nf);
        const nid = C2().clients.find(c => c.name === 'Nina Fresh').id;
        go('invoices/' + nid);
        ok('invoice for a student with no sessions says nothing to bill and links to Log a session', /No sessions logged for Nina yet/.test(text()) && !!d.querySelector('#app a[href="#log/for/' + nid + '"]') && !/🎉/.test(text()));
        ok('no uncaught errors', errors.length === 0);
        console.log(`\n${n} DOM checks passed`);
      }, 150);
    }, 150);
  }, 150);
}, 400);
