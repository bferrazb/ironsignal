'use strict';
/* Guided workout player: one exercise on screen at a time, with timers, rests, a muscle map and how-to help. */

const PL = { el: null, tick: null, wake: null, audio: null };

function plSteps(s) {
  const steps = [];
  for (let r = 0; r < s.rounds; r++) for (const e of s.tpl.exercises) steps.push({ e, r });
  return steps;
}
function plRest(s, i) {
  const st = s.steps, cur = st[i], nxt = st[i + 1];
  if (!nxt) return 0;
  const t = s.tpl;
  return nxt.r !== cur.r ? (t.restRound ?? 60) : (t.restEx ?? (t.kind === 'cal' ? 20 : 15));
}
const mmss = ms => { const t = Math.max(0, Math.round(ms / 1000)); return `${Math.floor(t / 60)}:${pad(t % 60)}`; };

function beep(freq = 880, dur = 0.12) {
  try {
    PL.audio ||= new (window.AudioContext || window.webkitAudioContext)();
    const a = PL.audio, o = a.createOscillator(), g = a.createGain();
    o.frequency.value = freq; o.type = 'sine'; g.gain.value = 0.12;
    o.connect(g); g.connect(a.destination); o.start(); o.stop(a.currentTime + dur);
    if (navigator.vibrate) navigator.vibrate(dur * 1000);
  } catch (e) { /* sound is optional */ }
}

function startProgram() {
  const s = ui.sess;
  s.manual = false; s.played = true; s.steps = plSteps(s); s.i = 0; s.phase = 'work';
  s.t0 = Date.now(); s.elapsed = 0; s.timer = null; s.done = {}; s.repLog = {};
  beep(660, 0.05);
  hideSheet();
  if (!PL.el) { PL.el = document.createElement('div'); PL.el.id = 'player'; document.body.appendChild(PL.el); }
  PL.el.hidden = false; document.body.style.overflow = 'hidden';
  try { navigator.wakeLock?.request('screen').then(w => PL.wake = w).catch(() => {}); } catch (e) { /* optional */ }
  plRender();
  clearInterval(PL.tick); PL.tick = setInterval(plTick, 250);
}
function plClose() {
  clearInterval(PL.tick); PL.tick = null;
  try { PL.wake?.release(); } catch (e) { /* ignore */ } PL.wake = null;
  if (PL.el) { PL.el.hidden = true; PL.el.innerHTML = ''; }
  document.body.style.overflow = '';
}

