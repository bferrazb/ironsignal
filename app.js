'use strict';
/*
  IronSignal: a private weight, food and training tracker.
  Everything is stored in this browser's localStorage. Nothing is sent to the app's author.
  Network calls go straight from the device to: Open Food Facts (barcodes), USDA FoodData Central
  (food search) and, only if the user adds their own key, the Claude API (meal text parsing).
*/
const APP_VERSION = '0.9.1';
const STORE_KEY = 'ironsignal.v1';
const KCAL_PER_KG = 7700;
const LB = 2.20462;
const CLAUDE_MODEL = 'claude-haiku-5-5';

/* ---------------- helpers ---------------- */
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const uid = () => Math.random().toString(36).slice(2, 10);
const pad = n => String(n).padStart(2, '0');
const ymd = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const todayStr = () => ymd(new Date());
const parseD = s => new Date(s + 'T12:00:00');
const addDays = (s, n) => { const d = parseD(s); d.setDate(d.getDate() + n); return ymd(d); };
const daysBetween = (a, b) => Math.round((parseD(b) - parseD(a)) / 86400000);
const r50 = n => Math.round(n / 50) * 50;
const r5 = n => Math.round(n / 5) * 5;
const clamp = (n, a, b) => Math.min(Math.max(n, a), b);
const fmtDay = s => parseD(s).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
const fmtNum = (n, d = 0) => (n == null || isNaN(n)) ? '-' : Number(n).toLocaleString(undefined, { maximumFractionDigits: d, minimumFractionDigits: d });
const num = v => { const n = parseFloat(String(v ?? '').replace(',', '.')); return isNaN(n) ? null : n; };
const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const WEEK_ORDER = [1, 2, 3, 4, 5, 6, 0];
const avg = a => a.length ? a.reduce((x, y) => x + y, 0) / a.length : null;

function toast(msg) {
  const t = $('#toast'); t.textContent = msg; t.classList.add('show');
  clearTimeout(toast._t); toast._t = setTimeout(() => t.classList.remove('show'), 2200);
}

/* ---------------- workouts ----------------
  The built-in workouts live here, in the code, so an app update changes them for everyone.
  Your save only keeps the ones you edited in Me > Workouts (state.edits, by id). */
const WORKOUTS = deepFreeze([
  { id: 'warmup', name: 'Warm-up', kind: 'warmup', rounds: 1, exercises: [
    { id: 'w-squat', name: 'Bodyweight squats', reps: 15 },
    { id: 'w-push', name: 'Push-ups', reps: 10 },
  ] },
  { id: 'kb', name: 'Kettlebell strength', kind: 'kb', rounds: 2,
    note: 'Longer sets with a short rest after each exercise. Start on the light bell and build from 2 rounds to 3. Stop any move that bothers your shoulder.',
    exercises: [
      { id: 'kb-swing', name: 'Front swings', reps: 50, side: 'per arm' },
      { id: 'kb-ct', name: 'Clean and thruster', reps: 20, side: 'per arm', shoulder: true },
      { id: 'kb-snatch', name: 'Snatch', reps: 20, side: 'per arm', shoulder: true },
      { id: 'kb-squat', name: 'Squat', variants: [{ name: 'Goblet squat', reps: 30, side: '' }, { name: 'Offset squat', reps: 20, side: 'per arm' }] },
      { id: 'kb-row', name: 'Row', reps: 20, side: 'per arm' },
      { id: 'kb-halo', name: 'Halos', reps: 20, side: 'each side', shoulder: true },
      { id: 'kb-upper', name: 'Uppercuts', reps: 20, side: 'each side' },
      { id: 'kb-pull', name: 'Pullover', reps: 30, side: 'two hands', shoulder: true },
    ] },
  { id: 'kbx', name: 'Kettlebell circuit', kind: 'kb', rounds: 5, heavy: true, restEx: 0, restRound: 90,
    note: 'One round = all 11 exercises back to back with no rest. Then rest 1 to 2 minutes and start the next round. Heavy bell unless marked light.',
    exercises: [
      { id: 'x-row', name: 'Two-hand rows', reps: 5, side: 'two hands' },
      { id: 'x-clean', name: 'Two-hand cleans', reps: 5, side: 'two hands' },
      { id: 'x-swing', name: 'Swings', reps: 10, side: 'two hands' },
      { id: 'x-goblet', name: 'Goblet squats', reps: 5 },
      { id: 'x-thruster', name: 'Two-hand thrusters', reps: 5, side: 'two hands', light: true, optional: true, shoulder: true, note: 'Optional: only if the shoulder feels good today. Skip it otherwise.' },
      { id: 'x-curl', name: 'Bicep curls', reps: 5, light: true },
      { id: 'x-tri', name: 'Overhead tricep extensions', reps: 5, light: true, shoulder: true },
      { id: 'x-pull', name: 'Pullovers', reps: 5, shoulder: true },
      { id: 'x-halo', name: 'Alternating halos', reps: 10, light: true, shoulder: true },
      { id: 'x-upper', name: 'Uppercuts', reps: 10, side: 'alternating', light: true, note: 'Bell held in both hands (or no bell), alternating sides. Fast and snappy.' },
      { id: 'x-push', name: 'Push-ups', reps: 10 },
    ] },
  { id: 'cal', name: 'Calisthenics (no bar)', kind: 'cal', rounds: 3,
    note: 'Straight after kettlebells while you are warm. 8 to 12 reps each. Hit 12 clean reps on every round twice in a row and the app offers the next harder version.',
    exercises: [
      { id: 'c-row', min: 8, reps: 12, level: 0, ladder: ['Table rows, knees bent', 'Table rows, legs straight', 'Table rows, feet elevated', 'Single-arm table rows'],
        note: 'Lie under a sturdy table, grip the edge, pull your chest up. No table: towel door rows or floor Y-T-W raises.' },
      { id: 'c-push', min: 8, reps: 12, level: 1, ladder: ['Incline push-ups', 'Push-ups', 'Diamond push-ups', 'Archer push-ups'] },
      { id: 'c-lunge', min: 8, reps: 12, level: 0, side: 'per leg', ladder: ['Reverse lunges', 'Walking lunges', 'Bulgarian split squats', 'Assisted shrimp squats'] },
      { id: 'c-dip', min: 8, reps: 12, level: 0, shoulder: true, ladder: ['Chair dips, knees bent', 'Chair dips, legs straight'],
        note: 'Keep them shallow: elbows no lower than 90 degrees. Skip if the shoulder complains.' },
      { id: 'c-core', min: 8, reps: 12, level: 0, ladder: ['Dead bugs', 'Lying leg raises', 'Lying leg raises, slow lower'] },
      { id: 'c-hollow', min: 20, reps: 40, unit: 'sec', level: 0, ladder: ['Tuck hollow hold', 'Single-leg hollow hold', 'Hollow hold', 'Hollow hold, arms overhead'] },
    ] },
  { id: 'tkd-legs', name: 'Taekwondo leg strength', kind: 'legs', rounds: 2, restEx: 10, restRound: 60,
    note: 'Slow control for higher, cleaner kicks. Hold a chair or a wall. Start with 2 rounds and 15 second holds, then build to 3 rounds and 30 seconds. Skip it on Taekwondo days so your legs are fresh.',
    exercises: [
      { id: 'tl-front', name: 'Front leg raise hold', reps: 15, unit: 'sec', side: 'each side' },
      { id: 'tl-side', name: 'Side kicks', reps: 10, side: 'per leg', note: 'Slow and clean, through the chamber every time.' },
      { id: 'tl-sidehold', name: 'Side kick hold', reps: 15, unit: 'sec', side: 'each side', note: 'This is the 10th kick, held.' },
      { id: 'tl-round', name: 'Roundhouse chamber hold', reps: 15, unit: 'sec', side: 'each side' },
      { id: 'tl-bal', name: 'Balance reaches', reps: 5, side: 'per leg', note: 'One rep = front, side and back.' },
    ] },
  { id: 'mob-bjj', name: 'BJJ day stretch', kind: 'mobility', rounds: 1, restEx: 5, restRound: 0,
    note: 'Do it right before class. Short holds and easy movement for hips, shoulders, back and neck, so you feel loose without losing strength. Keep the shoulder moves gentle.',
    exercises: [
      { id: 'mb-hips', name: 'Hip circles', reps: 30, unit: 'sec' },
      { id: 'mb-squat', name: 'Deep squat hold', reps: 30, unit: 'sec' },
      { id: 'mb-rot', name: 'Lunge and rotate', reps: 30, unit: 'sec', side: 'each side', shoulder: true },
      { id: 'mb-lunge', name: 'Low lunge hip stretch', reps: 25, unit: 'sec', side: 'each side' },
      { id: 'mb-fly', name: 'Butterfly stretch', reps: 30, unit: 'sec' },
      { id: 'mb-sh', name: 'Shoulder circles', reps: 30, unit: 'sec', shoulder: true },
      { id: 'mb-cross', name: 'Cross-body shoulder stretch', reps: 20, unit: 'sec', side: 'each side', shoulder: true },
      { id: 'mb-cat', name: 'Cat-cow', reps: 40, unit: 'sec' },
      { id: 'mb-neck', name: 'Neck half circles', reps: 30, unit: 'sec' },
    ] },
  { id: 'mob-tkd', name: 'Taekwondo day stretch', kind: 'mobility', rounds: 1, restEx: 5, restRound: 0,
    note: 'Do it right before class. All of it is moving, with no long holds, so your kicks keep their speed and your legs stay fresh.',
    exercises: [
      { id: 'mt-knee', name: 'Knee raises', reps: 30, unit: 'sec' },
      { id: 'mt-front', name: 'Front leg swings', reps: 20, unit: 'sec', side: 'each side' },
      { id: 'mt-side', name: 'Side leg swings', reps: 20, unit: 'sec', side: 'each side' },
      { id: 'mt-back', name: 'Back leg swings', reps: 20, unit: 'sec', side: 'each side' },
      { id: 'mt-open', name: 'Hip openers', reps: 40, unit: 'sec' },
      { id: 'mt-lunge', name: 'Side lunges', reps: 40, unit: 'sec' },
      { id: 'mt-kick', name: 'Slow front kicks', reps: 20, unit: 'sec', side: 'each side', note: 'Half height, slow, under control.' },
    ] },
  { id: 'stretch', name: 'Deep stretch', kind: 'mobility', rounds: 1, restEx: 5, restRound: 0,
    note: 'For days without class. Longer holds for hamstrings, hips, glutes and shoulders. Breathe slowly and ease deeper on each breath out. Never bounce or force it.',
    exercises: [
      { id: 'st-fold', name: 'Standing forward fold', reps: 60, unit: 'sec' },
      { id: 'st-wide', name: 'Wide-leg forward fold', reps: 60, unit: 'sec' },
      { id: 'st-tri', name: 'Triangle pose', reps: 45, unit: 'sec', side: 'each side' },
      { id: 'st-lunge', name: 'Low lunge hip stretch', reps: 60, unit: 'sec', side: 'each side' },
      { id: 'st-quad', name: 'Standing quad stretch', reps: 45, unit: 'sec', side: 'each side' },
      { id: 'st-seat', name: 'Seated forward fold', reps: 60, unit: 'sec' },
      { id: 'st-fly', name: 'Butterfly stretch', reps: 60, unit: 'sec' },
      { id: 'st-four', name: 'Figure four stretch', reps: 60, unit: 'sec', side: 'each side' },
      { id: 'st-cross', name: 'Cross-body shoulder stretch', reps: 45, unit: 'sec', side: 'each side', shoulder: true },
      { id: 'st-otri', name: 'Overhead tricep stretch', reps: 30, unit: 'sec', side: 'each side', shoulder: true },
      { id: 'st-child', name: 'Child pose', reps: 60, unit: 'sec' },
    ] },
]);
function deepFreeze(o) { Object.values(o).forEach(v => v && typeof v === 'object' && deepFreeze(v)); return Object.freeze(o); }
const workouts = () => WORKOUTS.map(t => state.edits[t.id] || t);
const tplById = id => workouts().find(t => t.id === id);
/* the copy you edit in Me > Workouts: made on your first change */
function editable(i) { const t = workouts()[i]; return (state.edits[t.id] ||= structuredClone(t)); }
function examplePlan() {
  const bjj = { am: [{ tpl: 'warmup' }, { tpl: 'kb', rounds: 1 }, { tpl: 'tkd-legs', rounds: 2 }, { tpl: 'mob-bjj', optional: 'Right before class' }], pm: 'BJJ' };
  const full = { am: [{ tpl: 'warmup' }, { tpl: 'kbx', rounds: 5 }, { tpl: 'tkd-legs', rounds: 2 }, { tpl: 'stretch' }], pm: '' };
  return {
    0: { am: [{ tpl: 'stretch', optional: 'Optional: easy recovery stretch' }], pm: '' },
    1: structuredClone(bjj), 2: structuredClone(full), 3: structuredClone(bjj),
    4: { am: [{ tpl: 'warmup' }, { tpl: 'kb', rounds: 2 }, { tpl: 'cal', rounds: 3, optional: 'Skip if doing Taekwondo tonight' }, { tpl: 'mob-tkd', optional: 'Right before class, if you go tonight' }, { tpl: 'stretch', optional: 'If you skip class' }], pm: 'Taekwondo (optional)' },
    5: structuredClone(bjj), 6: structuredClone(full),
  };
}
/* 0.8: a stretch for each kind of day, and leg strength away from Taekwondo days. Runs once on an older save,
   and only touches days that still hold the plain stretch. */
function dayStretches(s) {
  if (s.meta.dayStretch) return s;
  s.meta.dayStretch = true;
  const tkd = Object.values(s.plan).some(p => /taekwondo|tkd/i.test(p.pm));
  for (const pl of Object.values(s.plan)) {
    const i = pl.am.findIndex(x => x.tpl === 'stretch'); if (i < 0 || pl.am.some(x => ['tkd-legs', 'mob-bjj', 'mob-tkd'].includes(x.tpl))) continue;
    const trains = pl.am.some(x => ['kb', 'kbx', 'cal'].includes(x.tpl)), legs = tkd && trains ? [{ tpl: 'tkd-legs', rounds: 2 }] : [];
    if (/bjj|jiu/i.test(pl.pm)) pl.am.splice(i, 1, ...legs, { tpl: 'mob-bjj', optional: 'Right before class' });
    else if (/taekwondo|tkd/i.test(pl.pm)) pl.am.splice(i, 1, { tpl: 'mob-tkd', optional: /optional/i.test(pl.pm) ? 'Right before class, if you go tonight' : 'Right before class' }, ...(/optional/i.test(pl.pm) ? [{ tpl: 'stretch', optional: 'If you skip class' }] : []));
    else if (!pl.pm) pl.am.splice(i, 0, ...legs);
  }
  return s;
}
function emptyPlan() { const p = {}; for (let i = 0; i < 7; i++) p[i] = { am: [], pm: '' }; return p; }
function exampleSupplements() {
  return [
    { id: uid(), name: 'Omega-3', dose: '1,300 mg', max: 1 },
    { id: uid(), name: 'Vitamin C', dose: '1,000 mg', max: 1 },
    { id: uid(), name: 'Magnesium', dose: '250 mg', max: 1 },
    { id: uid(), name: 'Vitamin D', dose: '1,000 IU per pill', max: 2 },
    { id: uid(), name: 'Collagen', dose: '6,000 mg', max: 1, optional: true },
    { id: uid(), name: 'Creatine', dose: '5 g (one scoop)', max: 1 },
  ];
}
function blank() {
  return {
    v: 2, profile: null, targets: null, weights: [], food: {}, recent: [], supplements: [], suppLog: {},
    edits: {}, plan: emptyPlan(), sessions: [], levels: {}, bells: [15, 35], bellUnit: 'lb', currentBell: 15,
    meals: [], water: {}, keys: { usda: '', anthropic: '' }, meta: { created: todayStr(), lastBackup: null },
  };
}

/* ---------------- storage ---------------- */
let state = load();
pruneLabels();
save();
state.skin = ['pilot_a', 'pilot_f'].includes(state.skin) ? 'pilot_a' : 'pilot_b'; // Girl or Guy. Older saves had other figures
delete state.hair;
delete state.meta.egg;
setFigureSkin(state.skin);
/* full labels (extra nutrients, ingredients, allergens) are kept only for today's foods */
function pruneLabels() {
  const t = todayStr(); let changed = false;
  for (const [d, list] of Object.entries(state.food || {})) {
    if (d >= t) continue;
    for (const e of list) if (e.nx || e.info) { delete e.nx; delete e.info; changed = true; }
  }
  for (const r of state.recent || []) if (r.info || r.per100?.nx) { delete r.info; if (r.per100) delete r.per100.nx; changed = true; }
  return changed;
}
function load() {
  try {
    const raw = localStorage.getItem(STORE_KEY), s = JSON.parse(raw);
    if (s && s.v) {
      if (s.v < 2) localStorage.setItem(STORE_KEY + '.before-0.5', raw); // untouched copy, just in case
      return dayStretches(upgrade(Object.assign(blank(), s)));
    }
  } catch (e) { /* fall through */ }
  return dayStretches(blank());
}
/* Bring a save from an older version up to date. Before 0.5 every save held its own copy of each
   workout, so each workout change needed a fix-up. Those copies are dropped: workouts come from WORKOUTS. */
function upgrade(s) {
  if (s.v >= 2) return s;
  for (const k of ['templates', 'checkins', 'recentMeals']) delete s[k];
  for (const k of ['creatine', 'stretch2', 'kbNames', 'kbx2h', 'kbxRest', 'kbx', 'sundayRest']) delete s.meta[k];
  const ids = new Set(WORKOUTS.map(t => t.id));
  for (const [day, pl] of Object.entries(s.plan)) {
    const was = pl.am.map(x => x.tpl).join();
    if (day === '0' && was === 'warmup,kb,stretch-long' && !pl.pm) pl.am = [{ tpl: 'stretch', optional: 'Optional: easy recovery stretch' }];
    if ((day === '2' || day === '6') && was === 'warmup,kb,cal,stretch') pl.am = [{ tpl: 'warmup' }, { tpl: 'kbx', rounds: 5 }, { tpl: 'stretch' }];
    pl.am = pl.am.map(x => x.tpl === 'stretch-long' ? { ...x, tpl: 'stretch' } : x)
      .filter((x, i, all) => ids.has(x.tpl) && all.findIndex(y => y.tpl === x.tpl) === i);
  }
  if (s.supplements.some(x => x.name === 'Omega-3' && x.dose === '1,300 mg') && !s.supplements.some(x => /creatine/i.test(x.name)))
    s.supplements.push({ id: uid(), name: 'Creatine', dose: '5 g (one scoop)', max: 1 });
  s.v = 2;
  return s;
}
function save() {
  try { localStorage.setItem(STORE_KEY, JSON.stringify(state)); }
  catch (e) { toast('Could not save. Is storage full?'); }
}
if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});

/* ---------------- units ---------------- */
const imperial = () => state.profile?.units === 'imperial';
const bodyUnit = () => imperial() ? 'lb' : 'kg';
const toDisp = kg => imperial() ? kg * LB : kg;
const fromDisp = v => imperial() ? v / LB : v;
const wFmt = (kg, d = 1) => kg == null ? '-' : `${fmtNum(toDisp(kg), d)} ${bodyUnit()}`;

