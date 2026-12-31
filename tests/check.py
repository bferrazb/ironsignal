"""IronSignal checks. Run from the repo folder:

    python3 -m http.server 8790 &
    python3 tests/check.py http://127.0.0.1:8790/

Needs Playwright (pip install playwright; playwright install chromium).
Uses 127.0.0.1 so the service worker stays off and every run loads fresh files.
Prints one line per check and exits non-zero if any check fails.
"""
import asyncio
import json
import os
import sys
from playwright.async_api import async_playwright

ARGS = [a for a in sys.argv[1:] if not a.startswith('--')]
BASE = ARGS[0] if ARGS else 'http://127.0.0.1:8790/'
CHROME = '/usr/bin/google-chrome' if os.path.exists('/usr/bin/google-chrome') else None
results = []


def check(name, ok, detail=''):
    results.append(ok)
    print(('PASS ' if ok else 'FAIL ') + name + (f'  [{detail}]' if detail else ''))


# A test person a few days in. Built with the app's own functions, so it works on any version.
SEED = """(cfg) => {
  const s = blank();
  s.profile = {name:'Test',sex:'m',birthYear:1995,units:'metric',heightCm:175,goalKg:77.5,activity:1.55,rateKg:cfg.rate ?? 0.6,startKg:90,startDate:addDays(todayStr(),-40)};
  if (typeof defaultTemplates === 'function' && 'templates' in s) s.templates = defaultTemplates();
  s.plan = examplePlan(); s.supplements = exampleSupplements(); s.targets = {kcal: 2050, protein: 155};
  s.meta = Object.assign(s.meta, {kbx:true,creatine:true,sundayRest:true,kbxRest:true,kbx2h:true,stretch2:true,kbNames:true});
  let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5;
  let kg = 90;
  for (let i = 35; i >= 1; i--) {
    const d = addDays(todayStr(), -i);
    kg -= ((cfg.trueTdee ?? 2850) - (cfg.eat ?? 2200)) / 7700;
    if (cfg.weighNoise !== null) s.weights.push({date: d, kg: +(kg + rnd() * (cfg.weighNoise ?? 1.2)).toFixed(1)});
    if (cfg.logged !== 0) s.food[d] = [{id:'x'+i, name:'day', grams:0, kcal: cfg.logged ?? 2200, p: 150, c: 200, f: 60, src:'quick'}];
  }
  localStorage.setItem('ironsignal.v1', JSON.stringify(s));
}"""

MATH = """() => {
  const ad = adaptiveTdee(), a = analysis();
  return { formula: Math.round(formulaTdee()), floor: calFloor(), target: targetFrom(ad?.tdee ?? formulaTdee()),
    adaptive: ad ? Math.round(ad.tdee) : null, rate: weeklyRate() == null ? null : +weeklyRate().toFixed(2), suggested: a.suggested };
}"""


async def fresh(browser):
    ctx = await browser.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=1, is_mobile=True,
                                    has_touch=True, service_workers='block')
    page = await ctx.new_page()
    page.errs = []
    page.on('pageerror', lambda e: page.errs.append(str(e)))
    await page.route('**/fonts.googleapis.com/**', lambda r: r.abort())
    await page.route('**/fonts.gstatic.com/**', lambda r: r.abort())
    await page.goto(BASE + 'index.html')
    return ctx, page


async def seeded(browser, cfg=None):
    ctx, page = await fresh(browser)
    await page.evaluate(SEED, cfg or {})
    await page.reload()
    await page.wait_for_timeout(200)
    return ctx, page


async def maths(browser):
    cases = {
        'perfect logging finds the real burn (2850)': ({}, lambda m: abs(m['adaptive'] - 2850) < 150 and abs(m['rate'] - 0.59) < 0.15),
        'under-logging 500/day: target sits at the floor': ({'logged': 1700}, lambda m: m['target'] == m['floor']),
        'no food logged: formula only': ({'logged': 0}, lambda m: m['adaptive'] is None),
        'no weigh-ins: formula only': ({'weighNoise': None}, lambda m: m['adaptive'] is None and m['rate'] is None),
        'asking 2 kg/week is capped near 1% (target 1950)': ({'rate': 2.0}, lambda m: m['target'] == 1950),
    }
    for name, (cfg, ok) in cases.items():
        ctx, page = await seeded(browser, cfg)
        m = await page.evaluate(MATH)
        check('maths: ' + name, ok(m), json.dumps(m))
        await ctx.close()
    ctx, page = await seeded(browser)
    trend = await page.evaluate("() => { state.weights = Array.from({length: 20}, (_, i) => ({date: addDays(todayStr(), -i), kg: 85})); return trendSeries().at(-1).trend; }")
    check('maths: trend of a flat 85 kg is 85', abs(trend - 85) < 1e-9, str(trend))
    mk = await page.evaluate("(() => { const m = macroTargets(); return m.protein*4 + m.carbs*4 + m.fat*9 - m.kcal; })()")
    check('maths: macro targets add up to the calorie target (within 10)', abs(mk) <= 10, str(mk))
    await ctx.close()


