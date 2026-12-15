'use strict';
(() => {
/*
  Motion: a tiny 3D figure engine for exercise demos.
  Poses are joint angles in degrees; the skeleton is built with forward kinematics,
  grounded on the floor, and drawn by a skin (see SKINS) with a slowly orbiting perspective camera on a canvas.
  Pose fields: t torso lean forward, tw torso twist, B whole-body pitch (forward +, lie on back -90),
  hR/hL hip flexion (thigh forward), kR/kL knee flexion, haR/haL hip abduction,
  aR/aL [shoulder flexion, abduction, elbow flexion], kb 'R' | 'L' | 'both', prop 'table' | 'chair'.
*/
const BODY = { thigh: 0.45, shin: 0.44, spine: 0.52, neck: 0.1, head: 0.11, upper: 0.29, fore: 0.27, shW: 0.19, hipW: 0.1, foot: 0.15 };
const rad = d => d * Math.PI / 180;
const add = (a, b, k = 1) => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
const rotF = (v, a) => { const c = Math.cos(a), s = Math.sin(a); return [v[0], v[1] * c + v[2] * s, -v[1] * s + v[2] * c]; };
const rotY = (v, a) => { const c = Math.cos(a), s = Math.sin(a); return [v[0] * c + v[2] * s, v[1], -v[0] * s + v[2] * c]; };

const STAND = { t: 0, tw: 0, B: 0, hR: 0, kR: 0, hL: 0, kL: 0, haR: 4, haL: 4, aR: [0, 8, 8], aL: [0, 8, 8] };

function skeleton(p) {
  p = { ...STAND, ...p };
  const P = {};
  const T = v => rotY(rotF(v, -rad(p.t)), rad(p.tw));
  P.pelvis = [0, 0, 0];
  P.chest = add(P.pelvis, T([0, 1, 0]), BODY.spine);
  P.neck = add(P.chest, T([0, 1, 0]), BODY.neck);
  P.head = add(P.neck, T([0, 1, 0]), BODY.head);
  for (const [sd, k] of [[1, 'R'], [-1, 'L']]) {
    const sh = add(P.chest, T([sd * BODY.shW, -0.04, 0]));
    const [f, ab, e] = p['a' + k];
    const down = [sd * Math.sin(rad(ab)), -Math.cos(rad(ab)), 0];
    P['sh' + k] = sh;
    P['el' + k] = add(sh, T(rotF(down, rad(f))), BODY.upper);
    P['wr' + k] = add(P['el' + k], T(rotF(down, rad(f + e))), BODY.fore);
    const hip = [sd * BODY.hipW, 0, 0], hf = rad(p['h' + k]), kf = rad(p['k' + k]), ha = rad(p['ha' + k]);
    const ca = Math.cos(ha), sa = sd * Math.sin(ha);
    const th = [sa, -Math.cos(hf) * ca, Math.sin(hf) * ca];
    const s = hf - kf, shin = [sa, -Math.cos(s) * ca, Math.sin(s) * ca];
    P['hip' + k] = hip;
    P['kn' + k] = add(hip, th, BODY.thigh);
    P['an' + k] = add(P['kn' + k], shin, BODY.shin);
    P['toe' + k] = add(P['an' + k], [0, Math.sin(s) * 0.35, Math.cos(s)], BODY.foot);
  }
  if (p.B) for (const k in P) P[k] = rotF(P[k], -rad(p.B));
  return P;
}

const SEGS = [['pelvis', 'chest'], ['chest', 'neck'], ['shR', 'shL'], ['hipR', 'hipL'],
  ['shR', 'elR'], ['elR', 'wrR'], ['shL', 'elL'], ['elL', 'wrL'],
  ['hipR', 'knR'], ['knR', 'anR'], ['anR', 'toeR'], ['hipL', 'knL'], ['knL', 'anL'], ['anL', 'toeL']];

function lerpPose(a, b, u) {
  const o = {};
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  for (const k of keys) {
    const x = a[k] ?? STAND[k], y = b[k] ?? STAND[k];
    if (Array.isArray(x)) o[k] = x.map((v, i) => v + (y[i] - v) * u);
    else if (typeof x === 'number') o[k] = x + (y - x) * u;
    else o[k] = u < 0.5 ? x : y;
  }
  return o;
}

/* ---- the moves ---- */
const sq = { t: 38, hR: 100, kR: 125, hL: 100, kL: 125 };
const hinge = { t: 72, hR: 18, kR: 32, hL: 18, kL: 32, haR: 12, haL: 12 };
const rackR = [25, 12, 150], rackBoth = [30, 18, 135];
const lie = { B: -90 };
const MOTIONS = {
  squat: { frames: [{ aR: [80, 6, 0], aL: [80, 6, 0] }, { ...sq, aR: [95, 6, 0], aL: [95, 6, 0] }], dur: 1.3 },
  goblet: { frames: [{ aR: rackBoth, aL: rackBoth, kb: 'both' }, { ...sq, aR: rackBoth, aL: rackBoth, kb: 'both' }], dur: 1.4 },
  offset: { frames: [{ aR: rackR, aL: [25, 35, 10], kb: 'R' }, { ...sq, aR: rackR, aL: [55, 30, 10], kb: 'R' }], dur: 1.4 },
  swing: { frames: [{ ...hinge, aR: [52, 4, 0], aL: [0, 15, 20], kb: 'R' }, { aR: [92, 4, 0], aL: [0, 15, 20], kb: 'R' }], dur: 0.9, ease: 'swing' },
  cleanThruster: { frames: [
    { ...hinge, aR: [52, 4, 0], aL: [0, 15, 20], kb: 'R' }, { aR: rackR, aL: [10, 20, 20], kb: 'R' },
    { ...sq, aR: rackR, aL: [60, 20, 10], kb: 'R' }, { aR: [178, 8, 0], aL: [10, 20, 20], kb: 'R' }], dur: 0.9 },
  row2: { frames: [{ t: 55, hR: 28, kR: 38, hL: 28, kL: 38, haR: 10, haL: 10, aR: [55, 10, 0], aL: [55, 10, 0], kb: 'both' },
    { t: 55, hR: 28, kR: 38, hL: 28, kL: 38, haR: 10, haL: 10, aR: [10, 18, 95], aL: [10, 18, 95], kb: 'both' }], dur: 1.2 },
  clean2: { frames: [{ ...hinge, aR: [50, 8, 0], aL: [50, 8, 0], kb: 'both' }, { aR: rackBoth, aL: rackBoth, kb: 'both' }], dur: 1.0 },
  thruster2: { frames: [{ aR: rackBoth, aL: rackBoth, kb: 'both' }, { ...sq, aR: rackBoth, aL: rackBoth, kb: 'both' }, { aR: [176, 10, 10], aL: [176, 10, 10], kb: 'both' }], dur: 0.9 },
  clean: { frames: [{ ...hinge, aR: [52, 4, 0], aL: [0, 15, 20], kb: 'R' }, { aR: rackR, aL: [10, 20, 20], kb: 'R' }], dur: 0.9 },
  curl: { frames: [{ aR: [8, 14, 8], aL: [8, 14, 8], kb: 'both' }, { aR: [18, 14, 135], aL: [18, 14, 135], kb: 'both' }], dur: 1.1 },
  lyingTricep: { frames: [{ ...lie, hR: 55, kR: 110, hL: 55, kL: 110, aR: [100, 10, 0], aL: [100, 10, 0], kb: 'both' },
    { ...lie, hR: 55, kR: 110, hL: 55, kL: 110, aR: [112, 10, 115], aL: [112, 10, 115], kb: 'both' }], dur: 1.3 },
  tricepStand: { frames: [{ hR: 4, kR: 6, hL: 4, kL: 6, aR: [172, 10, 5], aL: [172, 10, 5], kb: 'both' },
    { hR: 4, kR: 6, hL: 4, kL: 6, aR: [168, 10, 130], aL: [168, 10, 130], kb: 'both' }], dur: 1.3 },
  pulloverStand: { frames: [{ hR: 6, kR: 10, hL: 6, kL: 10, aR: [172, 8, 8], aL: [172, 8, 8], kb: 'both' },
    { t: 8, hR: 6, kR: 10, hL: 6, kL: 10, aR: [35, 8, 5], aL: [35, 8, 5], kb: 'both' }], dur: 1.5 },
  standFold: { frames: [{ aR: [170, 10, 0], aL: [170, 10, 0] }, { t: 100, aR: [100, 6, 0], aL: [100, 6, 0] }], dur: 2.4 },
  wideFold: { frames: [{ haR: 32, haL: 32, aR: [0, 40, 0], aL: [0, 40, 0] }, { t: 100, haR: 32, haL: 32, aR: [100, 8, 10], aL: [100, 8, 10] }], dur: 2.4 },
  triangle: { frames: [{ haR: 30, haL: 30, aR: [0, 90, 0], aL: [0, 90, 0] }, { t: 50, tw: 90, haR: 30, haL: 30, aR: [0, 170, 0], aL: [0, 15, 0] }], dur: 2.4 },
  lowLunge: { frames: [{ hR: 95, kR: 95, hL: -45, kL: 45, t: 0, aR: [20, 15, 20], aL: [20, 15, 20] }, { hR: 100, kR: 100, hL: -55, kL: 40, t: -12, aR: [175, 10, 0], aL: [175, 10, 0] }], dur: 2.4 },
  quadStretch: { frames: [{ aR: [0, 10, 10], aL: [70, 40, 0] }, { hR: -10, kR: 155, aR: [-35, 12, 25], aL: [80, 45, 0] }], dur: 2.2 },
  seatedFold: { frames: [{ hR: 90, kR: 0, hL: 90, kL: 0, aR: [170, 10, 0], aL: [170, 10, 0] }, { t: 55, hR: 90, kR: 0, hL: 90, kL: 0, aR: [70, 8, 0], aL: [70, 8, 0] }], dur: 2.4 },
  butterfly: { frames: [{ t: 5, hR: 55, kR: 120, hL: 55, kL: 120, haR: 55, haL: 55, aR: [40, 15, 30], aL: [40, 15, 30] }, { t: 30, hR: 55, kR: 120, hL: 55, kL: 120, haR: 62, haL: 62, aR: [55, 15, 25], aL: [55, 15, 25] }], dur: 2.4 },
  crossShoulder: { frames: [{ aR: [10, 10, 10], aL: [10, 10, 10] }, { aR: [90, -55, 0], aL: [70, -15, 115] }], dur: 2.2 },
  overheadTri: { frames: [{ aR: [10, 10, 10], aL: [10, 10, 10] }, { aR: [172, 10, 150], aL: [150, -25, 110] }], dur: 2.2 },
  childPose: { frames: [{ hR: 78, kR: 158, hL: 78, kL: 158, t: 90, aR: [180, 10, 0], aL: [180, 10, 0] }, { hR: 80, kR: 160, hL: 80, kL: 160, t: 96, aR: [182, 10, 0], aL: [182, 10, 0] }], dur: 2.6 },
  snatch: { frames: [{ ...hinge, aR: [52, 4, 0], aL: [0, 15, 20], kb: 'R' }, { aR: [100, 4, 40], aL: [0, 15, 20], kb: 'R' }, { aR: [178, 8, 0], aL: [0, 15, 20], kb: 'R' }], dur: 0.8 },
  row: { frames: [{ t: 58, hR: 40, kR: 45, hL: 10, kL: 25, aR: [58, 4, 0], aL: [70, 25, 50], kb: 'R' },
    { t: 58, hR: 40, kR: 45, hL: 10, kL: 25, aR: [5, 10, 95], aL: [70, 25, 50], kb: 'R' }], dur: 1.2 },
  halo: { frames: [{ aR: [110, 25, 120], aL: [110, 25, 120], kb: 'both' }, { aR: [150, 70, 130], aL: [160, 15, 150], kb: 'both' },
    { aR: [165, 40, 150], aL: [165, 40, 150], kb: 'both' }, { aR: [160, 15, 150], aL: [150, 70, 130], kb: 'both' }], dur: 0.8, loop: true },
  uppercut: { frames: [{ hR: 15, kR: 25, hL: 15, kL: 25, aR: [35, 15, 135], aL: [35, 15, 135], tw: 0 },
    { hR: 15, kR: 25, hL: 15, kL: 25, aR: [115, 8, 70], aL: [35, 15, 135], tw: -25 },
    { hR: 15, kR: 25, hL: 15, kL: 25, aR: [35, 15, 135], aL: [35, 15, 135], tw: 0 },
    { hR: 15, kR: 25, hL: 15, kL: 25, aR: [35, 15, 135], aL: [115, 8, 70], tw: 25 }], dur: 0.5 },
  pullover: { frames: [{ ...lie, hR: 55, kR: 110, hL: 55, kL: 110, aR: [90, 8, 5], aL: [90, 8, 5], kb: 'both' },
    { ...lie, hR: 55, kR: 110, hL: 55, kL: 110, aR: [168, 8, 15], aL: [168, 8, 15], kb: 'both' }], dur: 1.5 },
  pushup: { frames: [{ B: 74, aR: [74, 14, 0], aL: [74, 14, 0], hR: 0, hL: 0 }, { B: 84, aR: [35, 22, 95], aL: [35, 22, 95] }], dur: 1.1 },
  inclinePush: { frames: [{ B: 50, aR: [50, 14, 0], aL: [50, 14, 0], prop: 'bench' }, { B: 62, aR: [15, 22, 100], aL: [15, 22, 100], prop: 'bench' }], dur: 1.1 },
  tableRow: { frames: [{ B: -72, aR: [72, 14, 0], aL: [72, 14, 0], prop: 'table' }, { B: -58, aR: [2, 30, 110], aL: [2, 30, 110], prop: 'table' }], dur: 1.2 },
  lunge: { frames: [{}, { t: 5, hR: 88, kR: 90, hL: -8, kL: 78 }], dur: 1.3 },
  splitSquat: { frames: [{ hR: 30, kR: 20, hL: -40, kL: 100, prop: 'bench' }, { t: 12, hR: 85, kR: 95, hL: -35, kL: 120, prop: 'bench' }], dur: 1.3 },
  dip: { frames: [{ hR: 88, kR: 88, hL: 88, kL: 88, aR: [-25, 12, 0], aL: [-25, 12, 0], prop: 'chair' },
    { hR: 110, kR: 115, hL: 110, kL: 115, aR: [-68, 12, 85], aL: [-68, 12, 85], prop: 'chair' }], dur: 1.3 },
  deadBug: { frames: [{ ...lie, hR: 90, kR: 90, hL: 90, kL: 90, aR: [90, 8, 0], aL: [90, 8, 0] },
    { ...lie, hR: 12, kR: 0, hL: 90, kL: 90, aR: [90, 8, 0], aL: [172, 8, 0] }, { ...lie, hR: 90, kR: 90, hL: 90, kL: 90, aR: [90, 8, 0], aL: [90, 8, 0] },
    { ...lie, hR: 90, kR: 90, hL: 12, kL: 0, aR: [172, 8, 0], aL: [90, 8, 0] }], dur: 1.1 },
  legRaise: { frames: [{ ...lie, hR: 10, hL: 10, aR: [8, 12, 0], aL: [8, 12, 0] }, { ...lie, hR: 88, hL: 88, aR: [8, 12, 0], aL: [8, 12, 0] }], dur: 1.5 },
  hollow: { frames: [{ ...lie, t: 12, hR: 14, hL: 14, aR: [172, 8, 0], aL: [172, 8, 0] }, { ...lie, t: 15, hR: 17, hL: 17, aR: [168, 8, 0], aL: [168, 8, 0] }], dur: 1.6 },
  tuckHollow: { frames: [{ ...lie, t: 15, hR: 80, kR: 95, hL: 80, kL: 95, aR: [70, 10, 0], aL: [70, 10, 0] }, { ...lie, t: 18, hR: 82, kR: 95, hL: 82, kL: 95, aR: [68, 10, 0], aL: [68, 10, 0] }], dur: 1.6 },
  stretch: { frames: [{ t: 0, aR: [170, 10, 0], aL: [170, 10, 0] }, { t: 95, hR: 0, hL: 0, aR: [95, 5, 0], aL: [95, 5, 0] }], dur: 2.2 },
};

/* which motion, muscles and coaching cues go with an exercise name */
const MOVES = [
  { re: /swing/i, m: 'swing', pri: ['glutes', 'hams'], sec: ['back', 'core', 'shoulders'],
    cues: ['Hinge at the hips: push your hips back, shins nearly vertical, flat back.', 'Hike the bell back between your legs, then snap your hips forward to float it to chest height.', 'Arms are just ropes. The power comes from the hips, not the shoulders.'],
    avoid: 'Squatting the swing or lifting with the arms. Keep the neck neutral.' },
  { re: /two-hand row/i, m: 'row2', pri: ['back'], sec: ['arms', 'core', 'hams'],
    cues: ['Hinge forward with a flat back, knees soft, holding the bell by the handle with both hands.', 'Pull it to your belly button, driving the elbows back.', 'Squeeze the shoulder blades together, then lower with control.'],
    avoid: 'Rounding the back or jerking the bell up with the hips.' },
  { re: /two-hand clean/i, m: 'clean2', pri: ['glutes', 'hams', 'back'], sec: ['arms', 'core'],
    cues: ['Start like a two-hand swing: hinge and hike the bell back.', 'Snap the hips and pull the bell up close to your body.', 'Catch it at your chest by the horns, elbows tucked, then let it drop back into the hinge.'],
    avoid: 'Lifting with the arms. The hips do the work, the arms just guide.' },
  { re: /two-hand thruster/i, m: 'thruster2', pri: ['quads', 'glutes', 'shoulders'], sec: ['arms', 'core'],
    cues: ['Hold the bell by the horns at your chest, like a goblet squat.', 'Squat down with the chest tall.', 'Drive up and press the bell overhead with both hands in one smooth motion, biceps by the ears.'],
    avoid: 'Arching the lower back at the top. Skip the press if the shoulder pinches.' },
  { re: /^cleans?$/i, m: 'clean', pri: ['glutes', 'hams', 'back'], sec: ['arms', 'core'],
    cues: ['Start like a swing: hinge, hike the bell back between your legs.', 'Snap the hips and pull the bell close to your body, guiding it around your hand into the rack (resting on the forearm, wrist straight, elbow tucked).', 'Pause in the rack, then let it drop back into the hinge for the next rep.'],
    avoid: 'Swinging the bell wide so it flips and bangs the wrist. Keep it close, like zipping up a jacket.' },
  { re: /curl/i, m: 'curl', pri: ['arms'], sec: ['core'],
    cues: ['Hold the bell by the horns (or the handle) with both hands, arms straight, elbows by your sides.', 'Curl it up to your chest without swinging or leaning back.', 'Lower slowly, about 2 seconds down.'],
    avoid: 'Swinging with the hips or letting the elbows drift forward.' },
  { re: /tricep stretch/i, m: 'overheadTri', pri: ['arms'], sec: ['shoulders', 'back'],
    cues: ['Reach one arm up, bend the elbow and drop your hand behind your head.', 'Hold that elbow with the other hand and gently ease it back and toward your head.', 'Keep the ribs down and breathe. Switch sides at the beep.'],
    avoid: 'Pulling hard on a sore shoulder. A gentle stretch is enough.' },
  { re: /tricep/i, m: 'tricepStand', pri: ['arms'], sec: ['shoulders', 'core'],
    cues: ['Stand tall and hold the bell by the horns overhead with both hands, arms straight.', 'Keep the elbows pointing forward and close to your head, and lower the bell behind your head.', 'Straighten the arms to press it back up. Ribs down, glutes tight.'],
    avoid: 'Flaring the elbows or arching the lower back. Use the light bell, and skip it if the shoulder complains.' },
  { re: /two-hand thruster/i, m: 'thruster2', pri: ['quads', 'glutes', 'shoulders'], sec: ['arms', 'core'],
    cues: ['Hold the bell by the horns at your chest, like a goblet squat.', 'Squat down with the chest tall.', 'Drive up and press the bell overhead with both hands in one smooth motion, biceps by the ears.'],
    avoid: 'Arching the lower back at the top. Skip the press if the shoulder pinches.' },
  { re: /^cleans?$/i, m: 'clean', pri: ['glutes', 'hams', 'back'], sec: ['arms', 'core'],
    cues: ['Start like a swing: hinge, hike the bell back between your legs.', 'Snap the hips and pull the bell close to your body, guiding it around your hand into the rack (resting on the forearm, wrist straight, elbow tucked).', 'Pause in the rack, then let it drop back into the hinge for the next rep.'],
    avoid: 'Swinging the bell wide so it flips and bangs the wrist. Keep it close, like zipping up a jacket.' },
  { re: /curl/i, m: 'curl', pri: ['arms'], sec: ['core'],
    cues: ['Hold the bell by the horns (or the handle) with both hands, arms straight, elbows by your sides.', 'Curl it up to your chest without swinging or leaning back.', 'Lower slowly, about 2 seconds down.'],
    avoid: 'Swinging with the hips or letting the elbows drift forward.' },
  { re: /tricep/i, m: 'lyingTricep', pri: ['arms'], sec: ['chest', 'shoulders'],
    cues: ['Lie on your back, knees bent, holding the bell by the horns over your chest with straight arms.', 'Keep the upper arms still and bend the elbows to lower the bell toward the top of your head.', 'Straighten the arms to press it back up.'],
    avoid: 'Flaring the elbows wide or letting the upper arms swing back. Go light.' },
  { re: /thruster|clean/i, m: 'cleanThruster', pri: ['glutes', 'quads', 'shoulders'], sec: ['hams', 'core', 'arms'],
    cues: ['Swing the bell back, then pull it close to your body into the rack (bell resting on the forearm, wrist straight).', 'From the rack, squat down with the chest tall.', 'Drive up and use that momentum to press the bell overhead. Lock out with the biceps by your ear.'],
    avoid: 'Letting the bell flip and bang the wrist. Skip the press if the shoulder pinches.' },
  { re: /snatch/i, m: 'snatch', pri: ['glutes', 'hams', 'shoulders'], sec: ['back', 'core'],
    cues: ['Start like a swing, with a strong hip snap.', 'Keep the bell close and punch your hand through at the top so it lands softly on the forearm.', 'Lock out overhead, then let it drop back into the swing.'],
    avoid: 'Arcing the bell wide (it slams the wrist). On a sore shoulder, do swings instead.' },
  { re: /offset/i, m: 'offset', pri: ['quads', 'glutes'], sec: ['core', 'shoulders'],
    cues: ['Hold one bell in the rack position at the shoulder.', 'Squat down between your heels with your chest tall and fight the lean.', 'Stand up by pushing the floor away. Switch sides each set.'],
    avoid: 'Leaning toward the bell side. Brace the core so the torso stays square.' },
  { re: /goblet|squat(?!s? \w*hollow)/i, m: 'goblet', pri: ['quads', 'glutes'], sec: ['core', 'arms'],
    cues: ['Hold the bell by the horns at your chest, elbows pointing down.', 'Sit down between your heels as deep as is comfortable, knees tracking over toes.', 'Drive up through the whole foot.'],
    avoid: 'Heels lifting or knees caving inward.' },
  { re: /row/i, m: 'row', pri: ['back'], sec: ['arms', 'core'],
    cues: ['Hinge forward with a flat back, free hand on your knee.', 'Pull the bell to your hip, leading with the elbow.', 'Squeeze the shoulder blade back, then lower with control.'],
    avoid: 'Twisting the torso or shrugging toward the ear.' },
  { re: /halo/i, m: 'halo', pri: ['shoulders'], sec: ['core', 'arms'],
    cues: ['Hold the bell upside down by the horns at chest height.', 'Circle it slowly around your head, close to the skull.', 'Keep the ribs down and alternate direction each rep.'],
    avoid: 'Arching the lower back. Go light; this is a mobility drill.' },
  { re: /uppercut/i, m: 'uppercut', pri: ['shoulders', 'core'], sec: ['arms', 'quads'],
    cues: ['Athletic stance, knees soft, hands up by the chin.', 'Drop the shoulder slightly, then drive the punch upward with a turn of the hips.', 'Return to guard and alternate sides.'],
    avoid: 'Swinging only with the arm. The power comes from the legs and hips.' },
  { re: /pullover/i, m: 'pulloverStand', pri: ['back', 'shoulders'], sec: ['core', 'arms', 'chest'],
    cues: ['Stand tall holding the bell by the horns overhead with both hands, arms almost straight.', 'Pull it down in a wide arc in front of you to hip height, like closing a big lever with your lats.', 'Raise it back overhead slowly along the same arc. Brace your core the whole time.'],
    avoid: 'Leaning back to swing it up, or going overhead on a sore shoulder. Keep the range pain-free.' },
  { re: /incline push/i, m: 'inclinePush', pri: ['chest', 'arms'], sec: ['shoulders', 'core'],
    cues: ['Hands on a bench or counter, body in one straight line.', 'Lower your chest to the edge, elbows about 45 degrees from your body.', 'Press back up without letting the hips sag.'],
    avoid: 'Flaring the elbows straight out to the sides.' },
  { re: /push-?up/i, m: 'pushup', pri: ['chest', 'arms'], sec: ['shoulders', 'core'],
    cues: ['Hands under the shoulders, body in a straight line from head to heels.', 'Lower until the chest nearly touches, elbows at about 45 degrees.', 'Press the floor away and finish with the shoulder blades spread.'],
    avoid: 'Sagging hips or a head that drops first.' },
  { re: /table row|towel/i, m: 'tableRow', pri: ['back'], sec: ['arms', 'core'],
    cues: ['Lie under a sturdy table, grip the edge shoulder-width apart.', 'Keep your body straight like a plank (or knees bent to make it easier).', 'Pull your chest to the table edge, then lower slowly.'],
    avoid: 'A table that can tip. Test it first.' },
  { re: /bulgarian|split squat|shrimp/i, m: 'splitSquat', pri: ['quads', 'glutes'], sec: ['hams', 'core'],
    cues: ['Rear foot on a chair or bench, front foot well forward.', 'Drop the back knee straight down until the front thigh is about level.', 'Drive up through the front heel.'],
    avoid: 'Front knee caving in. Use a wall for balance if needed.' },
  { re: /lunge/i, m: 'lunge', pri: ['quads', 'glutes'], sec: ['hams', 'core'],
    cues: ['Stand tall, then step forward (or back for reverse lunges).', 'Lower until both knees are at about 90 degrees, back knee just above the floor.', 'Push back to standing and alternate legs.'],
    avoid: 'Front knee drifting past the toes and inward.' },
  { re: /dip/i, m: 'dip', pri: ['arms', 'chest'], sec: ['shoulders'],
    cues: ['Hands on the edge of a sturdy chair behind you, fingers forward.', 'Bend the elbows to lower straight down, elbows pointing back.', 'Stop at 90 degrees and press up.'],
    avoid: 'Going deeper than 90 degrees. That is where shoulders get hurt.' },
  { re: /dead bug/i, m: 'deadBug', pri: ['core'], sec: [],
    cues: ['On your back, arms up, knees bent at 90 degrees over the hips.', 'Press the lower back into the floor.', 'Slowly extend the opposite arm and leg, then return and switch.'],
    avoid: 'The lower back lifting off the floor. Make the range smaller if it does.' },
  { re: /leg raise/i, m: 'legRaise', pri: ['core'], sec: ['quads'],
    cues: ['Lie on your back, hands by your sides or under the hips.', 'Keep the legs straight and lift them to vertical.', 'Lower slowly, stopping just before the lower back arches.'],
    avoid: 'Dropping the legs fast. The slow lower is the work.' },
  { re: /tuck hollow|single-leg hollow/i, m: 'tuckHollow', pri: ['core'], sec: [],
    cues: ['On your back, press the lower back into the floor.', 'Lift shoulders and knees slightly, knees tucked toward the chest.', 'Breathe steadily and hold the shape.'],
    avoid: 'Holding your breath or letting the back arch.' },
  { re: /hollow/i, m: 'hollow', pri: ['core'], sec: ['quads', 'shoulders'],
    cues: ['On your back, lower back glued to the floor.', 'Lift shoulders and straight legs just off the floor, arms overhead.', 'Make a shallow banana shape and hold. Bend the knees if the back lifts.'],
    avoid: 'Lifting the legs too high (too easy) or letting the back arch (too hard).' },
  { re: /squat/i, m: 'squat', pri: ['quads', 'glutes'], sec: ['core'],
    cues: ['Feet shoulder-width apart, toes slightly out.', 'Sit down and back, chest tall, arms forward for balance.', 'Stand up by pushing through the whole foot.'],
    avoid: 'Heels lifting or knees caving in.' },
  { re: /standing forward fold/i, m: 'standFold', pri: ['hams'], sec: ['back', 'calves'],
    cues: ['Stand with feet hip-width apart and a slight bend in the knees.', 'Hinge at the hips and fold forward, letting your head and arms hang toward the floor.', 'Each breath out, let the chest sink a little closer to your legs.'],
    avoid: 'Locking the knees or bouncing to reach further.' },
  { re: /wide-leg/i, m: 'wideFold', pri: ['hams'], sec: ['glutes', 'back'],
    cues: ['Step your feet wide apart (your legs make a big triangle), toes pointing forward.', 'Hinge at the hips with a long back and reach your hands to the floor between your feet.', 'Let your head hang and walk the hands back between your legs if you can.'],
    avoid: 'Rounding hard through the lower back. Bend the knees a little if the hamstrings are tight.' },
  { re: /triangle/i, m: 'triangle', pri: ['hams', 'core'], sec: ['glutes', 'shoulders'],
    cues: ['Stand with feet wide, right toes turned out, left toes slightly in.', 'Reach your right arm long, then tip down so the right hand rests on your shin or the floor, left arm reaching up.', 'Open the chest toward the side and look up. Switch sides at the beep.'],
    avoid: 'Collapsing the chest toward the floor. Rest the hand higher on the leg if needed.' },
  { re: /low lunge/i, m: 'lowLunge', pri: ['quads', 'glutes'], sec: ['core'],
    cues: ['Step one foot forward into a lunge and lower the back knee to the floor (use a towel under it).', 'Sink the hips forward until you feel the front of the back hip stretch.', 'Lift the arms overhead and stay tall. Switch legs at the beep.'],
    avoid: 'Front knee drifting past the toes. Move the front foot further forward if it does.' },
  { re: /quad stretch/i, m: 'quadStretch', pri: ['quads'], sec: ['core'],
    cues: ['Stand tall and hold a wall or chair with one hand for balance.', 'Bend one knee and hold that ankle, bringing the heel toward your glute.', 'Keep the knees together and tuck the hips slightly. Switch legs at the beep.'],
    avoid: 'Arching the back or letting the knee swing out to the side.' },
  { re: /seated forward fold/i, m: 'seatedFold', pri: ['hams'], sec: ['back', 'calves'],
    cues: ['Sit with both legs straight out in front, feet flexed.', 'Sit tall, reach the arms up, then hinge forward from the hips toward your toes.', 'Hold your shins, ankles or feet, wherever you reach, and breathe.'],
    avoid: 'Rounding the back to force the reach. A long spine matters more than touching the toes.' },
  { re: /butterfly/i, m: 'butterfly', pri: ['glutes', 'quads'], sec: ['back'],
    cues: ['Sit tall and bring the soles of your feet together, knees out to the sides.', 'Hold your feet and let the knees sink toward the floor.', 'For more stretch, hinge forward a little with a long back. A classic taekwondo stretch.'],
    avoid: 'Pushing the knees down with your hands or elbows.' },
  { re: /cross-body/i, m: 'crossShoulder', pri: ['shoulders'], sec: ['back'],
    cues: ['Bring one arm straight across your chest.', 'With the other arm, hug it in just above the elbow.', 'Keep the shoulder down away from your ear. Switch arms at the beep.'],
    avoid: 'Pressing on the elbow joint itself, or shrugging the shoulder up.' },
  { re: /child/i, m: 'childPose', pri: ['back'], sec: ['glutes', 'shoulders'],
    cues: ['Kneel, sit back toward your heels and fold forward.', 'Reach the arms long in front and rest your forehead on the floor.', 'Breathe into your back and let everything relax. The last stretch of the set.'],
    avoid: 'Forcing the hips down if your knees complain. Put a pillow between your hips and heels.' },
  { re: /stretch|hamstring|hips|legs|upper body|mobility/i, m: 'stretch', pri: ['hams'], sec: ['back', 'shoulders'],
    cues: ['Move slowly into each stretch until you feel tension, not pain.', 'Hold each position 30 to 60 seconds and breathe out to relax into it.', 'Focus on hips and hamstrings after training.'],
    avoid: 'Bouncing or forcing a stretch.' },
];
const SIDE = new Set(['pushup', 'inclinePush', 'tableRow', 'pullover', 'deadBug', 'legRaise', 'hollow', 'tuckHollow', 'dip', 'splitSquat', 'seatedFold', 'childPose', 'lowLunge', 'standFold'].map(k => MOTIONS[k]));
function moveFor(name) { return MOVES.find(m => m.re.test(name)) || null; }
function hotGroups(mv) {
  const g = new Set();
  for (const m of mv.pri) { if (/quads|glutes|hams|calves/.test(m)) g.add('legs'); if (/arms|chest|shoulders/.test(m)) g.add('arms'); if (/core|back/.test(m)) g.add('torso'); }
  return [...g];
}

/* ---- renderer ---- */
function poseAt(motion, time) {
  const f = motion.frames, n = f.length, d = motion.dur;
  if (n === 1) return f[0];
  const segs = n === 2 ? 2 : n; // 2 frames: there and back; more: cycle
  const total = segs * d, tt = ((time % total) + total) % total;
  const i = Math.floor(tt / d), u = (tt - i * d) / d;
  const a = f[i % n], b = f[(i + 1) % n];
  let e = 0.5 - 0.5 * Math.cos(Math.PI * u);
  if (motion.ease === 'swing') e = u < 0.5 ? 2 * u * u : 1 - 2 * (1 - u) * (1 - u);
  return lerpPose(a, b, e);
}

function drawFigure(ctx, W, H, motion, time, opts = {}) {
  const pose = poseAt(motion, time), P = skeleton(pose);
  const f0 = skeleton(motion.frames[0]);
  let minY = Infinity;
  for (const k in P) minY = Math.min(minY, P[k][1]);
  const pts = Object.values(f0); const cx = avg(pts.map(p => p[0])), cz = avg(pts.map(p => p[2]));
  for (const k in P) P[k] = [P[k][0] - cx, P[k][1] - minY, P[k][2] - cz];
  const bell = pose.kb ? holdBell(P, pose.kb) : null;

  const side = SIDE.has(motion), base = side ? -78 : 145, amp = side ? 14 : 25;
  const v = opts.view && opts.view.user ? opts.view : null;
  const yaw = rad(v ? v.yaw : (opts.yaw ?? (base + amp * Math.sin(time * 0.35)))), pitch = rad(v ? v.pitch : 14), camD = 4.2;
  const raw = q => {
    let [x, y, z] = q;
    [x, , z] = rotY([x, 0, z], yaw);
    const y2 = y * Math.cos(pitch) - z * Math.sin(pitch), z2 = y * Math.sin(pitch) + z * Math.cos(pitch);
    const s = camD / (camD + z2);
    return { x: x * s, y: -y2 * s, z: z2, s };
  };
  const key = W + 'x' + H;
  if (motion._fitKey !== key) {
    // fit every frame of the move into the canvas, so lying and standing moves both fill it
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (let i = 0; i <= 24; i++) {
      const fp = skeleton(poseAt(motion, i / 24 * motion.dur * Math.max(2, motion.frames.length)));
      let my = Infinity; for (const k in fp) my = Math.min(my, fp[k][1]);
      for (const k in fp) for (const yw of [0, 45, 90, 135, 180, 225, 270, 315, base]) for (const pt of [rad(-5), rad(14), rad(45), rad(75)]) {
        let [x, y, z] = [fp[k][0] - cx, fp[k][1] - my, fp[k][2] - cz];
        [x, , z] = rotY([x, 0, z], rad(yw));
        const y2 = y * Math.cos(pt) - z * Math.sin(pt), z2 = y * Math.sin(pt) + z * Math.cos(pt), sc = camD / (camD + z2);
        x0 = Math.min(x0, x * sc); x1 = Math.max(x1, x * sc); y0 = Math.min(y0, -y2 * sc); y1 = Math.max(y1, -y2 * sc);
      }
    }
    const S = Math.min(W * 0.8 / (x1 - x0), H * 0.74 / (y1 - y0), Math.min(W, H) * 0.6);
    motion._fit = { S, cx: (x0 + x1) / 2, cy: (y0 + y1) / 2 }; motion._fitKey = key;
  }
  const F = motion._fit, scale = F.S;
  const proj = q => { const r = raw(q); return { x: W / 2 + (r.x - F.cx) * scale, y: H / 2 + (r.y - F.cy) * scale, z: r.z, s: r.s }; };
  ctx.clearRect(0, 0, W, H);
  // floor grid
  ctx.save();
  ctx.lineWidth = 1;
  for (let i = -4; i <= 4; i++) {
    const a = proj([i * 0.3, 0, -1.2]), b = proj([i * 0.3, 0, 1.2]), c = proj([-1.2, 0, i * 0.3]), d = proj([1.2, 0, i * 0.3]);
    ctx.strokeStyle = `rgba(56,217,245,${0.10 - Math.abs(i) * 0.018})`;
    ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.moveTo(c.x, c.y); ctx.lineTo(d.x, d.y); ctx.stroke();
  }
  ctx.restore();
  const items = [];
  // props
  if (pose.prop === 'table' || motion.frames[0].prop === 'table') {
    const f = skeleton(motion.frames[0]); let m0 = Infinity; for (const k in f) m0 = Math.min(m0, f[k][1]);
    const h = mid(f.wrR, f.wrL)[1] - m0 + 0.03, z = mid(f.wrR, f.wrL)[2] - cz;
    box(items, proj, [-0.45, h, z - 0.6], [0.45, h + 0.04, z + 0.05], '#3a4150');
    for (const x of [-0.42, 0.42]) box(items, proj, [x - 0.02, 0, z - 0.56], [x + 0.02, h, z - 0.52], '#2c323d');
  }
  if (pose.prop === 'chair' || motion.frames[0].prop === 'chair') {
    const f = skeleton(motion.frames[0]); let m0 = Infinity; for (const k in f) m0 = Math.min(m0, f[k][1]);
    const h = mid(f.wrR, f.wrL)[1] - m0 - 0.01, z = mid(f.wrR, f.wrL)[2] - cz;
    box(items, proj, [-0.25, h - 0.04, z - 0.42], [0.25, h, z + 0.02], '#3a4150');
    box(items, proj, [-0.25, 0, z - 0.42], [-0.22, h, z - 0.39], '#2c323d'); box(items, proj, [0.22, 0, z - 0.42], [0.25, h, z - 0.39], '#2c323d');
  }
  if (pose.prop === 'bench' || motion.frames[0].prop === 'bench') {
    const f = skeleton(motion.frames[0]); let m0 = Infinity; for (const k in f) m0 = Math.min(m0, f[k][1]);
    const t = motion === MOTIONS.splitSquat ? f.toeL : mid(f.wrR, f.wrL);
    const h = Math.max(0.1, t[1] - m0 - 0.01), z = t[2] - cz;
    box(items, proj, [-0.3, h - 0.05, z - 0.2], [0.3, h, z + 0.2], '#3a4150');
    box(items, proj, [-0.28, 0, z - 0.03], [-0.24, h, z + 0.03], '#2c323d'); box(items, proj, [0.24, 0, z - 0.03], [0.28, h, z + 0.03], '#2c323d');
  }
  // shadow
  const sc = proj([avg(Object.values(P).map(p => p[0])), 0, avg(Object.values(P).map(p => p[2]))]);
  ctx.fillStyle = 'rgba(0,0,0,.45)'; ctx.beginPath(); ctx.ellipse(sc.x, sc.y, scale * 0.28 * sc.s, scale * 0.07 * sc.s, 0, 0, Math.PI * 2); ctx.fill();
  const dir = q => { const [x, , z] = rotY([q[0], 0, q[2]], yaw); return { x, z: q[1] * Math.sin(pitch) + z * Math.cos(pitch) }; };
  const G = { ctx, items, P, proj, dir, scale, bell, hot: new Set(opts.hot || []) };
  (SKINS[opts.skin || skin] || SKINS.dummy)(G);
  if (bell) drawBell(G, bell);
  items.sort((a, b) => b.z - a.z).forEach(i => i.draw());
}
/* ---------- the kettlebell ----------
   The bell hangs from the hand by its handle. It swings a little in line with the forearm, and when it would
   end up inside the forearm (rack, overhead) it rests beside the forearm instead. With two hands, both arms
   are re-solved so each hand closes on the handle. */
const BELL = { r: 0.1, L: 0.178, grip: 0.05, hand: 0.05, half: 0.08 };
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const mul = (v, k) => [v[0] * k, v[1] * k, v[2] * k];
const perpTo = (v, n) => add(v, n, -dot(v, n));
/* elbow position for an arm from shoulder S that must reach T, bending the way the old elbow E did */
function reach(S, E, T, upper, fore) {
  const v = sub(T, S), d = Math.min(Math.hypot(...v), (upper + fore) * 0.999), n = norm(v);
  const x = (upper * upper - fore * fore + d * d) / (2 * d), h = Math.sqrt(Math.max(0, upper * upper - x * x));
  let pole = perpTo(sub(E, S), n); if (Math.hypot(...pole) < 1e-4) pole = perpTo([0, -1, 0.2], n);
  return add(add(S, n, x), norm(pole), h);
}
function holdBell(P, which) {
  const up = norm(sub(P.neck, P.chest)), right = norm(sub(P.shR, P.shL)), fwd = cross(right, up);
  const both = which === 'both', hand0 = k => add(P['wr' + k], norm(sub(P['wr' + k], P['el' + k])), BELL.hand);
  const H = both ? mid(hand0('R'), hand0('L')) : hand0(which);
  const e = norm(sub(both ? mid(P.elR, P.elL) : P['el' + which], H)); // from the hand back toward the elbow
  const pref = both ? fwd : add(mul(right, which === 'L' ? -1 : 1), fwd, -0.4);
  let d = norm(add([0, -1, 0], e, -0.5));        // hangs down, swung a little in line with the forearm
  const A = rad(both ? 35 : 50), outer = A + rad(25), ang = Math.acos(Math.max(-1, Math.min(1, dot(d, e))));
  if (ang < outer) {                              // close to the forearm: ease it over to rest beside the forearm
    let side = perpTo(pref, e); if (Math.hypot(...side) < 1e-3) side = perpTo(up, e);
    const w0 = Math.min(1, (outer - ang) / (outer - A)), w = w0 * w0 * (3 - 2 * w0);
    d = norm(add(mul(d, 1 - w), add(mul(e, Math.cos(A)), norm(side), Math.sin(A)), w));
  }
  const a = mul(d, -1);
  let s = perpTo(both ? sub(hand0('R'), hand0('L')) : right, a); if (Math.hypot(...s) < 0.05) s = perpTo(fwd, a); s = norm(s);
  const grips = {};
  if (both) for (const [k, sg] of [['R', 1], ['L', -1]]) {
    const g = add(H, s, sg * BELL.grip);
    P['el' + k] = reach(P['sh' + k], P['el' + k], g, BODY.upper, BODY.fore + BELL.hand);
    const f = norm(sub(g, P['el' + k]));
    P['wr' + k] = add(P['el' + k], f, BODY.fore); grips[k] = add(P['wr' + k], f, BELL.hand);
  } else grips[which] = H;
  return { C: add(H, d, BELL.L), a, s, H, grips };
}
function drawBell(G, b) {
  const { C, a, s, H } = b, r = BELL.r, t = cross(a, s), c = G.proj(C), ctx = G.ctx;
  const ring = (center, rad0, fn) => { for (let i = 0; i <= 32; i++) { const an = i * Math.PI / 16, n = add(mul(s, Math.cos(an)), t, Math.sin(an)); fn(G.proj(add(center, n, rad0)), n, i); } };
  ball(G, C, r, [50, 55, 68]);
  // mint band around the middle, front half only
  G.items.push({ z: c.z - 0.03, draw: () => {
    ctx.lineCap = 'butt'; ctx.strokeStyle = HOT; ctx.lineWidth = r * 0.2 * G.scale * c.s; ctx.beginPath(); let open = false;
    ring(C, r * 0.985, (p, n) => { if (G.dir(n).z < 0.05) { open ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y); open = true; } else open = false; });
    ctx.stroke();
  } });
  // flat base
  if (G.dir(a).z > 0.1) G.items.push({ z: c.z - 0.03, draw: () => {
    ctx.beginPath(); ring(add(C, a, -r * 0.9), r * 0.44, (p, n, i) => i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)); ctx.fillStyle = '#1a1d24'; ctx.fill();
  } });
  // handle: two horns and a bar, as one arch from the ball up to the grip
  const arch = [];
  for (let i = 0; i <= 16; i++) { const an = i * Math.PI / 16, cs = Math.cos(an), sn = Math.sin(an);
    arch.push(G.proj(add(add(C, a, r * 0.72 + (BELL.L - r * 0.72) * Math.pow(sn, 0.5)), s, BELL.half * Math.sign(cs) * Math.pow(Math.abs(cs), 0.6)))); }
  const hp = G.proj(H);
  G.items.push({ z: hp.z + 0.012, draw: () => {
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    for (const [w, col] of [[0.04, '#14161b'], [0.029, '#5b6272'], [0.012, '#8d95a6']]) {
      ctx.beginPath(); arch.forEach((p, i) => i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)); ctx.lineWidth = w * G.scale * hp.s; ctx.strokeStyle = col; ctx.stroke();
    }
  } });
}