/* ---------------- maths ---------------- */
function ageYears() { return new Date().getFullYear() - (state.profile.birthYear || 1990); }
function bmr(kg) {
  const p = state.profile;
  return 10 * kg + 6.25 * p.heightCm - 5 * ageYears() + (p.sex === 'f' ? -161 : 5);
}
function sortedWeights() { return [...state.weights].sort((a, b) => a.date < b.date ? -1 : 1); }
/* Exponentially smoothed trend, time-aware, so daily water swings do not dominate. */
function trendSeries() {
  let t = null, prev = null;
  return sortedWeights().map(e => {
    if (t == null) t = e.kg;
    else { const g = Math.max(1, daysBetween(prev, e.date)); t += (1 - Math.pow(0.9, g)) * (e.kg - t); }
    prev = e.date;
    return { date: e.date, kg: e.kg, trend: t };
  });
}
function currentKg() { const s = trendSeries(); return s.length ? s.at(-1).trend : state.profile.startKg; }
/* Linear regression of raw weigh-ins over a window: slope in kg per day. */
function weightSlope(days = 21) {
  const end = todayStr(), start = addDays(end, -days);
  const pts = state.weights.filter(w => w.date > start).map(w => ({ x: daysBetween(start, w.date), y: w.kg }));
  if (pts.length < 5) return null;
  const xs = pts.map(p => p.x), span = Math.max(...xs) - Math.min(...xs);
  if (span < 7) return null;
  const mx = avg(xs), my = avg(pts.map(p => p.y));
  let sxy = 0, sxx = 0;
  for (const p of pts) { sxy += (p.x - mx) * (p.y - my); sxx += (p.x - mx) ** 2; }
  return { slope: sxx ? sxy / sxx : 0, n: pts.length, span };
}
function formulaTdee() { return bmr(currentKg()) * state.profile.activity; }
function calFloor() { return Math.max(state.profile.sex === 'f' ? 1200 : 1500, r50(bmr(currentKg()))); }
function safeRate() { return Math.min(state.profile.rateKg, currentKg() * 0.01); }
function dailyDeficit() { return currentKg() > state.profile.goalKg ? safeRate() * KCAL_PER_KG / 7 : 0; }
function targetFrom(tdee) { return Math.max(calFloor(), r50(tdee - dailyDeficit())); }
function proteinTarget() { return r5(state.profile.goalKg * 2); }

function dayTotals(d) {
  return (state.food[d] || []).reduce((a, e) => ({ kcal: a.kcal + e.kcal, p: a.p + e.p, c: a.c + e.c, f: a.f + e.f }), { kcal: 0, p: 0, c: 0, f: 0 });
}
/* Complete days only (yesterday backwards) with a realistic amount logged. */
function loggedDays(n) {
  const out = [];
  for (let i = 1; i <= n; i++) { const d = addDays(todayStr(), -i); const t = dayTotals(d); if (t.kcal >= 800) out.push({ d, ...t }); }
  return out;
}
function adaptiveTdee() {
  const ws = weightSlope(21); if (!ws) return null;
  const L = loggedDays(21); if (L.length < 10) return null;
  const intake = avg(L.map(x => x.kcal));
  const b = bmr(currentKg());
  return { tdee: clamp(intake - ws.slope * KCAL_PER_KG, b * 1.1, b * 2.5), intake, days: L.length };
}
function weeklyRate() { const ws = weightSlope(21); return ws ? -ws.slope * 7 : null; } // positive = losing

/* ---------------- recommendations ---------------- */
function analysis() {
  const p = state.profile, tg = state.targets, out = { msgs: [], suggested: null, why: '' };
  const kg = currentKg(), rate = weeklyRate(), ad = adaptiveTdee();
  const L14 = loggedDays(14);
  const push = (tone, text) => out.msgs.push({ tone, text });

  if (kg <= p.goalKg) push('good', `Goal reached: trend weight ${wFmt(kg)}. Consider moving to maintenance (set pace to 0 in Me > Profile).`);
  else if (p.milestoneKg && kg <= p.milestoneKg) push('good', `Milestone passed: you are under ${wFmt(p.milestoneKg, 0)}. Next stop ${wFmt(p.goalKg, 0)}.`);

  if (rate == null) {
    push('info', 'Weigh in most mornings (after the bathroom, before food). Pace and recommendations start after about a week of weigh-ins.');
  } else {
    const pct = rate / kg * 100;
    const rTxt = `${wFmt(Math.abs(rate), 2)}/week`;
    if (pct > 1.0) {
      push('warn', `You are losing ${rTxt} (${fmtNum(pct, 1)}% of body weight), faster than the 1% safety limit. Eat about 150 to 200 kcal more per day, mostly on training days, to protect muscle and performance.`);
      out.suggested = r50(tg.kcal + 150); out.why = 'Losing faster than 1% per week';
    } else if (pct >= 0.2) {
      push('good', `On pace: losing ${rTxt} (${fmtNum(pct, 1)}% of body weight per week).`);
    } else if (L14.length >= 10) {
      push('warn', `Progress has slowed (${rate >= 0 ? 'losing' : 'gaining'} ${rTxt}) with consistent logging. Try about 150 kcal less per day, or add a daily 30 minute walk.`);
      out.suggested = Math.max(calFloor(), r50(tg.kcal - 150)); out.why = 'Weight trend has stalled';
    } else {
      push('info', `Weight is about flat, but only ${L14.length} of the last 14 days have a full food log. Log every day for a week before changing anything.`);
    }
  }

  if (ad) {
    const sug = targetFrom(ad.tdee);
    if (Math.abs(sug - tg.kcal) >= 100) {
      out.suggested = sug; out.why = `Your real daily burn looks like about ${fmtNum(r50(ad.tdee))} kcal (from ${ad.days} logged days and your weight trend)`;
    }
  }
  if (out.suggested != null && Math.abs(out.suggested - tg.kcal) < 50) out.suggested = null;

  const L7 = loggedDays(7);
  if (L7.length >= 4) {
    const ap = avg(L7.map(x => x.p));
    if (ap < tg.protein * 0.85) push('warn', `Protein is averaging ${fmtNum(ap)} g vs a ${tg.protein} g target. Add a protein source to each meal; it is what protects muscle while cutting.`);
  }

  const wDays = Array.from({ length: 7 }, (_, i) => state.water[addDays(todayStr(), -i - 1)]).filter(v => v);
  if (wDays.length >= 3 && avg(wDays) < waterTarget() * 0.7) push('info', `Water is averaging ${wtr(avg(wDays))} vs a ${wtr(waterTarget())} goal. Mild dehydration feels like hunger and tanks training. Keep a bottle with you.`);

  const since = addDays(todayStr(), -7);
  const recent = state.sessions.filter(s => s.date > since);
  if (recent.some(s => s.pain)) push('warn', 'You logged pain this week. Use the lighter bell and skip overhead moves (thruster, snatch, halos, pullover) until it settles. If it keeps coming back, get it checked by a physio.');

  const dataDays = state.weights.length + Object.keys(state.food).length;
  const lb = state.meta.lastBackup;
  if (dataDays > 20 && (!lb || daysBetween(lb, todayStr()) > 30)) push('info', 'Your data only lives on this device. Export a backup in Me > Data (takes 5 seconds).');
  return out;
}

/* ---------------- workout helpers ---------------- */
function exLevel(ex) { return state.levels[ex.id] ?? ex.level ?? 0; }
function exName(ex, variant = 0) {
  if (ex.ladder) return ex.ladder[clamp(exLevel(ex), 0, ex.ladder.length - 1)];
  if (ex.variants) return ex.variants[variant].name;
  return ex.name;
}
function exTarget(ex, variant = 0) {
  const v = ex.variants ? ex.variants[variant] : ex;
  const unit = ex.unit === 'sec' ? 's' : ex.unit === 'min' ? ' min' : '';
  const reps = ex.min ? `${ex.min} to ${v.reps}${unit}` : `${v.reps}${unit}`;
  return [reps, v.side, ex.light ? `· light bell (${lightBell()} ${state.bellUnit})` : ''].filter(Boolean).join(' ');
}
const lightBell = () => Math.min(...state.bells);
const heavyBell = () => Math.max(...state.bells);
const exBell = (e, s) => e.light ? lightBell() : s.bell;
function sessionsOn(d) { return state.sessions.filter(s => s.date === d); }
function isDone(d, tplId) { return sessionsOn(d).some(s => s.tpl === tplId); }
/* a planned slot counts as done if that workout, or any other kettlebell workout, was done that day */
function slotSession(d, tplId) {
  const t = tplById(tplId), L = sessionsOn(d);
  return L.find(s => s.tpl === tplId) || (t?.kind === 'kb' ? L.find(s => s.kind === 'kb') : null);
}
function lastSessions(tplId, n) { return state.sessions.filter(s => s.tpl === tplId).sort((a, b) => a.ts - b.ts).slice(-n); }

function progressionNotes() {
  const notes = [];
  for (const t of workouts().filter(t => t.kind === 'cal')) {
    const last2 = lastSessions(t.id, 2);
    if (last2.length < 2) continue;
    for (const ex of t.exercises.filter(e => e.ladder)) {
      const lvl = exLevel(ex);
      if (lvl >= ex.ladder.length - 1) continue;
      const ok = last2.every(s => {
        const r = s.ex?.find(e => e.id === ex.id);
        return r && r.level === lvl && r.reps >= ex.reps && r.done.every(Boolean);
      });
      if (ok) notes.push({ type: 'level', ex, tpl: t, text: `${ex.ladder[lvl]}: you hit the top of the range twice. Ready for ${ex.ladder[lvl + 1]}.` });
    }
  }
  const kb = workouts().filter(t => t.kind === 'kb');
  for (const t of kb) {
    const last = lastSessions(t.id, 3);
    if (!last.length) continue;
    if (last.at(-1).pain) { notes.push({ type: 'pain', text: 'Pain logged last kettlebell session: next time use the lighter bell and leave out the overhead moves.' }); continue; }
    const bells = [...state.bells].sort((a, b) => a - b);
    const cur = last.at(-1).bell, next = bells.find(b => b > cur);
    if (last.length === 3 && next && last.every(s => s.bell === cur && !s.pain && s.full)) {
      const jump = (next - cur) / cur;
      notes.push({ type: 'bell', text: jump > 0.5
        ? `Three clean sessions on the ${cur} ${state.bellUnit}. ${next} ${state.bellUnit} is a big jump: start at about half the reps for 3 rounds, keep snatch and overhead work last, or get an in-between bell.`
        : `Three clean sessions on the ${cur} ${state.bellUnit}. Try the ${next} ${state.bellUnit} next time.` });
    }
  }
  return notes;
}

/* ---------------- food lookups ---------------- */
/* extra label nutrients: [key, label, unit, OFF key, OFF factor (OFF stores grams), USDA numbers, indent] */
const NUTS = [
  ['satfat', 'Saturated fat', 'g', 'saturated-fat', 1, ['606'], 1],
  ['trans', 'Trans fat', 'g', 'trans-fat', 1, ['605'], 1],
  ['chol', 'Cholesterol', 'mg', 'cholesterol', 1000, ['601'], 0],
  ['sodium', 'Sodium', 'mg', 'sodium', 1000, ['307'], 0],
  ['fiber', 'Fibre', 'g', 'fiber', 1, ['291'], 1],
  ['sugars', 'Sugars', 'g', 'sugars', 1, ['269', '2000'], 1],
  ['addsug', 'Added sugars', 'g', 'added-sugars', 1, ['539'], 2],
  ['potassium', 'Potassium', 'mg', 'potassium', 1000, ['306'], 0],
  ['calcium', 'Calcium', 'mg', 'calcium', 1000, ['301'], 0],
  ['iron', 'Iron', 'mg', 'iron', 1000, ['303'], 0],
  ['magnesium', 'Magnesium', 'mg', 'magnesium', 1000, ['304'], 0],
  ['vitd', 'Vitamin D', 'µg', 'vitamin-d', 1e6, ['328'], 0],
  ['vitc', 'Vitamin C', 'mg', 'vitamin-c', 1000, ['401'], 0],
  ['vita', 'Vitamin A', 'µg', 'vitamin-a', 1e6, ['320'], 0],
  ['b12', 'Vitamin B12', 'µg', 'vitamin-b12', 1e6, ['418'], 0],
  ['zinc', 'Zinc', 'mg', 'zinc', 1000, ['309'], 0],
];
const NUT = Object.fromEntries(NUTS.map(n => [n[0], n]));
function factsHtml(per100, grams, src, extra) {
  const v = scale(per100, grams), x = v.nx || {};
  const has = k => x[k] != null && isFinite(x[k]);
  const dp = n => n < 10 ? 1 : 0;
  const line = (label, val, unit, cls) => `<div class="fl ${cls || ''}"><span>${label}</span><b>${val == null ? '–' : fmtNum(val, dp(val)) + ' ' + unit}</b></div>`;
  const nx = k => has(k) ? line(NUT[k][1], x[k], NUT[k][2], 'i' + NUT[k][6]) : '';
  const micro = ['potassium', 'calcium', 'iron', 'magnesium', 'vitd', 'vitc', 'vita', 'b12', 'zinc'].filter(has);
  return `<div class="facts">
    <div class="fh">Nutrition facts</div><div class="small">${extra?.asEntered ? 'As entered' : `For ${fmtNum(grams)} g`}${extra?.serving ? ` · serving on pack: ${esc(extra.serving)}` : ''}</div>
    <div class="fl cal"><span>Calories</span><b>${fmtNum(v.kcal)}</b></div>
    ${line('Fat', v.f, 'g', 'main')}${nx('satfat')}${nx('trans')}
    ${nx('chol')}${nx('sodium')}
    ${line('Carbohydrate', v.c, 'g', 'main')}${nx('fiber')}${nx('sugars')}${nx('addsug')}
    ${line('Protein', v.p, 'g', 'main')}
    ${micro.length ? `<div class="fsep"></div>${micro.map(nx).join('')}` : ''}
    <div class="small" style="margin-top:6px">Source: ${src === 'off' ? 'Open Food Facts (from the package label)' : src === 'usda' ? 'USDA FoodData Central' : 'entered by hand'}. Anything the source doesn't list is left out.</div>
  </div>`;
}
function per100FromUsda(f) {
  const get = (nums, ids) => {
    for (const n of f.foodNutrients || []) {
      if ((nums.includes(String(n.nutrientNumber)) || ids.includes(n.nutrientId)) && n.value != null) {
        if (n.unitName && /kj/i.test(n.unitName)) continue;
        return n.value;
      }
    }
    return null;
  };
  const p = get(['203'], [1003]) ?? 0, fat = get(['204'], [1004]) ?? 0, c = get(['205'], [1005]) ?? 0;
  let kcal = get(['208'], [1008]);
  if (kcal == null) kcal = get(['957'], [2047]);
  if (kcal == null) kcal = get(['958'], [2048]);
  if (kcal == null) kcal = 4 * p + 4 * c + 9 * fat;
  const nx = {};
  for (const [k, , , , , nums] of NUTS) { const val = get(nums, []); if (val != null) nx[k] = +val; }
  return { kcal, p, c, f: fat, nx };
}
async function usdaSearch(q) {
  const key = state.keys.usda || 'DEMO_KEY';
  const base = `https://api.nal.usda.gov/fdc/v1/foods/search?api_key=${encodeURIComponent(key)}&query=${encodeURIComponent(q)}&pageSize=6`;
  let r = await fetch(base + '&dataType=' + encodeURIComponent('Foundation,SR Legacy,Survey (FNDDS)'));
  if (r.status === 400) r = await fetch(base);
  if (r.status === 429 || r.status === 403) throw new Error(key === 'DEMO_KEY' ? 'USDA demo key limit reached. Add your free key in Me > Food lookup keys.' : 'USDA key rejected or over its limit.');
  if (!r.ok) throw new Error('USDA search failed (' + r.status + ')');
  const j = await r.json();
  return (j.foods || []).map(f => ({ desc: f.description + (f.brandOwner ? ` (${f.brandOwner})` : ''), per100: per100FromUsda(f) })).filter(m => m.per100.kcal > 0 || m.per100.p > 0);
}
async function offLookup(code) {
  const r = await fetch(`https://world.openfoodfacts.org/api/v2/product/${encodeURIComponent(code)}.json?fields=product_name,brands,nutriments,serving_quantity,serving_size,ingredients_text,ingredients_text_en,allergens_tags,nutriscore_grade,nova_group,image_front_small_url`);
  if (r.status === 404) return null;
  if (!r.ok) throw new Error('Open Food Facts lookup failed (' + r.status + ')');
  const j = await r.json();
  if (!j.product) return null;
  const n = j.product.nutriments || {};
  let kcal = n['energy-kcal_100g'];
  if (kcal == null && n['energy_100g'] != null) kcal = n['energy_100g'] / 4.184;
  if (kcal == null) return null;
  return {
    name: [j.product.product_name, j.product.brands?.split(',')[0]].filter(Boolean).join(' - ') || 'Product ' + code,
    per100: { kcal: +kcal, p: +(n['proteins_100g'] || 0), c: +(n['carbohydrates_100g'] || 0), f: +(n['fat_100g'] || 0), nx: offExtras(n) },
    serving: num(j.product.serving_quantity) || 100,
    info: {
      serving: j.product.serving_size || '',
      ingredients: j.product.ingredients_text_en || j.product.ingredients_text || '',
      allergens: (j.product.allergens_tags || []).map(t => t.replace(/^[a-z]{2}:/, '').replace(/-/g, ' ')),
      nutriscore: /^[a-e]$/.test(j.product.nutriscore_grade || '') ? j.product.nutriscore_grade : '',
      nova: j.product.nova_group || '',
      img: j.product.image_front_small_url || '',
    },
  };
}
function offExtras(n) {
  const nx = {};
  for (const [k, , , key, mult] of NUTS) { const v = n[key + '_100g']; if (v != null && v !== '' && isFinite(+v)) nx[k] = +v * mult; }
  if (nx.sodium == null && n['salt_100g'] != null && isFinite(+n['salt_100g'])) nx.sodium = +n['salt_100g'] / 2.5 * 1000;
  return nx;
}
function localParse(text) {
  const F = { kg: 1000, g: 1, gr: 1, gram: 1, grams: 1, oz: 28.35, ounce: 28.35, ounces: 28.35, lb: 453.6, lbs: 453.6, pound: 453.6, pounds: 453.6, ml: 1, cup: 240, cups: 240, tbsp: 15, tsp: 5 };
  return text.split(/[,;\n+]/).map(s => s.trim()).filter(Boolean).map(s => {
    const m = s.match(/^(\d+(?:[.,]\d+)?)\s*(kg|grams?|gr|g|ounces?|oz|pounds?|lbs?|lb|ml|cups?|tbsp|tsp)?\.?\s+(?:of\s+)?(.+)$/i)
      || s.match(/^(\d+(?:[.,]\d+)?)(kg|grams?|gr|g|oz|lbs?|ml)\s*(?:of\s+)?(.+)$/i);
    if (!m) return { label: s, query: s, grams: 100, guess: true };
    const n = num(m[1]), u = (m[2] || '').toLowerCase(), q = m[3];
    if (u) return { label: s, query: q, grams: Math.round(n * (F[u] || 1)) };
    return n >= 20 ? { label: s, query: q, grams: n } : { label: s, query: q, grams: 100, guess: true };
  });
}
async function claudeParse(text) {
  const prompt = 'Split this meal description into separate foods. For each food give: "label" (what the user said), ' +
    '"query" (a short, generic USDA FoodData Central search term, including cooking method if known, e.g. "pork loin chop cooked"), ' +
    'and "grams" (your best estimate of the edible weight as eaten; use the weight the user gave when there is one). ' +
    'Reply with only a JSON array, no other text.\nMeal: ' + text;
  const r = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-api-key': state.keys.anthropic, 'anthropic-version': '2023-06-01', 'anthropic-dangerous-direct-browser-access': 'true' },
    body: JSON.stringify({ model: CLAUDE_MODEL, max_tokens: 600, messages: [{ role: 'user', content: prompt }] }),
  });
  if (!r.ok) throw new Error('Claude request failed (' + r.status + ')');
  const j = await r.json();
  const t = (j.content || []).map(b => b.text || '').join('');
  const m = t.match(/\[[\s\S]*\]/);
  const arr = JSON.parse(m ? m[0] : t);
  return arr.filter(x => x && x.query).map(x => ({ label: x.label || x.query, query: x.query, grams: Math.round(num(x.grams) || 100) }));
}
function scale(per100, g) {
  const k = g / 100, o = { kcal: per100.kcal * k, p: per100.p * k, c: per100.c * k, f: per100.f * k };
  if (per100.nx) o.nx = Object.fromEntries(Object.entries(per100.nx).map(([key, v]) => [key, v * k]));
  return o;
}
function addFood(date, name, grams, per100, src, info) {
  const v = scale(per100, grams);
  (state.food[date] ||= []).push({ id: uid(), name, grams, ...v, src, ts: Date.now(), ...(info ? { info } : {}) });
  state.recent = [{ name, per100: { kcal: per100.kcal, p: per100.p, c: per100.c, f: per100.f }, grams, src }, ...state.recent.filter(r => r.name !== name)].slice(0, 24);
}

