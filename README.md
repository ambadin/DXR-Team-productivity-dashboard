# DXR Team Productivity Hub

Live dashboard for the V2 Developer Productivity Framework. The home page lists teams with their data-submission
status for the current month (plus a strip of past months) and can filter by status; clicking a team opens its
submission history, Features/Stories planned vs. completed, and unplanned pull-ins.

## Run

```
npm install
npm start        # http://localhost:3000
npm test         # unit tests for the TFS planned / pull-in / carried-over rules
```

## All-teams summary (restricted URL)

A single-page table of every team's Features/Stories planned, done, completion % and pull-ins per month is served at
`/all-teams-productivity-report/<SUMMARY_TOKEN>` (path overridable with `SUMMARY_PATH`). The token is generated on first start and stored in `.env` (set `SUMMARY_TOKEN` to choose your own;
change it to revoke the old link). Any other path, including `/all-teams-productivity-report`, returns 404, and the page is not linked from the dashboard.

## Data sources

**Excel (June – September 2026)** — `data/Developer_Productivity_Status.xlsx` (override with `DATA_FILE=<path>`). The workbook and
`data/overrides.json` contain internal data and are **not in the repository** (git-ignored); without them the dashboard simply shows
TFS months only. The server
watches it and pushes changes to open browsers over Server-Sent Events.

- Sheet naming: `<Prefix> Jun|Aug|Sep` per team; July sheets are mapped explicitly in `server/config.js`.
- `data/overrides.json` holds figures that exist only in status emails (e.g. Frontend/Automation July).

**TFS (October 2026 onwards)** — teams with a `tfsTeam` in `server/config.js` are read live from TFS
(`TFS_URL`, project `DXR`) using the PAT in `.env` (`TFS_PAT`, needs *Work Items (Read)*). Copy `.env.example` to `.env` and fill in `TFS_URL` and `TFS_PAT`.
The server re-polls TFS every `TFS_REFRESH_MINUTES` (default 2880 = every two days; a failed refresh is retried after a minute) and notifies browsers only when something changed. Restarting the server refreshes immediately.

To connect another team, add `tfsTeam: '<TFS team name>'` to its entry in `server/config.js` (e.g. `Eleva_Frontend`) and restart.
Unconnected teams show **Not connected** for TFS-era months.

### How TFS months are calculated

- **Month = 2 sprints, planned automatically.** `data/sprint-months.json` pins October (PI-29 Iteration 2 + 3) and November
  (Iteration 4 + 5); every following pair of sprints, in date order and across PI boundaries, becomes the next month with no
  edits (e.g. IP + PI-30 Iteration 1 = December, PI-30 Iteration 2 + 3 = January). An automatic month is named after the
  calendar month holding the midpoint of its full-length period, so a half-filled pair keeps its name once the second sprint
  appears. The calendar is shared by all teams. Sprints before the pinned months (Iteration 1 = September) stay in the Excel data.
  Changes to the file apply within seconds, no restart. Format:
  `{ "groups": { "2026-11": ["PI-29 Iteration 4", "PI-29 Iteration 5"] }, "auto": true }` (`"auto": false` stops at the pinned months).
- **Team and area** come from the TFS team's settings (area path + sprints), so only the team name is configured.
- **Planned** = Stories/Bugs/Features in each sprint as of `TFS_BASELINE_OFFSET_DAYS` (default 5) days after that sprint
  started (TFS history, `ASOF`), excluding items tagged as pull-ins. The offset exists because teams plan in the first days of a sprint.
- **Completed** = planned items currently in `Done`/`Closed`/`Resolved` (same as the TFS board). Items closed after the
  period ended are counted and called out in the month's notes.
- **Carried over**: a planned item now sitting in a *later* month's sprints is not credited as done in the earlier month
  (unless it was closed within that period); it is flagged in the table and notes, and is planned again in the later month
  if it was in that month's baseline. This prevents one story being credited as done in two months.
- **Unplanned pull-in** = completed work carrying that month's own pull-in tag (e.g. `pull-in-oct26` / `Unplanned-Pull-In-Oct26` /
  `pull-in-Oct-26` for October, `pull-in-nov26` for November; case-insensitive). Untagged additions and tags for other
  months are not pull-ins; untagged extra items show as "Added later".
- **Status** = *Submitted* if a baseline exists, *Partial* if work exists but nothing was planned, *Not submitted* if the sprints are empty.
- Stories and Bugs count as stories; Tasks and Epics are ignored. Features count only when scheduled in a month's sprints.
- Tunables (types, done states, tags) are in the `tfs` block of `server/config.js`.

`CURRENT_MONTH=2026-09` pins the "current" month (default: the month whose sprints are in progress).

## Code layout

- `server/` — `index.js` (API, live updates, secret summary page), `parser.js` (Excel + merging), `metrics.js`,
  `tfs/client.js` (HTTP, retries, concurrency cap), `tfs/source.js` (sprint calendar + planned/pull-in/carry-over rules).
- `public/js/` — ES modules: `app.js` (router, live updates), `home.js`, `team.js`, `charts.js`, `icons.js`, `util.js`, `dom.js`, `state.js`.
- `tests/` — `npm test` (calendar planning and classification rules).

## Submission status rules (Excel months)

- **Submitted** – plan/completion counts present (Aug onward: with a work-item list).
- **Partial** – counts present but no work-item list.
- **Not submitted** – no counts and no items.

Data-quality flags (shown per month): completed > planned, reported pull-ins not matching tagged items, and
work-item lists identical to the previous month.

`server/parser.js` is the only place that knows the workbook layout, so a TFS-backed source can replace it later.