async def done_rule(browser):
    """Kettlebell slot: doing either kettlebell workout counts. Every place must agree."""
    ctx, page = await seeded(browser)
    r = await page.evaluate("""() => {
      const d = todayStr(), dow = parseD(d).getDay();
      state.plan[dow] = {am: [{tpl:'warmup'}, {tpl:'kb', rounds: 1}, {tpl:'stretch'}], pm: 'BJJ'};
      state.sessions = [{id:'w',ts:1,date:d,tpl:'warmup',name:'Warm-up',kind:'warmup',full:true},
                        {id:'k',ts:2,date:d,tpl:'kbx',name:'Kettlebell circuit',kind:'kb',rounds:5,full:true}];
      save(); render();
      const items = planItems(d);
      const strip = document.createElement('div'); strip.innerHTML = weekStrip();
      const today = [...strip.querySelectorAll('.d')].find(x => x.classList.contains('today')).querySelector('.m').textContent;
      return { next: items.find(x => !x.done)?.name, kbDone: items.find(x => x.kind === 'kb').done, warmDone: items.find(x => x.kind === 'warmup').done, strip: today };
    }""")
    check('done: circuit fills the kettlebell slot', r['kbDone'], json.dumps(r))
    check('done: warm-up ticked on Today', r['warmDone'])
    check('done: next up moves to the stretch', r['next'] == 'Deep stretch', r['next'])
    check('done: week strip agrees (1 of 2 counted: kettlebell done, BJJ not yet)', r['strip'] == '1/2', r['strip'])
    await page.click('[data-act=tab][data-tab=train]')
    txt = await page.inner_text('#view')
    check('done: Train list marks warm-up and circuit done today', txt.count('done today') == 2, str(txt.count('done today')))
    check('done: no page errors', not page.errs, '; '.join(page.errs))
    await ctx.close()


SCREENS = """async () => {
  const out = [];
  const go = async (label, fn) => { try { await fn(); await new Promise(r => setTimeout(r, 30)); out.push([label, !!document.querySelector(ui.sheet ? '#panel' : '#view')?.innerText.trim()]); } catch (e) { out.push([label, false, String(e)]); } };
  for (const t of ['today', 'food', 'train', 'progress', 'me']) await go('tab ' + t, () => { ui.tab = t; render(); });
  const sheets = {
    'food search': () => sheetFood('search'), 'food quick add': () => sheetFood('quick'),
    'recap': () => sheetRecap(), 'energy': () => sheetEnergy(), 'plan editor': () => sheetPlan(),
    'workouts editor': () => sheetTemplates(), 'supplements': () => sheetSupps(), 'profile': () => sheetProfile(),
    'targets': () => sheetTargets(), 'keys': () => sheetKeys(), 'class log': () => sheetSport('BJJ'),
    'coach notes': () => sheetCoach(), 'supplements today': () => sheetSuppsToday(), 'plan today': () => sheetTrainToday(),
  };
  for (const [k, f] of Object.entries(sheets)) { await go('sheet ' + k, f); closeSheet(); }
  for (const id of ['warmup', 'kb', 'kbx', 'cal', 'tkd-legs', 'mob-bjj', 'mob-tkd', 'stretch']) { await go('workout ' + id, () => sheetSession(id, tplById(id).rounds)); closeSheet(); }
  return out;
}"""


async def screens(browser):
    ctx, page = await seeded(browser)
    out = await page.evaluate(SCREENS)
    bad = [o[0] for o in out if not o[1]]
    check(f'screens: {len(out)} screens and popups open with content', not bad, ', '.join(bad))
    check('screens: no page errors', not page.errs, '; '.join(page.errs[:3]))
    await ctx.close()


async def food_flow(browser):
    ctx, page = await seeded(browser)
    r = await page.evaluate("""() => {
      const per100 = {kcal: 74, p: 9.7, c: 3.9, f: 2, nx: {sodium: 34, fiber: 0}};
      addFood(todayStr(), 'Yogurt', 175, per100, 'off', {ingredients: 'milk', allergens: ['milk']});
      addFood(addDays(todayStr(), -1), 'Old yogurt', 175, per100, 'off', {ingredients: 'milk'});
      save(); const t = dayTotals(todayStr());
      return { kcal: Math.round(t.kcal), p: +t.p.toFixed(1) };
    }""")
    check('food: 175 g of a 74 kcal/100 g food adds 130 kcal, 17 g protein', r == {'kcal': 130, 'p': 17.0}, json.dumps(r))
    await page.reload()
    await page.wait_for_timeout(150)
    k = await page.evaluate("""() => ({ today: !!(state.food[todayStr()].find(e => e.name === 'Yogurt').nx),
      past: !!(state.food[addDays(todayStr(), -1)].find(e => e.name === 'Old yogurt').nx) })""")
    check("food: full label kept today, cleared for past days", k == {'today': True, 'past': False}, json.dumps(k))
    await ctx.close()