/* ---------- skins: how the body is drawn ----------
   A skin gets the joints (P) and pushes depth-sorted draw items. Add a character by adding a function to SKINS. */
let skin = 'dummy';
const HOT = '#34f5a6', LIGHT = [-0.51, -0.86];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const mixc = (a, b, t) => a.map((v, i) => Math.round(v + (b[i] - v) * t));
const rgb = c => `rgb(${c[0]},${c[1]},${c[2]})`;
function tones(col, z, hot) {
  const far = Math.max(0, Math.min(1, 0.5 + z * 0.6));
  const b = mixc(hot ? mixc(col, [52, 245, 166], 0.3) : col, [10, 12, 16], far * 0.2);
  return { lit: rgb(mixc(b, [255, 255, 255], 0.5)), base: rgb(b), dark: rgb(mixc(b, col.shadow || [30, 14, 6], 0.45)) };
}
function edge(ctx, r, hot) { ctx.lineWidth = hot ? Math.max(1.5, r * 0.14) : Math.max(0.75, r * 0.07); ctx.strokeStyle = hot ? HOT : 'rgba(0,0,0,.4)'; ctx.stroke(); }
/* a limb: rounded, tapered, shaded like a cylinder */
function capsule(G, A, B, ra, rb, col, hot, bias = 0) {
  const p = G.proj(A), q = G.proj(B), rp = ra * G.scale * p.s, rq = rb * G.scale * q.s;
  G.items.push({ z: (p.z + q.z) / 2 + bias, draw: () => {
    const ctx = G.ctx, dx = q.x - p.x, dy = q.y - p.y, len = Math.hypot(dx, dy), th = Math.atan2(dy, dx);
    let nx = len > 0.5 ? -dy / len : LIGHT[0], ny = len > 0.5 ? dx / len : LIGHT[1];
    if (nx * LIGHT[0] + ny * LIGHT[1] < 0) { nx = -nx; ny = -ny; }
    const r = Math.max(rp, rq), mx = (p.x + q.x) / 2, my = (p.y + q.y) / 2, t = tones(col, (p.z + q.z) / 2, hot);
    const g = ctx.createLinearGradient(mx + nx * r, my + ny * r, mx - nx * r, my - ny * r);
    g.addColorStop(0, t.base); g.addColorStop(0.28, t.lit); g.addColorStop(0.6, t.base); g.addColorStop(1, t.dark);
    ctx.beginPath(); ctx.arc(p.x, p.y, rp, th + Math.PI / 2, th - Math.PI / 2); ctx.arc(q.x, q.y, rq, th - Math.PI / 2, th + Math.PI / 2); ctx.closePath();
    ctx.fillStyle = g; ctx.fill(); edge(ctx, r, hot);
  } });
}
function ball(G, C, rad0, col, hot, bias = 0) {
  const p = G.proj(C), r = rad0 * G.scale * p.s;
  G.items.push({ z: p.z + bias, draw: () => {
    const ctx = G.ctx, t = tones(col, p.z, hot);
    const g = ctx.createRadialGradient(p.x + LIGHT[0] * r * 0.45, p.y + LIGHT[1] * r * 0.45, r * 0.08, p.x, p.y, r);
    g.addColorStop(0, t.lit); g.addColorStop(0.5, t.base); g.addColorStop(1, t.dark);
    ctx.beginPath(); ctx.arc(p.x, p.y, r, 0, Math.PI * 2); ctx.fillStyle = g; ctx.fill(); edge(ctx, r, hot);
  } });
}
/* the outline around a set of 2D points */
function hullOf(pts) {
  pts = pts.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const turn = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const half = list => { const h = []; for (const p of list) { while (h.length > 1 && turn(h[h.length - 2], h[h.length - 1], p) <= 0) h.pop(); h.push(p); } h.pop(); return h; };
  return half(pts).concat(half(pts.slice().reverse()));
}
/* a patch painted on a sphere (a helmet visor): the part of it that faces the camera */
function patch(G, C, R, axis, u, v, wu, wv, fill, bias) {
  const pts = [];
  for (let i = -6; i <= 6; i++) for (let j = -6; j <= 6; j++) {
    const a = i / 6, b = j / 6; if (a * a + b * b > 1.001) continue;
    const n = norm(add(add(axis, u, a * wu), v, b * wv)); if (G.dir(n).z > 0.02) continue;
    const p = G.proj(add(C, n, R)); pts.push([p.x, p.y]);
  }
  if (pts.length < 3) return;
  const c = G.proj(C);
  G.items.push({ z: c.z + bias, draw: () => {
    const ctx = G.ctx, h = hullOf(pts); ctx.beginPath(); h.forEach((p, i) => i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1])); ctx.closePath();
    ctx.fillStyle = typeof fill === 'function' ? fill(ctx, h) : fill; ctx.fill();
  } });
}
/* a solid body part: the outline wrapped around a few spheres (rib cage, pelvis) */
function shell(G, spheres, col, hot) {
  const ps = spheres.map(([c, r]) => { const p = G.proj(c); return { ...p, r: r * G.scale * p.s }; });
  G.items.push({ z: avg(ps.map(p => p.z)), draw: () => {
    const pts = [];
    for (const p of ps) for (let i = 0; i < 16; i++) pts.push([p.x + p.r * Math.cos(i * Math.PI / 8), p.y + p.r * Math.sin(i * Math.PI / 8)]);
    const hull = hullOf(pts);
    const ctx = G.ctx, t = tones(col, avg(ps.map(p => p.z)), hot);
    const cx = avg(hull.map(p => p[0])), cy = avg(hull.map(p => p[1])), r = Math.max(...hull.map(p => Math.hypot(p[0] - cx, p[1] - cy)));
    const g = ctx.createLinearGradient(cx + LIGHT[0] * r, cy + LIGHT[1] * r, cx - LIGHT[0] * r, cy - LIGHT[1] * r);
    g.addColorStop(0, t.lit); g.addColorStop(0.45, t.base); g.addColorStop(1, t.dark);
    ctx.beginPath(); hull.forEach((p, i) => i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1])); ctx.closePath();
    ctx.lineJoin = 'round'; ctx.fillStyle = g; ctx.fill(); edge(ctx, r * 0.35, hot);
  } });
}
/* the black and yellow target sticker, drawn flat on a surface and only when it faces the camera */
function target(G, C, u, v, r) {
  if (G.dir(cross(u, v)).z > -0.12) return;
  const at = a => G.proj(add(add(C, u, r * Math.cos(a)), v, r * Math.sin(a))), c = G.proj(C);
  G.items.push({ z: c.z - 0.03, draw: () => {
    const ctx = G.ctx;
    for (let k = 0; k < 4; k++) {
      ctx.beginPath(); ctx.moveTo(c.x, c.y);
      for (let i = 0; i <= 6; i++) { const p = at((k + i / 6) * Math.PI / 2); ctx.lineTo(p.x, p.y); }
      ctx.closePath(); ctx.fillStyle = k % 2 ? '#14161b' : '#ffe24d'; ctx.fill();
    }
    ctx.beginPath(); for (let i = 0; i <= 24; i++) { const p = at(i * Math.PI / 12); i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y); }
    ctx.lineWidth = Math.max(1, r * G.scale * c.s * 0.14); ctx.strokeStyle = '#14161b'; ctx.stroke();
  } });
}
const SKINS = {
  /* crash-test dummy: yellow shells, dark rubber joints, target stickers on the head and chest */
  dummy(G) {
    const { P } = G, Y = [255, 200, 40], K = [58, 63, 76], h = g => G.hot.has(g);
    const up = norm(sub(P.neck, P.chest)), right = norm(sub(P.shR, P.shL)), fwd = cross(right, up);
    const spine = f => add(P.pelvis, sub(P.chest, P.pelvis), f), along = (a, b, f) => add(a, sub(b, a), f);
    for (const [k, sd] of [['R', 1], ['L', -1]]) {
      const hip = P['hip' + k], kn = P['kn' + k], an = P['an' + k], sh = P['sh' + k], el = P['el' + k], wr = P['wr' + k];
      capsule(G, hip, along(hip, kn, 0.9), 0.098, 0.076, Y, h('legs'));
      capsule(G, along(kn, an, 0.1), along(kn, an, 0.93), 0.07, 0.048, Y, h('legs'));
      ball(G, kn, 0.07, K, false, -0.02); ball(G, an, 0.05, K, false, -0.02);
      capsule(G, add(an, [0, -0.012, 0]), P['toe' + k], 0.052, 0.042, K, false, -0.03);
      capsule(G, along(sh, el, 0.1), along(sh, el, 0.9), 0.064, 0.052, Y, h('arms'));
      capsule(G, along(el, wr, 0.1), along(el, wr, 0.9), 0.052, 0.04, Y, h('arms'));
      ball(G, sh, 0.074, K, false, -0.02); ball(G, el, 0.054, K, false, -0.02);
      const grip = G.bell && G.bell.grips[k];
      ball(G, wr, 0.04, K, false, -0.02);
      if (grip) ball(G, grip, 0.052, K, false, -0.04);
      else capsule(G, along(el, wr, 1.06), along(el, wr, 1.3), 0.044, 0.036, K, false, -0.02);
      target(G, add(add(P.head, up, 0.03), right, sd * 0.128), sd > 0 ? up : fwd, sd > 0 ? fwd : up, 0.06);
    }
    shell(G, [[add(P.hipR, up, 0.02), 0.105], [add(P.hipL, up, 0.02), 0.105], [spine(0.22), 0.1]], Y, h('torso'));
    capsule(G, spine(0.2), spine(0.56), 0.08, 0.08, K);
    shell(G, [[add(spine(0.94), right, 0.125), 0.112], [add(spine(0.94), right, -0.125), 0.112], [add(spine(0.52), right, 0.085), 0.098], [add(spine(0.52), right, -0.085), 0.098]], Y, h('torso'));
    target(G, add(spine(0.8), fwd, 0.112), right, up, 0.062);
    capsule(G, add(P.chest, up, 0.03), add(P.head, up, -0.05), 0.048, 0.048, K);
    ball(G, add(P.head, up, 0.03), 0.132, Y, false, -0.01);
  },
  /* astronaut: white suit, grey joint rings, red stripes, backpack, and a mirrored visor */
  astronaut(G) {
    const { P } = G, sh = { shadow: [44, 58, 96] }, h = g => G.hot.has(g);
    const W = Object.assign([238, 242, 248], sh), J = Object.assign([150, 160, 178], sh), D = Object.assign([92, 102, 122], sh), R = Object.assign([230, 64, 58], sh);
    const up = norm(sub(P.neck, P.chest)), right = norm(sub(P.shR, P.shL)), fwd = cross(right, up);
    const spine = f => add(P.pelvis, sub(P.chest, P.pelvis), f), along = (a, b, f) => add(a, sub(b, a), f);
    for (const k of ['R', 'L']) {
      const hip = P['hip' + k], kn = P['kn' + k], an = P['an' + k], s = P['sh' + k], el = P['el' + k], wr = P['wr' + k];
      capsule(G, hip, along(hip, kn, 0.9), 0.112, 0.09, W, h('legs'));
      capsule(G, along(kn, an, 0.1), along(kn, an, 0.9), 0.086, 0.07, W, h('legs'));
      capsule(G, along(hip, kn, 0.52), along(hip, kn, 0.62), 0.104, 0.1, R, false, -0.012);
      ball(G, kn, 0.084, J, false, -0.02);
      capsule(G, along(kn, an, 0.86), add(an, [0, -0.01, 0]), 0.074, 0.07, D, false, -0.02);
      capsule(G, add(an, [0, -0.012, 0]), along(an, P['toe' + k], 1.1), 0.07, 0.06, D, false, -0.03);
      capsule(G, along(s, el, 0.1), along(s, el, 0.9), 0.08, 0.068, W, h('arms'));
      capsule(G, along(el, wr, 0.1), along(el, wr, 0.88), 0.068, 0.056, W, h('arms'));
      capsule(G, along(s, el, 0.5), along(s, el, 0.62), 0.079, 0.076, R, false, -0.012);
      ball(G, s, 0.09, W, h('arms'), -0.02); ball(G, el, 0.068, J, false, -0.02);
      const grip = G.bell && G.bell.grips[k];
      ball(G, wr, 0.056, J, false, -0.02);
      if (grip) ball(G, grip, 0.06, D, false, -0.04);
      else capsule(G, along(el, wr, 1.08), along(el, wr, 1.32), 0.054, 0.046, D, false, -0.02);
    }
    shell(G, [[add(P.hipR, up, 0.02), 0.118], [add(P.hipL, up, 0.02), 0.118], [spine(0.22), 0.112]], W, h('torso'));
    capsule(G, spine(0.2), spine(0.56), 0.108, 0.112, W, h('torso'));
    capsule(G, spine(0.3), spine(0.36), 0.116, 0.116, J, false, -0.005);
    shell(G, [[add(spine(0.94), right, 0.125), 0.122], [add(spine(0.94), right, -0.125), 0.122], [add(spine(0.52), right, 0.09), 0.11], [add(spine(0.52), right, -0.09), 0.11]], W, h('torso'));
    const back = f => add(spine(f), fwd, -0.15);   // life-support backpack
    shell(G, [[add(back(1.0), right, 0.085), 0.085], [add(back(1.0), right, -0.085), 0.085], [add(back(0.5), right, 0.085), 0.08], [add(back(0.5), right, -0.085), 0.08]], J);
    if (G.dir(fwd).z < -0.12) {                    // chest control panel
      const c = add(spine(0.74), fwd, 0.128), q = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => G.proj(add(add(c, right, a * 0.07), up, b * 0.042))), pc = G.proj(c);
      G.items.push({ z: pc.z - 0.03, draw: () => {
        const ctx = G.ctx; ctx.beginPath(); q.forEach((p, i) => i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)); ctx.closePath(); ctx.fillStyle = '#3a4254'; ctx.fill();
        [['#ff5a4f', -0.04], ['#34f5a6', 0], ['#38d9f5', 0.04]].forEach(([col, dx]) => { const p = G.proj(add(c, right, dx)); ctx.beginPath(); ctx.arc(p.x, p.y, 0.012 * G.scale * p.s, 0, Math.PI * 2); ctx.fillStyle = col; ctx.fill(); });
      } });
    }
    capsule(G, add(P.chest, up, 0.04), add(P.chest, up, 0.1), 0.092, 0.092, J, false, -0.005);   // neck ring
    const hc = add(P.head, up, 0.05), HR = 0.172;
    ball(G, hc, HR, W, false, -0.01);
    patch(G, hc, HR * 1.004, norm(add(fwd, up, -0.08)), right, up, 1.25, 0.72, (ctx, hl) => {
      const xs = hl.map(p => p[0]), ys = hl.map(p => p[1]), g = ctx.createLinearGradient(Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys));
      g.addColorStop(0, '#7fe9ff'); g.addColorStop(0.3, '#1c6f9c'); g.addColorStop(0.62, '#0b1d38'); g.addColorStop(1, '#c98a2b'); return g;
    }, -0.04);
    patch(G, hc, HR * 1.008, norm(add(add(fwd, up, 0.22), right, 0.45)), right, up, 0.2, 0.1, 'rgba(255,255,255,.7)', -0.045);
  },
  /* the original stick figure */
  stick(G) {
    const { ctx, P, proj, scale } = G;
    for (const [a, b] of SEGS) {
      const p = proj(P[a]), q = proj(P[b]), isHot = G.hot.has(segGroup(a, b));
      G.items.push({ z: (p.z + q.z) / 2, draw: () => line(ctx, p, q, (a.includes('sh') && b.includes('sh')) || (a.includes('hip') && b.includes('hip')) ? 0.05 : 0.06, scale, isHot) });
    }
    const hd = proj(P.head);
    G.items.push({ z: hd.z, draw: () => { ctx.fillStyle = shade(hd.z); ctx.beginPath(); ctx.arc(hd.x, hd.y, 0.085 * scale * hd.s, 0, Math.PI * 2); ctx.fill(); } });
    for (const j of ['elR', 'elL', 'knR', 'knL', 'wrR', 'wrL', 'shR', 'shL', 'hipR', 'hipL', 'anR', 'anL']) {
      const p = proj(P[j]);
      G.items.push({ z: p.z - 0.001, draw: () => { ctx.fillStyle = '#0b0d11'; ctx.beginPath(); ctx.arc(p.x, p.y, 0.018 * scale * p.s, 0, Math.PI * 2); ctx.fill(); } });
    }
  },
};
function segGroup(a, b) {
  const s = a + b;
  if (/kn|an|toe/.test(s)) return 'legs';
  if (/el|wr/.test(s)) return 'arms';
  return 'torso';
}
function shade(z, hot) {
  const l = Math.max(0, Math.min(1, 0.65 - z * 0.35));
  if (hot) return `rgb(${Math.round(40 + 30 * l)},${Math.round(190 + 55 * l)},${Math.round(140 + 40 * l)})`;
  const v = Math.round(150 + 90 * l); return `rgb(${v},${v + 4},${v + 12})`;
}
function line(ctx, p, q, w, scale, hot) {
  ctx.strokeStyle = shade((p.z + q.z) / 2, hot); ctx.lineCap = 'round';
  ctx.lineWidth = w * scale * (p.s + q.s) / 2;
  ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineTo(q.x, q.y); ctx.stroke();
}
function box(items, proj, a, b, color) {
  const [x0, y0, z0] = a, [x1, y1, z1] = b;
  const faces = [[[x0, y1, z0], [x1, y1, z0], [x1, y1, z1], [x0, y1, z1]], [[x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0]], [[x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]],
    [[x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0]], [[x1, y0, z0], [x1, y0, z1], [x1, y1, z1], [x1, y1, z0]]];
  faces.forEach((f, i) => {
    const ps = f.map(proj), col = i === 0 ? color : '#232832';
    items.push({ z: avg(ps.map(p => p.z)) + 0.02, draw: () => {
      const ctx = box.ctx; ctx.fillStyle = col; ctx.beginPath();
      ps.forEach((p, j) => j ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)); ctx.closePath(); ctx.fill();
    } });
  });
}
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const mid = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2];
const norm = v => { const l = Math.hypot(...v) || 1; return [v[0] / l, v[1] / l, v[2] / l]; };
function avg(a) { return a.reduce((x, y) => x + y, 0) / a.length; }

