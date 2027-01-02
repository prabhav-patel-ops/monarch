# MONARCH

A progression system for training, problem solving and study. Installable to your
home screen; works offline.

## What it is

Five stats, fed by what you actually do:

| Stat | Fed by |
|------|--------|
| STR | Gym and calisthenics |
| AGI | Codeforces |
| INT | Maths and finance |
| PER | Brainteasers |
| VIT | Sleep, food, recovery |

Six screens: **Status** (level, rank, stat radar, streak), **Quests** (today's
generated quest board), **Gates** (contests, deadlines, rating thresholds),
**Body** (the APEX fitness module — training, macros, water, weight, waist,
sleep), **Shadows** (shipped projects, each granting a permanent XP multiplier),
and **System** (chat).

The compulsory-routines panel includes a 5 XP **Make tomorrow's timetable** task immediately before sleep. It is a compulsory gate: the day cannot clear while it remains unfinished, even when the XP threshold has otherwise been reached. Retired built-in routines no longer generate future quests or reminders; historical logs and routine-streak expectations remain intact.

The Quests screen also has a private daily nail-biting counter with a quick **+1**, an undo control, and a seven-day history. It is an awareness measure only and does not change XP or the day's grade.

**Focus → Routines** shows the built-in daily/weekly routines and supports
adding a private dated daily routine with inclusive first/last dates, no timed reminder and 0 XP.
A dated addition does not replace the plan, change old logs, or apply before installation.
A local additive fragment can also be pasted and reviewed in the current device's installation; dates can be adjusted with explicit confirmation. The setup and date editor live only in **More → Focus → Routines**, keeping the quest board focused on daily work. The Refresh app version control there checks the service worker without clearing the local save.

From the dated planning release, work-based daily quest rows expand into morning plans (08:30 local) and actual outcomes (22:00 local). A missed entry is marked absent; later correction stays visibly late. Plan one task per line, then tick each sub-task directly: progress and partial XP are computed from completed tasks; the full tick appears only when everything is checked. Optional quantity targets and previously logged numeric progress remain supported. Wake-up and compulsory binary routines retain their complete/not-done controls without descriptions. Historical entries from before the release retain their original grade. All plans and actuals stay in the existing local backup.
Optional replacement through a routine-plan JSON file remains available. Their tasks are
compulsory and award **0 XP**. App updates add the built-in plan to existing
devices without rewriting older history. Missed routines never become next-day
penalty tasks. A separate routine streak tracks 30 days of completing every
scheduled routine; bonus XP is off. Timed routines join Focus's calendar export
and notifications while open. Completion history stays inside the device's
save and portable backup.

## The quest engine

Each day is generated from three inputs:

1. **The baseline template** for that weekday, editable in the app.
2. **Your current progression** — the Codeforces band, page target and
   brainteaser count all ratchet upward after 8 consecutive clean days in a
   stat, and step back down after two misses inside a rolling seven days.
3. **Yesterday** — anything missed returns today as a penalty quest worth half
   the lost XP.

Rest, recovery and idle quests are never penalised. Resting is a move, not a gap.

Every rule is a readable constant in `src/engine.js`. There is no model and no
black box; you can retune the pacing yourself.

## Running it

```bash
npm install
npm run dev      # local
npm test         # 57 assertions plus a one-year pacing simulation
npm run build    # produces dist/
```

## Deploying

The production app is deployed by GitHub Actions to:

**https://prabhav-patel-ops.github.io/monarch/**

Every push to `main` runs the complete test suite, builds with the repository
base path, checks the generated PWA paths, and publishes `dist/` to GitHub
Pages. The deployment does not require a local Vite server or repository
secrets.

The core app, local save, recovery snapshots, and backup import/export all work
on the static deployment. The optional System chat and meal-photo scan still
require the Netlify function and `ANTHROPIC_API_KEY`; no browser-side secret is
added for Pages.

## Turning on the System chat

Everything except the System tab works with no account and no network. The chat
needs an Anthropic API key, held server-side so it never reaches the browser.

1. Get a key at console.anthropic.com and add a little credit.
2. Deploy this repo to Netlify (connect the folder, or Netlify Drop plus a
   manual function upload — connecting the repo is easier because
   `netlify/functions` deploys itself).
3. Site configuration → Environment variables → add `ANTHROPIC_API_KEY`.
4. Redeploy.

If the key is missing the System tab explains exactly what to do rather than
failing silently. No other screen is affected.

## Scanning meals

The Body screen can estimate a meal from a photo. It needs the same
`ANTHROPIC_API_KEY` as the System chat; without it the manual food search still
works normally.

How it handles the accuracy problem: a photo identifies food reliably and judges
portion size badly, and portion size is what determines calories. So anything
recognised from the built-in food list is re-costed from that list's reference
macros, and only the portion stays an estimate. Items outside the list are
flagged, because both their portion and their macros are guesses.

Nothing is written straight to the log. You get a draft with per-item half /
−20% / +25% / double controls, and each row is labelled confident, rough or
guess. Correct the amounts, then log.

Treat the output as a starting point. Expect to be within about 20% on a plain
plate and further out on mixed dishes, anything in a deep bowl, or anything with
hidden oil. Weighing beats photographing, on the days you care about the number.

## Your data

Core app data lives in `localStorage` under `monarch.v1`, on your device only.
It is not uploaded by the static app. Use the backup export in Status before
clearing your browser, reinstalling, or switching phones. If the optional AI
features are separately connected, only the information shown in their review
or chat flow is sent to that configured service.

The public repository and hosted bundle contain no user profile, diary history,
health log, ratings, deadlines, recovery snapshot, or exported save. A fresh
installation starts with generic templates and empty history. An existing
`monarch.v1` save remains the source of truth when the app updates; migrations
add required app features without replacing the user's private routine or logs.


### Background alerts (optional)

The private Web Push relay is deliberately unconfigured until its dedicated server is deployed and verified. Focus → Reminders shows the real status, supports locally authorized enrollment and test, and includes the Calendar fallback. See [relay setup and privacy](push-worker/README.md). No saved quest or health data is sent.