PHONE = os.path.join(os.path.dirname(__file__), 'phone_v049.json')


async def keeps_old_save(browser):
    """A save from v0.4.9 (same shape as the phone's) must come through with every entry intact."""
    if not os.path.exists(PHONE):
        return check('upgrade: v0.4.9 save file present', False, PHONE)
    old = json.load(open(PHONE))
    ctx, page = await fresh(browser)
    await page.clock.set_fixed_time(max(old['food']) + 'T12:00:00')   # the save's own "today", so this check works on any date
    await page.evaluate("raw => localStorage.setItem('ironsignal.v1', raw)", json.dumps(old))
    await page.reload()
    await page.wait_for_timeout(200)
    new = await page.evaluate("JSON.parse(localStorage.getItem('ironsignal.v1'))")
    for k in ['profile', 'targets', 'weights', 'sessions', 'supplements', 'suppLog', 'water', 'meals', 'levels', 'bells', 'keys', 'recent']:
        check(f'upgrade: {k} unchanged', new.get(k) == old.get(k))
    today_old = {d: [{k: v for k, v in e.items()} for e in L] for d, L in old['food'].items()}
    check('upgrade: food log unchanged', new['food'] == today_old)
    check('upgrade: workouts now come from the app, not the save', 'templates' not in new and new.get('edits') == {})
    backup = await page.evaluate("localStorage.getItem('ironsignal.v1.before-0.5')")
    check('upgrade: untouched copy of the old save kept', backup is not None and json.loads(backup) == old)
    plan = {d: [x['tpl'] for x in new['plan'][d]['am']] for d in new['plan']}
    check('upgrade: BJJ days get leg strength and the BJJ stretch', all(plan[d][-2:] == ['tkd-legs', 'mob-bjj'] for d in '135'), json.dumps(plan))
    check('upgrade: Taekwondo day gets the moving stretch and no leg strength', 'mob-tkd' in plan['4'] and 'tkd-legs' not in plan['4'])
    check('upgrade: off days get leg strength and the deep stretch', all(plan[d][-2:] == ['tkd-legs', 'stretch'] for d in '26') and plan['0'] == ['stretch'])
    r = await page.evaluate("""() => { const it = planItems(todayStr()); return { done: it.filter(x => x.done).map(x => x.name), next: it.find(x => !x.done)?.name }; }""")
    check("upgrade: today's warm-up and Strength still show as done", 'Warm-up' in r['done'] and 'Kettlebell strength' in r['done'], json.dumps(r))
    await page.reload()
    again = await page.evaluate("JSON.parse(localStorage.getItem('ironsignal.v1'))")
    check('upgrade: loading twice changes nothing', again == new)
    check('upgrade: no page errors', not page.errs, '; '.join(page.errs[:3]))
    await ctx.close()


async def editor(browser):
    ctx, page = await seeded(browser)
    r = await page.evaluate("""() => {
      const i = workouts().findIndex(t => t.id === 'kbx');
      editable(i).rounds = 3; editable(i).exercises[0].reps = 8; save();
      const mine = tplById('kbx'), built = WORKOUTS.find(t => t.id === 'kbx');
      const out = { mine: [mine.rounds, mine.exercises[0].reps], built: [built.rounds, built.exercises[0].reps] };
      state.edits = {}; out.reset = tplById('kbx').rounds; return out;
    }""")
    check('editor: your edit applies, the built-in stays as shipped, reset undoes it',
          r == {'mine': [3, 8], 'built': [5, 5], 'reset': 5}, json.dumps(r))
    await ctx.close()


async def today_layout(browser):
    ctx, page = await seeded(browser)
    n = await page.evaluate("document.querySelectorAll('#view > .card:not(.coach):not(.recap)').length")
    h = await page.evaluate("document.getElementById('scroll').scrollHeight")
    check('today: 4 cards on a normal weekday (coach and Sunday recap only when they have something)', n == 4, str(n))
    check('today: about one phone screen plus a short scroll (under 1100 px, the painted cards are taller)', h < 1100, f'{h}px')
    await ctx.close()


