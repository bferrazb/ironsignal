'use strict';
(() => {
/*
  Motion: a small 3D figure engine for exercise demos.
  App coordinates: x = the figure's right, y = up, z = forward, metres, floor at y = 0.
  A pose places the pelvis, bends the spine, and gives every hand and foot either joint angles or a point it must touch.
  Points are solved with two-bone IK in every in-between frame, so planted hands and feet stay planted.

  Pose fields (angles in degrees):
    p   [x, y, z]            pelvis (hip joint) position
    pel [pitch, roll, yaw]   pelvis: + tips forward, + rolls to the right, + turns to the right. Lying on the back is pitch -90.
    sp  [flex, side, twist]  the whole spine relative to the pelvis, shared by three joints
    nk  [flex, side, turn]   neck and head relative to the chest
    fR / fL  foot:  [x, z, yaw, heel, lift] planted (yaw turns the toes out, heel > 0 comes up on the ball, heel < 0 lifts the toes, lift is height)
                    { at, f, u } free ankle point with toe direction and top-of-foot direction;  { kn: [x, z] } kneeling, shin along the floor
    lR / lL  leg angles instead of a point: [flex, out, turn out, knee, toes down]
    kpR / kpL  where the knee points (world), when the default is not right
    aR / aL  arm angles: [forward, out, elbow, turn in]
    gR / gL  hand on a point: { r: 'w' world | 'c' chest | a joint name, at, pole (elbow direction, chest axes), floor: height of a surface the palm lies on, h, n }
    thR / thL  thumb direction (chest axes);  gr  how closed the hands are, 0 to 1
    kb  'R' | 'L' | 'both';  bl [reach, angle, side] two-hand bell in front of the shoulders (0 down, 90 forward, 180 up);
    bd  which way the ball hangs from the hands (0 down, 90 forward, 180 up);  horn 1 = held by the sides of the handle;  fw  the ball follows the arm
    crook  the elbows point the way a triceps extension or a halo needs, whatever the direction of the arms (with this much outwards)
    d   seconds to the next frame;  hold  seconds to stay in this frame;  thru  move through this frame without stopping
  Short forms f, l, a, g, th set both sides (left is mirrored).
*/
const BODY = { thigh: 0.42, shin: 0.42, upper: 0.25, fore: 0.256, hipW: 0.107, ankle: 0.071 };
const TORSO = { pelvis: [0, 0, 0], s1: [0, 0.09, -0.021], s2: [0, 0.219, -0.02], s3: [0, 0.353, -0.041], chest: [0, 0.494, 0.025], neck: [0, 0.556, 0.019], head: [0, 0.65, 0.05], face: [0, 0.725, 0.05], cl: [0.023, 0.483, 0.03], sh: [0.183, 0.454, 0.025] };
const rad = d => d * Math.PI / 180;
const add = (a, b, k = 1) => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
const rotY = (v, a) => { const c = Math.cos(a), s = Math.sin(a); return [v[0] * c + v[2] * s, v[1], -v[0] * s + v[2] * c]; };
const mixv = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

/* a turned set of axes: r right, u up, f forward */
const AXES = { r: [1, 0, 0], u: [0, 1, 0], f: [0, 0, 1] };
const turn2 = (a, b, ang) => { const c = Math.cos(rad(ang)), s = Math.sin(rad(ang)); return [add(mul(a, c), b, s), add(mul(b, c), a, -s)]; };
const pitch = (B, a) => { const [u, f] = turn2(B.u, B.f, a); return { r: B.r, u, f }; };       // tip forward
const roll = (B, a) => { const [u, r] = turn2(B.u, B.r, a); return { r, u, f: B.f }; };          // tip to the right
const yawB = (B, a) => { const [f, r] = turn2(B.f, B.r, a); return { r, u: B.u, f }; };          // turn to the right
const bend = (B, v, k = 1) => yawB(roll(pitch(B, v[0] * k), v[1] * k), v[2] * k);
const at = (B, v) => add(add(mul(B.r, v[0]), B.u, v[1]), B.f, v[2]);

const STAND = { p: [0, 0.905, 0], pel: [0, 0, 0], sp: [0, 0, 0], nk: [0, 0, 0], fR: [0.12, 0.02, 8, 0, 0], fL: [0.12, 0.02, 8, 0, 0], aR: [2, 9, 10, 0], aL: [2, 9, 10, 0], gr: 0.35, bd: 0, fw: 0, bl: null, rk: 0 };
const kindOf = s => Array.isArray(s) ? 'a' : s.kn ? 'k' : 'o';

/* one pose: fill in the short forms and decide how each limb is given */
function full(q) {
  if (q._full) return q;
  const o = { ...STAND, ...q };
  for (const [s, R, L] of [['f', 'fR', 'fL'], ['l', 'lR', 'lL'], ['a', 'aR', 'aL'], ['g', 'gR', 'gL'], ['th', 'thR', 'thL'], ['kp', 'kpR', 'kpL']]) if (q[s]) { o[R] = q[R] || q[s]; o[L] = q[L] || q[s]; delete o[s]; }
  for (const k of ['R', 'L']) {
    o['leg' + k] = o['l' + k] && !q['f' + k] ? { l: o['l' + k] } : { f: o['f' + k] };
    o['arm' + k] = o['g' + k] ? { g: o['g' + k] } : { a: o['a' + k] };
    if (o['leg' + k].f && kindOf(o['leg' + k].f) === 'a') o['leg' + k] = { f: [...o['leg' + k].f, 0, 0, 0].slice(0, 5) };
    if (o['arm' + k].a) o['arm' + k] = { a: [...o['arm' + k].a, 0].slice(0, 4) };
  }
  Object.defineProperty(o, '_full', { value: true });
  return o;
}
const same = (x, y) => { const i = Object.keys(x)[0], j = Object.keys(y)[0]; return i === j && (i === 'l' || i === 'a' || (i === 'f' && kindOf(x.f) === kindOf(y.f)) || (i === 'g' && x.g.r === y.g.r && (x.g.floor == null) === (y.g.floor == null) && !x.g.h === !y.g.h)); };
const lerpAny = (x, y, u) => typeof x === 'number' && typeof y === 'number' ? x + (y - x) * u : Array.isArray(x) && Array.isArray(y) ? x.map((v, i) => lerpAny(v, y[i] ?? v, u))
  : x && y && typeof x === 'object' && typeof y === 'object' ? Object.fromEntries([...new Set([...Object.keys(x), ...Object.keys(y)])].map(k => [k, x[k] == null ? y[k] : y[k] == null ? x[k] : lerpAny(x[k], y[k], u)])) : (u < 0.5 ? x : y) ?? x ?? y;
function lerpPose(a, b, u) {
  a = full(a); b = full(b);
  const o = {};
  for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
    if (/^(leg|arm)[RL]$/.test(k)) o[k] = same(a[k], b[k]) ? lerpAny(a[k], b[k], u) : { mix: [a[k], b[k], u] };
    else o[k] = lerpAny(a[k], b[k], u);
  }
  Object.defineProperty(o, '_full', { value: true });
  return o;
}

/* elbow or knee: the joint between S and T, on the side that pole points to */
function reach(S, pole, T, upper, fore) {
  const v = sub(T, S), d = Math.min(Math.hypot(...v), (upper + fore) * 0.9995), n = norm(v);
  const x = (upper * upper - fore * fore + d * d) / (2 * d), h = Math.sqrt(Math.max(0, upper * upper - x * x));
  let p = perpTo(pole, n); if (Math.hypot(...p) < 1e-4) p = perpTo([0.01, -1, 0.2], n);
  return { mid: add(add(S, n, x), norm(p), h), end: add(S, n, d), pole: norm(p), short: Math.hypot(...v) - d };
}
/* a foot: ankle point, toe direction f, top of the foot u, and the toe end's own directions */
function footAt(s, sd, P) {
  if (kindOf(s) === 'k') {
    const f = norm([Math.sin(rad(sd * (s.yaw || 0))), 0, Math.cos(rad(s.yaw || 0))]), kn = [sd * s.kn[0], 0.058, s.kn[1]], an = add(add(kn, f, -0.415), [0, 0.004, 0]);
    return { kn, an, f: mul(f, -1), u: [0, -1, 0], tf: mul(f, -1), tu: [0, -1, 0] };
  }
  if (kindOf(s) === 'o') { const m = v => [v[0] * sd, v[1], v[2]], f = norm(m(s.f)), u = norm(perpTo(m(s.u || [0, 1, 0]), f)); return { an: s.r ? add(P[s.r], m(s.at)) : m(s.at), f, u, tf: f, tu: u }; }
  const [x, z, yw, heel, lift] = s, F0 = { r: [1, 0, 0], u: [0, 1, 0], f: [0, 0, 1] }, Y = yawB(F0, sd * yw), H = pitch(Y, heel);
  const o = [sd * x, lift, z];
  const an = heel >= 0 ? add(add(add(add(o, Y.f, 0.125), [0, 0.008, 0]), H.f, -0.125), H.u, 0.063) : add(add(add(o, Y.f, -0.045), H.f, 0.045), H.u, BODY.ankle);
  const w = heel > 0 ? Math.max(0, 1 - lift / 0.05) : 0, T = pitch(Y, heel * (1 - w));
  return { an, f: H.f, u: H.u, tf: T.f, tu: T.u };
}

/* joints of a pose. The result also carries P.$ : the extra direction points the 3D models need */
function skeleton(q) {
  q = full(q);
  const P = {}, Q = {}, G = bend(yawB(AXES, q.pel[2]), [q.pel[0], q.pel[1], 0]);
  // spine: three joints, each taking a third of the bend
  const S1 = bend(G, q.sp, 1 / 3), S2 = bend(S1, q.sp, 1 / 3), C = bend(S2, q.sp, 1 / 3), d = (a, b) => sub(TORSO[b], TORSO[a]);
  P.pelvis = q.p.slice();
  const s1 = add(P.pelvis, at(G, d('pelvis', 's1'))), s2 = add(s1, at(S1, d('s1', 's2'))), s3 = add(s2, at(S2, d('s2', 's3')));
  P.chest = add(s3, at(C, d('s3', 'chest'))); P.neck = add(s3, at(C, d('s3', 'neck')));
  const N = bend(C, q.nk, 0.5), Hd = bend(N, q.nk, 0.5), hd = add(P.neck, at(N, d('neck', 'head')));
  P.head = add(hd, at(Hd, d('head', 'face')));
  const ax = (name, o, B) => { Q[name] = o; Q[name + 'U'] = add(o, B.u, 0.1); Q[name + 'R'] = add(o, B.r, 0.1); };
  ax('hips', P.pelvis, G); ax('sp1', s1, S1); ax('sp2', s2, S2); ax('chest', s3, C); ax('neck', P.neck, N); ax('head', hd, Hd);
  q.C = C;
  const point = (r, v, sd) => {                       // a target point: world, chest or another joint
    v = [v[0] * sd, v[1], v[2]];
    if (r === 'w') return v;
    if (r === 'c') return add(P.chest, at(C, v));
    if (r === 'hips') return add(P.pelvis, at(G, v));
    return add(P[r], /^(el|wr|sh|head)/.test(r) ? at(C, v) : v);
  };
  // legs
  const legEnd = (L, sd, hip) => {
    if (L.l) {
      const [fl, ab, ro, kn, pl] = L.l, A = yawB(roll(pitch(G, -fl), -sd * ab), sd * ro), K = pitch(A, kn), F = pitch(K, pl);
      const k = add(hip, A.u, -BODY.thigh); return { kn: k, an: add(k, K.u, -BODY.shin), pole: A.f, f: F.f, u: F.u, tf: F.f, tu: F.u };
    }
    return footAt(L.f, sd, P);
  };
  for (const [sd, k] of [[-1, 'L'], [1, 'R']]) {
    const hip = P['hip' + k] = add(P.pelvis, G.r, sd * BODY.hipW), L = q['leg' + k];
    let e;
    if (L.mix) { const a = legEnd(L.mix[0], sd, hip), b = legEnd(L.mix[1], sd, hip), u = L.mix[2]; e = {}; for (const n of ['an', 'f', 'u', 'tf', 'tu']) e[n] = n === 'an' ? mixv(a[n], b[n], u) : norm(mixv(a[n], b[n], u)); e.pole = norm(mixv(a.pole || a.f, b.pole || b.f, u)); e.u = norm(perpTo(e.u, e.f)); e.tu = norm(perpTo(e.tu, e.tf)); }
    else e = legEnd(L, sd, hip);
    const flat = norm([e.f[0], 0, e.f[2]]), kp = q['kp' + k];
    let pole = e.pole || (kp ? [kp[0] * sd, kp[1], kp[2]] : norm(add(kindOf(L.f || 0) === 'a' ? flat : [0, 0, 0], G.f, L.f && kindOf(L.f) === 'a' ? 0.6 : 1)));
    if (e.kn && !e.pole) { P['kn' + k] = e.kn; P['an' + k] = e.an; pole = norm(perpTo(sub(e.kn, mid(hip, e.an)), norm(sub(e.an, hip)))); }
    else if (e.kn) { P['kn' + k] = e.kn; P['an' + k] = e.an; }
    else { const r = reach(hip, pole, e.an, BODY.thigh, BODY.shin); P['kn' + k] = r.mid; P['an' + k] = r.end; pole = r.pole; }
    const an = P['an' + k], ball = add(add(an, e.f, 0.125), e.u, -0.063); P['toe' + k] = add(ball, e.tf, 0.07); P['heel' + k] = add(add(an, e.f, -0.045), e.u, -BODY.ankle);
    Q['kp' + k] = add(P['kn' + k], pole, 0.1); Q['ff' + k] = add(an, e.f, 0.1); Q['fu' + k] = add(an, e.u, 0.1); Q['ball' + k] = ball; Q['tf' + k] = add(ball, e.tf, 0.1); Q['tu' + k] = add(ball, e.tu, 0.1);
  }
  // arms. The shoulder joint rides up a little with the collarbone as the arm goes overhead
  const shoulder = (sd, dir) => { const el = Math.acos(Math.max(-1, Math.min(1, -dot(dir, C.u)))) * 180 / Math.PI, w = Math.max(0, Math.min(1, (el - 60) / 110)), up = w * w * (3 - 2 * w);
    const o = d('s3', 'sh'); return add(s3, at(C, [sd * (o[0] - 0.022 * up), o[1] + 0.055 * up, o[2] + 0.02 * Math.max(0, dot(dir, C.f)) * (1 - up)])); };
  const DOWN = { R: 1, L: -1 };
  const byAngles = (a, sd) => { const A = yawB(roll(pitch(C, -a[0]), -sd * a[1]), -sd * a[3]), F = pitch(A, -a[2]), sh = shoulder(sd, mul(A.u, -1)), el = add(sh, A.u, -BODY.upper); return { sh, el, wr: add(el, F.u, -BODY.fore), pole: mul(A.f, -1) }; };
  const th0 = k => q['th' + k] && at(C, [q['th' + k][0] * DOWN[k], q['th' + k][1], q['th' + k][2]]);
  const handFree = (el, wr, pole, th) => { const h = norm(sub(wr, el)), t = norm(perpTo(th || mul(pole, -1), h)); return { h, t }; };
  const grab = (k, h, t) => add(mul(h, 0.085), palmOf(k, h, t), 0.022);                                       // wrist -> middle of the fist
  /* solve one arm so that the hand arrives at spec g */
  const armTo = (k, g) => {
    const sd = DOWN[k], T = point(g.r, g.at, sd), pole = at(C, g.pole ? [g.pole[0] * sd, g.pole[1], g.pole[2]] : [sd * 0.5, -1, -0.3]);
    let sh = shoulder(sd, norm(sub(T, s3))), h, t, wr, r;
    if (g.floor != null || g.h) {
      const v = g.h || [0, 0, 1], nn = g.n || [0, -1, 0], B = g.r === 'w' ? AXES : g.r === 'hips' ? G : C;
      h = norm(at(B, [v[0] * sd, v[1], v[2]])); const n = norm(perpTo(at(B, [nn[0] * sd, nn[1], nn[2]]), h)); t = sd > 0 ? cross(n, h) : cross(h, n);
      wr = add(add(T, h, -0.06), n, g.floor != null ? -0.032 : -0.022);
      for (let i = 0; i < 2; i++) { sh = shoulder(sd, norm(sub(wr, sh))); r = reach(sh, pole, wr, BODY.upper, BODY.fore); sh = shoulder(sd, norm(sub(r.mid, sh))); }
      r = reach(sh, pole, wr, BODY.upper, BODY.fore);
      return { sh, el: r.mid, wr: r.end, pole: r.pole, h, t, short: r.short };
    }
    wr = add(T, norm(sub(T, sh)), -0.085);
    for (let i = 0; i < 4; i++) { r = reach(sh, pole, wr, BODY.upper, BODY.fore); sh = shoulder(sd, norm(sub(r.mid, sh))); ({ h, t } = handFree(r.mid, r.end, r.pole, th0(k))); wr = sub(T, grab(k, h, t)); }
    r = reach(sh, pole, wr, BODY.upper, BODY.fore); ({ h, t } = handFree(r.mid, r.end, r.pole, th0(k)));
    return { sh, el: r.mid, wr: r.end, pole: r.pole, h, t, short: r.short };
  };
  const solve = (k, A) => {
    if (A.a) { const r = byAngles(A.a, DOWN[k]); return { ...r, ...handFree(r.el, r.wr, r.pole, th0(k)) }; }
    if (A.g) return armTo(k, A.g);
    const [x, y, u] = A.mix, a = solve(k, x), b = solve(k, y), h = norm(mixv(a.h, b.h, u)), sh = mixv(a.sh, b.sh, u), r = reach(sh, norm(mixv(a.pole, b.pole, u)), mixv(a.wr, b.wr, u), BODY.upper, BODY.fore);
    return { sh, el: r.mid, wr: r.end, pole: r.pole, h, t: norm(perpTo(mixv(a.t, b.t, u), h)), short: r.short };
  };
  const put = (k, r) => {
    P['sh' + k] = r.sh; P['el' + k] = r.el; P['wr' + k] = r.wr; P['hand' + k] = add(r.wr, r.h, 0.1);
    Q['cl' + k] = add(s3, at(C, [DOWN[k] * d('s3', 'cl')[0], d('s3', 'cl')[1], d('s3', 'cl')[2]])); Q['cf' + k] = add(Q['cl' + k], C.f, 0.1);
    Q['ep' + k] = add(r.el, r.pole, 0.1); Q['hh' + k] = add(r.wr, r.h, 0.1); Q['ht' + k] = add(r.wr, r.t, 0.1); P['g' + k] = add(r.wr, grab(k, r.h, r.t)); q.short = Math.max(q.short || 0, r.short || 0);
  };
  const other = { R: 'L', L: 'R' }, needs = k => { const A = q['arm' + k], g = A.g || (A.mix && (A.mix[0].g || A.mix[1].g)); return g && new RegExp('^(el|wr|sh|g)' + other[k]).test(g.r); };
  for (const k of needs('R') ? ['L', 'R'] : ['R', 'L']) put(k, solve(k, q['arm' + k]));
  // a bell in both hands: place it, then bring each hand to its side of the handle
  if (q.kb === 'both') {
    const mids = add(mid(add(s3, at(C, d('s3', 'sh'))), add(s3, at(C, [-0.183, d('s3', 'sh')[1], d('s3', 'sh')[2]]))), [0, 0, 0]);
    const H = q.hb ? point('c', q.hb, 1) : q.bl ? add(add(mids, add(mul(C.u, -Math.cos(rad(q.bl[1]))), C.f, Math.sin(rad(q.bl[1]))), q.bl[0]), C.r, q.bl[2] || 0) : mid(P.gR, P.gL);
    const ff = norm(cross(norm([C.r[0], 0, C.r[2]]), [0, 1, 0])), D = norm(add([0, -Math.cos(rad(q.bd)), 0], ff, Math.sin(rad(q.bd)))), s = norm(perpTo(C.r, D));
    for (const [k, sd] of [['R', 1], ['L', -1]]) {
      const hw = Math.abs(q.horn || 0), T = add(add(H, D, 0.045 * hw), s, sd * (0.045 + 0.031 * hw)), crook = q.crook && norm(sub(T, add(s3, at(C, [sd * 0.183, d('s3', 'sh')[1] + 0.02, 0.045])))),
        pole = crook ? add(cross(C.r, crook), C.r, sd * q.crook) : q.pole ? at(C, [q.pole[0] * sd, q.pole[1], q.pole[2]]) : sub(P['el' + k], mid(P['sh' + k], P['wr' + k]));
      let sh = P['sh' + k], wr = add(T, norm(sub(T, sh)), -0.085), r, h, t;
      for (let i = 0; i < 5; i++) {
        r = reach(sh, pole, wr, BODY.upper, BODY.fore); sh = shoulder(sd, norm(sub(r.mid, sh)));
        const f = norm(sub(r.end, r.mid));
        const n = mul(s, -sd), h1 = norm(add(mul(norm(perpTo(sub(H, mids), n)), 0.55), perpTo(f, n))), t1 = sd > 0 ? cross(n, h1) : cross(h1, n);   // by the sides of the handle
        h = norm(mixv(norm(perpTo(f, s)), h1, hw)); t = norm(perpTo(mixv(mul(s, -sd), t1, hw), h));                                                  // or over the top of it
        wr = sub(T, grab(k, h, t));
      }
      r = reach(sh, pole, wr, BODY.upper, BODY.fore);
      put(k, { sh, el: r.mid, wr: r.end, pole: r.pole, h, t, short: r.short });
    }
    q.bell = { C: add(H, D, BELL.L), a: mul(D, -1), s, H, grips: { R: P.gR, L: P.gL } };
  } else if (q.kb) q.bell = hangBell(P, Q, q);
  delete P.gR; delete P.gL;
  Object.defineProperty(P, '$', { value: Q, enumerable: false, configurable: true });
  Object.defineProperty(P, 'bell', { value: q.bell || null, enumerable: false, configurable: true });
  Object.defineProperty(P, 'short', { value: q.short || 0, enumerable: false, configurable: true });
  return P;
}
/* the same pose on the other side */
function flip(q) {
  const o = {}, sw = k => /^(f|l|a|g|th|kp)[RL]$/.test(k) ? k.slice(0, -1) + (k.endsWith('R') ? 'L' : 'R') : k;
  for (const k in q) {
    let v = q[k];
    if (v && /^[fg][RL]?$/.test(k) && v.r) v = { ...v, r: v.r.replace(/[RL]$/, c => c === 'R' ? 'L' : 'R') };
    if (k === 'p' || k === 'hb') v = v && [-v[0], v[1], v[2]];
    if (k === 'pel' || k === 'sp' || k === 'nk') v = [v[0], -v[1], -v[2]];
    if (k === 'bl') v = v && [v[0], v[1], -(v[2] || 0)];
    if (k === 'kb' && v !== 'both') v = v === 'R' ? 'L' : 'R';
    o[sw(k)] = v;
  }
  return o;
}
/* there and back on the right, then the same on the left */
function eachSide(f) {
  const n = f.length, go = f.map((x, i) => i === n - 1 ? { ...x, d: f[n - 2].d } : x);
  for (let i = n - 2; i > 0; i--) go.push({ ...f[i], hold: 0, d: f[i - 1].d });
  return [...go, ...go.map(flip)];
}
/* the way the palm faces, from the hand direction and the thumb */
const palmOf = (k, h, t) => k === 'R' ? cross(h, t) : cross(t, h);
/* the mirror image of a solved figure (for the other leg or arm) */
function mirrored(P) {
  const m = v => [-v[0], v[1], v[2]], swap = n => /[RL]$/.test(n) && !/^(hips|sp1|sp2|chest|neck|head)[RU]$/.test(n) ? n.slice(0, -1) + (n.endsWith('R') ? 'L' : 'R') : n, O = {}, Q = {};
  for (const k in P) O[swap(k)] = m(P[k]);
  for (const k in P.$) Q[swap(k)] = m(P.$[k]);
  for (const n of ['hips', 'sp1', 'sp2', 'chest', 'neck', 'head']) Q[n + 'R'] = add(Q[n], sub(Q[n], Q[n + 'R']));
  const b = P.bell && { C: m(P.bell.C), a: m(P.bell.a), s: mul(m(P.bell.s), -1), H: m(P.bell.H), grips: Object.fromEntries(Object.entries(P.bell.grips).map(([k, v]) => [k === 'R' ? 'L' : 'R', m(v)])) };
  Object.defineProperty(O, '$', { value: Q, enumerable: false }); Object.defineProperty(O, 'bell', { value: b, enumerable: false }); Object.defineProperty(O, 'short', { value: P.short, enumerable: false });
  return O;
}
/* bone frames for the 3D models: [origin, along, hint that fixes the roll] */
function boneFrames(P) {
  const Q = P.$, F = {}, v = (a, b) => sub(b, a);
  for (const n of ['hips', 'sp1', 'sp2', 'chest', 'neck', 'head']) F[n] = [Q[n], v(Q[n], Q[n + 'U']), v(Q[n], Q[n + 'R'])];
  for (const k of ['R', 'L']) {
    const pole = v(P['el' + k], Q['ep' + k]), th = v(P['wr' + k], Q['ht' + k]), f = v(P['el' + k], P['wr' + k]);
    F['clav' + k] = [Q['cl' + k], v(Q['cl' + k], P['sh' + k]), v(Q['cl' + k], Q['cf' + k])];
    F['armU' + k] = [P['sh' + k], v(P['sh' + k], P['el' + k]), pole];
    F['armF' + k] = [P['el' + k], f, foreHint(f, pole, th)];
    F['hand' + k] = [P['wr' + k], v(P['wr' + k], Q['hh' + k]), th];
    const kp = v(P['kn' + k], Q['kp' + k]);
    F['thigh' + k] = [P['hip' + k], v(P['hip' + k], P['kn' + k]), kp];
    F['shin' + k] = [P['kn' + k], v(P['kn' + k], P['an' + k]), add(kp, norm(v(P['hip' + k], P['kn' + k])), 0.1)];
    F['foot' + k] = [P['an' + k], v(P['an' + k], Q['ff' + k]), v(P['an' + k], Q['fu' + k])];
    F['toe' + k] = [Q['ball' + k], v(Q['ball' + k], Q['tf' + k]), v(Q['ball' + k], Q['tu' + k])];
  }
  return F;
}
/* the forearm turns half as far as the hand does */
function foreHint(f, pole, th) { const n = norm(f), a = norm(perpTo(mul(pole, -1), n)), b = norm(perpTo(th, n)); return add(a, b, 1.001); }

const SEGS = [['pelvis', 'chest'], ['chest', 'neck'], ['shR', 'shL'], ['hipR', 'hipL'],
  ['shR', 'elR'], ['elR', 'wrR'], ['shL', 'elL'], ['elL', 'wrL'], ['wrR', 'handR'], ['wrL', 'handL'],
  ['hipR', 'knR'], ['knR', 'anR'], ['anR', 'toeR'], ['hipL', 'knL'], ['knL', 'anL'], ['anL', 'toeL']];

/* ---- the moves ---- */
const hang = [-1, 0, -0.25], rackT = [-0.25, 0, -1], topT = [-0.85, 0, -0.5];                    // thumb: bell hanging, in the rack, overhead
const f2 = [0.19, 0.02, 14];                                                                      // feet for squats and hinges
const stand = { p: [0, 0.9, 0.012], f: f2 }, tall = { p: [0, 0.895, 0.03], pel: [-2, 0, 0], f: f2 };
const squatLow = { p: [0, 0.42, -0.2], pel: [36, 0, 0], sp: [-4, 0, 0], nk: [-22, 0, 0], f: [0.19, 0.02, 20] };
const squatTop = { p: [0, 0.89, 0.005], f: [0.19, 0.02, 20] };
const gobletLow = { ...squatLow, p: [0, 0.4, -0.17], pel: [24, 0, 0], nk: [-14, 0, 0] };
const hike = { p: [0, 0.77, -0.2], pel: [62, 0, 0], sp: [-2, 0, 0], nk: [-32, 0, 0], f: f2 };      // bottom of a swing: hips back, flat back
const freeArm = { hike: [-10, 22, 12, 0], up: [2, 18, 14, 0] };
const rack = { r: 'c', at: [0.095, -0.02, 0.18], pole: [0.3, -1, 0.05] };                       // fist under the chin, elbow against the ribs
const goblet = { kb: 'both', hb: [0, -0.02, 0.235], horn: 1, bd: 0, pole: [0.55, -1, 0.05] };
const over = { kb: 'both', bl: [0.6, 176], horn: 1, bd: 58, pole: [0.5, 0.2, 0.8] };
const overR = [176, 6, 2, 0];
const chairL = [{ a: [-0.86, 0.42, -0.24], b: [-0.44, 0.46, 0.24] }, { a: [-0.48, 0.46, -0.24], b: [-0.44, 0.94, 0.24] }, { a: [-0.86, 0, -0.24], b: [-0.82, 0.42, -0.2] }, { a: [-0.86, 0, 0.2], b: [-0.82, 0.42, 0.24] }, { a: [-0.48, 0, -0.24], b: [-0.44, 0.42, -0.2] }, { a: [-0.48, 0, 0.2], b: [-0.44, 0.42, 0.24] }];
const holdChair = { r: 'w', at: [0.46, 0.94, 0.06], floor: 0.94, h: [0.35, 0, 1], pole: [0.8, -0.7, -0.5] };   // a hand on the chair back at the left (left hand: x is mirrored)
const HIPS = { r: 'hips', at: [0.15, 0.1, 0.03], h: [-0.75, -0.25, 0.6], n: [-0.7, 0, -0.7], pole: [1, -0.1, -0.7] };
/* a straight body between the toes and the hands. shY = shoulder height, z = where the toes are, hy = height of the hands */
function plank(shY, handZ, hy = 0, extra = {}) {
  const ay = 0.143, a = Math.asin((shY - ay) / 1.293), pz = -0.85, py = ay + 0.839 * Math.sin(a), hz = pz + 0.839 * Math.cos(a);
  return { p: [0, py, hz], pel: [90 - a * 180 / Math.PI, 0, 0], nk: [-12, 0, 0], f: [0.09, pz - 0.165, 0, 80], kp: [0, -1, 0.1],
    g: { r: 'w', at: [0.235, hy, handZ], floor: hy, pole: [0.8, -0.75, -0.45] }, gr: 0, ...extra };
}
/* lying on the back: head towards -z */
const supine = { p: [0, 0.105, 0], pel: [-90, 0, 0], nk: [6, 0, 0] };
const kneesUp = { ...supine, f: [0.13, 0.4, 5], kp: [0.05, 1, 0] };
/* hips over a planted knee: th = how far the thigh leans forward */
const overKnee = (kz, th) => [0, 0.058 + 0.42 * Math.cos(rad(th)), kz + 0.42 * Math.sin(rad(th))];
const quad = { p: [0, 0.478, 0], f: { kn: [0.107, 0] }, g: { r: 'w', at: [0.19, 0, 0.47], floor: 0, pole: [0.7, -0.4, -0.8] }, gr: 0 };
const spin = (u, r, c = 0) => [c + r * Math.sin(2 * Math.PI * u), r * Math.cos(2 * Math.PI * u)];
const wave = u => 0.5 - 0.5 * Math.cos(2 * Math.PI * u);
const onOne = { p: [-0.075, 0.9, 0.01], fL: [0.085, 0.02, 8] };                                    // standing on the left leg
const sit = { p: [0, 0.105, 0], gr: 0.2 };
const sitFeet = { at: [0.1, 0.068, 0.835], f: [0.1, 0.97, 0.2], u: [0, 0.2, -1] };

/* under a table, hanging from its edge. shY = shoulder height; bent = knees bent, feet flat */
function tableHang(shY, bent) {
  const g = { g: { r: 'w', at: [0.24, 0.715, 0], pole: [0.75, -0.3, -1] }, th: [-1, 0, 0], gr: 1, nk: [8, 0, 0] }, shZ = -0.1;
  if (bent) { const a = Math.asin((shY - 0.025 - 0.49) / 0.874), kz = shZ + 0.874 * Math.cos(a); return { p: [0, 0.49 + 0.42 * Math.sin(a), kz - 0.42 * Math.cos(a)], pel: [-90 + a * 180 / Math.PI, 0, 0], f: [0.13, 0.755, 5], kp: [0.05, 1, 0.3], ...g }; }
  const a = Math.asin((shY - 0.098) / 1.293), az = 1.1; return { p: [0, 0.073 + 0.839 * Math.sin(a), az - 0.839 * Math.cos(a)], pel: [-90 + a * 180 / Math.PI, 0, 0], f: [0.1, az + 0.087, 4, -62], kp: [0, 1, 0], ...g };
}
const tableAt = () => [{ a: [-0.6, 0.7, 0.005], b: [0.6, 0.74, 0.75] }, { a: [-0.58, 0, 0.03], b: [-0.53, 0.7, 0.08] }, { a: [0.53, 0, 0.03], b: [0.58, 0.7, 0.08] }, { a: [-0.58, 0, 0.67], b: [-0.53, 0.7, 0.72] }, { a: [0.53, 0, 0.67], b: [0.58, 0.7, 0.72] }];
/* dips on a chair edge: straight arms, then elbows at 90 degrees */
const dipFrames = foot => [[0.505, 0.075, 0], [0.33, 0.09, 6]].map(([y, z, t]) => ({ p: [0, y, z], pel: [t, 0, 0], f: foot, kp: [0.05, 1, 0.3], g: { r: 'w', at: [0.21, 0.45, -0.03], floor: 0.45, pole: [0.1, 0, -1] }, gr: 0.35 }));
const seat = () => [{ a: [-0.3, 0.4, -0.46], b: [0.3, 0.45, 0.0] }, { a: [-0.3, 0, -0.46], b: [-0.26, 0.4, -0.42] }, { a: [0.26, 0, -0.46], b: [0.3, 0.4, -0.42] }, { a: [-0.3, 0, -0.05], b: [-0.26, 0.4, -0.01] }, { a: [0.26, 0, -0.05], b: [0.3, 0.4, -0.01] }, { a: [-0.3, 0.45, -0.46], b: [0.3, 0.9, -0.42] }];
const lungeFloor = { p: [0, 0.43, -0.1], pel: [68, 0, 0], nk: [-14, 0, 0], fR: [0.12, 0.34, 6], fL: [0.12, -1.0, 2, 62] };
const guard = { a: [38, 10, 112, 14], gr: 0.9 };                                                  // fists up
const sideOn = { fL: [0.085, 0.02, 62] };                                                        // the standing foot turned away from the kick
const figureFoot = { r: 'knL', at: [0.03, 0.075, -0.07], f: [-0.45, 0.55, 0.65], u: [-0.1, 0.7, -0.6] }; // an ankle resting on the other thigh

const MOTIONS = {
  squat: { frames: [{ ...squatTop, a: [30, 4, 8] }, { ...squatLow, a: [118, 2, 4] }], dur: 1.3 },
  goblet: { frames: [{ ...squatTop, ...goblet }, { ...gobletLow, ...goblet }], dur: 1.4 },
  offset: { frames: [{ ...squatTop, gR: rack, thR: rackT, rk: 1, kb: 'R', aL: [18, 28, 14] }, { ...gobletLow, gR: rack, thR: rackT, rk: 1, kb: 'R', aL: [80, 28, 10] }], dur: 1.4 },
  swing2: { frames: [{ ...hike, kb: 'both', bl: [0.53, 34], bd: -48, pole: [1, -0.2, -0.6] }, { ...tall, kb: 'both', bl: [0.53, 86], bd: 80, pole: [1, -0.6, 0] }], dur: 0.75, ease: 'swing' },
  swing: { frames: [{ ...hike, aR: [36, -20, 3], thR: hang, aL: freeArm.hike, kb: 'R', fw: 0.9 }, { ...tall, aR: [84, -10, 8], thR: hang, aL: [40, 24, 20], kb: 'R', fw: 0.9 }], dur: 0.75, ease: 'swing' },
  cleanThruster: { frames: [
    { ...hike, aR: [36, -20, 3], thR: hang, aL: freeArm.hike, kb: 'R', fw: 0.9, d: 0.45 }, { p: [0, 0.89, 0.02], f: f2, aR: [2, 14, 72], thR: [-0.7, 0, -0.7], aL: freeArm.up, kb: 'R', fw: 0.2, thru: 1, d: 0.35 },
    { ...stand, gR: rack, thR: rackT, rk: 1, aL: freeArm.up, kb: 'R', hold: 0.25, d: 0.8 }, { ...gobletLow, f: f2, gR: rack, thR: rackT, rk: 1, aL: [70, 24, 12], kb: 'R', d: 0.6 },
    { ...stand, p: [0, 0.89, 0.02], gR: { r: 'c', at: [0.17, 0.12, 0.17], pole: [0.4, -1, 0.5] }, thR: [-0.5, 0, -0.8], aL: freeArm.up, kb: 'R', rk: 1, thru: 1, d: 0.4 }, { ...tall, pel: [0, 0, 0], aR: overR, thR: topT, aL: freeArm.up, kb: 'R', hold: 0.3, d: 0.7 },
    { ...stand, gR: rack, thR: rackT, rk: 1, aL: freeArm.up, kb: 'R', hold: 0.1, d: 0.7 }], dur: 0.6 },
  row2: { frames: [{ ...hike, p: [0, 0.8, -0.19], pel: [56, 0, 0], nk: [-24, 0, 0], kb: 'both', bl: [0.53, 56], bd: 0, pole: [0.9, -0.2, -0.8] },
    { ...hike, p: [0, 0.8, -0.19], pel: [56, 0, 0], nk: [-24, 0, 0], kb: 'both', bl: [0.36, 33], bd: 0, pole: [0.75, -0.2, -1] }], dur: 1.1 },
  clean2: { frames: [{ ...hike, kb: 'both', bl: [0.53, 34], bd: -45, horn: 0, pole: [1, -0.2, -0.6], d: 0.5 }, { p: [0, 0.885, 0.02], f: f2, kb: 'both', bl: [0.38, 38], bd: 5, horn: 0.5, thru: 1, pole: [1, 0.1, -0.5], d: 0.4 },
    { ...stand, kb: 'both', bl: [0.25, 94], bd: 0, horn: 1, pole: [0.55, -1, 0.05], hold: 0.35, d: 0.45 }], dur: 0.5, back: true },
  thruster2: { frames: [{ ...squatTop, ...goblet, hb: null, bl: [0.25, 96], hold: 0.1, d: 0.9 }, { ...gobletLow, ...goblet, hb: null, bl: [0.25, 96], d: 0.6 },
    { ...squatTop, ...goblet, hb: null, bl: [0.37, 122], pole: [0.6, -0.6, 0.6], thru: 1, d: 0.28 }, { ...squatTop, ...goblet, hb: null, bl: [0.5, 150], bd: 25, pole: [0.5, -0.1, 0.8], thru: 1, d: 0.28 }, { ...squatTop, ...over, hold: 0.25, d: 0.45 }, { ...squatTop, ...goblet, hb: null, bl: [0.5, 142], bd: 25, pole: [0.5, -0.2, 0.7], thru: 1, d: 0.5 }], dur: 0.8 },
  clean: { frames: [{ ...hike, aR: [36, -20, 3], thR: hang, aL: freeArm.hike, kb: 'R', fw: 0.9, d: 0.45 }, { p: [0, 0.89, 0.02], f: f2, aR: [2, 14, 72], thR: [-0.7, 0, -0.7], aL: freeArm.up, kb: 'R', fw: 0.2, thru: 1, d: 0.35 },
    { ...stand, gR: rack, thR: rackT, rk: 1, aL: freeArm.up, kb: 'R', hold: 0.5, d: 0.5 }], dur: 0.5, back: true },
  curl: { frames: [{ ...stand, a: [2, -4, 36, 20], pole: [0.6, -0.2, -1], kb: 'both', horn: 1, bd: 0 }, { ...stand, a: [12, -4, 128, 20], pole: [0.6, -1, -0.3], kb: 'both', horn: 1, bd: 0 }], dur: 1.2 },
  lyingTricep: { frames: [{ ...kneesUp, kb: 'both', a: [92, -7, 34], crook: 0.3, horn: 1, bd: 180 }, { ...kneesUp, kb: 'both', a: [100, -4, 105, 8], crook: 0.3, horn: 1, bd: 250 }], dur: 1.3 },
  tricepStand: { frames: [{ ...stand, a: [172, -8, 8], crook: 0.3, kb: 'both', horn: 1, bd: -55 }, { ...stand, nk: [6, 0, 0], a: [168, -4, 118, 8], crook: 0.3, kb: 'both', horn: 1, bd: -10 }], dur: 1.3 },
  pulloverStand: { frames: [{ ...stand, kb: 'both', bl: [0.52, 172], horn: 1, bd: 172, pole: [1, 0, 0.3] }, { ...stand, pel: [6, 0, 0], p: [0, 0.895, -0.02], kb: 'both', bl: [0.52, 26], horn: 1, bd: 26, pole: [1, -0.2, -0.4] }], dur: 1.5 },
  standFold: { frames: [{ p: [0, 0.9, 0.01], a: [172, 8, 4] }, { p: [0, 0.872, -0.125], pel: [80, 0, 0], sp: [48, 0, 0], nk: [18, 0, 0], a: [122, 4, 6], hold: 2.2 }], dur: 2.2 },
  wideFold: { frames: [{ p: [0, 0.79, 0.01], f: [0.5, 0.02, 4], g: { r: 'hips', at: [0.15, 0.1, 0.03], h: [-0.75, -0.25, 0.6], n: [-0.7, 0, -0.7], pole: [1, -0.1, -0.7] } },
    { p: [0, 0.79, -0.1], pel: [84, 0, 0], sp: [38, 0, 0], nk: [16, 0, 0], f: [0.5, 0.02, 4], g: { r: 'w', at: [0.17, 0, 0.13], floor: 0, h: [0, 0, 1], pole: [0.9, -0.2, -0.8] }, gr: 0.05, hold: 2.2 }], dur: 2.2 },
  triangle: { frames: [{ p: [0, 0.78, 0], fR: [0.52, 0.02, 80], fL: [0.52, 0.02, -8], a: [0, 88, 2], gr: 0.05, kpR: [1, 0, 0.6] },
    { p: [-0.06, 0.785, -0.02], pel: [0, 42, 6], sp: [0, 34, -4], nk: [0, 0, -62], fR: [0.52, 0.02, 80], fL: [0.52, 0.02, -8], kpR: [1, 0, 0.6], gR: { r: 'w', at: [0.5, 0.27, 0.09], pole: [0, 0, -1] }, gL: { r: 'w', at: [-0.42, 1.42, 0.02], pole: [0, 0, -1] }, gr: 0.05, hold: 2.2 }], dur: 2.2 },
  lowLunge: { frames: [{ p: overKnee(-0.16, 10), fR: [0.1, 0.34, 4], fL: { kn: [0.1, -0.16] }, g: { r: 'knR', at: [0.02, 0.09, -0.08], pole: [0.6, -0.4, -1] }, gL: { r: 'knR', at: [0.09, 0.1, -0.08], pole: [0.8, -0.4, -1] } },
    { p: overKnee(-0.16, 32), pel: [-6, 0, 0], sp: [-10, 0, 0], fR: [0.1, 0.34, 4], fL: { kn: [0.1, -0.16] }, a: [172, 6, 4], gr: 0.05, hold: 2.2 }], dur: 2 },
  quadStretch: { frames: [{ ...onOne, fR: [0.12, 0.02, 8], aR: [2, 9, 10], gL: holdChair }, { ...onOne, pel: [-3, 0, 0], lR: [-8, 0, 0, 128, 40], gL: holdChair, gR: { r: 'anR', at: [0.02, 0.03, 0.05], pole: [0.5, 0.2, -1] }, gr: 0.8, hold: 2.2 }], dur: 2.1, props: chairL },
  seatedFold: { frames: [{ ...sit, f: sitFeet, kp: [0.05, 1, 0], a: [172, 8, 4], gr: 0.05 }, { ...sit, pel: [28, 0, 0], sp: [42, 0, 0], nk: [8, 0, 0], f: sitFeet, kp: [0.05, 1, 0], g: { r: 'w', at: [0.13, 0.14, 0.74], pole: [1, -0.5, -0.3] }, gr: 0.6, hold: 2.2 }], dur: 2.2 },
  butterfly: { frames: [{ ...sit, pel: [4, 0, 0], f: { at: [0.045, 0.075, 0.33], f: [0.05, 0.1, 1], u: [1, 0.2, 0] }, kp: [1, 0.62, 0.3], g: { r: 'w', at: [0.05, 0.12, 0.44], pole: [1, -0.6, -0.2] }, gr: 0.8 },
    { ...sit, pel: [22, 0, 0], sp: [14, 0, 0], f: { at: [0.045, 0.075, 0.33], f: [0.05, 0.1, 1], u: [1, 0.2, 0] }, kp: [1, 0.36, 0.3], g: { r: 'w', at: [0.05, 0.12, 0.44], pole: [1, -0.6, -0.2] }, gr: 0.8, hold: 2.2 }], dur: 2 },
  crossShoulder: { frames: [{ p: [0, 0.9, 0.01] }, { p: [0, 0.9, 0.01], aR: [84, -58, 4], gr: 0.2, gL: { r: 'elR', at: [0.03, 0.0, 0.075], pole: [0.35, -1, 0.35], h: [-0.35, 1, -0.05], n: [-0.1, 0, -1] }, hold: 2.2 }], dur: 1.8 },
  overheadTri: { frames: [{ p: [0, 0.9, 0.01], d: 1.2 }, { p: [0, 0.9, 0.01], aR: [120, 6, 60], aL: [105, 34, 60, 20], thru: 1, d: 1.2 }, { p: [0, 0.9, 0.01], nk: [5, 0, 0], aR: [166, -4, 138, 6], gL: { r: 'elR', at: [-0.05, 0.05, 0], pole: [1, 0.5, 0.1] }, gr: 0.5, hold: 2.4 }], dur: 1.2, back: true },
  childPose: { frames: [{ p: [0, 0.42, -0.14], pel: [66, 0, 0], sp: [18, 0, 0], nk: [0, 0, 0], f: { kn: [0.17, 0] }, g: { r: 'w', at: [0.19, 0, 0.62], floor: 0, pole: [0.9, -0.3, -0.6] }, gr: 0 },
    { p: [0, 0.225, -0.335], pel: [74, 0, 0], sp: [30, 0, 0], nk: [-4, 0, 0], f: { kn: [0.17, 0] }, g: { r: 'w', at: [0.19, 0, 0.62], floor: 0, pole: [0.9, -0.3, -0.6] }, gr: 0, hold: 2.6 }], dur: 2.2 },
  snatch: { frames: [{ ...hike, aR: [36, -20, 3], thR: hang, aL: freeArm.hike, kb: 'R', fw: 0.9, d: 0.45 }, { ...tall, aR: [42, 34, 88, 0], thR: [-0.8, 0, -0.3], aL: freeArm.up, kb: 'R', fw: 0.35, thru: 1, d: 0.46 },
    { ...tall, pel: [0, 0, 0], aR: overR, thR: topT, aL: freeArm.up, kb: 'R', hold: 0.45, d: 0.45 }], dur: 0.45, back: true },
  row: { frames: [0, 1].map(i => ({ p: [0, 0.74, -0.12], pel: [56, 0, 0], sp: [-2, 0, i ? 4 : 0], nk: [-22, 0, 0], fL: [0.12, 0.28, 4], fR: [0.13, -0.32, 14, 14], gL: { r: 'knL', at: [0, 0.09, -0.06], pole: [0.8, -0.3, -0.8] },
    aR: i ? [-22, 20, 84] : [56, 18, 2], thR: [-0.35, 0.94, 0], kb: 'R', gr: 0.5 })), dur: 1.1 },
  // the bell circles the head once, then comes back the other way
  halo: { fn: (u, n) => {
    const e = u, a = 2 * Math.PI * (n % 2 ? 1 - e : e), s = Math.sin(a), c = Math.cos(a), b = (1 - c) / 2;       // b: 0 in front, 1 behind the neck
    return { ...stand, nk: [4 * b, 0, 0], kb: 'both', horn: 1, bd: 180, hb: [0.2 * s, -0.06 + 0.13 * s * s + 0.1 * b, 0.27 * c * (1 - 0.12 * b) - 0.01], crook: 0.55 };
  }, dur: 3.4 },
  // the bell is held in both hands and driven up across the body by the hips
  uppercut: { frames: eachSide([{ p: [0.03, 0.82, 0], pel: [14, 0, 20], sp: [6, 0, 22], nk: [-10, 0, -34], fR: [0.19, -0.05, 14], fL: [0.17, 0.1, 6, 14], kb: 'both', horn: 1, bd: 0, bl: [0.4, 34], pole: [0.7, -1, -0.3], d: 0.42 },
    { p: [-0.04, 0.87, 0.02], pel: [0, 0, -26], sp: [-4, 0, -26], nk: [0, 0, 40], fR: [0.17, -0.05, -14, 34], fL: [0.17, 0.1, 10], kb: 'both', horn: 1, bd: 0, bl: [0.34, 104], pole: [0.7, -1, 0.1], hold: 0.12, d: 0.55 }]), dur: 0.5 },
  pullover: { frames: [{ ...kneesUp, kb: 'both', bl: [0.53, 90], horn: 1, bd: 180, pole: [1, 0.2, 0] }, { ...kneesUp, kb: 'both', bl: [0.53, 158], horn: 1, bd: 262, pole: [1, 0.2, 0.2] }], dur: 1.5 },
  pushup: { frames: [plank(0.545, 0.405), plank(0.23, 0.405, 0, { nk: [-22, 0, 0] })], dur: 1.1 },
  diamondPush: { frames: [plank(0.54, 0.38, 0, { g: { r: 'w', at: [0.055, 0, 0.38], floor: 0, h: [-0.35, 0, 1], pole: [0.6, -1, -0.45] } }), plank(0.235, 0.38, 0, { nk: [-22, 0, 0], g: { r: 'w', at: [0.055, 0, 0.38], floor: 0, h: [-0.35, 0, 1], pole: [0.6, -1, -0.45] } })], dur: 1.2 },
  inclinePush: { frames: [plank(0.93, 0.21, 0.45), plank(0.69, 0.42, 0.45, { nk: [-18, 0, 0] })].map(f => ({ ...f, g: { ...f.g, at: [0.235, 0.45, 0.31] } })), dur: 1.1, props: [{ a: [-0.45, 0.4, 0.24], b: [0.45, 0.45, 0.62] }, { a: [-0.4, 0, 0.42], b: [-0.34, 0.4, 0.48] }, { a: [0.34, 0, 0.42], b: [0.4, 0.4, 0.48] }] },
  tableRow: { frames: [tableHang(0.2, 0), tableHang(0.6, 0)], dur: 1.2, props: tableAt() },
  tableRowBent: { frames: [tableHang(0.22, 1), tableHang(0.6, 1)], dur: 1.2, props: tableAt() },
  lunge: { frames: eachSide([{ p: [0, 0.9, 0.012], f: [0.11, 0.02, 4], g: HIPS, d: 0.6 }, { p: [0, 0.78, -0.13], pel: [5, 0, 0], fR: [0.11, 0.02, 4], fL: [0.11, -0.4, 4, 40, 0.07], g: HIPS, thru: 1, d: 0.7 },
    { p: [0, 0.485, -0.35], pel: [6, 0, 0], fR: [0.11, 0.02, 4], fL: [0.11, -0.96, 4, 68], g: HIPS, hold: 0.1, d: 0.7 }]), dur: 0.6 },
  splitSquat: { frames: [0, 1].map(i => ({ p: [0, i ? 0.49 : 0.82, i ? -0.33 : -0.19], pel: [i ? 14 : 6, 0, 0], nk: [i ? -6 : 0, 0, 0], fR: [0.11, 0.04, 4], fL: { at: [0.11, 0.48, -0.78], f: [0, -0.12, -1], u: [0, -1, 0.12] }, kpL: [0, -1, 0.35], g: HIPS })), dur: 1.3,
    props: [{ a: [-0.42, 0.36, -1.08], b: [0.42, 0.41, -0.74] }, { a: [-0.38, 0, -0.95], b: [-0.32, 0.36, -0.89] }, { a: [0.32, 0, -0.95], b: [0.38, 0.36, -0.89] }] },
  dip: { frames: dipFrames([0.12, 0.52, 4]), dur: 1.3, props: seat() },
  dipStraight: { frames: dipFrames([0.1, 0.86, 2, -38]), dur: 1.3, props: seat() },
  deadBug: { frames: eachSide([{ ...supine, l: [88, 0, 0, 88, 0], a: [90, 4, 2], gr: 0.1, hold: 0.15 }, { ...supine, lR: [10, 0, 0, 4, 10], lL: [88, 0, 0, 88, 0], aR: [90, 4, 2], aL: [166, 4, 2], gr: 0.1, hold: 0.35 }]), dur: 1.1 },
  legRaise: { frames: [{ ...supine, l: [5, 0, 0, 2, 20], g: { r: 'w', at: [0.27, 0, -0.02], floor: 0, pole: [1, 0.4, 0] }, gr: 0 }, { ...supine, l: [86, 0, 0, 4, 20], g: { r: 'w', at: [0.27, 0, -0.02], floor: 0, pole: [1, 0.4, 0] }, gr: 0, hold: 0.15 }], dur: 1.6 },
  hollow: { frames: [0, 1].map(i => ({ ...supine, pel: [-84, 0, 0], sp: [18 + 3 * i, 0, 0], nk: [16, 0, 0], l: [15 + 3 * i, 0, 0, 2, 40], a: [178, 4, 2], gr: 0.05 })), dur: 1.6 },
  tuckHollow: { frames: [0, 1].map(i => ({ ...supine, pel: [-82, 0, 0], sp: [32 + 3 * i, 0, 0], nk: [14, 0, 0], l: [92 + 2 * i, 0, 0, 100, 20], a: [36, 10, 2], gr: 0.05 })), dur: 1.6 },
  oneLegHollow: { frames: eachSide([0, 1].map(i => ({ ...supine, pel: [-83, 0, 0], sp: [30 + 3 * i, 0, 0], nk: [14, 0, 0], lR: [15 + 3 * i, 0, 0, 2, 40], lL: [92, 0, 0, 100, 20], a: [36, 10, 2], gr: 0.05 }))), dur: 1.6 },

  /* ---- mobility before class ---- */
  hipCircles: { fn: u => { const [x, z] = spin(u, 0.085); return { p: [x, 0.862, z + 0.01], pel: [-z * 130, x * 110, 0], sp: [z * 130, -x * 110, 0], f: [0.2, 0.02, 10], g: HIPS }; }, dur: 2.6 },
  deepSquat: { frames: [0, 1].map(i => ({ p: [i ? 0.045 : -0.045, 0.285, -0.17], pel: [20, 0, 0], sp: [12, 0, 0], nk: [-14, 0, 0], f: [0.23, 0.02, 32], kp: [0.75, 0.2, 1], g: { r: 'c', at: [0.016, -0.12, 0.27], h: [0, 0.95, -0.4], n: [-1, 0, 0], pole: [1, -0.75, 0.1] }, gr: 0, hold: 0.4 })), dur: 1.6 },
  lungeRotate: { frames: [{ ...lungeFloor, sp: [16, 0, 0], g: { r: 'w', at: [0.13, 0, 0.46], floor: 0, pole: [0.9, -0.3, -0.7] }, gL: { r: 'w', at: [0.13, 0, 0.46], floor: 0, pole: [0.9, -0.3, -0.7] }, gr: 0, hold: 0.3 },
    { ...lungeFloor, sp: [4, 0, 58], nk: [0, 0, 50], gL: { r: 'w', at: [0.13, 0, 0.46], floor: 0, pole: [0.9, -0.3, -0.7] }, aR: [30, 100, 4], gr: 0, hold: 0.9 }], dur: 1.4 },
  shoulderCircles: { fn: (u, n) => { const a = 2 * Math.PI * (n % 4 < 2 ? u : 1 - u); return { p: [0, 0.9, 0.01], a: [24 + 44 * Math.cos(a), 48 + 36 * Math.sin(a), 152, 6], gr: 0.5 }; }, dur: 2.4 },
  catCow: { frames: [{ ...quad, pel: [68, 0, 0], sp: [44, 0, 0], nk: [30, 0, 0], hold: 0.5 }, { ...quad, pel: [104, 0, 0], sp: [-34, 0, 0], nk: [-40, 0, 0], hold: 0.5 }], dur: 1.8 },
  neckCircles: { fn: (u, n) => { const a = Math.cos(2 * Math.PI * u); return { p: [0, 0.9, 0.01], nk: [34 - 26 * a * a, 34 * a, 24 * a] }; }, dur: 5 },
  legSwingFront: { frames: [{ ...onOne, pel: [8, 0, 0], sp: [2, 0, 0], lR: [-30, 2, 0, 12, 20], aR: [30, 20, 20], gL: holdChair }, { ...onOne, pel: [0, -5, 0], lR: [22, 4, 0, 58, -8], aR: [8, 22, 16], gL: holdChair, thru: 1 }, { ...onOne, pel: [-6, 0, 0], lR: [70, 2, 0, 6, 10], aR: [-14, 24, 14], gL: holdChair }], dur: 0.45, back: true, props: chairL },
  legSwingSide: { frames: [{ ...onOne, p: [-0.085, 0.9, 0.0], pel: [0, 4, 0], lR: [22, -24, 0, 14, 5], aR: [0, 24, 14], gL: holdChair }, { ...onOne, p: [-0.075, 0.9, 0.0], pel: [0, -10, 0], sp: [0, 4, 0], lR: [6, 46, 0, 4, 10], aR: [10, 34, 14], gL: holdChair }], dur: 0.75, props: chairL },
  legSwingBack: { frames: [{ ...onOne, lR: [40, 2, 0, 62, 5], aR: [10, 18, 20], gL: holdChair }, { ...onOne, p: [-0.075, 0.9, -0.01], pel: [12, -5, 0], lR: [14, 4, 0, 52, 0], aR: [22, 16, 16], gL: holdChair, thru: 1 }, { ...onOne, p: [-0.075, 0.895, -0.03], pel: [30, 0, 0], sp: [-8, 0, 0], nk: [-14, 0, 0], lR: [-26, 3, 0, 10, 30], aR: [34, 14, 14], gL: holdChair }], dur: 0.5, back: true, props: chairL },
  kneeRaise: { frames: eachSide([{ p: [0, 0.9, 0.01], fR: [0.1, 0.02, 6], fL: [0.1, 0.02, 6], aR: [-14, 9, 60], aL: [22, 9, 70] }, { p: [-0.065, 0.905, 0.01], fL: [0.09, 0.02, 6], lR: [104, 3, 0, 112, 10], aR: [-26, 9, 70], aL: [44, 6, 86], hold: 0.1 }]), dur: 0.55 },
  hipOpener: { frames: eachSide([{ p: [0, 0.9, 0.01], fR: [0.1, 0.02, 6], fL: [0.1, 0.02, 6], g: HIPS, d: 0.7 }, { ...onOne, lR: [92, 4, 0, 98, 10], g: HIPS, thru: 1, d: 0.9 }, { ...onOne, pel: [0, -6, 0], lR: [60, 66, 24, 98, 10], g: HIPS, hold: 0.15, d: 0.9 }]), dur: 0.8 },
  sideLunge: { frames: eachSide([{ p: [0, 0.79, 0.0], f: [0.48, 0.02, 10], a: [30, 6, 60], d: 1 }, { p: [0.27, 0.5, -0.17], pel: [34, 0, 0], sp: [2, 0, 0], nk: [-18, 0, 0], fR: [0.48, 0.02, 14], fL: [0.48, 0.02, 10], kpR: [0.3, 0.2, 1], a: [92, -2, 40], gr: 0.5, hold: 0.2 }]), dur: 1 },
  frontKick: { frames: [{ ...onOne, p: [-0.05, 0.895, 0.01], fR: [0.12, -0.2, 14, 14], ...guard, d: 0.8 }, { ...onOne, lR: [84, 2, 0, 110, 20], ...guard, d: 0.7 }, { ...onOne, pel: [-12, 0, 0], sp: [6, 0, 0], lR: [72, 2, 0, 8, 25], ...guard, hold: 0.25, d: 0.7 }], dur: 0.8, back: true },

  /* ---- taekwondo leg strength ---- */
  frontRaiseHold: { frames: [{ ...onOne, fR: [0.12, 0.02, 8], aR: [2, 9, 10], gL: holdChair, d: 1.2 }, { ...onOne, pel: [-5, 0, 0], sp: [3, 0, 0], lR: [84, 2, 0, 2, 5], aR: [16, 20, 20], gL: holdChair, hold: 3 }], dur: 1.4, props: chairL },
  sideKick: { frames: [{ ...onOne, fR: [0.12, 0.02, 8], aR: [10, 14, 90], gL: holdChair, d: 0.8 }, { ...onOne, ...sideOn, pel: [6, -16, -20], lR: [74, 30, -24, 122, 0], aR: [20, 14, 100], gL: holdChair, d: 0.6 },
    { ...onOne, ...sideOn, p: [-0.09, 0.895, 0], pel: [4, -34, -20], sp: [0, 10, 0], nk: [0, 8, 30], lR: [6, 52, -26, 3, -5], aR: [8, 24, 60], gL: holdChair, hold: 0.9, d: 0.6 }], dur: 0.8, back: true, props: chairL },
  roundChamber: { frames: [{ ...onOne, fR: [0.12, 0.02, 8], aR: [10, 14, 90], gL: holdChair, d: 1.1 }, { ...onOne, ...sideOn, p: [-0.09, 0.895, 0], pel: [4, -28, -20], sp: [0, 8, 0], nk: [0, 6, 24], lR: [18, 58, -8, 118, 45], aR: [10, 20, 90], gL: holdChair, hold: 3 }], dur: 1.3, props: chairL },
  balanceReach: { frames: [{ ...onOne, p: [-0.075, 0.87, 0], fR: { at: [0.08, 0.2, -0.02], f: [0, -0.25, 1] }, a: [14, 34, 14], d: 0.7 }, { ...onOne, p: [-0.075, 0.77, -0.09], pel: [22, 0, 0], sp: [2, 0, 0], nk: [-12, 0, 0], fR: { at: [0.06, 0.1, 0.5], f: [0, 0.05, 1] }, a: [48, 34, 10], hold: 0.2, d: 1.1 },
    { ...onOne, p: [-0.075, 0.87, 0], fR: { at: [0.08, 0.2, -0.02], f: [0, -0.25, 1] }, a: [14, 40, 14], d: 0.7 }, { ...onOne, p: [-0.1, 0.77, -0.08], pel: [24, -6, 0], nk: [-12, 0, 0], fR: { at: [0.58, 0.1, 0.02], f: [0.2, 0.02, 1] }, a: [44, 46, 10], hold: 0.2, d: 1.1 },
    { ...onOne, p: [-0.075, 0.87, 0], fR: { at: [0.08, 0.2, -0.02], f: [0, -0.25, 1] }, a: [14, 34, 14], d: 0.7 }, { ...onOne, p: [-0.075, 0.76, 0.02], pel: [44, 0, 0], sp: [-2, 0, 0], nk: [-24, 0, 0], fR: { at: [0.09, 0.12, -0.62], f: [0, -0.35, 1] }, a: [70, 30, 10], hold: 0.2, d: 0.9 }], dur: 0.8 },

  /* ---- deeper stretches ---- */
  figureFour: { frames: [{ ...supine, lL: [62, 2, 0, 92, 0], fR: figureFoot, kpR: [1, 0.55, 0.3], g: { r: 'w', at: [0.3, 0, -0.1], floor: 0, pole: [1, 0.4, 0] }, gr: 0.05 },
    { ...supine, pel: [-86, 0, 0], sp: [6, 0, 0], nk: [6, 0, 0], lL: [96, 2, 0, 92, 0], fR: figureFoot, kpR: [1, 0.55, 0.3], g: { r: 'knL', at: [0, 0, 0], pole: [1, -0.4, 0] }, gR: { r: 'knL', at: [0.07, -0.14, 0.1], pole: [1, -0.5, 0] }, gL: { r: 'knL', at: [0.1, -0.14, 0.1], pole: [1, -0.5, 0] }, gr: 0.7, hold: 2.4 }], dur: 1.8 },
};
MOTIONS.stretch = MOTIONS.standFold;
MOTIONS.sideKickHold = { ...MOTIONS.sideKick, frames: MOTIONS.sideKick.frames.map((f, i) => i === 2 ? { ...f, hold: 4 } : f) };

/* which motion, muscles and coaching cues go with an exercise name */
const MOVES = [
  /* mobility before class. These come first so their names win over the general ones below */
  { re: /hip circle/i, m: 'hipCircles', pri: ['glutes', 'core'], sec: ['back'],
    cues: ['Feet a little wider than your hips, hands on your waist, knees soft.', 'Draw a big slow circle with your hips while your head and feet stay put.', 'Change direction halfway.'],
    avoid: 'Rushing it or arching hard into the lower back.' },
  { re: /deep squat hold/i, m: 'deepSquat', pri: ['glutes', 'quads'], sec: ['calves', 'back'],
    cues: ['Feet wide, toes turned out, and sink into the bottom of a squat with your heels down.', 'Palms together, elbows gently pressing the knees open.', 'Keep the chest up and rock slowly from side to side.'],
    avoid: 'Heels coming up. Put a rolled towel under them if they do.' },
  { re: /lunge and rotate/i, m: 'lungeRotate', pri: ['glutes', 'back'], sec: ['quads', 'shoulders'],
    cues: ['Step into a long lunge, back leg straight, both hands on the floor inside the front foot.', 'Turn your chest open towards the front knee and reach that arm to the ceiling, eyes on the hand.', 'Bring the hand back down slowly. Switch sides at the beep.'],
    avoid: 'Swinging the arm up. If the shoulder complains, stop with the hand at chest height.' },
  { re: /shoulder circle/i, m: 'shoulderCircles', pri: ['shoulders'], sec: ['back'],
    cues: ['Bend your arms and bring your fingertips close to your shoulders.', 'Draw slow circles with your elbows: forward, up, back and down.', 'Do a few one way, then a few the other way. Only as big as feels smooth.'],
    avoid: 'Shrugging, or pushing through a pinch at the top of the circle.' },
  { re: /cat.?cow/i, m: 'catCow', pri: ['back', 'core'], sec: ['shoulders'],
    cues: ['Hands under your shoulders, knees under your hips.', 'Breathe out and round your whole back up, chin towards your chest.', 'Breathe in, let the belly sink and look slightly up. Move with your breath.'],
    avoid: 'Bending only at the neck. Move one part of the spine at a time.' },
  { re: /neck/i, m: 'neckCircles', pri: ['back'], sec: ['shoulders'],
    cues: ['Stand or sit tall, shoulders relaxed.', 'Drop one ear towards the shoulder, roll the chin across your chest to the other side, then come back.', 'Go slowly, about 5 seconds each way.'],
    avoid: 'Rolling the head backwards or forcing the range.' },
  { re: /front leg swing/i, m: 'legSwingFront', pri: ['hams', 'glutes'], sec: ['core'],
    cues: ['Hold a chair or wall and stand tall on one leg.', 'Swing the other leg forward and back like a pendulum, a little higher each time.', 'Keep your upper body still. Switch legs at the beep.'],
    avoid: 'Throwing the leg as high as it goes from the first rep.' },
  { re: /side leg swing/i, m: 'legSwingSide', pri: ['glutes'], sec: ['core', 'hams'],
    cues: ['Hold a chair or wall, weight on one leg.', 'Swing the other leg across in front of you, then out to the side.', 'Toes keep pointing forward, hips stay level. Switch legs at the beep.'],
    avoid: 'Leaning the whole body to get the leg higher.' },
  { re: /back leg swing/i, m: 'legSwingBack', pri: ['glutes', 'hams'], sec: ['back', 'core'],
    cues: ['Hold a chair or wall and lift one knee in front of you.', 'Sweep the leg straight back and squeeze the glute, chest tipping slightly forward.', 'Smooth swings, no jerk. Switch legs at the beep.'],
    avoid: 'Arching the lower back to get height.' },
  { re: /knee raise/i, m: 'kneeRaise', pri: ['core', 'quads'], sec: ['glutes'],
    cues: ['March on the spot, driving one knee up to hip height.', 'Opposite arm comes forward, standing leg stays tall.', 'Start slow, then pick up the pace.'],
    avoid: 'Leaning back as the knee comes up.' },
  { re: /hip opener/i, m: 'hipOpener', pri: ['glutes'], sec: ['core', 'quads'],
    cues: ['Lift one knee to hip height in front of you.', 'Keep it up and open it out to the side, like stepping over a fence.', 'Lower it under control and alternate legs.'],
    avoid: 'Twisting the hips to follow the knee. Your belt knot stays facing forward.' },
  { re: /side lunge/i, m: 'sideLunge', pri: ['glutes', 'quads'], sec: ['hams'],
    cues: ['Stand with your feet very wide.', 'Sit back over one leg while the other stays straight, both feet flat.', 'Glide across to the other side and keep moving.'],
    avoid: 'The bent knee falling inward. Point it where the toes point.' },
  { re: /slow front kick/i, m: 'frontKick', pri: ['quads', 'core'], sec: ['glutes', 'hams'],
    cues: ['Guard up. Lift the knee first.', 'Extend the kick slowly to about waist height, pause, fold it back, then step down.', 'The slower you go, the better it warms you up. Switch legs at the beep.'],
    avoid: 'Snapping it at full speed. This is a warm-up, save the power for class.' },
  /* taekwondo leg strength */
  { re: /front leg raise hold/i, m: 'frontRaiseHold', pri: ['quads', 'core'], sec: ['glutes'],
    cues: ['Hold a chair or wall and stand tall.', 'Raise one straight leg in front of you as high as you can keep it still.', 'Breathe and hold. Switch legs at the beep.'],
    avoid: 'Leaning back or bending the knee to gain height. A lower, straight leg works better.' },
  { re: /side kick hold/i, m: 'sideKickHold', pri: ['glutes', 'quads'], sec: ['core'],
    cues: ['Chamber, then push the side kick out and leave it there.', 'Heel leads, toes slightly down, and the standing foot points away from the kick.', 'Keep the hip stacked and hold. Switch legs at the beep.'],
    avoid: 'Letting the hip roll back so it turns into a front kick.' },
  { re: /side kick/i, m: 'sideKick', pri: ['glutes', 'quads'], sec: ['core', 'hams'],
    cues: ['Hold a chair. Turn the standing foot away from the target and pull the knee up across your body.', 'Drive the heel out in a straight line, hips turning over.', 'Fold back to the chamber before the foot comes down. Slow and clean.'],
    avoid: 'Swinging the leg up straight. Every kick goes through the chamber.' },
  { re: /roundhouse chamber/i, m: 'roundChamber', pri: ['glutes', 'core'], sec: ['quads', 'hams'],
    cues: ['Hold a chair, standing foot turned out.', 'Lift the leg to the side with the knee bent, so knee and foot are at the same height.', 'Heel close to your glute, and hold it there. Switch legs at the beep.'],
    avoid: 'The foot hanging lower than the knee.' },
  { re: /balance reach/i, m: 'balanceReach', pri: ['glutes', 'quads'], sec: ['core', 'calves'],
    cues: ['Stand on one leg with a soft knee.', 'Reach the other foot in front, out to the side, then behind you, just above the floor.', 'Come back to the middle each time without touching down.'],
    avoid: 'The standing knee falling inward or the heel lifting.' },
  { re: /figure four/i, m: 'figureFour', pri: ['glutes'], sec: ['back'],
    cues: ['Lie on your back and rest one ankle on the opposite knee.', 'Hold behind the lower thigh and pull it gently towards your chest.', 'Keep the tailbone down and the top foot flexed. Switch legs at the beep.'],
    avoid: 'Any pinch or pull in the knee. Ease off until you only feel the glute.' },
  { re: /^swings$|two-hand swing/i, m: 'swing2', pri: ['glutes', 'hams'], sec: ['back', 'core', 'shoulders'],
    cues: ['Both hands on the handle. Push your hips back, shins nearly vertical, flat back.', 'Hike the bell back between your legs, then snap your hips forward to float it to chest height.', 'Arms are just ropes. The power comes from the hips, not the shoulders.'],
    avoid: 'Squatting the swing or lifting with the arms. Keep the neck neutral.' },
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
    cues: ['Athletic stance, knees soft, bell held in both hands (or no bell).', 'Load down towards one hip, then drive up and across with a turn of the hips and the back heel lifting.', 'Lower it to the other hip and alternate sides.'],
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
const SIDE = new Set(['pushup', 'inclinePush', 'tableRow', 'pullover', 'deadBug', 'legRaise', 'hollow', 'tuckHollow', 'dip', 'splitSquat', 'seatedFold', 'childPose', 'lowLunge', 'standFold', 'stretch', 'diamondPush', 'tableRowBent', 'oneLegHollow', 'dipStraight', 'catCow', 'figureFour', 'lyingTricep', 'lunge'].map(k => MOTIONS[k]));
for (const k of ['legSwingFront', 'legSwingBack', 'frontRaiseHold', 'frontKick', 'quadStretch', 'kneeRaise', 'lungeRotate']) MOTIONS[k].yaw = 118; // seen more from the side, with the chair behind
/* harder or easier versions that look different */
const VERSIONS = [[/table row.*bent/i, 'tableRowBent'], [/diamond/i, 'diamondPush'], [/dip.*straight/i, 'dipStraight'], [/single-leg hollow/i, 'oneLegHollow']];
function moveFor(name) {
  const mv = MOVES.find(m => m.re.test(name)); if (!mv) return null;
  const v = VERSIONS.find(([re]) => re.test(name)); return v ? { ...mv, m: v[1] } : mv;
}
function hotGroups(mv) {
  const g = new Set();
  for (const m of mv.pri) { if (/quads|glutes|hams|calves/.test(m)) g.add('legs'); if (/arms|chest|shoulders/.test(m)) g.add('arms'); if (/core|back/.test(m)) g.add('torso'); }
  return [...g];
}

/* ---- renderer ---- */
/* the timeline: every frame lasts d (or the move's dur) on the way to the next one, plus its own hold */
function timeline(motion) {
  if (motion.tl) return motion.tl;
  const f = motion.frames, n = f.length, seq = n === 1 ? [0] : n === 2 || motion.back ? [...f.keys(), ...[...f.keys()].slice(1, -1).reverse()] : [...f.keys()];
  const tl = []; let t = 0;
  seq.forEach((i, j) => { const nx = seq[(j + 1) % seq.length], back = nx < i && (n === 2 || motion.back), d = back ? f[nx].d ?? motion.dur : f[i].d ?? motion.dur, h = f[i].hold || 0; tl.push({ a: f[i], b: f[nx], t, h, d, t0: f[i].thru, t1: f[nx].thru }); t += h + d; });
  tl.total = t; return motion.tl = tl;
}
const cycleOf = motion => motion.fn ? motion.dur : timeline(motion).total;
function poseAt(motion, time) {
  if (motion.fn) { const u = time / motion.dur; return full(motion.fn(u - Math.floor(u), Math.floor(u))); }
  const tl = timeline(motion), tt = ((time % tl.total) + tl.total) % tl.total;
  let s = tl[0]; for (const x of tl) if (tt >= x.t) s = x;
  const u = Math.max(0, Math.min(1, (tt - s.t - s.h) / s.d));
  // slow in and out of a frame, except the ones a move flows through (thru)
  let e = s.t0 && s.t1 ? u : s.t1 ? 1 - Math.cos(Math.PI / 2 * u) : s.t0 ? Math.sin(Math.PI / 2 * u) : 0.5 - 0.5 * Math.cos(Math.PI * u);
  if (motion.ease === 'swing' && !s.t0 && !s.t1) e = u < 0.5 ? 2 * u * u : 1 - 2 * (1 - u) * (1 - u);
  return lerpPose(s.a, s.b, e);
}
/* the solved figure at a time; other = shown for the other side of the body */
function figureAt(motion, time, other) { const P = skeleton(poseAt(motion, time)); return other ? mirrored(P) : P; }
const propsOf = (motion, other) => !motion.props ? NONE : !other ? motion.props : motion._props2 ||= motion.props.map(({ a, b }) => ({ a: [-b[0], a[1], a[2]], b: [-a[0], b[1], b[2]] })), NONE = [];
const homeYaw = motion => motion.yaw ?? (SIDE.has(motion) ? -78 : 145);

function drawFigure(ctx, W, H, motion, time, opts = {}) {
  const other = !!(opts.other && opts.other()), P = figureAt(motion, time, other), bell = P.bell, props = propsOf(motion, other);
  const side = SIDE.has(motion), base = homeYaw(motion), amp = side ? 14 : 25;
  const v = opts.view && opts.view.user ? opts.view : null;
  const yaw = rad(v ? v.yaw : (opts.yaw ?? (base + amp * Math.sin(time * 0.35)))), pitch = rad(v ? v.pitch : 14), camD = 4.2;
  if (!motion._mid || motion._side !== other) {                              // the middle of the move on the floor, so the camera turns around it
    let x0 = 9, x1 = -9, z0 = 9, z1 = -9;
    for (let i = 0; i < 12; i++) { const Q = figureAt(motion, i / 12 * cycleOf(motion) * (motion.fn ? 2 : 1), other); for (const k in Q) { x0 = Math.min(x0, Q[k][0]); x1 = Math.max(x1, Q[k][0]); z0 = Math.min(z0, Q[k][2]); z1 = Math.max(z1, Q[k][2]); } }
    motion._mid = [(x0 + x1) / 2, (z0 + z1) / 2]; motion._side = other; motion._fitKey = null;
  }
  const [mx, mz] = motion._mid;
  const raw = q => {
    let [x, y, z] = q; x -= mx; z -= mz;
    [x, , z] = rotY([x, 0, z], yaw);
    const y2 = y * Math.cos(pitch) + z * Math.sin(pitch), z2 = z * Math.cos(pitch) - y * Math.sin(pitch);   // the camera looks down from above
    const s = camD / (camD + z2);
    return { x: x * s, y: -y2 * s, z: z2, s };
  };
  const key = W + 'x' + H;
  if (motion._fitKey !== key) {
    // fit every frame of the move into the canvas, so lying and standing moves both fill it
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (let i = 0; i < 24; i++) {
      const fp = figureAt(motion, i / 24 * cycleOf(motion) * (motion.fn ? 2 : 1), other), pts = Object.values(fp); if (fp.bell) pts.push(fp.bell.C);
      for (const q of pts) for (const yw of [0, 45, 90, 135, 180, 225, 270, 315, base]) for (const pt of [rad(0), rad(14), rad(32)]) {
        let [x, y, z] = [q[0] - mx, q[1], q[2] - mz];
        [x, , z] = rotY([x, 0, z], rad(yw));
        const y2 = y * Math.cos(pt) + z * Math.sin(pt), z2 = z * Math.cos(pt) - y * Math.sin(pt), sc = camD / (camD + z2);
        x0 = Math.min(x0, x * sc); x1 = Math.max(x1, x * sc); y0 = Math.min(y0, -y2 * sc); y1 = Math.max(y1, -y2 * sc);
      }
    }
    const S = Math.min(W * 0.9 / (x1 - x0), H * 0.86 / (y1 - y0), Math.min(W, H) * 0.66);
    motion._fit = { S, cx: (x0 + x1) / 2, cy: (y0 + y1) / 2 }; motion._fitKey = key;
  }
  const F = motion._fit, scale = F.S;
  const proj = q => { const r = raw(q); return { x: W / 2 + (r.x - F.cx) * scale, y: H / 2 + (r.y - F.cy) * scale, z: r.z, s: r.s }; };
  ctx.clearRect(0, 0, W, H);
  // floor grid
  ctx.save();
  ctx.lineWidth = 1;
  for (let i = -4; i <= 4; i++) {
    const g = (x, z) => proj([x + mx, 0, z + mz]), a = g(i * 0.3, -1.2), b = g(i * 0.3, 1.2), c = g(-1.2, i * 0.3), d = g(1.2, i * 0.3);
    ctx.strokeStyle = `rgba(56,217,245,${0.10 - Math.abs(i) * 0.018})`;
    ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.moveTo(c.x, c.y); ctx.lineTo(d.x, d.y); ctx.stroke();
  }
  ctx.restore();
  if (pilotReady(opts.skin || skin)) {            // a 3D pilot: three.js draws it (and the furniture) with the same camera, and we paste the picture in
    const pic = FIG3D.render(opts.skin || skin, W, H, { frames: boneFrames(P), grip: { R: P.bell && P.bell.grips.R ? 1 : poseAt(motion, time).gr, L: P.bell && P.bell.grips.L ? 1 : poseAt(motion, time).gr }, bell, props }, { yaw, pitch, dist: camD, scale, cx: F.cx, cy: F.cy, mx, mz });
    if (pic) { ctx.drawImage(pic, 0, 0, W, H); return; }
  }
  const items = [];
  for (const b of props) box(items, proj, b.a, b.b, '#3a4150');
  // shadow
  const sc = proj([avg(Object.values(P).map(p => p[0])), 0, avg(Object.values(P).map(p => p[2]))]);
  ctx.fillStyle = 'rgba(0,0,0,.45)'; ctx.beginPath(); ctx.ellipse(sc.x, sc.y, scale * 0.28 * sc.s, scale * 0.07 * sc.s, 0, 0, Math.PI * 2); ctx.fill();
  const dir = q => { const [x, , z] = rotY([q[0], 0, q[2]], yaw); return { x, z: z * Math.cos(pitch) - q[1] * Math.sin(pitch) }; };
  const G = { ctx, items, P, proj, dir, scale, bell, hot: new Set(opts.hot || []) };
  (SKINS[opts.skin || skin] || SKINS.dummy)(G);
  if (bell) drawBell(G, bell);
  items.sort((a, b) => b.z - a.z).forEach(i => i.draw());
}
/* ---------- the kettlebell ----------
   A bell in one hand hangs by its handle and swings in line with the arm (fw); when it would end up inside the
   forearm (rack, overhead) it rests on the back of the forearm instead. Two-hand bells are placed in skeleton(). */
const BELL = { r: 0.1, L: 0.178, half: 0.08 };
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const mul = (v, k) => [v[0] * k, v[1] * k, v[2] * k];
const perpTo = (v, n) => add(v, n, -dot(v, n));
function hangBell(P, Q, q) {
  const k = q.kb, H = P['g' + k], e = norm(sub(P['el' + k], P['wr' + k])), h = norm(sub(Q['hh' + k], P['wr' + k])), t = norm(sub(Q['ht' + k], P['wr' + k]));
  let d = norm(add(mul([0, -1, 0], 1 - q.fw), e, -q.fw - 0.15));
  const A = rad(48), outer = A + rad(25), ang = Math.acos(Math.max(-1, Math.min(1, dot(d, e))));
  if (ang < outer || q.rk) {
    const side = perpTo(mul(palmOf(k, h, t), -1), e), w0 = Math.max(0, Math.min(1, (outer - ang) / (outer - A))), w = Math.max(q.rk, w0 * w0 * (3 - 2 * w0));
    d = norm(add(mul(d, 1 - w), add(mul(e, Math.cos(A)), norm(side), Math.sin(A)), w));
  }
  const a = mul(d, -1); let s = perpTo(t, a); if (Math.hypot(...s) < 0.05) s = perpTo(h, a);
  return { C: add(H, d, BELL.L), a, s: norm(s), H, grips: { [k]: H } };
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
/* ---------- 3D characters ----------
   The guy (pilot_b) and the girl (pilot_a) are real 3D models (models/*.glb) drawn by fig3d.js (three.js). Both load only when first needed.
   Until they are ready, or if the phone cannot do WebGL, the dummy below is drawn instead. */
const PILOTS = { pilot_b: 'models/pilot_b.glb', pilot_a: 'models/pilot_a.glb' };
const pilot = { script: null, failed: {}, base: new URL('.', (document.currentScript && document.currentScript.src) || location.href).href };
function loadPilot(name) {
  if (!PILOTS[name] || pilot.failed[name]) return Promise.resolve(false);
  if (!pilot.script) pilot.script = new Promise((ok, no) => {
    const el = document.createElement('script'); el.src = pilot.base + 'fig3d.js'; el.onload = ok; el.onerror = no; document.head.appendChild(el);
  });
  return pilot.script.then(() => { if (!FIG3D.supported()) throw new Error('no WebGL'); return FIG3D.load(name, pilot.base + PILOTS[name], window.PILOT_DATA && PILOT_DATA[name]); })
    .then(() => true).catch(e => { pilot.failed[name] = true; console.warn('3D figure not available, using the dummy:', e); return false; });
}
function pilotReady(name) {
  if (!PILOTS[name] || pilot.failed[name]) return false;
  if (window.FIG3D && FIG3D.ready(name)) return true;
  loadPilot(name); return false;
}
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
  const view = opts.view = views[motionKey] ? { ...views[motionKey], user: true } : { user: false, yaw: homeYaw(motion), pitch: 14 };
  // drag to rotate
  canvas.style.touchAction = 'none';
  let drag = null, lastTap = 0;
  canvas.addEventListener('pointerdown', e => {
    drag = { x: e.clientX, y: e.clientY, yaw: view.yaw, pitch: view.pitch, moved: false };
    canvas.setPointerCapture(e.pointerId);
    const now = Date.now();
    if (now - lastTap < 300) { view.user = false; view.yaw = homeYaw(motion); view.pitch = 14; delete views[motionKey]; saveViews(views); drag = null; }
    lastTap = now;
  });
  canvas.addEventListener('pointermove', e => {
    if (!drag) return;
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
    if (!drag.moved && Math.hypot(dx, dy) < 4) return;
    if (!drag.moved && !view.user) { const sideBase = homeYaw(motion), amp = SIDE.has(motion) ? 14 : 25; drag.yaw = sideBase + amp * Math.sin((performance.now() - t0) / 1000 * 0.35); }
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

Object.assign(window, { MOTIONS, MOVES, moveFor, hotGroups, muscleMap, animateFigure, drawFigure, motionBox: box, motionDebug: { skeleton, poseAt, figureAt, cycleOf, propsOf, boneFrames, timeline, home: homeYaw }, setFigureSkin: n => { if (SKINS[n] || PILOTS[n]) { skin = n; loadPilot(n); } }, loadPilot });
})();