/* Animate a figure in a canvas until the canvas leaves the page. */
/* Remembered camera angle per move (drag to rotate, double-tap to reset). */
const VIEW_KEY = 'ironsignal.views';
function loadViews() { try { return JSON.parse(localStorage.getItem(VIEW_KEY)) || {}; } catch (e) { return {}; } }
function saveViews(v) { try { localStorage.setItem(VIEW_KEY, JSON.stringify(v)); } catch (e) { /* optional */ } }

/* Animate a figure in a canvas until the canvas leaves the page. */
function animateFigure(canvas, motionKey, opts = {}) {
  const motion = MOTIONS[motionKey]; if (!motion) return;
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const resize = () => { canvas.width = canvas.clientWidth * dpr; canvas.height = canvas.clientHeight * dpr; };
  resize();
  const ctx = canvas.getContext('2d');
  const t0 = performance.now();
  const reduce = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
  const views = loadViews();
  const view = opts.view = views[motionKey] ? { ...views[motionKey], user: true } : { user: false, yaw: SIDE.has(motion) ? -78 : 145, pitch: 14 };
  // drag to rotate
  canvas.style.touchAction = 'none';
  let drag = null, lastTap = 0;
  canvas.addEventListener('pointerdown', e => {
    drag = { x: e.clientX, y: e.clientY, yaw: view.yaw, pitch: view.pitch, moved: false };
    canvas.setPointerCapture(e.pointerId);
    const now = Date.now();
    if (now - lastTap < 300) { view.user = false; view.yaw = SIDE.has(motion) ? -78 : 145; view.pitch = 14; delete views[motionKey]; saveViews(views); drag = null; }
    lastTap = now;
  });
  canvas.addEventListener('pointermove', e => {
    if (!drag) return;
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
    if (!drag.moved && Math.hypot(dx, dy) < 4) return;
    if (!drag.moved && !view.user) { const sideBase = SIDE.has(motion) ? -78 : 145, amp = SIDE.has(motion) ? 14 : 25; drag.yaw = sideBase + amp * Math.sin((performance.now() - t0) / 1000 * 0.35); }
    drag.moved = true; view.user = true;
    view.yaw = drag.yaw - dx * 0.6;
    view.pitch = Math.max(-5, Math.min(75, drag.pitch + dy * 0.35));
    canvas.closest('[data-fig]')?.classList.add('dragged');
  });
  const end = () => { if (drag && drag.moved) { views[motionKey] = { yaw: view.yaw, pitch: view.pitch }; saveViews(views); } drag = null; };
  canvas.addEventListener('pointerup', end); canvas.addEventListener('pointercancel', end);
  const frame = now => {
    if (!canvas.isConnected) return;
    if (canvas.width !== Math.round(canvas.clientWidth * dpr)) resize();
    box.ctx = ctx;
    drawFigure(ctx, canvas.width, canvas.height, motion, reduce ? motion.dur * 0.999 : (now - t0) / 1000, opts);
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
}

/* ---- muscle map ---- */
function muscleMap(pri = [], sec = []) {
  const c = g => pri.includes(g) ? 'var(--accent)' : sec.includes(g) ? 'rgba(56,217,245,.55)' : '#262b35';
  const fig = (front, dx) => `
    <g transform="translate(${dx},0)">
      <circle cx="30" cy="9" r="7" fill="#262b35"/>
      <rect x="26" y="15" width="8" height="5" rx="2" fill="#262b35"/>
      <ellipse cx="15" cy="25" rx="7" ry="5" fill="${c('shoulders')}"/><ellipse cx="45" cy="25" rx="7" ry="5" fill="${c('shoulders')}"/>
      ${front ? `<rect x="19" y="21" width="10.5" height="12" rx="3" fill="${c('chest')}"/><rect x="30.5" y="21" width="10.5" height="12" rx="3" fill="${c('chest')}"/>
        <rect x="22" y="34" width="16" height="20" rx="4" fill="${c('core')}"/>`
      : `<path d="M19 21h22l-2 22H21z" fill="${c('back')}"/><rect x="22" y="44" width="16" height="10" rx="3" fill="${c('back')}"/>`}
      <rect x="6" y="30" width="7" height="17" rx="3.5" fill="${c('arms')}"/><rect x="47" y="30" width="7" height="17" rx="3.5" fill="${c('arms')}"/>
      <rect x="5" y="48" width="6" height="15" rx="3" fill="#262b35"/><rect x="49" y="48" width="6" height="15" rx="3" fill="#262b35"/>
      ${front ? `<rect x="20" y="55" width="20" height="7" rx="3" fill="#262b35"/>` : `<rect x="20" y="55" width="9.5" height="10" rx="4" fill="${c('glutes')}"/><rect x="30.5" y="55" width="9.5" height="10" rx="4" fill="${c('glutes')}"/>`}
      <rect x="20" y="${front ? 63 : 66}" width="9" height="${front ? 22 : 19}" rx="4" fill="${c(front ? 'quads' : 'hams')}"/><rect x="31" y="${front ? 63 : 66}" width="9" height="${front ? 22 : 19}" rx="4" fill="${c(front ? 'quads' : 'hams')}"/>
      <rect x="21" y="87" width="7" height="19" rx="3.5" fill="${c(front ? 'none' : 'calves')}"/><rect x="32" y="87" width="7" height="19" rx="3.5" fill="${c(front ? 'none' : 'calves')}"/>
    </g>`;
  return `<svg viewBox="0 0 136 110" class="mmap" role="img" aria-label="Muscles worked">${fig(true, 2)}${fig(false, 74)}</svg>`;
}

Object.assign(window, { MOTIONS, MOVES, moveFor, hotGroups, muscleMap, animateFigure, drawFigure, motionBox: box, motionDebug: { skeleton, poseAt, holdBell }, setFigureSkin: n => { if (SKINS[n]) skin = n; } });
})();