async def scrolling(browser):
    """Only the content area scrolls. The page never does, so the tab bar can't drift (iOS 26 bug)."""
    ctx, page = await seeded(browser)
    await page.click('[data-act=tab][data-tab=train]')
    r = await page.evaluate("""async () => {
      const sc = document.getElementById('scroll'), tabs = document.getElementById('tabs');
      const before = tabs.getBoundingClientRect().bottom;
      const max = sc.scrollHeight - sc.clientHeight; sc.scrollTop = max; window.scrollTo(0, 600); await new Promise(r => setTimeout(r, 50));
      const out = { tall: max > 0, scrolled: sc.scrollTop, max, page: window.scrollY, tabsMoved: tabs.getBoundingClientRect().bottom - before };
      sheetProfile(); await new Promise(r => setTimeout(r, 50)); closeSheet(); await new Promise(r => setTimeout(r, 50));
      out.kept = sc.scrollTop; return out; }""")
    check('scroll: Train is taller than the screen and the content area scrolls', r['tall'] and r['scrolled'] == r['max'], json.dumps(r))
    check('scroll: the page itself never scrolls', r['page'] == 0)
    check('scroll: tab bar stays put', r['tabsMoved'] == 0)
    check('scroll: opening and closing a popup keeps your place', r['kept'] == r['max'])
    await page.click('[data-act=tab][data-tab=food]')
    check('scroll: switching tabs starts at the top', await page.evaluate("document.getElementById('scroll').scrollTop") == 0)
    await ctx.close()


async def pilot_switch(browser):
    ctx, page = await seeded(browser)
    await page.click('[data-act=tab][data-tab=me]')
    check('pilot: the guy is the default', await page.evaluate("state.skin") == 'pilot_b')
    await page.click('[data-act=pilot][data-v=pilot_a]')
    check('pilot: the switch picks the girl', await page.evaluate("state.skin") == 'pilot_a')
    await page.reload(); await page.wait_for_timeout(200)
    check('plan: no workout twice on one day', await page.evaluate("Object.values(dayStretches({ meta: {}, plan: examplePlan() }).plan).every(d => new Set(d.am.map(x => x.tpl)).size === d.am.length)"))
    check('moves: every exercise in every workout has its own demo and tips', await page.evaluate("WORKOUTS.flatMap(t => t.exercises.flatMap(e => e.ladder || (e.variants ? e.variants.map(v => v.name) : [e.name]))).every(n => { const m = moveFor(n); return m && MOTIONS[m.m] && m.m !== 'stretch'; })"))
    check('pilot: the choice stays after reopening the app', await page.evaluate("state.skin") == 'pilot_a')
    pics = """async () => { const bad = []; let n = 0; for (const tab of ['today', 'food', 'train', 'progress', 'me']) { ui.tab = tab; render(); for (const el of document.querySelectorAll('.art')) { const u = (el.getAttribute('style') || '').match(/url\\((.*?)\\)/); if (!u) continue; n++; if (u[1].includes('girl-') !== isGirl()) bad.push(u[1]); if (!(await fetch(u[1])).ok) bad.push('missing ' + u[1]); } } return { n, bad }; }"""
    g = await page.evaluate(pics)
    check('pictures: with the girl picked, every picture in the app is hers', g['n'] > 12 and not g['bad'], json.dumps(g))
    await page.evaluate("state.skin = 'pilot_b'"); g = await page.evaluate(pics)
    check('pictures: with the guy picked, every picture is his', g['n'] > 12 and not g['bad'], json.dumps(g))
    check('pictures: each stretch has its own scene', await page.evaluate("['mob-bjj', 'mob-tkd', 'stretch'].map(id => workoutArt(tplById(id))).join()") == 'stretch-bjj,stretch-tkd,stretch')
    await page.evaluate("state.skin = 'astronaut'; state.meta.egg = true; save()")
    await page.reload(); await page.wait_for_timeout(200)
    check('pilot: an old astronaut save becomes the guy', await page.evaluate("state.skin") == 'pilot_b' and await page.evaluate("state.meta.egg === undefined"))
    check('pilot: no page errors', not page.errs, '; '.join(page.errs[:3]))
    await ctx.close()


async def main():
    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path=CHROME, args=['--no-sandbox'])
        await maths(browser)
        await done_rule(browser)
        await screens(browser)
        await food_flow(browser)
        if '--new' in sys.argv:
            await keeps_old_save(browser)
            await editor(browser)
            await today_layout(browser)
            await scrolling(browser)
            await pilot_switch(browser)
        await browser.close()
    print(f'{sum(results)}/{len(results)} passed')
    sys.exit(0 if all(results) else 1)

if __name__ == '__main__':
    asyncio.run(main())
