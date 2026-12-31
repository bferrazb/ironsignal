# IronSignal

A private, phone-first tracker for weight trend, food, supplements and training (kettlebells, calisthenics, BJJ and other classes).

**Privacy:** every number anyone enters is stored only in their own browser on their own device (localStorage). There is no server and no account, and whoever hosts the app can't see anyone's data. Food lookups go straight from the phone to Open Food Facts (barcodes) and USDA FoodData Central (food search). If a user adds their own Claude API key, meal text also goes to Anthropic.

## Put it on GitHub Pages (about 5 minutes)

1. Create a new public repository on GitHub, for example `ironsignal`.
2. Upload everything in this folder to the root of the repository (drag and drop works under **Add file > Upload files**), then commit.
3. In the repository, go to **Settings > Pages**. Under "Build and deployment", choose **Deploy from a branch**, pick `main` and `/ (root)`, then save.
4. After a minute the app is live at `https://YOUR-USERNAME.github.io/ironsignal/`.

Share that link with friends. Each person sets up their own profile, and their data stays on their own phone.

## Install on iPhone

Open the link in **Safari**, tap **Share**, then **Add to Home Screen**. The app then opens full screen, works offline (apart from food lookups) and can use the camera for barcodes.

## Food lookup keys (optional but recommended)

- **USDA key:** the app works out of the box with USDA's shared `DEMO_KEY`, but that key only allows a few lookups per hour. Each user can get a free personal key at https://fdc.nal.usda.gov/api-key-signup and paste it in **Me > Food lookup keys**.
- **Claude key (optional):** lets people type meals naturally ("2 eggs and a slice of toast") and have the weights estimated. It uses the person's own Anthropic API key. Without it, type a weight for each item, for example `100g pork cutlet, 150g white rice cooked`.

## Features

- **Today:** weight trend, protein, calories, supplements and training tiles, next workout, and coach notes. Tap a tile for details.
- **Guided workouts:** tap Start on the kettlebell or calisthenics workout to see the plan, then Start program. You get one exercise at a time, with reps or a hold timer, rest countdowns, a muscle map, and a How to popup with a 3D animated demo and coaching cues. Use "Log without timer" to tick sets off by hand or log a past day.
- **Food:** barcode scan, typed foods (USDA), quick add, saved meals and recently combined foods.
- **Water:** glass-by-glass tracker on Today (default goal about 35 ml per kg, editable in Me > Daily targets).
- **Progress:** weight chart, projected goal dates, measured daily burn, records and history for every exercise, a weekly recap (shown on Today on Sundays and Mondays), and optional progress photos kept only on the phone.

## Backups

Because data lives only on the device, use **Me > Export backup** now and then. **Import backup** restores it on a new phone. Clearing Safari's website data deletes the app's data.

## How the numbers work

- **Starting calorie target:** Mifflin-St Jeor formula × activity level, minus a deficit for the chosen pace. The pace is capped at 1% of body weight per week, and calories never go below a floor (the higher of 1,500 for men / 1,200 for women, or the formula's resting burn).
- **Trend weight:** a smoothed average of daily weigh-ins, so water swings after hard training don't mislead you.
- **Measured daily burn:** after about 3 weeks of weigh-ins and at least 10 fully logged food days, the app works out your real burn from intake vs weight change and suggests a new target. You choose whether to apply it.
- **Protein target:** 2 g per kg of goal weight.
- **Progression:** calisthenics moves offer the next harder version after two sessions at the top of the rep range. Kettlebells suggest the next bell after three clean, pain-free sessions. Any session with pain logged switches the advice to lighter work.

Not medical advice.

## Updating the app

1. Change the files, and bump `VERSION` in `sw.js` (and `APP_VERSION` in `app.js`). The version bump is what tells phones there's an update.
2. Run the checks (see below). They should all pass.
3. Upload the changed files to the repo.
4. When someone opens the app (or comes back to it), it checks for the new version, downloads it in the background, and shows a "New version ready" banner. Tapping Update reloads the app. Their data is untouched.

GitHub Pages can take a few minutes to publish a change, so the banner may not appear right away.

**Changing a workout:** edit `WORKOUTS` at the top of `app.js`. Everyone gets the change with the update, with no data fix-up needed. A person's save only holds the workouts they edited themselves in Me > Workouts.

**Checks:** `tests/check.py` runs the calorie maths, the done rule, every screen and popup, the food flow, and loads `tests/phone_v049.json` (a save from v0.4.9) to prove an upgrade keeps every entry. From the repo folder: `python3 -m http.server 8790 &` then `python3 tests/check.py http://127.0.0.1:8790/ --new`. Needs Playwright.

## Files

- `index.html`, `styles.css`, `app.js`: the app
- `player.js`: the guided workout player
- `motion.js`: the 3D exercise demos and muscle maps
- `sw.js`, `manifest.webmanifest`, `icons/`: offline support and home-screen install
- `vendor/zxing-browser.min.js`: barcode scanner for iPhone (Apache 2.0, see `vendor/ZXING-LICENSE.txt`)

## The characters

Me > Character switches between the guy (`models/pilot_b.glb`, pictures `art/<name>.jpg`) and the girl (`models/pilot_a.glb`, pictures `art/girl-<name>.jpg`). They draw the exercise demos and fill every card in the app. `node tests/motion_check.js` checks every move for impossible positions (feet under the floor, hands that cannot reach, jumps, falling over).
`fig3d.js` (three.js, bundled) loads the model and poses its bones from the same joints `motion.js` already computes, so every
move works for both. If the phone cannot do WebGL or a model fails to load, the old 2D dummy is drawn instead.
The bodies come from the MakeHuman base mesh (CC0). The clothes, hair and faces are original.
