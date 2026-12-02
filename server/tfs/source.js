const fs = require('fs');
const { MONTHS, finalizeRecord } = require('../metrics');
const config = require('../config');
const client = require('./client');

const cfg = config.tfs;
const DAY = 86400000;
const FIELDS = [
  'System.Id', 'System.WorkItemType', 'System.State', 'System.Title', 'System.Tags', 'System.IterationPath',
  'Microsoft.VSTS.Common.StateChangeDate', 'Microsoft.VSTS.Common.ClosedDate',
];

const lastGood = {};

const q = (s) => `'${String(s).replace(/'/g, "''")}'`;
const isoDay = (d) => new Date(d).toISOString().slice(0, 10);
const monthKey = (d) => new Date(d).toISOString().slice(0, 7);
const nextMonthKey = (key) => {
  const [y, m] = key.split('-').map(Number);
  return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`;
};

/* ---------- Sprint -> month calendar ---------- */

// data/sprint-months.json: { "groups": { "2026-10": ["PI-29 Iteration 2", ...] }, "auto": true }
// `groups` pins specific months; with `auto` (default) every following pair of sprints becomes the next month.
function readSprintConfig() {
  const none = { groups: null, auto: true };
  if (!fs.existsSync(cfg.sprintMonthsFile)) return none;
  try {
    const json = JSON.parse(fs.readFileSync(cfg.sprintMonthsFile, 'utf8'));
    return { groups: json.groups && Object.keys(json.groups).length ? json.groups : null, auto: json.auto !== false };
  } catch (err) {
    console.error('Ignoring invalid sprint-months.json:', err.message);
    return none;
  }
}

function makeGroup(key, list) {
  const [y, mo] = key.split('-').map(Number);
  const finish = list[list.length - 1].finish;
  return {
    key,
    label: `${MONTHS[mo - 1]} ${y}`,
    short: MONTHS[mo - 1].slice(0, 3),
    start: list[0].start,
    end: finish,
    endExclusive: new Date(finish.getTime() + DAY),
    sprints: list.map((s) => s.name),
  };
}

// An automatic group is named after the month holding the midpoint of a full-length period, so a
// not-yet-complete pair keeps the same name once its second sprint appears in TFS.
function autoKey(list, perMonth) {
  const start = list[0].start;
  const length = list[0].finish.getTime() + DAY - start.getTime();
  return monthKey(new Date(start.getTime() + (length * perMonth) / 2));
}

// sprints: [{ name, start, finish }] shared by all teams. Returns month groups ordered by start date.
function planGroups(sprints, sprintConfig, { perMonth = cfg.sprintsPerMonth, autoFrom = null } = {}) {
  const sorted = [...sprints].sort((a, b) => a.start - b.start);
  const used = new Set();
  const groups = [];
  let anchorEnd = null;

  if (sprintConfig.groups) {
    for (const [key, names] of Object.entries(sprintConfig.groups)) {
      const list = sorted.filter((s) => names.includes(s.name));
      if (!list.length) continue;
      groups.push(makeGroup(key, list));
      list.forEach((s) => used.add(s.name));
      const finish = list[list.length - 1].finish;
      if (!anchorEnd || finish > anchorEnd) anchorEnd = finish;
    }
  }

  if (sprintConfig.auto) {
    const floor = anchorEnd ? new Date(anchorEnd.getTime() + 1) : autoFrom;
    const rest = sorted.filter((s) => !used.has(s.name) && (!floor || s.start >= floor));
    const taken = new Set(groups.map((g) => g.key));
    for (let i = 0; i < rest.length; i += perMonth) {
      const list = rest.slice(i, i + perMonth);
      let key = autoKey(list, perMonth);
      while (taken.has(key)) key = nextMonthKey(key);
      taken.add(key);
      groups.push(makeGroup(key, list));
    }
  }
  return groups.sort((a, b) => a.start - b.start);
}

function uniqueSprints(iterationLists) {
  const byName = new Map();
  for (const it of iterationLists.flat()) {
    if (!it.attributes || !it.attributes.startDate || !it.attributes.finishDate || byName.has(it.name)) continue;
    byName.set(it.name, { name: it.name, start: new Date(it.attributes.startDate), finish: new Date(it.attributes.finishDate) });
  }
  return [...byName.values()];
}

// Resolves a group's sprint names to this team's own iteration paths.
function groupForTeam(group, iterations) {
  const byName = new Map(iterations.map((i) => [i.name, i]));
  const sprintInfo = group.sprints
    .map((name) => byName.get(name))
    .filter(Boolean)
    .map((i) => ({ name: i.name, path: i.path, start: new Date(i.attributes.startDate), finish: new Date(i.attributes.finishDate) }));
  return { ...group, paths: sprintInfo.map((s) => s.path), sprintInfo };
}

function periodOf(g, now) {
  return {
    start: isoDay(g.start),
    end: isoDay(g.end),
    sprints: g.sprints,
    inProgress: now >= g.start && now < g.endExclusive,
  };
}

/* ---------- Classification ---------- */

function areaClause(areas) {
  const parts = areas.map((a) => `[System.AreaPath] ${a.includeChildren ? 'UNDER' : '='} ${q(a.value)}`);
  return parts.length ? `(${parts.join(' OR ')})` : '[System.AreaPath] <> \'\'';
}

function buildRecord(team, group, now, areas, baselineIds, currentItems, iterStart) {
  const done = new Set(cfg.doneStates.map((s) => s.toLowerCase()));
  const storyTypes = new Set(cfg.storyTypes);
  const featureTypes = new Set(cfg.featureTypes);
  const from = group.start.getTime();
  const to = group.endExclusive.getTime();

  const category = (w) => (featureTypes.has(w.fields['System.WorkItemType']) ? 'features' : storyTypes.has(w.fields['System.WorkItemType']) ? 'stories' : null);
  const completedAt = (w) => {
    const d = w.fields['Microsoft.VSTS.Common.ClosedDate'] || w.fields['Microsoft.VSTS.Common.StateChangeDate'];
    return d ? new Date(d).getTime() : null;
  };
  const isDone = (w) => done.has(String(w.fields['System.State']).toLowerCase());

  const rec = {
    key: group.key, label: group.label, short: group.short, status: 'not_submitted', source: 'tfs', sheet: null,
    approval: null, period: periodOf(group, now),
    stories: { planned: 0, done: 0, pullIn: 0 },
    features: { planned: 0, done: 0, pullIn: 0 },
    items: [], notes: [], flags: [],
  };
  let lateDone = 0;
  let carriedOver = 0;
  // Only the month's own tag counts as a pull-in, e.g. "pull-in-nov26", "Unplanned-Pull-In-Oct26" or "pull-in-Oct-26".
  const [gy, gm] = group.key.split('-').map(Number);
  const monthTag = new RegExp(`pull-?in[-_ ]*(${MONTHS[gm - 1].slice(0, 3)}[a-z]*)[-_ ]*(${String(gy).slice(2)}|${gy})$`, 'i');

  for (const w of currentItems) {
    const f = w.fields;
    const cat = category(w);
    if (!cat || f['System.State'] === 'Removed') continue;
    const tags = String(f['System.Tags'] || '').split(';').map((t) => t.trim()).filter(Boolean);
    const taggedPullIn = tags.some((t) => monthTag.test(t));
    const spill = tags.find((t) => cfg.spilloverTag.test(t)) || null;
    const inBaseline = baselineIds.has(w.id);
    const at = completedAt(w);
    const path = String(f['System.IterationPath'] || '');
    const pathStart = iterStart.get(path);
    // The item now sits in a sprint that begins after this period: it was carried over, so any completion belongs to that later month.
    const movedLater = !group.paths.includes(path) && pathStart && pathStart.getTime() >= to;
    // Completion is judged on current state (as the TFS board and the monthly Excel reports do); items closed after the period are counted in `lateDone`.
    const completed = isDone(w);
    const completedInMonth = completed && (at === null || at >= from);

    let scope = 'added';
    if (inBaseline && !taggedPullIn) {
      scope = 'planned';
      rec[cat].planned += 1;
      if (completed && (!movedLater || (at !== null && at < to))) {
        rec[cat].done += 1;
        if (at !== null && at >= to) lateDone += 1;
      } else if (movedLater) carriedOver += 1;
    } else if (completedInMonth && !movedLater && taggedPullIn) {
      scope = 'pull-in';
      rec[cat].pullIn += 1;
    }

    rec.items.push({
      id: w.id, type: f['System.WorkItemType'], title: f['System.Title'] || '',
      state: f['System.State'], tags, isPullIn: scope === 'pull-in', spillover: spill, scope,
      url: `${cfg.baseUrl}/_workitems/edit/${w.id}`,
      iteration: path.split('\\').pop(),
      movedTo: movedLater ? path.split('\\').pop() : null,
    });
  }
  const order = { planned: 0, 'pull-in': 1, added: 2 };
  rec.items.sort((a, b) => order[a.scope] - order[b.scope] || a.id - b.id);

  const addedLater = rec.items.filter((i) => i.scope === 'added').length;
  const planned = rec.stories.planned + rec.features.planned;
  const baselineAt = isoDay(group.start);
  if (planned > 0) rec.status = 'submitted';
  else if (rec.items.length) {
    rec.status = 'partial';
    rec.flags.push({ level: 'info', text: `No work items were planned in these sprints when the plan was frozen (${cfg.baselineOffsetDays} days after each sprint started); everything shown was added afterwards.` });
  }
  if (planned > 0) rec.notes.push(`Baseline = items in ${group.sprints.join(' + ')} as of ${cfg.baselineOffsetDays} days after each sprint started (TFS history, from ${baselineAt}).`);
  if (addedLater > 0) rec.notes.push(`${addedLater} item${addedLater === 1 ? ' was' : 's were'} added to the sprints after the baseline but ${addedLater === 1 ? 'is' : 'are'} not counted as pull-in (not completed, or missing the ${group.short.toLowerCase()}${String(gy).slice(2)} pull-in tag).`);
  if (carriedOver > 0) rec.notes.push(`${carriedOver} planned item${carriedOver === 1 ? ' was' : 's were'} moved to a later month's sprints (carried over) and ${carriedOver === 1 ? 'does' : 'do'} not count as done here.`);
  if (lateDone > 0 && !rec.period.inProgress) rec.notes.push(`${lateDone} completed item${lateDone === 1 ? ' was' : 's were'} closed in TFS after ${rec.period.end}, once the sprints had ended.`);
  if (rec.status === 'not_submitted') {
    rec.stories = { planned: null, done: null, pullIn: null };
    rec.features = { planned: null, done: null, pullIn: null };
    rec.notes.push(`No Features or Stories found in the sprints of ${group.sprints.join(' + ')}.`);
  }
  return rec;
}

