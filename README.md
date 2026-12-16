# Habits

A simple habit tracker that runs as an iPhone Home Screen app.

- Yes / no / skip habits, each with an optional time and a schedule (every day, some weekdays, or every N days)
- Per-habit streaks, a "Habit formed" badge at 14 days, and a day streak for fully logged days
- Stats: daily completion chart, best and worst habits (adjustable count and period), day-of-week breakdown, and a trend for each habit
- Goal date with a daily "Commit", a catch-up screen for unlogged days, a Mastered section, and an ideas list
- Light, dark, or match-iPhone theme

All data stays on the device (browser storage). Use **Settings → Backup** to save a copy.

## Install on iPhone

1. Open the site in **Safari**.
2. Tap **Share → Add to Home Screen**.

## Development

Plain HTML/CSS/JS with no build step. Serve the folder with any static server, for example `python3 -m http.server`.
When you change files, bump `VERSION` in `sw.js` so installed copies update.