/* ---------------- icons ---------------- */
const I = {
  flame: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 2c1 3.6 6 6.2 6 12a6 6 0 0 1-12 0c0-2.7 1.1-4.5 2.4-5.8.3 2.1 1.4 3.4 2.6 3.7C10.4 8.6 9.9 4.8 12 2z"/></svg>',
  protein: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M3 10h2V7h3v10H5v-3H3zm16 0h2v4h-2v3h-3V7h3zM9 11h6v2H9z"/></svg>',
  pill: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M4.2 13.4l9.2-9.2a5 5 0 0 1 7.1 7.1l-9.2 9.2a5 5 0 0 1-7.1-7.1zm1.4 1.4a3 3 0 0 0 4.2 4.2L14 14.8 9.8 10.6z"/></svg>',
  bell: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M8 2h8a3 3 0 0 1 3 3v2.4A7.5 7.5 0 1 1 5 7.4V5a3 3 0 0 1 3-3zm0 2a1 1 0 0 0-1 1v1.3A7.5 7.5 0 0 1 17 6.3V5a1 1 0 0 0-1-1z"/></svg>',
  drop: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 2.5c3.2 4.2 6.5 8 6.5 11.7A6.5 6.5 0 0 1 5.5 14.2C5.5 10.5 8.8 6.7 12 2.5z"/></svg>',
  trophy: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M7 3h10v2h3v3a4 4 0 0 1-4 4h-.3A5 5 0 0 1 13 14.9V18h3v3H8v-3h3v-3.1A5 5 0 0 1 8.3 12H8a4 4 0 0 1-4-4V5h3zm0 4H6v1a2 2 0 0 0 1 1.7zm10 0v2.7A2 2 0 0 0 18 8V7z"/></svg>',
  bolt: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M13 2L4 14h7l-1 8 9-12h-7z"/></svg>',
  check: '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>',
  wave: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M2 11c1.5-4 3-4 4.5 0s3 4 4.5 0 2-2 4 0 3 5 7 6"/></svg>',
};
const isWork = s => s.kind && !['warmup', 'mobility', 'legs'].includes(s.kind);
function streak() {
  const days = new Set(state.sessions.filter(isWork).map(s => s.date));
  let d = todayStr(), n = 0;
  const restDay = x => !planItems(x).some(i => i.counts);
  if (!days.has(d)) d = addDays(d, -1);
  for (let guard = 0; guard < 400; guard++) {
    if (days.has(d)) n++; else if (!restDay(d)) break;
    d = addDays(d, -1);
  }
  return n;
}

/* ---------------- UI state ---------------- */
const ui = { tab: 'today', foodDate: todayStr(), sheet: null, chartDays: 90 };

/* ---------------- rendering ---------------- */
function render() {
  const nav = $('#tabs');
  if (!state.profile) { nav.hidden = true; $('#view').innerHTML = viewOnboarding(); return; }
  nav.hidden = false;
  $$('#tabs button').forEach(b => b.classList.toggle('on', b.dataset.tab === ui.tab));
  const v = { today: viewToday, food: viewFood, train: viewTrain, progress: viewProgress, me: viewMe }[ui.tab];
  $('#view').innerHTML = v();
  if (ui.tab === 'progress') loadPhotoGrid();
}

function profileForm(p, isNew) {
  const imp = p.units === 'imperial';
  ui.formUnits = p.units;
  const hIn = p.heightCm ? p.heightCm / 2.54 : null;
  const wv = kg => kg == null || isNaN(kg) ? '' : String(+(imp ? kg * LB : kg).toFixed(1));
  const rates = [0, 0.25, 0.5, 0.6, 0.75, 1];
  return `
  <label class="f">Name</label><input id="pf-name" value="${esc(p.name || '')}" autocomplete="given-name">
  <div class="two">
    <div><label class="f">Sex (for the calorie formula)</label>
      <select id="pf-sex"><option value="m" ${p.sex !== 'f' ? 'selected' : ''}>Male</option><option value="f" ${p.sex === 'f' ? 'selected' : ''}>Female</option></select></div>
    <div><label class="f">Birth year</label><input id="pf-by" inputmode="numeric" value="${esc(p.birthYear || '')}"></div>
  </div>
  <label class="f">Units</label>
  <select id="pf-units" data-change="pfUnits"><option value="metric" ${!imp ? 'selected' : ''}>Metric (kg, cm)</option><option value="imperial" ${imp ? 'selected' : ''}>Imperial (lb, ft/in)</option></select>
  ${imp ? `<div class="two"><div><label class="f">Height (ft)</label><input id="pf-ft" inputmode="numeric" value="${hIn ? Math.floor(hIn / 12) : ''}"></div>
    <div><label class="f">Height (in)</label><input id="pf-in" inputmode="decimal" value="${hIn ? Math.round(hIn % 12) : ''}"></div></div>`
    : `<label class="f">Height (cm)</label><input id="pf-h" inputmode="decimal" value="${p.heightCm ? Math.round(p.heightCm) : ''}">`}
  ${isNew ? `<label class="f">Current weight (${imp ? 'lb' : 'kg'})</label><input id="pf-w" inputmode="decimal" value="${wv(p.startKg)}">` : ''}
  <div class="two">
    <div><label class="f">Goal weight (${imp ? 'lb' : 'kg'})</label><input id="pf-goal" inputmode="decimal" value="${wv(p.goalKg)}"></div>
    <div><label class="f">Milestone (optional)</label><input id="pf-ms" inputmode="decimal" value="${wv(p.milestoneKg)}"></div>
  </div>
  <label class="f">Activity</label>
  <select id="pf-act">
    ${[[1.375, 'Light: training 1 to 3 times a week'], [1.55, 'Active: training most days'], [1.725, 'Very active: hard training daily or twice a day']]
      .map(([v, l]) => `<option value="${v}" ${(p.activity || 1.55) == v ? 'selected' : ''}>${l}</option>`).join('')}
  </select>
  <label class="f">Pace of loss</label>
  <select id="pf-rate">
    ${rates.map(r => `<option value="${r}" ${(p.rateKg ?? 0.6) == r ? 'selected' : ''}>${r === 0 ? 'Maintain' : `${fmtNum(imp ? r * LB : r, 2)} ${imp ? 'lb' : 'kg'} per week`}${r === 0.6 ? ' (recommended with BJJ)' : ''}</option>`).join('')}
  </select>
  <p class="small">The app never lets the pace go above 1% of your body weight per week, and never sets calories below a safety floor.</p>`;
}
function readProfileForm(old = {}) {
  const imp = $('#pf-units').value === 'imperial';
  const w = v => { const n = num(v); return n == null ? null : (imp ? n / LB : n); };
  const heightCm = imp ? ((num($('#pf-ft').value) || 0) * 12 + (num($('#pf-in').value) || 0)) * 2.54 : num($('#pf-h').value);
  const p = {
    ...old, name: $('#pf-name').value.trim() || 'Me', sex: $('#pf-sex').value, birthYear: num($('#pf-by').value),
    units: imp ? 'imperial' : 'metric', heightCm, goalKg: w($('#pf-goal').value), milestoneKg: w($('#pf-ms').value),
    activity: num($('#pf-act').value), rateKg: num($('#pf-rate').value),
  };
  if ($('#pf-w')) p.startKg = w($('#pf-w').value);
  const yr = new Date().getFullYear();
  if (!p.birthYear || p.birthYear < yr - 100 || p.birthYear > yr - 13) throw new Error('Enter a valid birth year.');
  if (!p.heightCm || p.heightCm < 120 || p.heightCm > 230) throw new Error('Enter a valid height.');
  if (p.startKg !== undefined && (!p.startKg || p.startKg < 35 || p.startKg > 300)) throw new Error('Enter your current weight.');
  if (!p.goalKg || p.goalKg < 35 || p.goalKg > 300) throw new Error('Enter a goal weight.');
  return p;
}

function draftFromForm(base) {
  const imp = ui.formUnits === 'imperial';
  const w = v => { const n = num(v); return n == null ? null : (imp ? n / LB : n); };
  const h = imp ? (((num($('#pf-ft')?.value) || 0) * 12 + (num($('#pf-in')?.value) || 0)) * 2.54 || null) : num($('#pf-h')?.value);
  return { ...base, name: $('#pf-name').value, sex: $('#pf-sex').value, birthYear: num($('#pf-by').value), heightCm: h,
    startKg: $('#pf-w') ? w($('#pf-w').value) : base.startKg, goalKg: w($('#pf-goal').value), milestoneKg: w($('#pf-ms').value),
    activity: num($('#pf-act').value), rateKg: num($('#pf-rate').value), units: $('#pf-units').value,
    _plan: $('#ob-plan') ? $('#ob-plan').checked : undefined, _supp: $('#ob-supp') ? $('#ob-supp').checked : undefined };
}
function viewOnboarding(d = { units: 'metric', activity: 1.55, rateKg: 0.6 }) {
  return `
  <div class="hero"><img src="icons/icon-192.png" alt=""><h1>IronSignal</h1>
  <p class="sub">Weight trend, food and training in one place.<br>Everything you enter stays on this device.</p></div>
  <div class="card">${profileForm(d, true)}
    <label class="row" style="margin-top:12px"><input type="checkbox" id="ob-plan" ${d._plan === false ? '' : 'checked'}><span>Load the example training plan (kettlebells, calisthenics, BJJ week). You can edit it later.</span></label>
    <label class="row" style="margin-top:8px"><input type="checkbox" id="ob-supp" ${d._supp === false ? '' : 'checked'}><span>Load an example supplement checklist</span></label>
    <button class="primary full" style="margin-top:14px" data-act="finishOnboarding">Start</button>
    <p class="small" style="margin-top:10px">Not medical advice. If you have a health condition or take medication, check with your doctor before a calorie deficit.</p>
  </div>
  <p class="small" style="text-align:center">Have a backup? <button class="sm ghost" data-act="importData">Import it</button></p>`;
}

function suppCount(d) {
  const sl = state.suppLog[d] || {}, daily = state.supplements.filter(x => !x.optional);
  return { taken: daily.filter(x => sl[x.id]).length, daily: daily.length, extra: state.supplements.filter(x => x.optional && sl[x.id]).map(x => x.name) };
}
function waterTarget() { return state.targets.water || clamp(Math.round(currentKg() * 35 / 250) * 250, 2000, 4000); }
const GLASS = 250;
const wtr = ml => imperial() ? `${fmtNum(ml / 29.57)} oz` : `${fmtNum(ml / 1000, ml % 1000 ? 2 : 1)} L`;
function waterCard(d) {
  const ml = state.water[d] || 0, tg = waterTarget(), n = Math.ceil(tg / GLASS), had = Math.floor(ml / GLASS);
  return `<div class="card water art"${artBg('water')}><div class="quest">Hydrate</div>
    <div class="row between"><div class="row" style="gap:8px"><span class="wico">${I.drop}</span><div><b class="mid">${wtr(ml)}</b><span class="sub"> / ${wtr(tg)}</span></div></div>
      <div class="row" style="gap:6px"><button class="sm" data-act="water" data-v="-1" aria-label="Remove a glass" ${ml ? '' : 'disabled'}>−</button><button class="sm water-add" data-act="water" data-v="1">+ Glass</button></div></div>
    <div class="glasses">${Array.from({ length: n }, (_, i) => `<i class="${i < had ? 'on' : ''}"></i>`).join('')}</div>
    ${state.supplements.length ? (c => `<button class="supprow" data-act="suppsToday"><span class="sico">${I.pill}</span><span class="grow">Supplements${c.extra.length ? `<span class="small"> · ${esc(c.extra.join(', '))} ✓</span>` : ''}</span><b>${c.taken} / ${c.daily} <span class="small">daily</span></b><span class="chev">›</span></button>`)(suppCount(d)) : ''}
  </div>`;
}
function macroTargets() {
  const tg = state.targets, kcal = tg.kcal, protein = tg.protein;
  const fat = tg.fat || Math.round(kcal * 0.28 / 9);
  const carbs = tg.carbs || Math.max(0, Math.round((kcal - protein * 4 - fat * 9) / 4));
  return { kcal, protein, fat, carbs };
}
function calorieCard(d, onFood) {
  const t = dayTotals(d), tg = state.targets;
  const left = tg.kcal - t.kcal, pctK = clamp(t.kcal / tg.kcal * 100, 0, 100);
  return `<div class="card art${onFood ? '' : ' tap'}" ${onFood ? '' : 'data-act="goFood"'}${artBg('food')}>
    <div class="quest">Fuel</div>
    <div class="row between"><div class="big ${left < 0 ? 'warn' : 'gradtext'}">${fmtNum(Math.abs(left))}<span class="unit">kcal ${left >= 0 ? 'left' : 'over'}</span></div>
      <button class="icon" style="font-size:13px;font-weight:700;border:1px solid var(--line);border-radius:99px;width:30px;height:30px;padding:0" data-act="sheetEnergy" aria-label="How the target works">i</button></div>
    <div class="bar ${left < 0 ? 'over' : ''}"><i style="width:${pctK}%"></i></div>
    ${onFood ? '' : `<div class="row between small prot"><span>Protein</span><span><b>${fmtNum(t.p)}</b> / ${tg.protein} g</span></div>
    <div class="bar thin m-p"><i style="width:${clamp(t.p / tg.protein * 100, 0, 100)}%"></i></div>`}
    <div class="row" style="margin-top:12px;gap:8px">
      <button class="sm primary grow" data-act="openFood" data-mode="search">+ Food</button>
      <button class="sm grow" data-act="openFood" data-mode="scan">Scan</button>
      <button class="sm grow" data-act="openFood" data-mode="quick">Quick add</button>
    </div>
  </div>`;
}
function macroCard(d) {
  const t = dayTotals(d), m = macroTargets();
  const row = (cls, label, v, goal, unit) => {
    const pct = goal ? v / goal * 100 : 0, over = pct > 105 && cls !== 'p';
    return `<div class="mrow"><div class="row between"><span class="ml"><i class="dotc ${cls}"></i>${label}</span>
      <span class="mv"><b>${fmtNum(v)}</b> / ${fmtNum(goal)}${unit}</span></div>
      <div class="bar thin m-${cls} ${over ? 'over' : ''}"><i style="width:${clamp(pct, 0, 100)}%"></i></div></div>`;
  };
  const kp = t.p * 4, kc = t.c * 4, kf = t.f * 9, ks = kp + kc + kf;
  const pc = v => ks ? Math.round(v / ks * 100) : 0;
  return `<div class="card">
    <h2 style="margin:0">Breakdown</h2>
    <div style="margin-top:6px">
      ${row('k', 'Calories', t.kcal, m.kcal, '')}
      ${row('p', 'Protein', t.p, m.protein, ' g')}
      ${row('c', 'Carbs', t.c, m.carbs, ' g')}
      ${row('f', 'Fat', t.f, m.fat, ' g')}
    </div>
    ${ks ? `<div class="sub" style="margin-top:12px">Where your calories came from</div>
      <div class="split"><i class="p" style="width:${pc(kp)}%"></i><i class="c" style="width:${pc(kc)}%"></i><i class="f" style="width:${pc(kf)}%"></i></div>
      <div class="small row" style="gap:12px"><span><i class="dotc p"></i>Protein ${pc(kp)}%</span><span><i class="dotc c"></i>Carbs ${pc(kc)}%</span><span><i class="dotc f"></i>Fat ${pc(kf)}%</span></div>` : ''}
  </div>`;
}
/* The one place that decides what today's plan is, what is done, and what counts toward the day.
   Warm-up, stretching, leg strength and anything marked optional never count. Either kettlebell workout fills a kettlebell slot. */
/* painted card art: which picture goes with which task. art/<name>.jpg shows the guy, art/girl-<name>.jpg the girl */
const ART = { kb: 'kettlebell', cal: 'push', warmup: 'push', mobility: 'stretch', legs: 'tkd' }, OWN_ART = { 'mob-bjj': 'stretch-bjj', 'mob-tkd': 'stretch-tkd' };
const workoutArt = t => OWN_ART[t.id] || ART[t.kind];
function artOf(x) {
  if (!x) return '';
  const name = x.kind === 'sport' ? (/taekwondo|tkd/i.test(x.sport || x.name) ? 'tkd' : /bjj|jiu/i.test(x.sport || x.name) ? 'bjj' : '') : x.t ? workoutArt(x.t) : ART[x.kind];
  return name || '';
}
const ART_AT = { water: '100% 14%', supps: '82% 20%', rest: '84% 22%', weigh: '80% 12%', food: '80% 28%', push: '72% 35%', kettlebell: '78% 20%', bjj: '80% 22%', tkd: '72% 28%', stretch: '78% 42%', 'stretch-bjj': '78% 26%', 'stretch-tkd': '80% 24%' }; // where the figure sits in each picture
const GIRL_AT = { water: '96% 20%', supps: '88% 18%', rest: '88% 24%', weigh: '88% 12%', food: '86% 26%', push: '78% 40%', kettlebell: '90% 16%', bjj: '82% 14%', tkd: '88% 14%', stretch: '80% 34%', 'stretch-bjj': '84% 22%', 'stretch-tkd': '86% 18%' };
const isGirl = () => state.skin === 'pilot_a';
/* the quest card shows the next task; a day with nothing that counts as training shows the rest-day scene */
const todayArt = (items, next, sport) => artOf(next || sport) || (items.some(x => x.counts) ? '' : 'rest');
const KIND_LABEL = { kb: 'Kettlebell', cal: 'Calisthenics', warmup: 'Warm-up', mobility: 'Mobility', legs: 'Leg strength' };
/* the class card shows today's class if one is planned, otherwise jiu-jitsu */
const sportArt = () => artOf(planItems(todayStr()).find(x => x.kind === 'sport')) || 'bjj';
const artBg = name => name ? ` style="background-image:url(art/${isGirl() ? 'girl-' : ''}${name}.jpg);background-position:${(isGirl() ? GIRL_AT : ART_AT)[name] || '78% 28%'}"` : '';
/* day 1 is the first day anything was logged */
function dayNumber(d) {
  const first = [state.weights[0]?.date, state.sessions[0]?.date, Object.keys(state.food || {}).sort()[0]].filter(Boolean).sort()[0];
  return first ? Math.max(1, Math.round((parseD(d) - parseD(first)) / 864e5) + 1) : 1;
}
function planItems(d) {
  const plan = state.plan[parseD(d).getDay()] || { am: [], pm: '' };
  const items = plan.am.map(it => ({ it, t: tplById(it.tpl) })).filter(x => x.t).map(({ it, t }) => {
    const done = slotSession(d, t.id);
    return { kind: t.kind, name: t.kind === 'kb' && done ? done.name : t.name, it, t, done: !!done, quick: t.kind === 'warmup', counts: isWork(t) && !it.optional };
  });
  if (plan.pm) items.push({ kind: 'sport', name: plan.pm, done: sessionsOn(d).some(s => s.kind === 'sport'), sport: plan.pm.replace(/\s*\(.*\)/, ''), counts: !/optional/i.test(plan.pm) });
  return items;
}
function planItemRow(x) {
  const tag = x.it?.rounds ? ` <span class="tag">${x.it.rounds} round${x.it.rounds > 1 ? 's' : ''}</span>` : '';
  const btn = x.done ? `<span class="done">${I.check}${x.sport ? 'Logged' : 'Done'}</span>`
    : x.sport ? `<button class="sm" data-act="sport" data-type="${esc(x.sport)}">Log class</button>`
    : x.quick ? `<button class="sm" data-act="quickDone" data-tpl="${x.t.id}">Mark done</button>`
    : `<button class="sm primary" data-act="startSession" data-tpl="${x.t.id}" data-rounds="${x.it.rounds || x.t.rounds}">Start</button>`;
  const kbs = !x.done && x.kind === 'kb' ? workouts().filter(t => t.kind === 'kb') : [];
  if (kbs.length > 1) return `<div class="item col"><div class="name">Kettlebells <span class="small">· pick one</span></div>
    <div class="kbpick">${kbs.map(t => { const planned = t.id === x.t.id, r = planned ? (x.it.rounds || t.rounds) : t.rounds; return `<button class="sm ${planned ? 'primary' : ''}" data-act="startSession" data-tpl="${t.id}" data-rounds="${r}">
      <b>${esc(t.name.replace(/^Kettlebell\s+/i, '').replace(/^./, c => c.toUpperCase()))}</b><span>${r} round${r > 1 ? 's' : ''}${planned ? ' · planned' : ''}</span></button>`; }).join('')}</div></div>`;
  return `<div class="item"><div class="grow"><div class="name">${x.sport ? 'Evening: ' : ''}${esc(x.name)}${tag}</div>
    ${x.it?.optional ? `<div class="small">${esc(x.it.optional)}</div>` : ''}
    ${x.quick ? `<div class="small">${x.t.exercises.map(e => esc(exName(e)) + ' ' + exTarget(e)).join(' · ')}</div>` : ''}</div>${btn}</div>`;
}