/* ---------- Loading ---------- */

async function loadTeam(team, groups, iterations, areas, now) {
  const iterStart = new Map(iterations.filter((i) => i.attributes && i.attributes.startDate).map((i) => [i.path, new Date(i.attributes.startDate)]));
  const typeList = [...cfg.storyTypes, ...cfg.featureTypes].map(q).join(', ');
  const typeFilter = `[System.TeamProject] = ${q(cfg.project)} AND ${areaClause(areas)} AND [System.WorkItemType] IN (${typeList})`;
  const records = {};

  for (const shared of groups) {
    const g = groupForTeam(shared, iterations);
    if (!g.paths.length) {
      records[g.key] = buildRecord(team, g, now, areas, new Set(), [], iterStart);
      continue;
    }
    // The plan is frozen per sprint, shortly after the sprint starts (sprint planning), so late additions are not planned work.
    const sprintBaseline = (sprint) => {
      const at = Math.min(now.getTime(), sprint.start.getTime() + cfg.baselineOffsetDays * DAY);
      return client.wiqlIds(`SELECT [System.Id] FROM WorkItems WHERE ${typeFilter} AND [System.IterationPath] = ${q(sprint.path)} ASOF ${q(new Date(at).toISOString())}`);
    };
    const [currentIds, ...baselines] = await Promise.all([
      client.wiqlIds(`SELECT [System.Id] FROM WorkItems WHERE ${typeFilter} AND [System.IterationPath] IN (${g.paths.map(q).join(', ')})`),
      ...g.sprintInfo.map(sprintBaseline),
    ]);
    const baselineSet = new Set(baselines.flat());
    const all = [...new Set([...currentIds, ...baselineSet])];
    const items = all.length ? await client.getWorkItems(all, FIELDS) : [];
    // Baseline items that moved out of the month's sprints are still planned work, so they are scored too.
    records[g.key] = buildRecord(team, g, now, areas, baselineSet, items, iterStart);
  }
  return records;
}

