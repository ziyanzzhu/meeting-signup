/* Student sign-up page: time needed + pick ≥ minimum slots → details → done.
 * Every continuous stretch picked must be at least as long as the time needed. */
(function () {
  'use strict';
  const M = window.Meet;
  const { esc, icon } = M;
  const app = document.getElementById('app');
  const qs = new URLSearchParams(location.search);
  const rawWeek = qs.get('week');
  const weekParam = rawWeek && /^\d{4}-\d{2}-\d{2}$/.test(rawWeek) ? M.mondayOf(rawWeek) : (rawWeek || null);
  const CACHE_KEY = 'meet-cache-' + (weekParam || 'current');
  const editId = qs.get('r'); // private edit link from the receipt email
  const touchScreen = !!(window.matchMedia && matchMedia('(pointer: coarse)').matches);

  const S = {
    step: 'loading',          // loading | select | details | done | none | closed | error
    settings: null,
    week: null,
    viewTz: null,             // time zone the times are shown in (student's own by default)
    view: new Map(),          // slot key → { date, min, t } on the viewTz wall clock
    sel: new Set(),
    form: { name: '', email: '', topic: '', duration: null },
    saved: null,              // the response on file for this browser
    justSubmitted: false,
    busy: false,
    formError: '',
    error: '',
  };

  // Show the last copy of this week instantly (if any), then refresh from the server.
  async function start() {
    const cached = M.DEMO || editId ? null : M.store.get(CACHE_KEY);
    if (cached) apply(cached);
    render();
    try {
      const mine = editId && weekParam ? M.api.getMine(weekParam, editId).catch((e) => ({ error: e.message })) : null;
      const d = await M.api.getWeek(weekParam);
      if (mine) {
        // Opening the edit link loads that response on this device, then tidies the address bar.
        const m = await mine;
        if (m.response && d.week) M.store.set('meet-resp-' + d.week.id, m.response);
        else if (m.error) setTimeout(() => M.toast(m.error), 300);
        history.replaceState(null, '', '?week=' + weekParam);
      }
      if (!M.DEMO) M.store.set(CACHE_KEY, d);
      if (cached && JSON.stringify(cached) === JSON.stringify(d)) { syncSaved(); return; }
      const before = S.step + '|' + (S.week && S.week.id);
      const rerouted = apply(d);
      const after = S.step + '|' + (S.week && S.week.id);
      // Don't redraw under a student who is typing, unless the week itself changed.
      if (!cached || rerouted || before !== after || S.step !== 'details') render();
      syncSaved();
    } catch (e) {
      if (cached) return; // keep showing the saved copy
      S.step = 'error';
      S.error = e.message;
      render();
    }
  }

  function apply(d) {
    const prevStep = S.step;
    const prevWeek = S.week && S.week.id;
    S.settings = d.settings;
    S.week = d.week;
    if (S.settings && S.settings.title) document.title = S.settings.title + (S.settings.name ? ' · ' + S.settings.name : '');
    if (!S.week) { S.step = 'none'; return; }
    if (!S.week.open) { S.step = 'closed'; return; }
    if (!S.viewTz || !canConvert()) S.viewTz = canConvert() && M.browserTz() ? M.browserTz() : S.settings.timezone;
    computeView();
    if (prevStep === 'loading' || prevStep === 'none' || prevStep === 'closed' || prevWeek !== S.week.id) {
      const me = M.store.get('meet-me') || {};
      S.sel = new Set(); S.saved = null; S.justSubmitted = false;
      S.form = { name: me.name || '', email: me.email || '', topic: '', duration: null };
      const saved = M.store.get('meet-resp-' + S.week.id);
      if (saved) { S.saved = saved; loadSaved(); S.step = 'done'; } else { S.step = 'select'; }
      return true;
    } else {
      const offered = new Set(S.week.slots);
      S.sel = new Set(Array.from(S.sel).filter((k) => offered.has(k)));
    }
    return false;
  }

  // Older browsers may not know every time-zone name; then show the host's times unconverted.
  function canConvert() {
    try {
      new Intl.DateTimeFormat('en-US', { timeZone: S.settings.timezone });
      if (M.browserTz()) new Intl.DateTimeFormat('en-US', { timeZone: M.browserTz() });
      return true;
    } catch (e) { return false; }
  }

  // The response remembered in this browser may have been edited on another device or deleted
  // by the professor: check with the server and follow it.
  function syncSaved() {
    if (!S.saved || !S.week || S.step === 'details') return;
    const weekId = S.week.id, id = S.saved.id;
    M.api.getMine(weekId, id).then((res) => {
      if (!S.saved || S.saved.id !== id || S.step === 'details') return;
      if (JSON.stringify(res.response) === JSON.stringify(S.saved)) return;
      S.saved = res.response;
      M.store.set('meet-resp-' + weekId, res.response);
      loadSaved();
      render();
    }).catch((e) => {
      if (!/isn’t valid/.test(e.message) || !S.saved || S.saved.id !== id) return;
      M.store.del('meet-resp-' + weekId);
      S.saved = null; S.sel = new Set(); S.justSubmitted = false;
      S.form.topic = ''; S.form.duration = null;
      if (S.step === 'done') { S.step = 'select'; render(); M.toast('Your earlier response was removed, so you can respond again.'); }
    });
  }

  function computeView() {
    S.view = new Map();
    S.week.slots.forEach((k) => S.view.set(k, M.slotIn(k, S.settings.timezone, S.viewTz)));
  }

  function loadSaved() {
    const offered = new Set(S.week.slots);
    S.sel = new Set(S.saved.slots.filter((k) => offered.has(k)));
    Object.assign(S.form, { name: S.saved.name, email: S.saved.email || '', topic: S.saved.topic, duration: S.saved.duration });
  }

  // ───────────── derived values ─────────────
  const inc = () => S.week.increment;
  const durOk = (m) => M.durationOptions(inc()).includes(m) && M.fitSlots(S.week.slots, inc(), m).length > 0;
  const dur = () => (S.form.duration && durOk(S.form.duration) ? S.form.duration : null);
  // Offered slots in a stretch long enough for the time needed (all of them until it's chosen).
  const fitOffered = () => (dur() ? M.fitSlots(S.week.slots, inc(), dur()) : S.week.slots);
  // Selected slots in a stretch shorter than the time needed.
  function shortSel() {
    if (!dur()) return new Set();
    const ok = new Set(M.fitSlots(Array.from(S.sel), inc(), dur()));
    return new Set(Array.from(S.sel).filter((k) => !ok.has(k)));
  }
  const needSlots = () => Math.max(1, Math.min(fitOffered().length, Math.ceil(S.week.minMinutes / inc())));
  const canContinue = () => !!dur() && S.sel.size >= needSlots() && shortSel().size === 0;
  // Drop picks in offered stretches that are too short for the time needed; returns how many.
  function pruneSel() {
    const fit = new Set(fitOffered());
    const before = S.sel.size;
    S.sel = new Set(Array.from(S.sel).filter((k) => fit.has(k)));
    return before - S.sel.size;
  }
  const firstName = () => (S.form.name || '').trim().split(/\s+/)[0] || '';
  const hostName = () => (S.settings && S.settings.name) || '';
  const hostTz = () => S.settings.timezone;
  const converted = () => S.viewTz !== hostTz();
  function weekSpan() {
    const dates = Array.from(S.view.values()).map((v) => v.date).sort();
    if (!dates.length) return M.fmtWeekRange(S.week.id);
    return M.fmtDateSpan(dates[0], dates[dates.length - 1]);
  }
  // Selected slots merged into ranges, in the time zone shown on screen.
  function viewRanges() {
    const items = Array.from(S.sel).map((k) => S.view.get(k)).filter(Boolean).sort((a, b) => a.t - b.t);
    const out = [];
    items.forEach((v) => {
      const last = out[out.length - 1];
      if (last && last.date === v.date && last.end === v.min) last.end += inc();
      else out.push({ date: v.date, start: v.min, end: v.min + inc() });
    });
    return out;
  }

  // ───────────── render ─────────────
  function render() {
    const banner = M.DEMO
      ? '<div class="demo-banner">Demo mode: responses are saved only in this browser. <a href="admin.html">Open the admin page</a> to set up a week.</div>'
      : '';
    if (S.step === 'loading') { app.innerHTML = '<div class="center"><div class="spinner" aria-label="Loading"></div></div>'; return; }
    if (S.step === 'none' || S.step === 'closed' || S.step === 'error') { app.innerHTML = banner + messageCard(); return; }
    app.innerHTML = banner + '<main class="booker">' + infoPanel() + '<section class="booker-main">' + mainPanel() + '</section></main>';
    if (S.step === 'select') bindSelect();
    if (S.step === 'details') bindDetails();
  }

  function avatar() {
    const ini = M.initials(hostName());
    return '<div class="avatar">' + (ini ? esc(ini) : icon('calendar')) + '</div>';
  }

  function messageCard() {
    let title, body;
    if (S.step === 'closed') {
      title = 'Sign-ups are closed';
      body = 'Sign-ups for the week of ' + esc(M.fmtWeekRange(S.week.id)) + ' are closed. Watch for next week’s link.';
    } else if (S.step === 'none') {
      title = weekParam ? 'This link isn’t active' : 'No sign-up is open right now';
      body = weekParam ? 'There’s no sign-up for this week yet. Check that you have the latest link.' : 'Check back when you get this week’s link.';
    } else {
      title = 'Something went wrong';
      body = esc(S.error) + '<br><br><button class="btn" onclick="location.reload()">Try again</button>';
    }
    return '<div class="msg-card">' + avatar() + '<h1>' + title + '</h1><p class="muted">' + body + '</p></div>';
  }

  function tzLine() {
    const mine = M.browserTz();
    const canSwitch = mine && mine !== hostTz() && canConvert();
    let sw = '';
    if (canSwitch) {
      sw = converted()
        ? '<small class="tz-note">Converted from ' + esc(M.tzLabel(hostTz())) + '. <button type="button" class="linkbtn" data-act="tz">Show ' + esc(M.tzLabel(hostTz())) + '</button></small>'
        : '<small class="tz-note"><button type="button" class="linkbtn" data-act="tz">Show my time zone (' + esc(M.tzLabel(mine)) + ')</button></small>';
    }
    return '<li>' + icon('globe') + '<span>' + esc(M.tzLabel(S.viewTz)) + sw + '</span></li>';
  }

  function infoPanel() {
    const s = S.settings, w = S.week;
    const ranges = viewRanges();
    const showPicked = S.step !== 'select' && ranges.length;
    const d = S.step !== 'select' && dur();
    return '<aside class="booker-info">' +
      avatar() +
      (s.name ? '<div class="host">' + esc(s.name) + '</div>' : '') +
      '<h1>' + esc(s.title) + '</h1>' +
      '<ul class="meta">' +
        '<li>' + icon('calendar') + '<span>' + esc(weekSpan()) + '</span></li>' +
        '<li>' + icon('clock') + '<span>' + w.increment + '-minute slots</span></li>' +
        tzLine() +
      '</ul>' +
      (w.note ? '<p class="note">' + esc(w.note) + '</p>' : '') +
      (showPicked
        ? '<div class="picked">' + (d ? '<h4>Time needed</h4><p>' + esc(M.fmtDuration(d)) + '</p>' : '') + '<h4>Your availability</h4><ul>' +
          ranges.map((r) => '<li>' + esc(M.fmtDay(r.date)) + ' · ' + esc(M.fmtRange(r.start, r.end)) + '</li>').join('') +
          '</ul></div>'
        : '') +
      '</aside>';
  }

  function mainPanel() {
    if (S.step === 'select') return selectView();
    if (S.step === 'details') return detailsView();
    return doneView();
  }

  // ───────────── step 1: pick times ─────────────
  function selectView() {
    const byDay = new Map(); // local date → [{ k, min }]
    S.week.slots.forEach((k) => {
      const v = S.view.get(k);
      if (!byDay.has(v.date)) byDay.set(v.date, []);
      byDay.get(v.date).push({ k: k, min: v.min, t: v.t });
    });
    const days = Array.from(byDay.keys()).sort();
    const need = needSlots();
    const d = dur();
    const fit = new Set(fitOffered());
    const short = shortSel();
    const anyLocked = S.week.slots.some((k) => !fit.has(k));
    const intro = (d
      ? 'Choose at least <b>' + need + ' slot' + (need === 1 ? '' : 's') + '</b>. Each stretch you pick must be at least <b>' + esc(M.fmtDuration(d)) + '</b> long' +
        (anyLocked ? '; greyed-out times are in stretches that are too short' : '') + '. '
      : 'First choose how much time you need, then pick the times that work for you. ') +
      (touchScreen ? 'Tap the times that work for you, or tap a day to select all of it.' : 'Click and drag to select several at once.');
    const opts = M.durationOptions(inc());
    const durField = '<div class="field dur-pick"><span class="label" id="dur-l">How much time do you think you need?</span>' +
      '<div class="seg" id="f-dur" role="radiogroup" aria-labelledby="dur-l">' +
        opts.map((m) => {
          const ok = durOk(m);
          return '<button type="button" role="radio" data-dur="' + m + '" aria-checked="' + (d === m) + '"' +
            (ok ? '' : ' disabled title="No stretch of ' + esc(M.fmtDuration(m)) + ' is open this week"') + '>' + M.fmtDuration(m) + '</button>';
        }).join('') +
      '</div></div>';

    if (!days.length) {
      return '<div class="main-head"><h2>No times posted yet</h2><p class="muted">Check back soon.</p></div>';
    }
    const cols = days.map((day) => {
      const items = byDay.get(day).sort((a, b) => a.t - b.t);
      const pills = items.map((it, i) => {
        const on = S.sel.has(it.k);
        const locked = !fit.has(it.k);
        const gap = i > 0 && it.t !== items[i - 1].t + inc() * 60000;
        return '<button type="button" class="pill' + (on ? ' on' : '') + (gap ? ' gap' : '') + (short.has(it.k) ? ' short' : '') + '" data-k="' + it.k +
          '" data-ld="' + day + '" data-lm="' + it.min + '" aria-pressed="' + on + '"' +
          (locked ? ' disabled title="This stretch is shorter than ' + esc(M.fmtDuration(d)) + '"' : '') + '>' + M.fmtTime(it.min) + '</button>';
      }).join('');
      const dd = M.parseYmd(day);
      return '<div class="day">' +
        '<button type="button" class="day-head" data-day="' + day + '" title="Select all of ' + esc(M.fmtDay(day, true)) + '">' +
          '<span class="dow">' + M.DOW[dd.getUTCDay()] + '</span><span class="dom">' + dd.getUTCDate() + '</span>' +
        '</button>' +
        '<div class="pills">' + pills + '</div></div>';
    }).join('');

    return '<div class="main-head"><h2>When are you free?</h2><p class="muted">' + intro + '</p></div>' + durField +
      '<div class="days" style="--cols:' + days.length + '">' + cols + '</div>' +
      '<div class="bar">' +
        '<div class="progress"><div class="meter" id="meter"><span></span></div><span id="ptext" class="ptext"></span></div>' +
        '<div class="bar-actions">' +
          '<button type="button" class="btn ghost" data-act="clear" id="clear">Clear</button>' +
          '<button type="button" class="btn primary" data-act="continue" id="cont">Continue</button>' +
        '</div>' +
      '</div>';
  }

  function bindSelect() {
    const days = app.querySelector('.days');
    if (!days) return;
    M.drag.attach(days, {
      selector: '.pill:not(:disabled)',
      coords: (el) => [el.dataset.ld, Number(el.dataset.lm)],
      isOn: (el) => S.sel.has(el.dataset.k),
      set: (el, on) => setPill(el, on),
      onEnd: updateBar,
    });
    updateBar();
  }

  function setPill(el, on) {
    if (on) S.sel.add(el.dataset.k); else S.sel.delete(el.dataset.k);
    el.classList.toggle('on', on);
    el.setAttribute('aria-pressed', on);
    updateBar();
  }

  function updateBar() {
    const n = S.sel.size, need = needSlots();
    const meter = document.getElementById('meter');
    const text = document.getElementById('ptext');
    if (!meter) return;
    const short = shortSel();
    app.querySelectorAll('.pill').forEach((el) => el.classList.toggle('short', short.has(el.dataset.k)));
    meter.firstChild.style.width = Math.min(100, (n / need) * 100) + '%';
    meter.classList.toggle('full', canContinue());
    text.classList.toggle('warn', !!dur() && short.size > 0);
    text.innerHTML = !dur()
      ? '<span>Choose how much time you need</span>'
      : short.size
        ? '<span>Each stretch must be at least <b>' + esc(M.fmtDuration(dur())) + '</b>. Extend or remove the highlighted times.</span>'
        : n >= need
          ? icon('check') + '<span><b>' + n + '</b> slots selected</span>'
          : '<span><b>' + n + '</b> of ' + need + ' selected</span>';
    document.getElementById('cont').disabled = !canContinue();
    document.getElementById('clear').hidden = n === 0;
  }

  // ───────────── step 2: details ─────────────
  function detailsView() {
    const f = S.form;
    return '<div class="main-head"><h2>A few details</h2><p class="muted">This helps plan the meeting.</p></div>' +
      '<form class="form" id="details" novalidate>' +
        '<div class="field"><label for="f-name">Your name</label>' +
          '<input class="input" id="f-name" name="name" autocomplete="name" maxlength="80" value="' + esc(f.name) + '">' +
          '<span class="help" id="f-name-note"' + (renamed() ? '' : ' hidden') + '>A different name sends this as a separate response. Your earlier one (' + esc((S.saved || {}).name || '') + ') stays.</span></div>' +
        '<div class="field"><label for="f-email">Email</label>' +
          '<input class="input" id="f-email" name="email" type="email" autocomplete="email" maxlength="120" value="' + esc(f.email) + '">' +
          '<span class="help">You’ll get a confirmation with a link to change your times, and later your meeting time.</span></div>' +
        '<div class="field"><label for="f-topic">What would you like to talk about?</label>' +
          '<textarea class="input" id="f-topic" name="topic" rows="5" maxlength="4000" placeholder="Specific results you want to share, questions, anything you are stuck at?">' + esc(f.topic) + '</textarea></div>' +
        (S.formError ? '<div class="error" role="alert">' + esc(S.formError) + '</div>' : '') +
        '<div class="actions">' +
          '<button type="button" class="btn ghost" data-act="back">' + icon('left') + 'Back</button>' +
          '<button type="submit" class="btn primary" id="f-submit"' + (S.busy ? ' disabled' : '') + '>' + (S.busy ? 'Sending…' : submitLabel()) + '</button>' +
        '</div>' +
      '</form>';
  }

  // The server updates a response only for the same browser and the same name; another name is a new one.
  const normName = (x) => String(x || '').trim().replace(/\s+/g, ' ').toLowerCase();
  const renamed = () => !!S.saved && normName(S.form.name) !== '' && normName(S.form.name) !== normName(S.saved.name);
  const submitLabel = () => (renamed() ? 'Send as a new response' : S.saved ? 'Update response' : 'Submit');
  function bindDetails() {
    const form = document.getElementById('details');
    form.addEventListener('input', () => {
      readForm(); clearError();
      const note = document.getElementById('f-name-note'), btn = document.getElementById('f-submit');
      if (note) note.hidden = !renamed();
      if (btn && !S.busy) btn.textContent = submitLabel();
    });
    form.addEventListener('submit', (e) => { e.preventDefault(); submit(); });
    if (!S.form.name) document.getElementById('f-name').focus();
  }

  function readForm() {
    const form = document.getElementById('details');
    if (!form) return;
    S.form.name = form.elements.name.value;
    S.form.email = form.elements.email.value;
    S.form.topic = form.elements.topic.value;
  }

  async function submit() {
    readForm();
    const f = S.form;
    if (!f.name.trim()) return fail('Please enter your name.', 'f-name');
    if (!f.email.trim()) return fail('Please enter your email so you can get your meeting time.', 'f-email');
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(f.email.trim())) return fail('That email address doesn’t look right.', 'f-email');
    if (!f.topic.trim()) return fail('Please say what you would like to talk about.', 'f-topic');
    if (!canContinue()) { S.step = 'select'; S.formError = ''; render(); M.toast('Please check the time you need and your times.'); return; }
    S.busy = true; S.formError = ''; render();
    try {
      let id = (S.saved && S.saved.id) || M.store.get('meet-id');
      if (!id) { id = M.newId(); M.store.set('meet-id', id); }
      const res = await M.api.submit(S.week.id, {
        id: id, name: f.name.trim(), email: f.email.trim(), topic: f.topic.trim(), duration: f.duration, slots: Array.from(S.sel),
      });
      S.saved = res.response;
      M.store.set('meet-resp-' + S.week.id, res.response);
      M.store.set('meet-me', { name: f.name.trim(), email: f.email.trim() });
      S.step = 'done';
      S.justSubmitted = true;
      window.scrollTo(0, 0);
    } catch (e) {
      S.formError = e.message;
    }
    S.busy = false;
    render();
  }

  function fail(msg, fieldId) {
    S.formError = msg;
    render();
    const err = app.querySelector('.error');
    if (err) err.scrollIntoView({ block: 'nearest' });
    const field = fieldId && document.getElementById(fieldId);
    if (field) (field.matches('.seg') ? field.querySelector('button') : field).focus();
  }
  function clearError() {
    if (!S.formError) return;
    S.formError = '';
    const err = app.querySelector('.error');
    if (err) err.remove();
  }

  // ───────────── step 3: done ─────────────
  function doneView() {
    const r = S.saved;
    const days = new Set(Array.from(S.sel).map((k) => (S.view.get(k) || {}).date)).size;
    const who = hostName() || 'Your advisor';
    const head = S.justSubmitted
      ? '<h2>You’re all set' + (firstName() ? ', ' + esc(firstName()) : '') + '</h2><p class="muted">' + (M.DEMO ? 'Demo mode: no emails are sent. ' : 'We emailed you a copy with a link to change your times. ') + esc(who) + ' will email you once your meeting time is confirmed.</p>'
      : '<h2>You’ve already responded</h2><p class="muted">You can update your times or notes until sign-ups close.</p>';
    return '<div class="done">' +
      '<div class="done-icon">' + icon('check') + '</div>' + head +
      '<dl class="summary">' +
        '<div><dt>Name</dt><dd>' + esc(r.name) + '</dd></div>' +
        '<div><dt>Topic</dt><dd>' + esc(r.topic) + '</dd></div>' +
        '<div><dt>Time needed</dt><dd>' + esc(M.fmtDuration(r.duration)) + '</dd></div>' +
        '<div><dt>Available</dt><dd>' + S.sel.size + ' slot' + (S.sel.size === 1 ? '' : 's') + ' across ' + days + ' day' + (days === 1 ? '' : 's') + '</dd></div>' +
      '</dl>' +
      '<button type="button" class="btn" data-act="edit">Edit response</button>' +
      '<button type="button" class="linkbtn" data-act="notme">Not ' + esc(r.name) + '? Start a new response</button>' +
      '</div>';
  }

  // ───────────── actions ─────────────
  app.addEventListener('click', (e) => {
    const t = e.target.closest('[data-act], [data-day], [data-dur]');
    if (!t) return;
    if (t.dataset.day) return toggleDay(t.dataset.day);
    if (t.dataset.dur) {
      if (t.disabled) return;
      S.form.duration = Number(t.dataset.dur);
      const dropped = pruneSel();
      render();
      const again = app.querySelector('[data-dur="' + t.dataset.dur + '"]');
      if (again) again.focus();
      if (dropped) M.toast('Removed ' + dropped + ' time' + (dropped === 1 ? '' : 's') + ' in stretches shorter than ' + M.fmtDuration(S.form.duration) + '.');
      return;
    }
    switch (t.dataset.act) {
      case 'continue':
        if (canContinue()) { S.step = 'details'; S.formError = ''; render(); window.scrollTo(0, 0); }
        break;
      case 'clear':
        S.sel.clear(); render();
        break;
      case 'back':
        readForm(); S.step = 'select'; S.formError = ''; render();
        break;
      case 'edit':
        if (S.saved) loadSaved();
        S.justSubmitted = false; S.step = 'select'; render(); window.scrollTo(0, 0);
        break;
      case 'notme':
        M.store.del('meet-resp-' + S.week.id);
        M.store.del('meet-me');
        M.store.set('meet-id', M.newId());
        S.saved = null; S.justSubmitted = false; S.sel = new Set();
        S.form = { name: '', email: '', topic: '', duration: null };
        S.step = 'select'; render(); window.scrollTo(0, 0);
        break;
      case 'tz':
        readForm();
        S.viewTz = converted() ? hostTz() : M.browserTz();
        computeView();
        render();
        break;
    }
  });

  function toggleDay(d) {
    const pills = Array.from(app.querySelectorAll('.pill:not(:disabled)')).filter((p) => p.dataset.ld === d);
    if (!pills.length) return;
    const allOn = pills.every((p) => S.sel.has(p.dataset.k));
    pills.forEach((p) => setPill(p, !allOn));
  }

  start(); // last, so every helper above is defined before the first render
})();