function plRender() {
  const s = ui.sess, st = s.steps, step = st[s.i];
  const segs = st.map((x, j) => `<i class="${j < s.i || (j === s.i && s.phase === 'rest') ? 'on' : j === s.i ? 'cur' : ''}"></i>`).join('');
  const top = `<div class="pl-top"><button class="icon" data-act="plEnd" aria-label="End workout">×</button>
    <div class="pl-clock"><span id="plClock">${mmss(s.elapsed)}</span><small>${esc(s.tpl.name)}</small></div>
    ${s.rounds > 1 ? `<span class="pill">Round ${Math.min(step?.r ?? s.rounds - 1, s.rounds - 1) + 1}/${s.rounds}</span>` : '<span style="width:40px"></span>'}</div>
    <div class="pl-segs">${segs}</div>`;
  let body = '';
  if (s.phase === 'end') {
    body = `<div class="pl-main pl-scroll"><span class="pill sig">${I.check}All sets done</span><h1 style="margin-top:10px">Nice work</h1>
      ${wrapUpHtml(s)}</div>
      <div class="pl-foot"><button class="primary full big-btn" data-act="plSave">Save workout</button></div>`;
  } else if (s.phase === 'rest') {
    const nx = st[s.i + 1], v = nx.e.variants ? nx.e.variants[s.variants[nx.e.id]] : nx.e;
    body = `<div class="pl-main center">
      <div class="sub">${st[s.i + 1] && st[s.i + 1].r !== step.r ? `Round ${step.r + 1} done · rest` : 'Rest'}</div>
      <div class="ring" style="--p:0"><svg viewBox="0 0 120 120"><circle cx="60" cy="60" r="54" class="bg"/><circle cx="60" cy="60" r="54" class="fg" id="plRing" pathLength="100"/></svg><b id="plCount">0:00</b></div>
      <div class="row" style="justify-content:center;gap:8px"><button class="sm" data-act="plLess">−15 s</button><button class="sm" data-act="plMore">+15 s</button><button class="sm ghost" data-act="plSkipRest">Skip rest</button></div>
      <div class="pl-next"><div class="sub">Up next${nx.r !== step.r ? ` · round ${nx.r + 1}` : ''}</div><div class="mid">${esc(exName(nx.e, s.variants[nx.e.id]))}</div><div class="small">${exTarget(nx.e, s.variants[nx.e.id])}</div></div>
    </div>
    <div class="pl-foot"><button class="primary full big-btn" data-act="plSkipRest">I'm ready</button></div>`;
  } else {
    const e = step.e, vi = s.variants[e.id], v = e.variants ? e.variants[vi] : e, name = exName(e, vi), mv = moveFor(name);
    const timed = e.unit === 'sec';
    const tgt = s.repLog[e.id]?.[step.r] ?? (e.ladder ? v.reps : null);
    body = `<div class="pl-main">
      <div class="sub">Exercise ${s.tpl.exercises.indexOf(e) + 1} of ${s.tpl.exercises.length}${e.shoulder ? ' · <span class="warn">easy on the shoulder</span>' : ''}</div>
      <h1 class="pl-name">${esc(name)}</h1>
      <div class="row" style="gap:6px;flex-wrap:wrap">${s.tpl.kind === 'kb' ? `<span class="pill ${e.light ? '' : 'sig'}">${I.bell}${exBell(e, s)} ${state.bellUnit}${e.light ? ' · light' : ''}</span>` : ''}${e.optional ? '<span class="pill hot">Optional</span>' : ''}${v.side ? `<span class="pill">${esc(v.side)}</span>` : ''}</div>
      ${e.note ? `<div class="small">${esc(e.note)}</div>` : ''}
      <div class="pl-visual">
        ${mv ? `<div class="pl-fig" data-fig><canvas class="fig" id="plFig" aria-label="3D demo of ${esc(name)}. Drag to rotate."></canvas><span class="hint">Drag to rotate · double-tap to reset</span><button class="pill howto" data-act="howTo" data-name="${esc(name)}">How to</button></div>` : ''}
        <div class="pl-target">
          <div class="pl-num">${timed ? `<div class="ring sm-ring" style="margin:0 auto"><svg viewBox="0 0 120 120"><circle cx="60" cy="60" r="54" class="bg"/><circle cx="60" cy="60" r="54" class="fg" id="plRing" pathLength="100"/></svg><b id="plCount">${v.reps * (e.side === 'each side' ? 2 : 1)}s</b></div><div class="sub" id="plSide">${e.side === 'each side' ? 'Right side first' : ''}</div>`
            : `<div class="pl-reps gradtext">${v.reps}</div><div class="sub">${e.min ? `reps (${e.min} to ${v.reps})` : 'reps'}${v.side ? ' ' + esc(v.side) : ''}</div>`}</div>
          ${mv ? `<div class="pl-mmap">${muscleMap(mv.pri, mv.sec)}</div>` : '<div></div>'}
        </div>
      </div>
      ${e.ladder && !timed ? `<div class="row between pl-stepper"><span class="sub">Reps you did</span><div class="row" style="gap:6px"><button class="sm" data-act="plRep" data-d="-1">−</button><b id="plRepV">${tgt}</b><button class="sm" data-act="plRep" data-d="1">+</button></div></div>` : ''}
    </div>
    <div class="pl-foot">
      ${timed ? `<button class="primary full big-btn" data-act="plTimer" id="plTimerBtn">${s.timer ? (s.timer.paused ? 'Resume' : 'Pause') : (s.tpl.kind === 'mobility' ? 'Start stretch' : 'Start hold')}</button>`
        : `<button class="primary full big-btn" data-act="plDone">Complete set</button>`}
      <div class="row between" style="margin-top:6px"><button class="sm ghost" data-act="plBack" ${s.i === 0 ? 'disabled' : ''}>‹ Back</button>
        <span class="small">Exercise ${s.tpl.exercises.indexOf(step.e) + 1}/${s.tpl.exercises.length} ${s.rounds > 1 ? ` · round ${step.r + 1}/${s.rounds}` : ''}</span><button class="sm ghost" data-act="plSkip">Skip ›</button></div>
    </div>`;
  }
  PL.el.innerHTML = `<div class="pl-wrap">${top}${body}</div>${s.confirmEnd ? `<div class="pl-confirm"><div class="card"><h2>End workout?</h2>
    <p class="sub">You've done ${Object.values(s.done).flat().filter(Boolean).length} of ${st.length} sets.</p>
    <button class="primary full" data-act="plFinishEarly">Save what I did</button>
    <button class="ghost full" style="margin-top:8px" data-act="plKeep">Keep going</button>
    <button class="danger full" style="margin-top:8px" data-act="plDiscard">Discard workout</button></div></div>` : ''}`;
  const fig = $('#plFig');
  if (fig) { const mv = moveFor(exName(step.e, s.variants[step.e.id])); animateFigure(fig, mv.m, { hot: hotGroups(mv), other: () => !!s.timer?.switched }); } // shows the other side once the timer says switch
  plTick();
}

function plTick() {
  const s = ui.sess; if (!s || !s.steps || !PL.el || PL.el.hidden) return;
  s.elapsed = Date.now() - s.t0;
  const c = $('#plClock'); if (c) c.textContent = mmss(s.elapsed);
  const ring = $('#plRing'), cnt = $('#plCount');
  const run = s.phase === 'rest' ? s.rest : s.timer;
  if (!run) return;
  const total = run.total, left = run.paused ? run.left : run.end - Date.now();
  if (cnt) cnt.textContent = s.phase === 'rest' ? mmss(left) : `${Math.max(0, Math.ceil(left / 1000))}s`;
  if (ring) ring.style.strokeDashoffset = String(100 - clamp((1 - left / total) * 100, 0, 100));
  const secLeft = Math.ceil(left / 1000);
  if (run.both && !run.switched && !run.paused && left <= total / 2) { run.switched = true; beep(880, 0.2); const sd = $('#plSide'); if (sd) sd.textContent = 'Switch sides'; }
  if (!run.paused && secLeft <= 3 && secLeft > 0 && run.lastBeep !== secLeft) { run.lastBeep = secLeft; beep(660, 0.08); }
  if (!run.paused && left <= 0) {
    beep(990, 0.25);
    if (s.phase === 'rest') { s.rest = null; s.i++; s.phase = 'work'; plRender(); }
    else { s.timer = null; plComplete(); }
  }
}

