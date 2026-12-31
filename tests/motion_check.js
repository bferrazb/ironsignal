/* Checks every move for things a body cannot do. Run: node tests/motion_check.js
   - a joint under the floor, a hand or foot that cannot reach its point, a limb that jumps, a standing pose that would fall over */
const fs = require('fs'), path = require('path'), vm = require('vm');
const src = fs.readFileSync(path.join(__dirname, '..', 'motion.js'), 'utf8');
const win = {}; const ctx = { window: win, document: { currentScript: null }, location: { href: 'http://x/' }, URL, console, performance, localStorage: {}, Object, Math };
vm.createContext(ctx); vm.runInContext(src, ctx);
const { MOTIONS, motionDebug: { figureAt, cycleOf } } = win;
const FLOOR = { kn: 0.045, el: 0.035, wr: 0.025, hand: 0.008, hip: 0.085, sh: 0.075, head: 0.085, pelvis: 0.09, chest: 0.07, an: 0.045, toe: -0.005, heel: -0.012 };
const MASS = { head: 0.08, chest: 0.27, pelvis: 0.23, sh: 0.03, el: 0.03, wr: 0.015, hip: 0.05, kn: 0.07, an: 0.045 };
const LYING = /pushup|diamondPush|inclinePush|tableRow|dip|deadBug|legRaise|ollow|pullover$|lyingTricep|childPose|catCow|lungeRotate|seated|butterfly|figureFour|lowLunge/, HELD = /quadStretch|legSwing|frontRaiseHold|sideKick|roundChamber|splitSquat|frontKick|lunge$|kneeRaise|hipOpener|sideLunge|balanceReach|uppercut/;
let bad = 0;
for (const name in MOTIONS) {
  const m = MOTIONS[name], T = cycleOf(m) * (m.fn ? 2 : 1), N = Math.round(T * 60), msgs = new Map(), hist = {};
  const say = (k, v, t) => { const o = msgs.get(k); if (!o || Math.abs(v) > Math.abs(o.v)) msgs.set(k, { v, t }); };
  for (let i = 0; i < N; i++) {
    const t = i / 60, P = figureAt(m, t); let c = [0, 0, 0], w = 0;
    for (const k in P) {
      const b = k.replace(/[RL]$/, ''), y = P[k][1];
      if (P[k].some(v => !isFinite(v))) say(k + ' is not a number', 1, t);
      if (FLOOR[b] != null && y < FLOOR[b] - 0.012) say(k + ' under the floor', y - FLOOR[b], t);
      if (MASS[b]) { c = c.map((v, j) => v + P[k][j] * MASS[b]); w += MASS[b]; }
      const h = hist[k] ||= []; h.push(P[k]); if (h.length > 2) { const [p, q, r] = h.slice(-3), acc = Math.hypot(...[0, 1, 2].map(j => r[j] - 2 * q[j] + p[j])); if (acc > 0.066) say(k + ' jumps', acc, t); }
    }
    if (P.bell) { if (P.bell.C[1] < 0.1) say('bell in the floor', P.bell.C[1], t);
      const hd = Math.hypot(...[0, 1, 2].map(j => P.bell.C[j] - P.head[j])); if (hd < 0.18) say('bell in the head', hd, t);
      const f = (a, b2) => { const d = b2.map((v, j) => v - a[j]), u = Math.max(0, Math.min(1, d.reduce((s, v, j) => s + v * (P.bell.C[j] - a[j]), 0) / d.reduce((s, v) => s + v * v, 0))); return Math.hypot(...a.map((v, j) => v + d[j] * u - P.bell.C[j])); };
      if (f(P.pelvis, P.chest) < 0.185) say('bell in the body', f(P.pelvis, P.chest), t);
      for (const s of ['R', 'L']) { if (f(P['hip' + s], P['kn' + s]) < 0.135) say('bell in thigh ' + s, f(P['hip' + s], P['kn' + s]), t); if (f(P['kn' + s], P['an' + s]) < 0.12) say('bell in shin ' + s, f(P['kn' + s], P['an' + s]), t); } }
    if (P.short > 0.025) say('hand cannot reach', P.short, t);
    if (!LYING.test(name) && !HELD.test(name)) {
      if (P.bell) { c = c.map((v, j) => v + P.bell.C[j] * 0.12); w += 0.12; }
      const x = c[0] / w, z = c[2] / w, zs = ['heelR', 'heelL', 'toeR', 'toeL'].map(k => P[k][2]);
      if (z < Math.min(...zs) || z > Math.max(...zs)) say('would fall ' + (z < Math.min(...zs) ? 'back' : 'forward'), z - (z < Math.min(...zs) ? Math.min(...zs) : Math.max(...zs)), t);
    }
  }
  if (msgs.size) { bad++; console.log(name + ': ' + [...msgs].map(([k, o]) => `${k} (${o.v.toFixed(3)} at ${(o.t / cycleOf(m)).toFixed(2)})`).join('; ')); }
}
console.log(Object.keys(MOTIONS).length + ' moves, ' + bad + ' with problems'); process.exitCode = bad ? 1 : 0;