// Returns { calendar: [{key,label,short,period}], byTeam: { teamId: { records } | { error, stale } } }
async function loadAll(teams) {
  const now = new Date();
  const byTeam = {};
  const calendar = new Map();

  const meta = await Promise.all(teams.map(async (team) => {
    try {
      const [iterations, areas] = await Promise.all([client.getIterations(team.tfsTeam), client.getAreas(team.tfsTeam)]);
      return { team, iterations, areas };
    } catch (err) {
      return { team, error: err };
    }
  }));

  // One shared calendar, so every team's "November" covers exactly the same sprints.
  const sprints = uniqueSprints(meta.filter((m) => !m.error).map((m) => m.iterations));
  const autoFrom = new Date(`${cfg.fromMonth}-01T00:00:00Z`);
  const groups = planGroups(sprints, readSprintConfig(), { autoFrom })
    .filter((g) => g.key >= cfg.fromMonth && g.start <= now);
  for (const g of groups) calendar.set(g.key, { key: g.key, label: g.label, short: g.short, period: periodOf(g, now), start: g.start });

  const fail = (team, err) => {
    console.error(`TFS load failed for ${team.name}: ${err.message}`);
    byTeam[team.id] = { error: err.message, stale: lastGood[team.id] || null };
    for (const rec of Object.values(lastGood[team.id] || {})) {
      if (!calendar.has(rec.key)) calendar.set(rec.key, { key: rec.key, label: rec.label, short: rec.short, period: rec.period, start: new Date(rec.period.start) });
    }
  };

  await Promise.all(meta.map(async (m) => {
    if (m.error) return fail(m.team, m.error);
    try {
      const records = await loadTeam(m.team, groups, m.iterations, m.areas, now);
      byTeam[m.team.id] = { records };
      lastGood[m.team.id] = records;
    } catch (err) {
      fail(m.team, err);
    }
  }));

  return { calendar: [...calendar.values()].sort((a, b) => a.start - b.start).map(({ start, ...rest }) => rest), byTeam };
}

module.exports = { loadAll, planGroups, buildRecord };