function plComplete() {
  const s = ui.sess, step = s.steps[s.i], e = step.e;
  (s.done[e.id] ||= [])[step.r] = true;
  if (e.ladder) {
    const v = e.unit === 'sec' ? e.reps : (s.repLog[e.id]?.[step.r] ?? e.reps);
    (s.repLog[e.id] ||= [])[step.r] = v;
    s.reps[e.id] = Math.min(...s.repLog[e.id].filter(x => x != null));
  }
  plAdvance();
}
function plAdvance() {
  const s = ui.sess;
  if (s.i >= s.steps.length - 1) { s.phase = 'end'; s.rest = null; plRender(); beep(880, 0.3); return; }
  const r = plRest(s, s.i);
  if (r > 0) { s.phase = 'rest'; s.rest = { total: r * 1000, end: Date.now() + r * 1000 }; }
  else { s.i++; s.phase = 'work'; }
  plRender();
}

Object.assign(ACT, {
  startProgram,
  howTo(el) {
    const name = el.dataset.name, mv = moveFor(name); if (!mv) return;
    const inPlayer = PL.el && !PL.el.hidden;
    const back = ui.sheet;
    ui.helpBack = inPlayer ? null : back;
    openSheet(() => `<h2>${esc(name)}</h2>
      <div class="fig-box" data-fig><canvas class="fig" id="helpFig" style="width:100%;height:280px;display:block"></canvas><span class="hint">Drag to rotate · double-tap to reset</span></div>
      <div class="row" style="gap:12px;margin-top:6px"><div style="width:42%">${muscleMap(mv.pri, mv.sec)}</div>
        <div class="small"><span class="good">●</span> Main muscles<br><span class="info">●</span> Also working</div></div>
      <h3>How to do it</h3>
      <ol class="cues">${mv.cues.map(c => `<li>${esc(c)}</li>`).join('')}</ol>
      <div class="msg warn"><b>Avoid:</b> ${esc(mv.avoid)}</div>
      <div class="sticky-foot"><button class="primary full" data-act="helpClose">Got it</button></div>`);
    $('#sheet').classList.add('over');
    animateFigure($('#helpFig'), mv.m, { hot: hotGroups(mv) });
  },
  helpClose() {
    $('#sheet').classList.remove('over');
    if (ui.helpBack) { const b = ui.helpBack; ui.helpBack = null; openSheet(b); } else hideSheet();
  },
  plDone() { plComplete(); },
  plSkip() { const s = ui.sess; s.timer = null; plAdvance(); },
  plBack() { const s = ui.sess; s.timer = null; s.rest = null; s.phase = 'work'; s.i = Math.max(0, s.i - 1); plRender(); },
  plRep(el) {
    const s = ui.sess, step = s.steps[s.i], e = step.e;
    const cur = s.repLog[e.id]?.[step.r] ?? e.reps;
    (s.repLog[e.id] ||= [])[step.r] = Math.max(0, cur + +el.dataset.d);
    $('#plRepV').textContent = s.repLog[e.id][step.r];
  },
  plTimer() {
    const s = ui.sess, e = s.steps[s.i].e, both = e.side === 'each side', v = e.reps * 1000 * (both ? 2 : 1);
    if (!s.timer) s.timer = { total: v, end: Date.now() + v, both };
    else if (s.timer.paused) { s.timer.end = Date.now() + s.timer.left; s.timer.paused = false; }
    else { s.timer.left = s.timer.end - Date.now(); s.timer.paused = true; }
    $('#plTimerBtn').textContent = s.timer.paused ? 'Resume' : 'Pause';
  },
  plLess() { const r = ui.sess.rest; if (r) { r.end = Math.max(Date.now() + 1000, r.end - 15000); } },
  plMore() { const r = ui.sess.rest; if (r) { r.end += 15000; r.total += 15000; } },
  plSkipRest() { const s = ui.sess; s.rest = null; s.i++; s.phase = 'work'; plRender(); },
  plEnd() { ui.sess.confirmEnd = true; plRender(); },
  plKeep() { ui.sess.confirmEnd = false; plRender(); },
  plDiscard() { plClose(); ui.sess = null; render(); toast('Workout discarded'); },
  plFinishEarly() { const s = ui.sess; s.confirmEnd = false; s.phase = 'end'; s.rest = null; s.timer = null; plRender(); },
  plSave() { const s = ui.sess; s.elapsed = Date.now() - s.t0; plClose(); saveSession(); },
});
