# Kanda Apps

The public site for [Kanda Apps](https://github.com/kevmoore391) — company
pages, and the Privacy and Terms pages the App Store requires for each app.

```
/                  Kanda Apps
/imaji/            Imaji: index, support, privacy, terms
/orka/             Orka: index, support, privacy, terms
/shiftling/        Shiftling: index, support, privacy, terms, and join (where invite links open)
/big-night-in/     Big Night In: index, support, privacy, terms
/calendar/         Shared calendar: the page itself, support, privacy, terms
```

Each app folder has its `icon.jpg`, a copy of the app's 1024 icon at 440px.
Colours in `assets/style.css` match the apps' own (aubergine, lilac, gold).

Static HTML, no build step. Served by GitHub Pages from the `main` branch.
Each merge to `main` publishes the site, usually within a minute. If the job sticks in the
queue and can't be cancelled, another merge starts a new one.

## Adding an app

Copy `orka/` to a new folder, edit the four pages, and add a section and the
footer links to the company home page.

## Editing Imaji's privacy policy

Edit `imaji/privacy.html` directly — it is the published policy. (It was once
generated from `docs/legal/privacy-policy.md` in the app repo; that draft has been
superseded since the September 2026 rewrite and is not kept in sync.) Every
statement in it is a commitment about how the app behaves, so change the page in
the same breath as any app change that touches data.

## Editing Orka's privacy policy

Edit `orka/privacy.html` directly; the app repo's `docs/privacy-policy.md` is
an August 2026 draft and is out of date. The same rule applies: it describes
what the app does with health data, so change it with any change to sync,
backup, Apple Health, location or the AI coach.

## Editing Big Night In's pages

Edit `big-night-in/` directly. The app opens `support.html`, `privacy.html` and
`terms.html` there, so don't rename them.

## Shared calendar

A working page, not an app's page: `calendar/app.js` (the page) and `calendar/logic.js`
(dates and marks). The marks are in the sidekick-trainer Supabase project, in a schema of
their own that only the functions in `supabase/migrations/kanda_0003_shared_calendar.sql`
and the later `kanda_*_calendar_*.sql` can reach. The secret in a link is after the `#`, so keep outside scripts off the page. The
policy says exactly what is stored, so change it with any change to that.

`node --test tests/*.test.mjs` runs the tests, against a throwaway local Postgres. It needs
Postgres 14 or later and Playwright, and never touches the live project. Set `SHOTS` to a
folder to keep pictures.

## Editing Shiftling's pages

Edit `shiftling/` directly. The app opens `support.html`, `privacy.html` and
`terms.html`, and every invite it sends opens `join`, so don't move them. Keep
`join.html` free of outside scripts: the invite is in the address. Its App Store
link goes in once the app is on sale. The policy says what the app does with
shifts, pay and sharing, so change it with any change to those.