function viewToday() {
  const d = todayStr(), p = state.profile;
  const ser = trendSeries(), last = ser.at(-1), todayW = state.weights.find(w => w.date === d);
  const rate = weeklyRate();
  const items = planItems(d), next = items.find(x => !x.done), doneN = items.filter(x => x.done).length;
  const sport = items.find(x => x.kind === 'sport');
  const a = analysis();
  const top = a.suggested ? { tone: 'info', text: `${a.why}. Suggested target: ${fmtNum(a.suggested)} kcal.` } : a.msgs.find(m => m.tone === 'warn');
  const k = streak();
  ui.foodDate = d;
  return `
  <div class="row between"><div class="sub">${fmtDay(d)}</div>${k ? `<span class="pill hot">${I.flame}${k}-day streak</span>` : ''}</div>
  <div class="row between" style="margin-top:2px"><div class="daybig">Day ${dayNumber(d)}<small>${esc(p.name)}</small></div>
    <span class="pill sig">${I.wave}${sport ? esc(sport.sport) + ' day' : items.some(x => x.counts) ? 'Training day' : 'Rest day'}</span></div>

  ${parseD(d).getDay() === 0 && recapReady() ? recapCard() : ''}
  <div class="card art"${artBg('weigh')}><div class="quest">Weigh-in</div><div class="row between">
    <div><div class="sub">Trend</div><div class="mid">${last ? fmtNum(toDisp(last.trend), 1) : '-'}<span class="unit">${bodyUnit()}</span></div>
      <div class="small">${rate == null ? 'Pace after a week' : `${rate >= 0 ? '−' : '+'}${fmtNum(toDisp(Math.abs(rate)), 2)} ${bodyUnit()}/wk`}</div></div>
    ${todayW && !ui.editW ? `<button class="ghost" style="text-align:right" data-act="editWeight"><div class="sub">Today</div><div class="mid">${fmtNum(toDisp(todayW.kg), 1)}<span class="unit">${bodyUnit()}</span></div></button>`
      : `<div class="row" style="gap:6px;width:56%"><input id="wIn" inputmode="decimal" placeholder="${bodyUnit()} today" value="${todayW ? +toDisp(todayW.kg).toFixed(1) : ''}"><button class="sm primary" data-act="logWeight">Log</button></div>`}
  </div></div>

  ${calorieCard(d)}

  <div class="card art${todayArt(items, next, sport) ? ' tall' : ''}"${artBg(todayArt(items, next, sport))}>
    <div class="quest">${next ? 'Daily quest' : items.length ? 'Quests cleared' : 'Rest day'}</div>
    <div class="row between"><h2 style="margin:0">${next ? 'Next up' : items.length ? 'All done today' : 'Rest day'}</h2>
      ${items.length ? `<button class="sm ghost" data-act="planToday">${doneN}/${items.length} · Plan</button>` : ''}</div>
    ${next ? `<div class="list" style="margin-top:6px">${planItemRow(next)}</div>`
      : items.length ? `<p class="sub" style="margin-bottom:0">${I.check} Everything on today's plan is done.</p>`
      : `<div class="row between" style="margin-top:8px"><span class="sub">Nothing planned.</span><button class="sm" data-act="sport" data-type="">Log activity</button></div>`}
  </div>

  ${waterCard(d)}

  ${top ? `<div class="card coach"><div class="msg ${top.tone}">${esc(top.text)}</div>
    <div class="row" style="gap:8px">${a.suggested ? `<button class="sm primary" data-act="applyTarget" data-v="${a.suggested}">Use ${fmtNum(a.suggested)} kcal</button>` : ''}<button class="sm ghost" data-act="sheetCoach">All notes</button></div></div>` : ''}`;
}

/* popups opened from Today */
function sheetSuppsToday() {
  openSheet(() => {
    const d = todayStr(), sl = state.suppLog[d] || {};
    return `<div class="card art banner"${artBg('supps')}><div class="quest">Daily stack</div><h2 style="margin:0">Supplements today</h2></div>${state.supplements.length ? `<div class="list">
    ${state.supplements.map(s => {
      const c = sl[s.id] || 0;
      return `<div class="item"><div class="grow"><div class="name">${esc(s.name)} ${s.optional ? '<span class="tag">optional</span>' : ''}</div><div class="small">${esc(s.dose)}</div></div>
      ${s.max > 1 ? `<div class="chips">${Array.from({ length: s.max + 1 }, (_, i) => `<button class="chip ${c === i ? 'on' : ''}" data-act="supp" data-id="${s.id}" data-v="${i}">${i}</button>`).join('')}</div>`
        : `<button class="dot ${c ? 'on' : ''}" data-act="supp" data-id="${s.id}" data-v="${c ? 0 : 1}" aria-label="Taken">${c ? I.check : ''}</button>`}</div>`;
    }).join('')}</div>` : '<p class="sub">No supplements yet. Add them in Me > Supplements.</p>'}
    <div class="sticky-foot row"><button class="ghost grow" data-act="sheetSupps">Edit list</button><button class="primary grow" data-act="closeSheet">Done</button></div>`;
  });
}
function sheetTrainToday() {
  openSheet(() => {
    const d = todayStr(), items = planItems(d);
    return `<h2>Today's plan</h2>
    ${items.length ? `<div class="list">${items.map(planItemRow).join('')}</div>` : '<p class="sub">Rest day. Nothing planned.</p>'}
    ${!items.some(x => x.sport) ? '<button class="sm ghost full" style="margin-top:10px" data-act="sport" data-type="">+ Log a class or other activity</button>' : ''}
    <div class="sticky-foot"><button class="primary full" data-act="closeSheet">Close</button></div>`;
  });
}
function sheetCoach() {
  openSheet(() => {
    const a = analysis();
    return `<h2>Coach notes</h2>
    ${a.suggested ? `<div class="msg info">${esc(a.why)}. Suggested target: <b>${fmtNum(a.suggested)} kcal</b> (now ${fmtNum(state.targets.kcal)}).
      <div style="margin-top:8px"><button class="sm primary" data-act="applyTarget" data-v="${a.suggested}">Apply</button></div></div>` : ''}
    ${a.msgs.map(m => `<div class="msg ${m.tone}">${esc(m.text)}</div>`).join('')}
    <div class="sticky-foot"><button class="primary full" data-act="closeSheet">Close</button></div>`;
  });
}
function sheetEnergy() {
  openSheet(() => {
    const tg = state.targets, ad = adaptiveTdee(), burn = r50(ad?.tdee ?? formulaTdee()), deficit = Math.max(0, burn - tg.kcal);
    return `<h2>How your target works</h2>
    <div class="eq"><div><b>${fmtNum(burn)}</b><span>you burn</span></div><i>−</i><div><b>${fmtNum(deficit)}</b><span>to lose</span></div><i>=</i><div class="t"><b class="gradtext">${fmtNum(tg.kcal)}</b><span>target</span></div></div>
    <p class="small" style="margin-top:12px">${ad ? `Your daily burn is measured from ${ad.days} fully logged days and your weight trend.` : 'Your daily burn is estimated from your size, age and activity for now. After about 3 weeks of weigh-ins and food logs, the app measures it from your real data.'}
    The deficit matches your chosen pace, capped at 1% of body weight per week. Protein target: ${tg.protein} g a day.</p>
    <div class="sticky-foot row"><button class="ghost grow" data-act="sheetTargets">Edit targets</button><button class="primary grow" data-act="closeSheet">Close</button></div>`;
  });
}

function mealTotals(m) { return m.items.reduce((a, e) => ({ kcal: a.kcal + e.kcal, p: a.p + e.p, c: a.c + e.c, f: a.f + e.f }), { kcal: 0, p: 0, c: 0, f: 0 }); }
const mealItem = e => ({ name: e.name, grams: e.grams, kcal: e.kcal, p: e.p, c: e.c, f: e.f, src: e.src });
function sheetMeal(id) {
  const m = state.meals.find(x => x.id === id); if (!m) return;
  openSheet(() => { const t = mealTotals(m); return `<h2>${esc(m.name)}</h2>
    <div class="three"><div><div class="sub">Calories</div><div class="mid">${fmtNum(t.kcal)}</div></div><div><div class="sub">Protein</div><div class="mid">${fmtNum(t.p)} g</div></div><div><div class="sub">Items</div><div class="mid">${m.items.length}</div></div></div>
    <div class="list" style="margin-top:10px">${m.items.map(e => `<div class="item"><div class="grow"><div class="name">${esc(e.name)}</div><div class="small">${e.grams ? fmtNum(e.grams) + ' g · ' : ''}${fmtNum(e.kcal)} kcal · ${fmtNum(e.p)} g protein</div></div></div>`).join('')}</div>
    <div class="sticky-foot"><button class="primary full" data-act="mealAdd" data-id="${m.id}">Add to ${ui.foodDate === todayStr() ? 'today' : fmtDay(ui.foodDate)}</button>
      <div class="row" style="margin-top:8px"><button class="danger grow" data-act="mealDel" data-id="${m.id}">Delete meal</button><button class="ghost grow" data-act="closeSheet">Close</button></div></div>`; });
}
function sheetMealSave() {
  const list = state.food[ui.foodDate] || [];
  openSheet(() => `<h2>Save as meal</h2><p class="small">Pick the foods that go together.</p>
    <label class="f">Meal name</label><input id="ml-name" placeholder="e.g. Usual breakfast">
    <div class="list" style="margin-top:10px">${list.map(e => `<label class="item"><input type="checkbox" class="ml-pick" value="${e.id}" checked><div class="grow"><div class="name">${esc(e.name)}</div><div class="small">${fmtNum(e.kcal)} kcal · ${fmtNum(e.p)} g protein</div></div></label>`).join('')}</div>
    <div class="sticky-foot row"><button class="ghost grow" data-act="closeSheet">Cancel</button><button class="primary grow" data-act="mealSaveDo">Save meal</button></div>`);
}
function viewFood() {
  const d = ui.foodDate, list = state.food[d] || [];
  return `
  <div class="row between"><button class="icon" data-act="foodDay" data-d="-1">‹</button>
    <div style="text-align:center"><div class="sub">Food log</div><h2 style="margin:0">${d === todayStr() ? 'Today' : fmtDay(d)}</h2></div>
    <button class="icon" data-act="foodDay" data-d="1" ${d >= todayStr() ? 'disabled' : ''}>›</button></div>
  ${calorieCard(d, true)}
  ${macroCard(d)}
  <div class="card"><div class="quest">Saved meals</div><div class="row between"><h2 style="margin:0">Meals</h2>${list.length ? '<button class="sm ghost" data-act="mealSave">+ Save as meal</button>' : ''}</div>
    ${state.meals.length ? `<div class="chips" style="margin-top:10px">${state.meals.map(m => `<button class="chip" data-act="mealOpen" data-id="${m.id}">${esc(m.name)} <span class="sub">${fmtNum(mealTotals(m).kcal)}</span></button>`).join('')}</div>`
      : '<p class="small" style="margin-bottom:0">Save foods you eat together (your usual breakfast, a post-BJJ shake) and add them again in one tap.</p>'}
  </div>
  ${state.recent.length ? `<div class="card"><h2>Recent foods</h2><div class="chips">${state.recent.slice(0, 14).map((r, i) => `<button class="chip" data-act="recentAdd" data-i="${i}">${esc(r.name.length > 28 ? r.name.slice(0, 27) + '…' : r.name)}</button>`).join('')}</div></div>` : ''}
  <div class="card"><div class="quest">Today's log</div><h2>Logged</h2>
    ${list.length ? `<div class="list">${list.map(e => `<div class="item"><div class="grow tapline" data-act="foodInfo" data-id="${e.id}"><div class="name">${esc(e.name)}</div>
      <div class="small">${e.grams ? fmtNum(e.grams) + ' g · ' : ''}${fmtNum(e.kcal)} kcal · ${fmtNum(e.p)} g protein</div></div>
      <button class="icon" data-act="delFood" data-id="${e.id}" aria-label="Delete">×</button></div>`).join('')}</div>` : '<p class="sub">Nothing logged yet.</p>'}
  </div>`;
}

function weekStrip() {
  const t = todayStr(), dow = parseD(t).getDay(), monday = addDays(t, -((dow + 6) % 7));
  return `<div class="week">${WEEK_ORDER.map((_, i) => {
    const d = addDays(monday, i), wd = parseD(d).getDay(), it = planItems(d).filter(x => x.counts);
    const planned = it.length, done = it.filter(x => x.done).length;
    const mark = done && done >= planned ? '✓' : done ? `${done}/${planned}` : d < t && planned ? '·' : planned ? planned : '-';
    return `<div class="d ${d === t ? 'today' : ''}"><b>${DOW[wd]}</b><span class="m ${done && done >= planned ? 'good' : ''}">${mark}</span></div>`;
  }).join('')}</div>`;
}

function viewTrain() {
  const notes = progressionNotes();
  const recent = [...state.sessions].sort((a, b) => b.ts - a.ts).slice(0, 12);
  return `
  <h1>Train</h1><p class="sub">This week</p>
  <div class="card"><div class="quest">Week</div>${weekStrip()}</div>
  ${notes.length ? `<div class="card"><h2>Progression</h2>${notes.map(n => `<div class="msg ${n.type === 'pain' ? 'warn' : 'good'}">${esc(n.text)}
    ${n.type === 'level' ? `<div style="margin-top:8px"><button class="sm primary" data-act="levelUp" data-ex="${n.ex.id}">Level up</button></div>` : ''}</div>`).join('')}</div>` : ''}
  ${workouts().map(t => { const done = isDone(todayStr(), t.id); return `<div class="card art tall"${artBg(workoutArt(t))}>
    <div class="quest">${KIND_LABEL[t.kind] || 'Workout'}${done ? ' · cleared' : ''}</div>
    <div class="row between"><div class="grow"><h2 style="margin:0">${esc(t.name)}${done ? ` <span class="tag good">${I.check}done today</span>` : ''}</h2>
      <div class="small">${t.exercises.length} exercises${t.kind === 'kb' || t.kind === 'cal' ? ` · ${t.rounds} rounds` : ''}</div></div>
      ${t.kind === 'warmup' ? (done ? `<button class="sm ghost" data-act="undoQuick" data-tpl="${t.id}">Undo</button>` : `<button class="sm" data-act="quickDone" data-tpl="${t.id}">Mark done</button>`)
        : `<button class="sm ${done ? '' : 'primary'}" data-act="startSession" data-tpl="${t.id}" data-rounds="${t.rounds}">${done ? 'Again' : 'Start'}</button>`}</div>
    ${t.kind === 'kb' || t.kind === 'cal' ? '<div class="small" style="margin-top:6px">Past days: Start, then Log without timer</div>' : ''}
  </div>`; }).join('')}
  <div class="card art tall"${artBg(sportArt())}><div class="quest">Class</div>
    <div class="row between"><div class="grow"><h2 style="margin:0">BJJ, Taekwondo or other class</h2><div class="small">Today or a past day</div></div><button class="sm" data-act="sport" data-type="">Log</button></div>
  </div>
  <div class="card"><div class="quest">History</div><h2>Recent sessions</h2>
    ${recent.length ? `<div class="list">${recent.map(s => `<div class="item"><div class="grow"><div class="name">${esc(s.name)} ${s.pain ? '<span class="tag" style="color:var(--warn)">pain</span>' : ''}</div>
      <div class="small">${fmtDay(s.date)}${s.rounds ? ` · ${s.rounds} rounds` : ''}${s.bell ? ` · ${s.bell} ${state.bellUnit}` : ''}${s.minutes ? ` · ${s.minutes} min` : ''}${s.volume ? ` · ${fmtNum(s.volume)} ${state.bellUnit} vol` : ''}${s.rpe ? ` · RPE ${s.rpe}` : ''}</div>
      ${s.notes ? `<div class="small">${esc(s.notes)}</div>` : ''}</div>
      <button class="icon" data-act="delSession" data-id="${s.id}" aria-label="Delete">×</button></div>`).join('')}</div>` : '<p class="sub">No sessions yet.</p>'}
  </div>`;
}

function chartSvg(days) {
  const ser = trendSeries();
  const from = days ? addDays(todayStr(), -days) : (ser[0]?.date || todayStr());
  const pts = ser.filter(s => s.date >= from);
  if (pts.length < 2) return '<p class="sub">Log a few weigh-ins to see your chart.</p>';
  const W = 340, H = 190, L = 34, R = 8, T = 10, B = 22;
  const x0 = pts[0].date, span = Math.max(1, daysBetween(x0, pts.at(-1).date));
  const vals = pts.flatMap(p => [p.kg, p.trend]).map(toDisp);
  const goal = toDisp(state.profile.goalKg), ms = state.profile.milestoneKg ? toDisp(state.profile.milestoneKg) : null;
  let lo = Math.min(...vals), hi = Math.max(...vals);
  if (ms && ms >= lo - 3) lo = Math.min(lo, ms);
  if (goal >= lo - 3) lo = Math.min(lo, goal);
  lo = Math.floor(lo - 0.5); hi = Math.ceil(hi + 0.5);
  const X = d => L + daysBetween(x0, d) / span * (W - L - R);
  const Y = v => T + (hi - v) / (hi - lo) * (H - T - B);
  const step = Math.max(1, Math.ceil((hi - lo) / 5));
  let grid = '';
  for (let v = Math.ceil(lo); v <= hi; v += step) grid += `<line x1="${L}" x2="${W - R}" y1="${Y(v)}" y2="${Y(v)}" stroke="rgba(255,255,255,.07)"/><text x="${L - 5}" y="${Y(v) + 4}" fill="#9aa1ae" font-size="10" text-anchor="end">${v}</text>`;
  const line = (v, c, label) => v >= lo && v <= hi ? `<line x1="${L}" x2="${W - R}" y1="${Y(v)}" y2="${Y(v)}" stroke="${c}" stroke-dasharray="4 4"/><text x="${W - R}" y="${Y(v) - 4}" fill="${c}" font-size="10" text-anchor="end">${label}</text>` : '';
  const dots = pts.map(p => `<circle cx="${X(p.date).toFixed(1)}" cy="${Y(toDisp(p.kg)).toFixed(1)}" r="2.2" fill="#9aa1ae" opacity=".7"/>`).join('');
  const path = pts.map((p, i) => `${i ? 'L' : 'M'}${X(p.date).toFixed(1)},${Y(toDisp(p.trend)).toFixed(1)}`).join('');
  const lab = d => parseD(d).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  return `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Weight chart">
    ${grid}${line(goal, '#17cfc0', 'goal')}${ms ? line(ms, '#6fe9dc', 'milestone') : ''}
    <defs><linearGradient id="tg" x1="0" x2="1"><stop offset="0" stop-color="#17cfc0"/><stop offset="1" stop-color="#6fe9dc"/></linearGradient></defs>
    ${dots}<path d="${path}" fill="none" stroke="url(#tg)" stroke-width="3" stroke-linejoin="round" stroke-linecap="round"/>
    <text x="${L}" y="${H - 6}" fill="#9aa1ae" font-size="10">${lab(x0)}</text>
    <text x="${W - R}" y="${H - 6}" fill="#9aa1ae" font-size="10" text-anchor="end">${lab(pts.at(-1).date)}</text></svg>
    <div class="small">Dots: daily weigh-ins. Line: smoothed trend (what actually matters).</div>`;
}

/* ---------- records and exercise history ---------- */
function exEntries(upto, strictBefore) {
  // one entry per completed exercise per session
  const out = [];
  for (const s of state.sessions) {
    if (!s.ex || s.kind === 'mobility' || s.kind === 'warmup' || s.kind === 'legs' || (upto && (strictBefore ? s.date > upto : s.date > upto))) continue;
    for (const e of s.ex) {
      const sets = e.done ? e.done.filter(Boolean).length : 0; if (!sets) continue;
      const t = tplById(s.tpl), te = t?.exercises.find(x => x.id === e.id);
      const target = e.target ?? te?.reps ?? 0;
      out.push({ sid: s.id, ts: s.ts, date: s.date, id: e.id, name: e.name, level: e.level, reps: e.reps ?? target, unit: e.unit ?? te?.unit, bell: e.bell ?? s.bell, sets, kb: s.kind === 'kb', base: te ? (te.ladder ? te.ladder[0] : te.name || (te.variants ? te.variants[0].name : e.name)) : e.name, group: te?.variants ? te.name : null });
    }
  }
  return out;
}
const exKey = e => e.group ? e.name : (e.level != null ? e.id : e.id);
/* best effort per exercise: highest level, then most reps (or heaviest bell × reps for kettlebell moves) */
function recordsMap(upto, before) {
  const all = exEntries(upto && before ? addDays(upto, 0) : null, false).filter(e => !upto || (before ? e.ts < Date.now() : true));
  const m = new Map();
  for (const e of all) {
    const k = e.kb ? e.name : e.id;
    const score = e.kb ? (e.bell || 0) * 1000 + e.reps : (e.level ?? 0) * 1000 + e.reps;
    const cur = m.get(k);
    if (!cur || score > cur.score) m.set(k, { ...e, score });
  }
  return m;
}
const recLabel = r => r.kb ? `${r.name}: ${r.bell} ${state.bellUnit} × ${r.reps}` : `${r.name}: ${r.reps}${r.unit === 'sec' ? ' s' : ' reps'}`;
function newRecords(before, sess) {
  const after = recordsMap(), out = [];
  for (const [k, r] of after) if (r.sid === sess.id) { const b = before.get(k); if (b && r.score > b.score) out.push(recLabel(r)); }
  return out.slice(0, 4);
}
function bestStreak() {
  const days = [...new Set(state.sessions.filter(isWork).map(s => s.date))].sort();
  let best = 0, run = 0, prev = null;
  for (const d of days) {
    let gapOk = prev && daysBetween(prev, d) === 1;
    if (prev && !gapOk) { gapOk = true; for (let x = addDays(prev, 1); x < d; x = addDays(x, 1)) { const pl = state.plan[parseD(x).getDay()]; if (pl && (pl.pm || pl.am.some(i => isWork({ kind: tplById(i.tpl)?.kind })))) { gapOk = false; break; } } }
    run = gapOk ? run + 1 : 1; best = Math.max(best, run); prev = d;
  }
  return best;
}
function recordsCard() {
  const recs = [...recordsMap().values()].sort((a, b) => b.ts - a.ts);
  const kbVol = Math.max(0, ...state.sessions.map(s => s.volume || 0));
  const work = state.sessions.filter(isWork).length;
  return `<div class="card"><div class="row between"><h2 style="margin:0">Records</h2><span class="pill hot">${I.trophy}${recs.length}</span></div>
    <div class="three" style="margin:12px 0 4px"><div><div class="sub">Best streak</div><div class="mid">${bestStreak()} <span class="unit">days</span></div></div>
      <div><div class="sub">Top KB volume</div><div class="mid">${kbVol ? fmtNum(kbVol) : '-'}${kbVol ? `<span class="unit">${state.bellUnit}</span>` : ''}</div></div>
      <div><div class="sub">Sessions</div><div class="mid">${work}</div></div></div>
    ${recs.length ? `<div class="list" style="margin-top:6px">${recs.map(r => `<button class="item rec" data-act="exHistory" data-k="${esc(r.kb ? r.name : r.id)}" data-kb="${r.kb ? 1 : ''}">
      <div class="grow" style="text-align:left"><div class="name">${esc(r.name)}</div><div class="small">${fmtDay(r.date)}</div></div>
      <b class="gradtext" style="font:700 17px var(--display)">${r.kb ? `${r.bell} ${state.bellUnit} × ${r.reps}` : `${r.reps}${r.unit === 'sec' ? ' s' : ''}`}</b><span class="sub">›</span></button>`).join('')}</div>`
      : '<p class="small">Finish a kettlebell or calisthenics session and your best for each exercise shows up here. Tap one for its history.</p>'}
  </div>`;
}
function sheetExHistory(k, kb) {
  const L = exEntries().filter(e => kb ? (e.kb && e.name === k) : e.id === k).sort((a, b) => a.ts - b.ts);
  if (!L.length) return;
  const val = e => kb ? (e.bell || 0) * e.reps : e.reps, mx = Math.max(...L.map(val), 1), last = L.slice(-16);
  openSheet(() => `<h2>${esc(kb ? k : L.at(-1).name)}</h2><p class="sub">${L.length} session${L.length > 1 ? 's' : ''} logged${kb ? ' · bar = bell × reps' : ''}</p>
    <div class="hbars">${last.map(e => `<div><i style="height:${Math.max(6, val(e) / mx * 100)}%"></i><span>${parseD(e.date).toLocaleDateString(undefined, { month: 'numeric', day: 'numeric' })}</span></div>`).join('')}</div>
    <div class="list" style="margin-top:12px">${[...L].reverse().slice(0, 20).map(e => `<div class="item"><div class="grow"><div class="name">${esc(e.name)}</div><div class="small">${fmtDay(e.date)} · ${e.sets} set${e.sets > 1 ? 's' : ''}</div></div>
      <b>${kb ? `${e.bell} ${state.bellUnit} × ${e.reps}` : `${e.reps}${e.unit === 'sec' ? ' s' : ' reps'}`}</b></div>`).join('')}</div>
    <div class="sticky-foot"><button class="primary full" data-act="closeSheet">Close</button></div>`);
}

/* ---------- weekly recap ---------- */
function weekRange(ref = todayStr()) {
  const dow = parseD(ref).getDay(), mon = addDays(ref, -((dow + 6) % 7));
  return { start: mon, end: addDays(mon, 6) };
}
function recapWeek() {
  // Sunday (and Monday morning): this week / the week that just ended. Other days: the last full week.
  const t = todayStr(), dow = parseD(t).getDay();
  return dow === 0 ? weekRange(t) : weekRange(addDays(t, dow === 1 ? -1 : -((dow + 6) % 7) - 1));
}
function recap(w = recapWeek()) {
  const days = Array.from({ length: 7 }, (_, i) => addDays(w.start, i)).filter(d => d <= todayStr());
  const ser = trendSeries(), tAt = d => ser.filter(x => x.date <= d).at(-1)?.trend;
  const wStart = tAt(addDays(w.start, -1)) ?? ser.find(x => x.date >= w.start)?.trend, wEnd = tAt(w.end > todayStr() ? todayStr() : w.end);
  const logged = days.map(d => ({ d, ...dayTotals(d) })).filter(x => x.kcal >= 800);
  const tg = state.targets;
  const proteinHit = days.filter(d => dayTotals(d).p >= tg.protein * 0.9).length;
  const waterHit = days.filter(d => (state.water[d] || 0) >= waterTarget()).length;
  const sess = state.sessions.filter(s => s.date >= w.start && s.date <= w.end);
  let planned = 0, done = 0;
  for (const d of days) { const it = planItems(d).filter(x => x.counts); planned += it.length; done += it.filter(x => x.done).length; }
  const daily = state.supplements.filter(x => !x.optional), suppPct = daily.length ? Math.round(days.reduce((a, d) => a + daily.filter(x => (state.suppLog[d] || {})[x.id]).length, 0) / (daily.length * days.length) * 100) : null;
  const recs = [...recordsMap().values()].filter(r => r.date >= w.start && r.date <= w.end).map(recLabel);
  const vol = sess.reduce((a, s) => a + (s.volume || 0), 0), mins = sess.reduce((a, s) => a + (s.minutes || 0), 0);
  const change = wStart != null && wEnd != null ? wEnd - wStart : null;
  const focus = [];
  if (logged.length < 5) focus.push('Log food on at least 6 days so the calorie target can tune itself.');
  if (proteinHit < 5) focus.push(`Hit protein on more days (${proteinHit}/7 this week). Add a protein source to breakfast.`);
  if (waterHit < 4) focus.push(`Drink more water (goal hit on ${waterHit}/7 days).`);
  if (planned && done / planned < 0.75) focus.push(`Training: ${done} of ${planned} planned sessions done. Pick the one you missed most and protect that slot.`);
  if (change != null && -change / (wStart || 1) > 0.01) focus.push('Weight dropped fast this week. Eat a bit more on training days to protect muscle.');
  if (!focus.length) focus.push('Solid week across the board. Same again next week.');
  return { w, change, wEnd, logged, avgKcal: logged.length ? avg(logged.map(x => x.kcal)) : null, proteinHit, waterHit, planned, done, classes: sess.filter(s => s.kind === 'sport').length, vol, mins, suppPct, recs, focus, nDays: days.length };
}
function recapReady() {
  const w = recapWeek();
  return Array.from({ length: 7 }, (_, i) => addDays(w.start, i))
    .filter(d => state.weights.some(x => x.date === d) || state.food[d] || sessionsOn(d).length).length >= 4;
}
function recapCard() {
  const r = recap();
  return `<button class="card recap" data-act="sheetRecap">
    <div class="row between"><span class="pill sig">${I.trophy}Weekly recap</span><span class="sub">${parseD(r.w.start).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })} to ${parseD(r.w.end).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}</span></div>
    <div class="three" style="margin-top:12px;text-align:left">
      <div><div class="sub">Weight</div><div class="mid ${r.change != null && r.change < 0 ? 'good' : ''}">${r.change == null ? '-' : (r.change <= 0 ? '−' : '+') + fmtNum(Math.abs(toDisp(r.change)), 1)}</div></div>
      <div><div class="sub">Sessions</div><div class="mid">${r.done}/${r.planned}</div></div>
      <div><div class="sub">Protein days</div><div class="mid">${r.proteinHit}/7</div></div></div>
    <div class="small" style="margin-top:8px;text-align:left">Tap for the full recap ›</div></button>`;
}
function sheetRecap() {
  const r = recap();
  const row = (label, val, sub) => `<div class="item"><div class="grow"><div class="name">${label}</div>${sub ? `<div class="small">${sub}</div>` : ''}</div><b>${val}</b></div>`;
  openSheet(() => `<div class="hero-done">
    <div class="row between"><span class="pill sig">${I.trophy}Weekly recap</span><span class="sub">${fmtDay(r.w.start)} to ${fmtDay(r.w.end)}</span></div>
    <h1 style="margin-top:12px">${r.change == null ? 'Your week' : r.change < 0 ? `Down ${fmtNum(Math.abs(toDisp(r.change)), 1)} ${bodyUnit()}` : r.change > 0 ? `Up ${fmtNum(toDisp(r.change), 1)} ${bodyUnit()}` : 'Holding steady'}</h1>
    <div class="stats"><div><b>${r.done}<span class="unit">/${r.planned}</span></b><span>sessions</span></div><div><b class="gradtext">${r.proteinHit}<span class="unit">/7</span></b><span>protein days</span></div><div><b>${r.waterHit}<span class="unit">/7</span></b><span>water days</span></div></div>
    <div class="row wrap" style="gap:6px;margin-top:10px">${streak() ? `<span class="pill hot">${I.flame}${streak()}-day streak</span>` : ''}${r.recs.length ? `<span class="pill sig">${I.trophy}${r.recs.length} new record${r.recs.length > 1 ? 's' : ''}</span>` : ''}</div>
  </div>
  <div class="list">
    ${row('Trend weight', r.wEnd ? wFmt(r.wEnd) : '-', 'Smoothed, end of week')}
    ${row('Average calories', r.avgKcal ? `${fmtNum(r.avgKcal)} kcal` : '-', `${r.logged.length} of ${r.nDays} days fully logged · target ${fmtNum(state.targets.kcal)}`)}
    ${row('Classes', r.classes)}
    ${row('Training time', r.mins ? `${fmtNum(r.mins)} min` : '-', 'From guided workouts and classes')}
    ${r.vol ? row('Kettlebell volume', `${fmtNum(r.vol)} ${state.bellUnit}`) : ''}
    ${r.suppPct != null ? row('Supplements', `${r.suppPct}%`, 'Daily ones taken') : ''}
  </div>
  ${r.recs.length ? `<h3>New records</h3>${r.recs.map(x => `<div class="pr">${I.trophy}<span>${esc(x)}</span></div>`).join('')}` : ''}
  <h3>Focus for next week</h3>${r.focus.slice(0, 3).map(f => `<div class="msg info">${esc(f)}</div>`).join('')}
  <div class="sticky-foot"><button class="primary full" data-act="closeSheet">Close</button></div>`);
}

function viewProgress() {
  const p = state.profile, ser = trendSeries(), kg = currentKg(), rate = weeklyRate(), ad = adaptiveTdee();
  const eta = target => {
    if (!rate || rate <= 0.02 || kg <= target) return kg <= target ? 'Reached' : '-';
    const w = (kg - target) / rate; return parseD(addDays(todayStr(), Math.round(w * 7))).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
  };
  const allW = [...state.weights].sort((a, b) => b.date < a.date ? -1 : 1), ws = ui.allW ? allW : allW.slice(0, 10);
  const since7 = addDays(todayStr(), -7), s7 = state.sessions.filter(s => s.date > since7);
  return `
  <h1>Progress</h1>
  <div class="card"><div class="quest">Trend</div><div class="row between"><h2 style="margin:0">Weight</h2>
    <div class="chips">${[[30, '30d'], [90, '90d'], [0, 'All']].map(([v, l]) => `<button class="chip ${ui.chartDays === v ? 'on' : ''}" data-act="chartDays" data-v="${v}">${l}</button>`).join('')}</div></div>
    ${chartSvg(ui.chartDays)}</div>
  <div class="card art dim"${artBg('weigh')}><div class="quest">Stats</div><div class="three">
    <div><div class="sub">Start</div><div class="mid">${fmtNum(toDisp(p.startKg), 1)}</div></div>
    <div><div class="sub">Trend now</div><div class="mid">${fmtNum(toDisp(kg), 1)}</div></div>
    <div><div class="sub">Change</div><div class="mid ${kg < p.startKg ? 'good' : ''}">${Math.abs(kg - p.startKg) < 0.05 ? '' : kg < p.startKg ? '−' : '+'}${fmtNum(Math.abs(toDisp(kg - p.startKg)), 1)}</div></div>
  </div>
  <div class="three" style="margin-top:12px">
    <div><div class="sub">Pace / week</div><div class="mid">${rate == null ? '-' : fmtNum(toDisp(rate), 2)}</div></div>
    ${p.milestoneKg ? `<div><div class="sub">${fmtNum(toDisp(p.milestoneKg), 0)} ${bodyUnit()} by</div><div class="mid" style="font-size:15px">${eta(p.milestoneKg)}</div></div>` : '<div></div>'}
    <div><div class="sub">${fmtNum(toDisp(p.goalKg), 0)} ${bodyUnit()} by</div><div class="mid" style="font-size:15px">${eta(p.goalKg)}</div></div>
  </div><p class="small">Units: ${bodyUnit()}. Dates are projections at your current pace.</p></div>

  <div class="card"><div class="quest">Energy</div><h2>Energy balance</h2>
    <div class="row between"><span>Formula estimate of daily burn</span><b>${fmtNum(r50(formulaTdee()))} kcal</b></div>
    <div class="row between" style="margin-top:6px"><span>Measured from your data</span><b>${ad ? fmtNum(r50(ad.tdee)) + ' kcal' : '-'}</b></div>
    <div class="row between" style="margin-top:6px"><span>Your target</span><b>${fmtNum(state.targets.kcal)} kcal · ${state.targets.protein} g protein</b></div>
    <p class="small">${ad ? `Measured from ${ad.days} fully logged days and your weight trend.` : 'Needs about 2 to 3 weeks of weigh-ins plus 10 fully logged food days. After that, this number beats any formula.'}</p></div>

  <div class="card"><h2>Last 7 days</h2>
    <div class="three"><div><div class="sub">Sessions</div><div class="mid">${s7.filter(s => !['warmup', 'mobility', 'legs'].includes(s.kind)).length}</div></div>
    <div><div class="sub">Classes</div><div class="mid">${s7.filter(s => s.kind === 'sport').length}</div></div>
    <div><div class="sub">Avg kcal</div><div class="mid">${fmtNum(avg(loggedDays(7).map(x => x.kcal)))}</div></div></div></div>

  ${recordsCard()}
  <div class="card row between"><div><h2 style="margin:0">Weekly recap</h2><div class="small">The last full week at a glance</div></div><button class="sm" data-act="sheetRecap">Open</button></div>

  <div class="card"><div class="row between"><h2 style="margin:0">Progress photos</h2><span class="tag">optional</span></div>
    <p class="small">Stored only on this phone, never uploaded, and not included in backups. Same spot, same light, every 2 to 4 weeks works best.</p>
    <div class="photos" id="photoGrid"><span class="small">Loading…</span></div>
    <div class="row" style="margin-top:10px;gap:8px"><button class="sm primary grow" data-act="photoAdd">+ Add photo</button><button class="sm grow" data-act="photoCompare" id="cmpBtn" hidden>Compare first and latest</button></div>
  </div>

  <div class="card"><h2>Weigh-ins</h2>
    <div class="row" style="margin-bottom:8px"><input type="date" id="wd" value="${todayStr()}" max="${todayStr()}" style="flex:1.2"><input id="wv" inputmode="decimal" placeholder="${bodyUnit()}" style="flex:1"><button class="sm primary" data-act="addWeightAt">Add</button></div>
    ${ws.length ? `<div class="list">${ws.map(w => `<div class="item"><div class="grow">${fmtDay(w.date)}</div><b>${wFmt(w.kg)}</b><button class="icon" data-act="delWeight" data-date="${w.date}" aria-label="Delete">×</button></div>`).join('')}</div>` : ''}
    ${allW.length > 10 ? `<button class="sm ghost full" style="margin-top:8px" data-act="toggleW">${ui.allW ? 'Show fewer' : `Show all ${allW.length}`}</button>` : ''}
  </div>`;
}

function viewMe() {
  const p = state.profile, tg = state.targets;
  return `
  <div class="card art tall hero"${artBg('rest')}><div class="quest">Player</div>
    <div class="daybig" style="margin:0">${esc(p.name)}</div><p class="sub" style="margin:4px 0 0">${fmtNum(p.heightCm)} cm · born ${p.birthYear} · goal ${wFmt(p.goalKg, 0)}</p></div>
  <div class="card"><div class="list">
    <div class="item"><div class="grow"><div class="name">Profile and goal</div><div class="small">Weight goal, pace, activity, units</div></div><button class="sm" data-act="sheetProfile">Edit</button></div>
    <div class="item"><div class="grow"><div class="name">Daily targets</div><div class="small">${fmtNum(tg.kcal)} kcal · ${tg.protein} g protein (${tg.source})</div></div><button class="sm" data-act="sheetTargets">Edit</button></div>
    <div class="item"><div class="grow"><div class="name">Weekly plan</div><div class="small">What to do each morning and evening</div></div><button class="sm" data-act="sheetPlan">Edit</button></div>
    <div class="item"><div class="grow"><div class="name">Workouts</div><div class="small">Exercises, reps, rounds, kettlebells</div></div><button class="sm" data-act="sheetTemplates">Edit</button></div>
    <div class="item"><div class="grow"><div class="name">Supplements</div><div class="small">${state.supplements.length} on your checklist</div></div><button class="sm" data-act="sheetSupps">Edit</button></div>
    <div class="item"><div class="grow"><div class="name">Food lookup keys</div><div class="small">USDA key${state.keys.usda ? ' set' : ': using demo key'}${state.keys.anthropic ? ' · Claude on' : ''}</div></div><button class="sm" data-act="sheetKeys">Edit</button></div>
    <div class="item"><div class="grow"><div class="name">Character</div><div class="small">Shows the exercises and fills the pictures</div></div><div class="row" style="gap:6px"><button class="sm ${state.skin === 'pilot_b' ? 'primary' : ''}" data-act="pilot" data-v="pilot_b">Guy</button><button class="sm ${state.skin === 'pilot_a' ? 'primary' : ''}" data-act="pilot" data-v="pilot_a">Girl</button></div></div>
  </div></div>
  <div class="card"><div class="quest">Backup</div><h2>Data</h2>
    <p class="small">All your data is stored only in this browser on this device. Nobody else can see it, including whoever shared this app with you. Back it up now and then.${state.meta.lastBackup ? ` Last backup: ${fmtDay(state.meta.lastBackup)}.` : ''}</p>
    <div class="row wrap"><button class="sm primary" data-act="exportData">Export backup</button><button class="sm" data-act="importData">Import backup</button><button class="sm danger" data-act="resetAll">Erase everything</button></div>
  </div>
  <div class="card"><h2>About</h2>
    <p class="small">IronSignal ${APP_VERSION}. Calorie targets use the Mifflin-St Jeor formula, then adjust to your own weight trend and food log. Food data: Open Food Facts and USDA FoodData Central. This is a personal tool, not medical advice.</p>
    <p class="small">iPhone: open in Safari, tap Share, then "Add to Home Screen".</p>
  </div>`;
}

/* ---------------- sheets ---------------- */
/* lock the page behind a sheet so only the sheet scrolls (iOS needs the fixed-body trick) */
function openSheet(renderFn) {
  ui.sheet = renderFn;
  $('#sheet').hidden = false;
  const p = $('#panel'); p.style.transform = ''; p.style.transition = '';
  renderSheet();
  p.scrollTop = 0;
}
function renderSheet() {
  if (!ui.sheet) return;
  const p = $('#panel'), y = p.scrollTop;
  p.innerHTML = '<div class="sheet-top"><div class="grab"></div><button class="sheet-x" data-act="closeSheet" aria-label="Close">×</button></div>' + ui.sheet();
  p.scrollTop = y;
}
function hideSheet() { ui.sheet = null; $('#sheet').hidden = true; $('#panel').innerHTML = ''; }
/* swipe down on the sheet (from its top, or anywhere when scrolled to the top) to close it */
(() => {
  const p = $('#panel');
  let y0 = null, dy = 0, dragging = false, fromTop = false;
  p.addEventListener('touchstart', e => {
    if (e.target.closest('[data-fig], input, textarea, select, video')) { y0 = null; return; }
    const onTop = e.target.closest('.sheet-top');
    fromTop = !!onTop; y0 = (onTop || p.scrollTop <= 0) ? e.touches[0].clientY : null; dy = 0; dragging = false;
  }, { passive: true });
  p.addEventListener('touchmove', e => {
    if (y0 == null) return;
    dy = e.touches[0].clientY - y0;
    if (dy > 6 && (dragging || fromTop || p.scrollTop <= 0)) {
      dragging = true; e.preventDefault();
      p.style.transition = 'none'; p.style.transform = `translateY(${dy}px)`;
    } else if (dy < 0 && !dragging) y0 = null;
  }, { passive: false });
  p.addEventListener('touchend', () => {
    if (!dragging) { y0 = null; return; }
    p.style.transition = 'transform .2s ease-out';
    if (dy > 110) { p.style.transform = 'translateY(100%)'; setTimeout(() => { p.style.transform = ''; p.style.transition = ''; ACT.closeSheet(); }, 180); }
    else p.style.transform = '';
    y0 = null; dragging = false;
  });
})();
function closeSheet() { if (typeof PL !== 'undefined' && PL.el && !PL.el.hidden) { $('#sheet').classList.remove('over'); hideSheet(); return; } stopScan(); ui.sheet = null; ui.sess = null; $('#sheet').hidden = true; $('#panel').innerHTML = ''; render(); }

/* --- workout session --- */
function sheetSession(tplId, rounds) {
  const t = tplById(tplId);
  ui.sess = {
    tpl: t, rounds: rounds || t.rounds, bell: t.heavy ? heavyBell() : state.currentBell, variants: {}, done: {}, reps: {}, pain: false, rpe: 7, notes: '', started: Date.now(),
  };
  t.exercises.forEach(e => { ui.sess.variants[e.id] = 0; ui.sess.reps[e.id] = e.reps; });
  openSheet(sessionHtml);
}
function sessionHtml() {
  const s = ui.sess, t = s.tpl;
  const head = `<h2>${esc(t.name)}</h2>${t.note ? `<p class="small">${esc(t.note)}</p>` : ''}
  ${t.kind === 'mobility' ? '' : `<div class="two"><div><label class="f">Rounds</label><div class="chips">${[1, 2, 3, 4, 5].map(n => `<button class="chip ${s.rounds === n ? 'on' : ''}" data-act="sRounds" data-v="${n}">${n}</button>`).join('')}</div></div>
  ${t.kind === 'kb' ? `<div><label class="f">${t.heavy ? 'Heavy bell' : 'Bell'}</label><div class="chips">${state.bells.map(b => `<button class="chip ${s.bell === b ? 'on' : ''}" data-act="sBell" data-v="${b}">${b} ${state.bellUnit}</button>`).join('')}</div></div>` : '<div></div>'}</div>`}`;
  if (!s.manual) {
    const mv = t.exercises.map(e => moveFor(exName(e, s.variants[e.id]))).filter(Boolean);
    const pri = [...new Set(mv.flatMap(m => m.pri))], sec = [...new Set(mv.flatMap(m => m.sec))].filter(x => !pri.includes(x));
    const sets = t.exercises.length * s.rounds;
    return `${head}
    <div class="row" style="margin-top:14px;gap:14px"><div style="width:46%">${muscleMap(pri, sec)}</div>
      <div class="grow">${t.kind === 'mobility' ? `<div class="mid">About ${Math.round(t.exercises.reduce((a, e) => a + (e.unit === 'sec' ? e.reps * (e.side === 'each side' ? 2 : 1) + (t.restEx || 0) : 60), 0) / 60)} min</div><div class="small">${t.exercises.length} stretches, one after another, with a timer for each hold.</div></div>` : `<div class="mid">${s.rounds} round${s.rounds > 1 ? 's' : ''}</div><div class="small">${t.exercises.length} exercises per round${t.restEx === 0 ? ', back to back with no rest' : ', with short rests'}. Rest ${t.restRound ? (t.restRound % 60 ? fmtNum(t.restRound / 60, 1) : t.restRound / 60) + ' min' : 'a minute'} between rounds.</div></div>`}</div>
    <h3>The plan</h3>
    <div class="list">${t.exercises.map((e, i) => {
      const v = s.variants[e.id];
      return `<div class="item"><span class="tag" style="min-width:26px;text-align:center">${i + 1}</span><div class="grow"><div class="name">${esc(exName(e, v))} ${e.shoulder ? '<span class="tag">shoulder</span>' : ''}</div>
        <div class="small">${exTarget(e, v)}</div>
        ${e.variants ? `<div class="chips" style="margin-top:6px">${e.variants.map((x, j) => `<button class="chip ${v === j ? 'on' : ''}" data-act="sVar" data-ex="${e.id}" data-v="${j}">${esc(x.name)}</button>`).join('')}</div>` : ''}</div>
        ${moveFor(exName(e, v)) ? `<button class="sm ghost" data-act="howTo" data-name="${esc(exName(e, v))}">How to</button>` : ''}</div>`;
    }).join('')}</div>
    <div class="sticky-foot"><button class="primary full" data-act="startProgram">Start program</button>
      <button class="ghost full" style="margin-top:8px" data-act="sManual">Log without timer (or a past day)</button></div>`;
  }
  return `${head}
  <label class="f">Date</label><input type="date" data-change="sDate" value="${s.date || todayStr()}" max="${todayStr()}">
  <h3>Exercises <button class="sm ghost" style="float:right;margin-top:-6px" data-act="sAll">Mark all</button></h3>
  ${t.exercises.map(e => {
    const v = s.variants[e.id], dn = s.done[e.id] || [];
    return `<div class="ex"><div class="row between"><div class="grow"><div class="name">${esc(exName(e, v))} ${e.shoulder ? '<span class="tag">shoulder</span>' : ''}</div>
      <div class="small">${exTarget(e, v)}</div></div>
      <div class="dots">${Array.from({ length: s.rounds }, (_, i) => `<button class="dot ${dn[i] ? 'on' : ''}" data-act="sDot" data-ex="${e.id}" data-i="${i}">${i + 1}</button>`).join('')}</div></div>
      ${e.variants ? `<div class="chips" style="margin-top:6px">${e.variants.map((x, i) => `<button class="chip ${v === i ? 'on' : ''}" data-act="sVar" data-ex="${e.id}" data-v="${i}">${esc(x.name)}</button>`).join('')}</div>` : ''}
      ${e.ladder ? `<div class="row" style="margin-top:6px"><span class="small grow">${e.unit === 'sec' ? 'Seconds' : 'Reps'} on your hardest round</span><input style="width:80px" inputmode="numeric" data-input="sReps" data-ex="${e.id}" value="${s.reps[e.id] ?? ''}"></div>` : ''}
    </div>`;
  }).join('')}
  ${wrapUpHtml(s)}
  <div class="sticky-foot row"><button class="ghost grow" data-act="sOverview">Back</button><button class="primary grow" data-act="saveSession">Save session</button></div>`;
}
function wrapUpHtml(s) {
  return `<label class="row" style="margin-top:14px"><input type="checkbox" ${s.pain ? 'checked' : ''} data-change="sPain"><span>Shoulder or joint pain during this session</span></label>
  <label class="f">How hard was it? <b id="rpeV">${s.rpe}</b> / 10</label><input type="range" min="1" max="10" value="${s.rpe}" data-input="sRpe">
  <div class="row between small"><span>Easy</span><span>6: hard but steady</span><span>10: max</span></div>
  <label class="f">Notes</label><textarea data-input="sNotes" placeholder="How did it feel?">${esc(s.notes)}</textarea>`;
}
function saveSession() {
  const s = ui.sess, t = s.tpl;
  const ex = t.exercises.map(e => ({
    id: e.id, name: exName(e, s.variants[e.id]), level: e.ladder ? exLevel(e) : undefined,
    done: Array.from({ length: s.rounds }, (_, i) => !!(s.done[e.id] || [])[i]),
    reps: e.ladder ? num(s.reps[e.id]) : undefined,
    target: (e.variants ? e.variants[s.variants[e.id]] : e).reps, unit: e.unit,
    bell: t.kind === 'kb' ? exBell(e, s) : undefined, optional: e.optional || undefined,
  }));
  const before = recordsMap(s.date || todayStr(), true);
  const full = ex.filter(e => !e.optional).every(e => e.done.every(Boolean));
  state.sessions.push({
    id: uid(), ts: Date.now(), date: s.date || todayStr(), tpl: t.id, name: t.name, kind: t.kind, rounds: s.rounds,
    bell: t.kind === 'kb' ? s.bell : undefined, ex, full, pain: s.pain, rpe: s.rpe, notes: s.notes.trim(),
  });
  if (t.kind === 'kb' && !t.heavy) state.currentBell = s.bell;
  const sess = state.sessions.at(-1);
  sess.minutes = s.played ? Math.max(1, Math.round(s.elapsed / 60000)) : null;
  const mult = e => /per arm|each side|per leg/.test(e.side || '') ? 2 : 1;
  let sets = 0, reps = 0, vol = 0;
  t.exercises.forEach(e => {
    const r = ex.find(x => x.id === e.id), n = r.done.filter(Boolean).length;
    const v = e.variants ? e.variants[s.variants[e.id]] : e;
    sets += n;
    if (e.unit !== 'sec' && e.unit !== 'min') { const k = n * (e.ladder ? (num(r.reps) || v.reps) : v.reps) * mult(v); reps += k; vol += k * (exBell(e, s) || 0); }
  });
  ui.newPRs = newRecords(before, sess);
  sess.sets = sets; sess.volume = t.kind === 'kb' ? vol : null; sess.totalReps = reps;
  save(); ui.sess = null;
  showComplete(sess);
}
function showComplete(sess) {
  const k = streak(), notes = progressionNotes().filter(n => n.type !== 'pain');
  openSheet(() => `<div class="hero-done">
    <div class="row between"><span class="pill sig">${I.check}Workout complete</span><span class="sub">${fmtDay(sess.date)}</span></div>
    <h1 style="margin-top:14px">${esc(sess.name)}</h1>
    <div class="stats">
      <div><b>${sess.minutes ?? "-"}</b><span>minutes</span></div>
      <div><b class="${sess.volume ? 'gradtext' : ''}">${fmtNum(sess.volume ?? sess.totalReps)}</b><span>${sess.volume ? 'volume (' + state.bellUnit + ')' : 'total reps'}</span></div>
      <div><b>${sess.sets}</b><span>sets</span></div>
    </div>
    <div class="row wrap" style="gap:6px;margin-top:10px">${k ? `<span class="pill hot">${I.flame}${k}-day streak</span>` : ''}${sess.full ? `<span class="pill sig">${I.bolt}Full session</span>` : ''}${sess.pain ? '<span class="pill" style="color:var(--warn)">Pain logged</span>' : ''}</div>
    ${(ui.newPRs || []).length ? `<div style="margin-top:12px">${ui.newPRs.map(r => `<div class="pr">${I.trophy}<span>New record: <b>${esc(r)}</b></span></div>`).join('')}</div>` : ''}
  </div>
  ${notes.length ? notes.map(n => `<div class="msg good">${esc(n.text)}</div>`).join('') : ''}
  <div class="sticky-foot"><button class="primary full" data-act="closeSheet">Done</button></div>`);
}

/* --- class / sport --- */
function sheetSport(type) {
  ui.sport = { type: type || 'BJJ', minutes: 90, spar: '', rpe: null, notes: '', date: todayStr() };
  openSheet(() => {
    const s = ui.sport;
    return `<h2>Log a class</h2>
    <div class="chips">${['BJJ', 'Taekwondo', 'Other'].map(x => `<button class="chip ${s.type === x ? 'on' : ''}" data-act="spType" data-v="${x}">${x}</button>`).join('')}</div>
    <label class="f">Date</label><input type="date" id="sp-date" value="${s.date}" max="${todayStr()}">
    <label class="row" style="margin-top:10px"><input type="checkbox" id="sp-pain"><span>Got hurt or something hurts</span></label>
    <details class="ingr"><summary>More details</summary>
      <div class="two"><div><label class="f">Minutes</label><input inputmode="numeric" id="sp-min" value="${s.minutes}"></div>
        <div><label class="f">Sparring rounds</label><input inputmode="numeric" id="sp-spar" value="${s.spar}"></div></div>
      <label class="f">How hard was it? <b id="rpeV">${s.rpe ?? '-'}</b> / 10</label><input type="range" min="1" max="10" value="${s.rpe ?? 7}" data-input="spRpe">
      <div class="row between small"><span>Easy drilling</span><span>Hard rolling</span><span>10: max</span></div>
      <label class="f">What you worked on</label><textarea id="sp-notes" placeholder="Techniques, positions, who you rolled with">${esc(s.notes)}</textarea>
    </details>
    <div class="sticky-foot row"><button class="ghost grow" data-act="closeSheet">Cancel</button><button class="primary grow" data-act="saveSport">Save</button></div>`;
  });
}

/* --- food --- */
function sheetFood(mode) {
  ui.food = { mode, text: '', items: [], busy: false, scanStatus: '', product: null };
  openSheet(foodHtml);
  if (mode === 'scan') setTimeout(startScan, 50);
}
function foodHtml() {
  const f = ui.food;
  const tabs = `<div class="chips" style="margin-bottom:10px">${[['search', 'Type it'], ['scan', 'Scan'], ['quick', 'Quick add']].map(([m, l]) => `<button class="chip ${f.mode === m ? 'on' : ''}" data-act="foodMode" data-v="${m}">${l}</button>`).join('')}</div>`;
  const dateNote = `<p class="small">Adding to ${ui.foodDate === todayStr() ? 'today' : fmtDay(ui.foodDate)}.</p>`;
  if (f.mode === 'quick') return `<h2>Quick add</h2>${tabs}${dateNote}
    <label class="f">Name</label><input id="q-name" placeholder="e.g. Restaurant burrito">
    <div class="two"><div><label class="f">Calories</label><input id="q-k" inputmode="decimal"></div><div><label class="f">Protein (g)</label><input id="q-p" inputmode="decimal"></div></div>
    <div class="two"><div><label class="f">Carbs (g)</label><input id="q-c" inputmode="decimal"></div><div><label class="f">Fat (g)</label><input id="q-f" inputmode="decimal"></div></div>
    <div class="sticky-foot"><button class="primary full" data-act="quickAdd">Add</button></div>`;
  if (f.mode === 'scan') return `<h2>Scan a barcode</h2>${tabs}${dateNote}
    ${f.product ? productHtml(f.product) : `<video id="scanVideo" playsinline muted></video>
    <p class="small">${esc(f.scanStatus || 'Point the camera at the barcode.')}</p>
    <div class="row"><input id="bc-in" inputmode="numeric" placeholder="Or type the barcode number"><button class="sm" data-act="bcLookup">Look up</button></div>`}`;
  return `<h2>Type what you ate</h2>${tabs}${dateNote}
    <textarea id="food-text" placeholder="e.g. 100g pork cutlet, 150g white rice cooked, 2 eggs">${esc(f.text)}</textarea>
    <p class="small">${state.keys.anthropic ? 'Claude splits your text into foods and estimates weights; numbers come from USDA.' : 'Give a weight for each item (100g chicken breast). Separate items with commas. Numbers come from USDA.'}</p>
    <button class="primary full" data-act="foodLookup" ${f.busy ? 'disabled' : ''}>${f.busy ? '<span class="spinner"></span> Looking up' : 'Look up'}</button>
    ${f.items.length ? `<h3>Check and add</h3>${f.items.map((it, i) => foodItemHtml(it, i)).join('')}
      <div class="sticky-foot"><button class="primary full" data-act="foodAddAll">Add ${f.items.filter(x => x.matches.length).length} item(s)</button></div>` : ''}`;
}
function foodItemHtml(it, i) {
  if (it.loading) return `<div class="card"><span class="spinner"></span> ${esc(it.label)}</div>`;
  if (!it.matches.length) return `<div class="card"><div class="name">${esc(it.label)}</div><div class="small warn">${esc(it.err || 'No match found. Try a simpler name, or use Quick add.')}</div><button class="sm ghost" data-act="foodDrop" data-i="${i}">Remove</button></div>`;
  const m = it.matches[it.sel], v = scale(m.per100, it.grams || 0);
  return `<div class="card"><div class="row between"><div class="name">${esc(it.label)}</div><button class="icon" data-act="foodDrop" data-i="${i}">×</button></div>
    <select data-change="foodSel" data-i="${i}">${it.matches.map((x, j) => `<option value="${j}" ${j === it.sel ? 'selected' : ''}>${esc(x.desc)} (${fmtNum(x.per100.kcal)} kcal/100g)</option>`).join('')}</select>
    <div class="row" style="margin-top:8px"><input style="width:100px" inputmode="decimal" value="${it.grams}" data-input="foodGrams" data-i="${i}"><span>grams</span>
      <span class="grow" style="text-align:right" id="fi-${i}">${fmtNum(v.kcal)} kcal · ${fmtNum(v.p)} g P</span></div>
    ${it.guess ? '<div class="small warn">Check the grams: no weight was given.</div>' : ''}
    <details class="ingr"><summary>Nutrition facts</summary><div id="ff-${i}">${factsHtml(m.per100, it.grams || 0, 'usda')}</div></details></div>`;
}
function infoHtml(info) {
  if (!info) return '';
  const nova = { 1: 'Unprocessed', 2: 'Culinary ingredient', 3: 'Processed', 4: 'Ultra-processed' }[info.nova];
  return `${info.nutriscore || nova ? `<div class="chips" style="margin-top:10px">
      ${info.nutriscore ? `<span class="pill ns ns-${info.nutriscore}">Nutri-Score ${info.nutriscore.toUpperCase()}</span>` : ''}
      ${nova ? `<span class="pill">NOVA ${info.nova} · ${nova}</span>` : ''}</div>` : ''}
    ${info.allergens?.length ? `<div class="small" style="margin-top:10px"><b>Allergens:</b> ${esc(info.allergens.join(', '))}</div>` : ''}
    ${info.ingredients ? `<details class="ingr"><summary>Ingredients</summary><p class="small">${esc(info.ingredients)}</p></details>` : ''}`;
}
function productHtml(pr) {
  const v = scale(pr.per100, pr.grams);
  return `<div class="card"><div class="row" style="gap:12px;align-items:flex-start">
      ${pr.info?.img ? `<img class="pimg" src="${esc(pr.info.img)}" alt="" loading="lazy" onerror="this.remove()">` : ''}
      <div class="grow"><div class="name">${esc(pr.name)}</div><div class="small">${fmtNum(pr.per100.kcal)} kcal and ${fmtNum(pr.per100.p, 1)} g protein per 100 g</div></div></div>
    <div class="row" style="margin-top:8px"><input style="width:100px" inputmode="decimal" value="${pr.grams}" data-input="prGrams"><span>grams</span><span class="grow" style="text-align:right" id="pr-v">${fmtNum(v.kcal)} kcal · ${fmtNum(v.p)} g P</span></div>
    <div id="pr-facts">${factsHtml(pr.per100, pr.grams, 'off', pr.info)}</div>
    ${infoHtml(pr.info)}</div>
    <div class="sticky-foot row"><button class="ghost grow" data-act="scanAgain">Scan another</button><button class="primary grow" data-act="productAdd">Add</button></div>`;
}
function sheetAmount(rec) {
  ui.amount = { ...rec, grams: rec.grams || 100 };
  openSheet(() => {
    const a = ui.amount, v = scale(a.per100, a.grams);
    return `<h2>${esc(a.name)}</h2><p class="small">${fmtNum(a.per100.kcal)} kcal per 100 g. Adding to ${ui.foodDate === todayStr() ? 'today' : fmtDay(ui.foodDate)}.</p>
      <div class="row"><input style="width:110px" inputmode="decimal" value="${a.grams}" data-input="amGrams"><span>grams</span><span class="grow" style="text-align:right" id="am-v">${fmtNum(v.kcal)} kcal · ${fmtNum(v.p)} g P</span></div>
      <div id="am-facts">${factsHtml(a.per100, a.grams, a.src, a.info)}</div>${infoHtml(a.info)}
      <div class="sticky-foot"><button class="primary full" data-act="amountAdd">Add</button></div>`;
  });
}

/* --- barcode scanning --- */
let scanCtl = null, scanStream = null, scanLoop = null;
function loadScript(src) {
  return new Promise((res, rej) => { if ($(`script[src="${src}"]`)) return res(); const s = document.createElement('script'); s.src = src; s.onload = res; s.onerror = () => rej(new Error('Could not load scanner')); document.head.appendChild(s); });
}
async function startScan() {
  const video = $('#scanVideo'); if (!video) return;
  try {
    if ('BarcodeDetector' in window) {
      const det = new window.BarcodeDetector({ formats: ['ean_13', 'ean_8', 'upc_a', 'upc_e'] });
      scanStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
      video.srcObject = scanStream; await video.play();
      const tick = async () => {
        if (!scanStream) return;
        try { const r = await det.detect(video); if (r.length) { onBarcode(r[0].rawValue); return; } } catch (e) { /* keep trying */ }
        scanLoop = setTimeout(tick, 250);
      };
      tick();
    } else {
      await loadScript('vendor/zxing-browser.min.js');
      const reader = new window.ZXingBrowser.BrowserMultiFormatReader();
      scanCtl = await reader.decodeFromConstraints({ video: { facingMode: 'environment' } }, video, (res, err, ctl) => {
        if (res) { ctl.stop(); scanCtl = null; onBarcode(res.getText()); }
      });
    }
  } catch (e) {
    ui.food.scanStatus = 'Camera not available (' + (e.name || e.message) + '). Allow camera access, or type the number below.';
    renderSheet();
  }
}
function stopScan() {
  if (scanCtl) { try { scanCtl.stop(); } catch (e) { /* ignore */ } scanCtl = null; }
  if (scanStream) { scanStream.getTracks().forEach(t => t.stop()); scanStream = null; }
  clearTimeout(scanLoop);
}
async function onBarcode(code) {
  stopScan();
  ui.food.scanStatus = 'Looking up ' + code + '…'; renderSheet();
  try {
    const pr = await offLookup(code);
    if (!pr) { ui.food.scanStatus = `Barcode ${code} is not in Open Food Facts. Use Type it or Quick add instead.`; renderSheet(); return; }
    ui.food.product = { ...pr, grams: pr.serving, code };
  } catch (e) { ui.food.scanStatus = e.message; }
  renderSheet();
}

/* --- settings sheets --- */
function sheetProfile() {
  ui.pfDraft = { ...state.profile };
  openSheet(() => `<h2>Profile and goal</h2>${profileForm(ui.pfDraft, false)}
    <label class="row" style="margin-top:12px"><input type="checkbox" id="pf-recalc" checked><span>Recalculate my calorie target</span></label>
    <div class="sticky-foot row"><button class="ghost grow" data-act="closeSheet">Cancel</button><button class="primary grow" data-act="saveProfile">Save</button></div>`);
}
function sheetTargets() {
  openSheet(() => `<h2>Daily targets</h2>
    <p class="small">Formula suggests ${fmtNum(targetFrom(formulaTdee()))} kcal${adaptiveTdee() ? `; your real data suggests ${fmtNum(targetFrom(adaptiveTdee().tdee))} kcal` : ''}. Safety floor: ${fmtNum(calFloor())} kcal.</p>
    <div class="two"><div><label class="f">Calories</label><input id="tg-k" inputmode="numeric" value="${state.targets.kcal}"></div>
    <div><label class="f">Protein (g)</label><input id="tg-p" inputmode="numeric" value="${state.targets.protein}"></div></div>
    <label class="f">Water (ml per day)</label><input id="tg-w" inputmode="numeric" value="${waterTarget()}">
    <p class="small">Default is about 35 ml per kg of body weight. Drink extra on BJJ days.</p>
    <div class="sticky-foot row"><button class="ghost grow" data-act="closeSheet">Cancel</button><button class="primary grow" data-act="saveTargets">Save</button></div>`);
}
function sheetSupps() {
  openSheet(() => `<h2>Supplements</h2>
    ${state.supplements.map((s, i) => `<div class="card"><div class="row"><input class="grow" value="${esc(s.name)}" data-change="spEdit" data-i="${i}" data-f="name" placeholder="Name"><button class="icon" data-act="spDel" data-i="${i}">×</button></div>
      <div class="row" style="margin-top:8px"><input class="grow" value="${esc(s.dose)}" data-change="spEdit" data-i="${i}" data-f="dose" placeholder="Dose">
      <select style="width:110px" data-change="spEdit" data-i="${i}" data-f="max">${[1, 2, 3, 4].map(n => `<option value="${n}" ${s.max === n ? 'selected' : ''}>${n} pill${n > 1 ? 's' : ''}</option>`).join('')}</select></div>
      <label class="row" style="margin-top:8px"><input type="checkbox" ${s.optional ? 'checked' : ''} data-change="spEdit" data-i="${i}" data-f="optional"><span class="small">Optional (not every day)</span></label></div>`).join('')}
    <button class="full" data-act="spAdd">+ Add supplement</button>
    <div class="sticky-foot"><button class="primary full" data-act="closeSheet">Done</button></div>`);
}
function sheetPlan() {
  openSheet(() => `<h2>Weekly plan</h2><p class="small">Tick what you do each morning and set rounds. The evening field is for classes like BJJ.</p>
    ${WEEK_ORDER.map(d => {
      const pl = state.plan[d];
      return `<div class="card"><h2>${DOW[d]}</h2>
        ${workouts().map(t => {
          const it = pl.am.find(x => x.tpl === t.id);
          const hasRounds = t.kind === 'kb' || t.kind === 'cal';
          return `<div class="row" style="margin:6px 0"><input type="checkbox" ${it ? 'checked' : ''} data-change="plToggle" data-d="${d}" data-t="${t.id}"><span class="grow">${esc(t.name)}</span>
            ${hasRounds && it ? `<select style="width:110px" data-change="plRounds" data-d="${d}" data-t="${t.id}">${[1, 2, 3, 4, 5].map(n => `<option ${(it.rounds || t.rounds) === n ? 'selected' : ''} value="${n}">${n} round${n > 1 ? 's' : ''}</option>`).join('')}</select>` : ''}</div>`;
        }).join('')}
        <label class="f">Evening</label><input value="${esc(pl.pm)}" placeholder="e.g. BJJ" data-change="plPm" data-d="${d}"></div>`;
    }).join('')}
    <div class="sticky-foot"><button class="primary full" data-act="closeSheet">Done</button></div>`);
}
function sheetTemplates() {
  openSheet(() => `<h2>Workouts</h2>
    <div class="card"><h2>Kettlebells</h2><label class="f">Bells you own (comma separated)</label>
      <div class="row"><input id="bells" value="${state.bells.join(', ')}" data-change="bells"><select style="width:80px" data-change="bellUnit"><option ${state.bellUnit === 'lb' ? 'selected' : ''}>lb</option><option ${state.bellUnit === 'kg' ? 'selected' : ''}>kg</option></select></div></div>
    ${workouts().map((t, ti) => `<div class="card">
      <div class="row"><input class="grow" value="${esc(t.name)}" data-change="tpName" data-t="${ti}">
        ${t.kind === 'kb' || t.kind === 'cal' ? `<select style="width:120px" data-change="tpRest" data-t="${ti}" aria-label="Rest between rounds">${[30, 45, 60, 90, 120, 150, 180].map(v => `<option value="${v}" ${(t.restRound ?? 60) === v ? 'selected' : ''}>${v < 60 ? v + ' s' : (v / 60) + ' min'} rest</option>`).join('')}</select>` : ''}
        ${t.kind === 'kb' || t.kind === 'cal' ? `<select style="width:110px" data-change="tpRounds" data-t="${ti}">${[1, 2, 3, 4, 5].map(n => `<option ${t.rounds === n ? 'selected' : ''} value="${n}">${n} rounds</option>`).join('')}</select>` : ''}</div>
      ${t.exercises.map((e, ei) => `<div class="ex">
        ${e.ladder ? `<select data-change="exLevel" data-t="${ti}" data-e="${ei}">${e.ladder.map((n, li) => `<option value="${li}" ${exLevel(e) === li ? 'selected' : ''}>Level ${li + 1}: ${esc(n)}</option>`).join('')}</select>`
          : e.variants ? `<div class="name">${e.variants.map(v => esc(v.name)).join(' or ')}</div>`
          : `<input value="${esc(e.name)}" data-change="exEdit" data-t="${ti}" data-e="${ei}" data-f="name">`}
        <div class="row" style="margin-top:6px">
          ${e.variants ? e.variants.map((v, vi) => `<input style="width:70px" inputmode="numeric" value="${v.reps}" data-change="exVar" data-t="${ti}" data-e="${ei}" data-v="${vi}">`).join('')
            : `<input style="width:70px" inputmode="numeric" value="${e.reps}" data-change="exEdit" data-t="${ti}" data-e="${ei}" data-f="reps">`}
          <span class="small">${e.unit === 'sec' ? 'sec' : e.unit === 'min' ? 'min' : 'reps'}</span>
          ${e.variants ? '' : `<input class="grow" value="${esc(e.side || '')}" placeholder="per arm, per leg…" data-change="exEdit" data-t="${ti}" data-e="${ei}" data-f="side">`}
          <button class="icon" data-act="exDel" data-t="${ti}" data-e="${ei}">×</button></div></div>`).join('')}
      <button class="sm ghost" style="margin-top:8px" data-act="exAdd" data-t="${ti}">+ Add exercise</button></div>`).join('')}
    <button class="sm danger" data-act="tpReset">Undo my workout edits</button>
    <div class="sticky-foot"><button class="primary full" data-act="closeSheet">Done</button></div>`);
}
function sheetKeys() {
  openSheet(() => `<h2>Food lookup keys</h2>
    <label class="f">USDA FoodData Central API key</label><input id="k-usda" value="${esc(state.keys.usda)}" placeholder="Leave blank to use the shared demo key" autocomplete="off">
    <p class="small">Free, takes a minute: sign up at fdc.nal.usda.gov/api-key-signup. The demo key only allows a few lookups per hour.</p>
    <label class="f">Claude API key (optional)</label><input id="k-cl" value="${esc(state.keys.anthropic)}" placeholder="sk-ant-…" autocomplete="off">
    <p class="small">Lets you type meals naturally ("2 eggs and toast") and estimates weights. Uses your own Anthropic account. Keys are stored only on this device and sent only to USDA and Anthropic.</p>
    <div class="sticky-foot row"><button class="ghost grow" data-act="closeSheet">Cancel</button><button class="primary grow" data-act="saveKeys">Save</button></div>`);
}

/* ---------------- progress photos (IndexedDB, this device only) ---------------- */
const Photos = {
  db: null,
  open() {
    if (this.db) return Promise.resolve(this.db);
    return new Promise((res, rej) => {
      const r = indexedDB.open('ironsignal-photos', 1);
      r.onupgradeneeded = () => r.result.createObjectStore('photos', { keyPath: 'id' });
      r.onsuccess = () => { this.db = r.result; res(this.db); };
      r.onerror = () => rej(r.error);
    });
  },
  async tx(mode, fn) { const db = await this.open(); return new Promise((res, rej) => { const t = db.transaction('photos', mode), st = t.objectStore('photos'); const out = fn(st); t.oncomplete = () => res(out?.result ?? out); t.onerror = () => rej(t.error); }); },
  all() { return this.tx('readonly', st => st.getAll()); },
  put(p) { return this.tx('readwrite', st => st.put(p)); },
  del(id) { return this.tx('readwrite', st => st.delete(id)); },
};
const photoURLs = new Map();
function photoURL(p) { if (!photoURLs.has(p.id)) photoURLs.set(p.id, URL.createObjectURL(p.blob)); return photoURLs.get(p.id); }
async function loadPhotoGrid() {
  const g = $('#photoGrid'); if (!g) return;
  let list = [];
  try { list = (await Photos.all()).sort((a, b) => a.date < b.date ? -1 : 1); } catch (e) { g.innerHTML = '<span class="small">Photos are not available in this browser.</span>'; return; }
  ui.photos = list;
  g.innerHTML = list.length ? list.map(p => `<button class="ph" data-act="photoOpen" data-id="${p.id}"><img src="${photoURL(p)}" alt="Progress photo ${fmtDay(p.date)}"><span>${parseD(p.date).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}</span></button>`).join('') : '<span class="small">No photos yet.</span>';
  const c = $('#cmpBtn'); if (c) c.hidden = list.length < 2;
}
function shrinkImage(file) {
  return new Promise((res, rej) => {
    const url = URL.createObjectURL(file), img = new Image();
    img.onload = () => {
      const k = Math.min(1, 1280 / Math.max(img.naturalWidth, img.naturalHeight));
      const c = document.createElement('canvas'); c.width = Math.round(img.naturalWidth * k); c.height = Math.round(img.naturalHeight * k);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height); URL.revokeObjectURL(url);
      c.toBlob(b => b ? res(b) : rej(new Error('Could not read photo')), 'image/jpeg', 0.84);
    };
    img.onerror = () => { URL.revokeObjectURL(url); rej(new Error('Could not read that photo')); };
    img.src = url;
  });
}
function photoAt(p) { const kg = state.weights.find(w => w.date === p.date)?.kg ?? trendSeries().filter(w => w.date <= p.date).at(-1)?.trend; return kg ? wFmt(kg) : ''; }

/* ---------------- actions ---------------- */
const ACT = {
  foodInfo(el) {
    const e = (state.food[ui.foodDate] || []).find(x => x.id === el.dataset.id); if (!e) return;
    const g = e.grams || 100, per100 = { kcal: e.kcal / g * 100, p: e.p / g * 100, c: e.c / g * 100, f: e.f / g * 100 };
    if (e.nx) per100.nx = Object.fromEntries(Object.entries(e.nx).map(([k, v]) => [k, v / g * 100]));
    openSheet(() => `<h2>${esc(e.name)}</h2>${e.grams ? '' : '<p class="small">No weight was logged, so these are the totals as entered.</p>'}
      ${factsHtml(per100, g, e.src, e.grams ? e.info : { ...e.info, asEntered: true })}${infoHtml(e.info)}
      ${e.nx || e.src === 'quick' ? '' : `<p class="small">${ui.foodDate < todayStr() ? 'Full labels are only kept for the day you log them. Scan or search again to see it.' : 'Added before full labels were saved, so only the main numbers are here.'}</p>`}
      <div class="sticky-foot row"><button class="danger grow" data-act="delFoodSheet" data-id="${e.id}">Delete</button><button class="primary grow" data-act="closeSheet">Close</button></div>`);
  },
  delFoodSheet(el) { ACT.delFood(el); closeSheet(); },
  pilot(el) { state.skin = el.dataset.v; setFigureSkin(state.skin); save(); render(); },
  goFood: () => { ui.tab = 'food'; ui.foodDate = todayStr(); render(); $('#scroll').scrollTop = 0; },
  tab: el => { ui.tab = el.dataset.tab; if (ui.tab === 'food') ui.foodDate = todayStr(); render(); $('#scroll').scrollTop = 0; },
  closeSheet: () => closeSheet(),

  finishOnboarding() {
    let p;
    try { p = readProfileForm(); } catch (e) { toast(e.message); return; }
    p.startDate = todayStr();
    state.profile = p;
    state.weights = [{ date: todayStr(), kg: p.startKg }];
    if ($('#ob-plan').checked) state.plan = examplePlan();
    if ($('#ob-supp').checked) state.supplements = exampleSupplements();
    state.targets = { kcal: targetFrom(formulaTdee()), protein: proteinTarget(), source: 'formula' };
    state.targets.water = waterTarget();
    save(); ui.tab = 'today'; render(); toast('All set. Your target: ' + fmtNum(state.targets.kcal) + ' kcal');
  },

  logWeight() {
    const v = num($('#wIn').value); if (!v) return toast('Enter a weight');
    const kg = fromDisp(v); if (kg < 30 || kg > 350) return toast('That weight looks off');
    state.weights = state.weights.filter(w => w.date !== todayStr()).concat({ date: todayStr(), kg });
    ui.editW = false; save(); render(); toast('Logged');
  },
  editWeight() { ui.editW = true; render(); setTimeout(() => $('#wIn')?.focus(), 50); },
  addWeightAt() {
    const d = $('#wd').value, v = num($('#wv').value);
    if (!d || !v) return toast('Pick a date and weight');
    if (d > todayStr()) return toast('That date is in the future');
    const kg = fromDisp(v); if (kg < 30 || kg > 350) return toast('That weight looks off');
    state.weights = state.weights.filter(w => w.date !== d).concat({ date: d, kg }); save(); render();
  },
  delWeight(el) { if (confirm('Delete this weigh-in?')) { state.weights = state.weights.filter(w => w.date !== el.dataset.date); save(); render(); } },
  toggleW() { ui.allW = !ui.allW; render(); },
  chartDays(el) { ui.chartDays = +el.dataset.v; render(); },

  supp(el) { const d = todayStr(); (state.suppLog[d] ||= {})[el.dataset.id] = +el.dataset.v; save(); render(); renderSheet(); },
  water(el) { const d = todayStr(); state.water[d] = Math.max(0, (state.water[d] || 0) + (+el.dataset.v) * GLASS); save(); render(); if (+el.dataset.v > 0 && state.water[d] >= waterTarget() && state.water[d] - GLASS < waterTarget()) toast('Water goal hit'); },
  sheetRecap: () => sheetRecap(),
  exHistory(el) { sheetExHistory(el.dataset.k, !!el.dataset.kb); },
  suppsToday: () => sheetSuppsToday(), planToday: () => sheetTrainToday(), sheetCoach: () => sheetCoach(), sheetEnergy: () => sheetEnergy(),
  applyTarget(el) { state.targets.kcal = +el.dataset.v; state.targets.source = 'adjusted ' + fmtDay(todayStr()); save(); render(); renderSheet(); toast('Target updated'); },

  foodDay(el) { const d = addDays(ui.foodDate, +el.dataset.d); if (d > todayStr()) return; ui.foodDate = d; render(); },
  openFood(el) { sheetFood(el.dataset.mode); },
  foodMode(el) { stopScan(); ui.food.mode = el.dataset.v; ui.food.product = null; ui.food.scanStatus = ''; renderSheet(); if (ui.food.mode === 'scan') setTimeout(startScan, 50); },
  delFood(el) { const L = state.food[ui.foodDate] || []; state.food[ui.foodDate] = L.filter(e => e.id !== el.dataset.id); if (!state.food[ui.foodDate].length) delete state.food[ui.foodDate]; save(); render(); },
  recentAdd(el) { sheetAmount(state.recent[+el.dataset.i]); },
  amountAdd() { const a = ui.amount; if (!(a.grams > 0)) return toast('Enter grams'); addFood(ui.foodDate, a.name, a.grams, a.per100, a.src, a.info); save(); closeSheet(); toast('Added'); },
  async foodLookup() {
    const f = ui.food; f.text = $('#food-text').value.trim(); if (!f.text) return toast('Type what you ate');
    f.busy = true; f.items = []; renderSheet();
    let parsed;
    if (state.keys.anthropic) {
      try { parsed = await claudeParse(f.text); } catch (e) { toast('Claude unavailable, using simple parsing'); }
    }
    if (!parsed || !parsed.length) parsed = localParse(f.text);
    f.items = parsed.map(p => ({ ...p, matches: [], sel: 0, loading: true }));
    renderSheet();
    await Promise.all(f.items.map(async it => {
      try { it.matches = await usdaSearch(it.query); } catch (e) { it.err = e.message; }
      it.loading = false;
    }));
    f.busy = false; if (ui.sheet === foodHtml) renderSheet();
  },
  foodDrop(el) { ui.food.items.splice(+el.dataset.i, 1); renderSheet(); },
  foodAddAll() {
    const items = ui.food.items.filter(it => it.matches.length && it.grams > 0);
    if (!items.length) return toast('Nothing to add');
    items.forEach(it => { const m = it.matches[it.sel]; addFood(ui.foodDate, m.desc, it.grams, m.per100, 'usda'); });
    save(); closeSheet(); toast(`Added ${items.length} item${items.length > 1 ? 's' : ''}`);
  },
  photoAdd() {
    const inp = document.createElement('input'); inp.type = 'file'; inp.accept = 'image/*';
    inp.onchange = async () => {
      const f = inp.files[0]; if (!f) return;
      try { const blob = await shrinkImage(f); await Photos.put({ id: uid(), date: todayStr(), blob, ts: Date.now() }); toast('Photo saved on this phone'); loadPhotoGrid(); }
      catch (e) { toast(e.message || 'Could not save photo'); }
    };
    inp.click();
  },
  photoOpen(el) {
    const p = ui.photos.find(x => x.id === el.dataset.id); if (!p) return;
    openSheet(() => `<h2>${fmtDay(p.date)}</h2><p class="sub">${photoAt(p)}</p><img class="ph-big" src="${photoURL(p)}" alt="Progress photo">
      <div class="sticky-foot row"><button class="danger grow" data-act="photoDel" data-id="${p.id}">Delete</button><button class="primary grow" data-act="closeSheet">Close</button></div>`);
  },
  async photoDel(el) { if (!confirm('Delete this photo from this phone?')) return; await Photos.del(el.dataset.id); closeSheet(); },
  photoCompare() {
    const L = ui.photos; if (L.length < 2) return;
    const a = L[0], b = L.at(-1);
    openSheet(() => `<h2>Then and now</h2><div class="two">
      ${[a, b].map(p => `<div><img class="ph-big" src="${photoURL(p)}" alt=""><div class="mid" style="margin-top:6px">${photoAt(p) || '-'}</div><div class="small">${fmtDay(p.date)}</div></div>`).join('')}</div>
      <p class="small">${daysBetween(a.date, b.date)} days apart.</p><div class="sticky-foot"><button class="primary full" data-act="closeSheet">Close</button></div>`);
  },
  mealOpen(el) { sheetMeal(el.dataset.id); },
  mealAdd(el) {
    const m = state.meals.find(x => x.id === el.dataset.id); if (!m) return;
    m.items.forEach(e => (state.food[ui.foodDate] ||= []).push({ id: uid(), ...e, ts: Date.now() }));
    save(); closeSheet(); toast(`Added ${m.name}`);
  },
  mealDel(el) { if (!confirm('Delete this saved meal?')) return; state.meals = state.meals.filter(m => m.id !== el.dataset.id); save(); closeSheet(); },
  mealSave() { sheetMealSave(); },
  mealSaveDo() {
    const name = $('#ml-name').value.trim(); if (!name) return toast('Give the meal a name');
    const ids = new Set($$('.ml-pick').filter(c => c.checked).map(c => c.value));
    const items = (state.food[ui.foodDate] || []).filter(e => ids.has(e.id)).map(mealItem);
    if (!items.length) return toast('Pick at least one food');
    state.meals.push({ id: uid(), name, items }); save(); closeSheet(); toast('Meal saved');
  },
  quickAdd() {
    const name = $('#q-name').value.trim() || 'Quick add', k = num($('#q-k').value);
    if (k == null) return toast('Enter calories');
    (state.food[ui.foodDate] ||= []).push({ id: uid(), name, grams: 0, kcal: k, p: num($('#q-p').value) || 0, c: num($('#q-c').value) || 0, f: num($('#q-f').value) || 0, src: 'quick', ts: Date.now() });
    save(); closeSheet(); toast('Added');
  },
  bcLookup() { const c = $('#bc-in').value.replace(/\D/g, ''); if (c.length < 6) return toast('Enter the full barcode'); onBarcode(c); },
  scanAgain() { ui.food.product = null; ui.food.scanStatus = ''; renderSheet(); setTimeout(startScan, 50); },
  productAdd() { const p = ui.food.product; if (!(p.grams > 0)) return toast('Enter grams'); addFood(ui.foodDate, p.name, p.grams, p.per100, 'off', p.info); save(); closeSheet(); toast('Added'); },

  startSession(el) { sheetSession(el.dataset.tpl, +el.dataset.rounds); },
  quickDone(el) {
    const t = tplById(el.dataset.tpl);
    state.sessions.push({ id: uid(), ts: Date.now(), date: todayStr(), tpl: t.id, name: t.name, kind: t.kind, full: true });
    save(); render(); renderSheet(); toast(t.name + ' done');
  },
  undoQuick(el) {
    const d = todayStr(), i = state.sessions.findIndex(s => s.date === d && s.tpl === el.dataset.tpl);
    if (i >= 0) { state.sessions.splice(i, 1); save(); render(); }
  },
  sRounds(el) { ui.sess.rounds = +el.dataset.v; renderSheet(); },
  sBell(el) { ui.sess.bell = +el.dataset.v; renderSheet(); },
  sVar(el) { ui.sess.variants[el.dataset.ex] = +el.dataset.v; renderSheet(); },
  sManual() { ui.sess.manual = true; ui.sess.date = todayStr(); renderSheet(); $('#panel').scrollTop = 0; },
  sOverview() { ui.sess.manual = false; renderSheet(); },
  sDot(el) { const a = (ui.sess.done[el.dataset.ex] ||= []); a[+el.dataset.i] = !a[+el.dataset.i]; renderSheet(); },
  sAll() { const s = ui.sess; const all = s.tpl.exercises.every(e => (s.done[e.id] || []).filter(Boolean).length >= s.rounds); s.tpl.exercises.forEach(e => { s.done[e.id] = Array(s.rounds).fill(!all); }); renderSheet(); },
  saveSession,
  delSession(el) { if (confirm('Delete this session?')) { state.sessions = state.sessions.filter(s => s.id !== el.dataset.id); save(); render(); } },
  levelUp(el) { const t = workouts().find(t => t.exercises.some(e => e.id === el.dataset.ex)); const e = t.exercises.find(e => e.id === el.dataset.ex); state.levels[e.id] = Math.min(exLevel(e) + 1, e.ladder.length - 1); save(); render(); toast('Next level: ' + exName(e)); },

  sport(el) { sheetSport(el.dataset.type); },
  spType(el) { ui.sport.type = el.dataset.v; ui.sport.date = $('#sp-date').value || todayStr(); ui.sport.minutes = $('#sp-min').value; ui.sport.spar = $('#sp-spar').value; ui.sport.notes = $('#sp-notes').value; renderSheet(); },
  saveSport() {
    const s = ui.sport;
    const sd = $('#sp-date').value, date = sd && sd <= todayStr() ? sd : todayStr();
    state.sessions.push({ id: uid(), ts: Date.now(), date, tpl: 'sport', name: s.type, kind: 'sport', minutes: num($('#sp-min').value), spar: num($('#sp-spar').value), rpe: s.rpe, pain: $('#sp-pain').checked, notes: $('#sp-notes').value.trim(), full: true });
    save(); closeSheet(); toast(s.type + ' logged' + (date !== todayStr() ? ' for ' + fmtDay(date) : ''));
  },

  sheetProfile, sheetTargets, sheetSupps, sheetPlan, sheetTemplates, sheetKeys,
  saveProfile() {
    let p; try { p = readProfileForm(state.profile); } catch (e) { return toast(e.message); }
    state.profile = p;
    if ($('#pf-recalc').checked) state.targets = { water: state.targets.water, kcal: targetFrom(adaptiveTdee()?.tdee ?? formulaTdee()), protein: proteinTarget(), source: 'recalculated' };
    save(); closeSheet(); toast('Saved');
  },
  saveTargets() {
    const k = num($('#tg-k').value), p = num($('#tg-p').value);
    if (!k || !p) return toast('Enter both numbers');
    if (k < calFloor()) toast(`Below the safety floor of ${fmtNum(calFloor())} kcal. Saved anyway; consider raising it.`);
    const w = num($('#tg-w').value);
    state.targets = { kcal: Math.round(k), protein: Math.round(p), water: w && w >= 500 && w <= 8000 ? Math.round(w) : state.targets.water, source: 'manual' }; save(); closeSheet();
  },
  spAdd() { state.supplements.push({ id: uid(), name: '', dose: '', max: 1 }); save(); renderSheet(); },
  spDel(el) { state.supplements.splice(+el.dataset.i, 1); save(); renderSheet(); },
  exAdd(el) { const t = editable(+el.dataset.t); t.exercises.push({ id: 'x-' + uid(), name: 'New exercise', reps: 10, side: '' }); save(); renderSheet(); },
  exDel(el) { const t = editable(+el.dataset.t); t.exercises.splice(+el.dataset.e, 1); save(); renderSheet(); },
  tpReset() { if (confirm('Undo all your workout edits? Your session history is kept.')) { state.edits = {}; state.levels = {}; save(); renderSheet(); } },
  saveKeys() { state.keys.usda = $('#k-usda').value.trim(); state.keys.anthropic = $('#k-cl').value.trim(); save(); closeSheet(); toast('Saved'); },

  async exportData() {
    const name = `ironsignal-backup-${todayStr()}.json`;
    const blob = new Blob([JSON.stringify(state)], { type: 'application/json' });
    state.meta.lastBackup = todayStr(); save();
    try {
      const file = new File([blob], name, { type: 'application/json' });
      if (navigator.canShare && navigator.canShare({ files: [file] })) { await navigator.share({ files: [file], title: name }); render(); return; }
    } catch (e) { if (e.name === 'AbortError') return; }
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click(); a.remove();
    render();
  },
  importData() {
    const inp = document.createElement('input'); inp.type = 'file'; inp.accept = 'application/json,.json';
    inp.onchange = async () => {
      try {
        const data = JSON.parse(await inp.files[0].text());
        if (!data || !data.v || !Array.isArray(data.weights)) throw new Error('Not a IronSignal backup');
        if (state.profile && !confirm('Replace everything on this device with this backup?')) return;
        state = dayStretches(upgrade(Object.assign(blank(), data))); save(); ui.tab = 'today'; render(); toast('Backup restored');
      } catch (e) { toast(e.message || 'Could not read that file'); }
    };
    inp.click();
  },
  resetAll() {
    if (!confirm('Erase all your IronSignal data on this device? Export a backup first if you want to keep it.')) return;
    if (!confirm('Really erase everything? This cannot be undone.')) return;
    localStorage.removeItem(STORE_KEY); state = blank(); render();
  },
};

/* change handlers (fire on change, no full re-render needed for most) */
const CHG = {
  pfUnits() {
    const d = draftFromForm(state.profile ? { ...state.profile } : {});
    if (!state.profile) $('#view').innerHTML = viewOnboarding(d);
    else { ui.pfDraft = d; renderSheet(); }
  },
  sPain(el) { ui.sess.pain = el.checked; },
  sDate(el) { ui.sess.date = el.value && el.value <= todayStr() ? el.value : todayStr(); },
  foodSel(el) { const it = ui.food.items[+el.dataset.i]; it.sel = +el.value; renderSheet(); },
  spEdit(el) { const s = state.supplements[+el.dataset.i], f = el.dataset.f; s[f] = f === 'optional' ? el.checked : f === 'max' ? +el.value : el.value; save(); },
  plToggle(el) {
    const pl = state.plan[el.dataset.d], id = el.dataset.t;
    if (el.checked) { const order = WORKOUTS.map(t => t.id); pl.am.push({ tpl: id, rounds: tplById(id).rounds }); pl.am.sort((a, b) => order.indexOf(a.tpl) - order.indexOf(b.tpl)); }
    else pl.am = pl.am.filter(x => x.tpl !== id);
    save(); renderSheet();
  },
  plRounds(el) { const it = state.plan[el.dataset.d].am.find(x => x.tpl === el.dataset.t); if (it) it.rounds = +el.value; save(); },
  plPm(el) { state.plan[el.dataset.d].pm = el.value.trim(); save(); },
  bells(el) { const b = el.value.split(/[,\s]+/).map(num).filter(n => n > 0).sort((a, b) => a - b); if (b.length) { state.bells = [...new Set(b)]; if (!state.bells.includes(state.currentBell)) state.currentBell = state.bells[0]; save(); } },
  bellUnit(el) { state.bellUnit = el.value; save(); },
  tpName(el) { editable(+el.dataset.t).name = el.value.trim() || 'Workout'; save(); },
  tpRest(el) { editable(+el.dataset.t).restRound = +el.value; save(); },
  tpRounds(el) { editable(+el.dataset.t).rounds = +el.value; save(); },
  exLevel(el) { const e = workouts()[+el.dataset.t].exercises[+el.dataset.e]; state.levels[e.id] = +el.value; save(); },
  exEdit(el) { const e = editable(+el.dataset.t).exercises[+el.dataset.e]; e[el.dataset.f] = el.dataset.f === 'reps' ? (num(el.value) || 0) : el.value; save(); },
  exVar(el) { const e = editable(+el.dataset.t).exercises[+el.dataset.e]; e.variants[+el.dataset.v].reps = num(el.value) || 0; save(); },
};
/* input handlers (live, while typing) */
const INP = {
  sReps(el) { ui.sess.reps[el.dataset.ex] = el.value; },
  sRpe(el) { ui.sess.rpe = +el.value; $('#rpeV').textContent = el.value; },
  sNotes(el) { ui.sess.notes = el.value; },
  spRpe(el) { ui.sport.rpe = +el.value; $('#rpeV').textContent = el.value; },
  foodGrams(el) { const it = ui.food.items[+el.dataset.i]; it.grams = num(el.value) || 0; const v = scale(it.matches[it.sel].per100, it.grams); $('#fi-' + el.dataset.i).textContent = `${fmtNum(v.kcal)} kcal · ${fmtNum(v.p)} g P`; const ff = $('#ff-' + el.dataset.i); if (ff) ff.innerHTML = factsHtml(it.matches[it.sel].per100, it.grams, 'usda'); },
  prGrams(el) { const p = ui.food.product; p.grams = num(el.value) || 0; const v = scale(p.per100, p.grams); $('#pr-v').textContent = `${fmtNum(v.kcal)} kcal · ${fmtNum(v.p)} g P`; $('#pr-facts').innerHTML = factsHtml(p.per100, p.grams, 'off', p.info); },
  amGrams(el) { const a = ui.amount; a.grams = num(el.value) || 0; const v = scale(a.per100, a.grams); $('#am-v').textContent = `${fmtNum(v.kcal)} kcal · ${fmtNum(v.p)} g P`; $('#am-facts').innerHTML = factsHtml(a.per100, a.grams, a.src, a.info); },
};

document.addEventListener('click', e => {
  const el = e.target.closest('[data-act]'); if (!el || el.disabled) return;
  const fn = ACT[el.dataset.act]; if (fn) fn(el, e);
});
document.addEventListener('change', e => { const el = e.target.closest('[data-change]'); if (el && CHG[el.dataset.change]) CHG[el.dataset.change](el); });
document.addEventListener('input', e => { const el = e.target.closest('[data-input]'); if (el && INP[el.dataset.input]) INP[el.dataset.input](el); });
document.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.id === 'wIn') ACT.logWeight(); });

/* Re-render when the app comes back to the foreground on a new day. */
let lastDay = todayStr();
document.addEventListener('visibilitychange', () => { if (!document.hidden && todayStr() !== lastDay) { lastDay = todayStr(); if (pruneLabels()) save(); ui.foodDate = lastDay; if (!ui.sheet) render(); } });

/* ---------------- updates ---------------- */
function showUpdateBanner(worker) {
  if ($('#updBar')) return;
  const b = document.createElement('div');
  b.id = 'updBar';
  b.innerHTML = `<span>${I.bolt}<b>New version ready</b><small>Your data stays as it is.</small></span><button class="sm primary" id="updGo">Update</button><button class="icon" id="updX" aria-label="Later">×</button>`;
  document.body.appendChild(b);
  $('#updGo').onclick = () => { window.__wantUpdate = true; $('#updGo').textContent = 'Updating…'; worker.postMessage('skipWaiting'); };
  $('#updX').onclick = () => b.remove();
}
if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
  let reloading = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (window.__wantUpdate && !reloading) { reloading = true; location.reload(); } });
  navigator.serviceWorker.register('sw.js').then(reg => {
    const watch = w => w && w.addEventListener('statechange', () => { if (w.state === 'installed' && navigator.serviceWorker.controller) showUpdateBanner(w); });
    if (reg.waiting && navigator.serviceWorker.controller) showUpdateBanner(reg.waiting);
    reg.addEventListener('updatefound', () => watch(reg.installing));
    // check for a new version whenever the app comes back to the foreground, and every 30 minutes while open
    document.addEventListener('visibilitychange', () => { if (!document.hidden) reg.update().catch(() => {}); });
    setInterval(() => reg.update().catch(() => {}), 30 * 60 * 1000);
  }).catch(() => {});
}
render();
