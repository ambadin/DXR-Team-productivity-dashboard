const fs = require('fs');
const path = require('path');
const ExcelJS = require('exceljs');
const config = require('./config');
const { MONTHS: MONTH_NAMES, sum, finalizeRecord } = require('./metrics');
const tfsSource = require('./tfs/source');
function cellValue(cell) {
  let v = cell.value;
  if (v && typeof v === 'object' && !(v instanceof Date)) {
    if ('result' in v) v = v.result;
    else if (v.richText) v = v.richText.map((t) => t.text).join('');
    else if ('text' in v) v = v.text;
    else if ('error' in v) v = null;
  }
  if (v && typeof v === 'object' && !(v instanceof Date)) return null;
  return v === undefined ? null : v;
}

function toNumber(v) {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'string' && v.trim() !== '' && !isNaN(Number(v))) return Number(v);
  return null;
}

const text = (v) => (v === null || v === undefined ? '' : String(v).trim());

function buildMonths() {
  const months = [];
  for (let m = config.firstMonth; m <= config.lastMonth; m++) {
    months.push({
      key: `${config.year}-${String(m).padStart(2, '0')}`,
      label: `${MONTH_NAMES[m - 1]} ${config.year}`,
      name: MONTH_NAMES[m - 1],
      short: MONTH_NAMES[m - 1].slice(0, 3),
    });
  }
  return months;
}

function parseSheet(ws) {
  const get = (r, c) => cellValue(ws.getRow(r).getCell(c));
  const pick = (r, cols) => {
    for (const c of cols) {
      const n = toNumber(get(r, c));
      if (n !== null) return n;
    }
    return null;
  };
  // Story values sit in col B (June/July layout) or C (Aug/Sep); Feature values in E or F.
  // Row 6 is only a pull-in row when its label says so (June sheets use it for "Reported completion").
  const isPullInRow = (labelCol) => /pull-?in/i.test(text(get(6, labelCol)));
  const stories = { planned: pick(4, [2, 3]), done: pick(5, [2, 3]), pullIn: isPullInRow(1) ? pick(6, [2, 3]) : null };
  const features = { planned: pick(4, [5, 6]), done: pick(5, [5, 6]), pullIn: isPullInRow(4) ? pick(6, [5, 6]) : null };

  let approval = null;
  let juneSubmission = null;
  for (let r = 1; r <= 14; r++) {
    for (let c = 1; c <= 13; c++) {
      const t = text(get(r, c));
      if (!t) continue;
      const next = () => {
        for (let k = c + 1; k <= 13; k++) {
          const v = get(r, k);
          if (v !== null && text(v) !== '') return v;
        }
        return null;
      };
      if (/^monthly plan approval$/i.test(t)) approval = { status: text(next()) || 'Pending', approvedOn: null };
      if (/^approved on$/i.test(t) && approval) {
        const v = next();
        approval.approvedOn = v instanceof Date ? v.toISOString().slice(0, 10) : text(v) || null;
      }
      if (c === 1 && /submission$/i.test(t)) juneSubmission = text(get(r, 2));
    }
  }

  const notes = [];
  if (!approval) {
    for (let r = 4; r <= 8; r++) {
      const t = text(get(r, 7));
      if (t) notes.push(t);
    }
  }

  const items = [];
  let headerRow = null;
  for (let r = 1; r <= 20; r++) {
    if (/^work item id$/i.test(text(get(r, 1)))) { headerRow = r; break; }
  }
  if (headerRow) {
    for (let r = headerRow + 1; r <= ws.rowCount; r++) {
      const id = get(r, 1);
      if (id === null || text(id) === '') continue;
      if (toNumber(id) === null) continue;
      const rawType = text(get(r, 2));
      const tags = text(get(r, 5)).split(';').map((t) => t.trim()).filter(Boolean);
      const type = rawType || 'Story';
      items.push({
        id: toNumber(id),
        type,
        typeInferred: !rawType,
        title: text(get(r, 3)),
        state: text(get(r, 4)) || 'Unknown',
        tags,
        storyPoint: toNumber(get(r, 6)),
        isPullIn: tags.some((t) => /pull-?in/i.test(t)),
        spillover: tags.find((t) => /^spillover/i.test(t)) || null,
      });
    }
  }
  return { stories, features, approval, juneSubmission, notes, items };
}

function buildTeamMonth(team, month, parsed, override, junNote) {
  const itemsExpected = month.key >= config.itemsExpectedFrom;
  const flags = [];
  let rec = {
    key: month.key, label: month.label, short: month.short, status: 'not_submitted',
    source: null, sheet: null, approval: null,
    stories: { planned: null, done: null, pullIn: null },
    features: { planned: null, done: null, pullIn: null },
    items: [], notes: [], flags,
  };

  if (parsed) {
    rec.source = 'sheet';
    rec.sheet = parsed.sheetName;
    rec.stories = parsed.stories;
    rec.features = parsed.features;
    rec.approval = parsed.approval;
    rec.items = parsed.items;
    rec.notes = parsed.notes.slice();
    if (junNote) rec.notes.push(junNote);
  } else if (override) {
    rec.source = 'email';
    rec.stories = { ...rec.stories, ...(override.stories || {}) };
    rec.features = { ...rec.features, ...(override.features || {}) };
    if (override.note) rec.notes.push(override.note);
  }

  const items = rec.items;
  const pullInItems = items.filter((i) => i.isPullIn);
  const derived = {
    stories: pullInItems.filter((i) => i.type !== 'Feature' && i.type !== 'Task').length,
    features: pullInItems.filter((i) => i.type === 'Feature').length,
  };

  if (itemsExpected && items.length) {
    for (const [kind, label, d] of [['stories', 'story', derived.stories], ['features', 'feature', derived.features]]) {
      const reported = rec[kind].pullIn;
      if (reported === null && d > 0) rec[kind].pullIn = d;
      else if (reported !== null && reported !== d && (reported > 0 || d > 0)) {
        flags.push({
          level: 'warn',
          text: `${reported} ${label} pull-in${reported === 1 ? '' : 's'} reported, but ${d} item${d === 1 ? ' is' : 's are'} tagged as pull-in in the work-item list.`,
        });
      }
    }
  }

  const reportedTotal = sum(
    rec.stories.planned, rec.stories.done, rec.stories.pullIn,
    rec.features.planned, rec.features.done, rec.features.pullIn,
  );
  if (parsed && month.key === `${config.year}-06`) {
    rec.status = /^submitted/i.test(parsed.juneSubmission || '') ? 'submitted' : 'not_submitted';
  } else if (override && override.status) {
    rec.status = override.status;
  } else if (reportedTotal === 0 && !items.length) {
    rec.status = 'not_submitted';
  } else if (itemsExpected && !items.length) {
    rec.status = 'partial';
    flags.push({ level: 'info', text: 'Summary counts only — no work-item list was attached for this month.' });
  } else {
    rec.status = 'submitted';
  }

  if (itemsExpected && items.length) {
    if (rec.stories.pullIn === null) rec.stories.pullIn = 0;
    if (rec.features.pullIn === null) rec.features.pullIn = 0;
  }

  if (rec.status === 'not_submitted') {
    rec.stories = { planned: null, done: null, pullIn: null };
    rec.features = { planned: null, done: null, pullIn: null };
  }
  if (!parsed && !override) rec.notes.push('No submission sheet found for this month.');

  for (const [kind, label] of [['stories', 'Stories'], ['features', 'Features']]) {
    const { planned, done } = rec[kind];
    if (planned !== null && done !== null && done > planned) {
      flags.push({ level: 'warn', text: `${label} completed (${done}) exceeds ${label.toLowerCase()} planned (${planned}) — plan baseline needs reconciliation.` });
    }
  }

  return finalizeRecord(rec);
}

function flagCopiedItems(records) {
  for (let i = 1; i < records.length; i++) {
    const cur = records[i], prev = records[i - 1];
    if (cur.items.length < 5 || prev.items.length < 5) continue;
    const prevIds = new Set(prev.items.map((x) => x.id));
    const overlap = cur.items.filter((x) => prevIds.has(x.id)).length;
    if (overlap >= 0.9 * Math.min(cur.items.length, prev.items.length)) {
      cur.flags.push({
        level: 'warn',
        text: `${overlap} of ${cur.items.length} work items are identical to ${prev.label} — the sheet may have been copied without updating.`,
      });
    }
  }
}

async function loadData() {
  const wb = new ExcelJS.Workbook();
  // The Excel history is optional: without the workbook only TFS months are shown.
  if (fs.existsSync(config.dataFile)) await wb.xlsx.load(fs.readFileSync(config.dataFile));

  const sheets = new Map();
  wb.eachSheet((ws) => sheets.set(ws.name.trim().toLowerCase(), ws));
  const overrides = fs.existsSync(config.overridesFile) ? JSON.parse(fs.readFileSync(config.overridesFile, 'utf8')) : {};

  const juneNotes = {};
  const summary = sheets.get('june summary');
  if (summary) {
    summary.eachRow((row) => {
      const name = text(cellValue(row.getCell(1))).toLowerCase();
      const note = text(cellValue(row.getCell(9)));
      if (name && note && !/^june feature status:/i.test(note)) juneNotes[name] = note;
    });
  }

  const allMonths = buildMonths();
  const findSheet = (team, month) => {
    const candidates = [team.sheets && team.sheets[month.key], `${team.prefix} ${month.short}`].filter(Boolean);
    for (const c of candidates) {
      const ws = sheets.get(c.toLowerCase());
      if (ws) return ws;
    }
    return null;
  };

  const parsedByTeam = {};
  const activeMonths = new Set();
  for (const team of config.teams) {
    parsedByTeam[team.id] = {};
    for (const month of allMonths) {
      const ws = findSheet(team, month);
      const override = (overrides[team.id] || {})[month.key];
      if (ws) {
        parsedByTeam[team.id][month.key] = { parsed: { ...parseSheet(ws), sheetName: ws.name } };
        activeMonths.add(month.key);
      } else if (override) {
        parsedByTeam[team.id][month.key] = { override };
        activeMonths.add(month.key);
      }
    }
  }
  const excelMonths = allMonths.filter((m) => activeMonths.has(m.key));

  // TFS supplies months from config.tfs.fromMonth onwards for teams that have a TFS team mapped.
  const tfsTeams = config.teams.filter((t) => t.tfsTeam);
  const tfsEnabled = config.tfs.enabled && tfsTeams.length > 0;
  let tfs = { calendar: [], byTeam: {} };
  if (tfsEnabled) {
    try {
      tfs = await tfsSource.loadAll(tfsTeams);
    } catch (err) {
      console.error('TFS load failed:', err.message);
      tfs.loadError = err.message;
    }
  }
  const tfsMonths = tfs.calendar.filter((m) => m.key >= config.tfs.fromMonth);
  const months = [...excelMonths.filter((m) => m.key < config.tfs.fromMonth || !tfsEnabled), ...tfsMonths]
    .sort((a, b) => a.key.localeCompare(b.key));
  const useTfs = (team, key) => tfsEnabled && team.tfsTeam && key >= config.tfs.fromMonth;

  const tfsRecord = (team, month) => {
    const res = tfs.byTeam[team.id];
    const empty = () => finalizeRecord({
      key: month.key, label: month.label, short: month.short, status: 'not_connected', source: 'tfs', sheet: null, approval: null,
      period: month.period, stories: { planned: null, done: null, pullIn: null }, features: { planned: null, done: null, pullIn: null },
      items: [], notes: [], flags: [],
    });
    if (res && res.records && res.records[month.key]) return finalizeRecord(res.records[month.key]);
    const rec = (res && res.stale && res.stale[month.key]) ? finalizeRecord({ ...res.stale[month.key], flags: [...res.stale[month.key].flags] }) : empty();
    rec.flags.push({ level: 'warn', text: res && res.error ? `TFS refresh failed: ${res.error}${rec.items.length ? ' — showing the last successful data.' : ''}` : 'No TFS data for this month.' });
    return rec;
  };

  const teams = config.teams.map((team) => {
    const records = months.map((month) => {
      if (useTfs(team, month.key)) return tfsRecord(team, month);
      const entry = parsedByTeam[team.id][month.key] || {};
      if (month.key >= config.tfs.fromMonth && !entry.parsed && !entry.override) {
        return finalizeRecord({
          key: month.key, label: month.label, short: month.short, status: 'not_connected', source: null, sheet: null, approval: null,
          period: month.period, stories: { planned: null, done: null, pullIn: null }, features: { planned: null, done: null, pullIn: null },
          items: [], notes: ['This team is not connected to TFS yet, and no Excel data exists for this month.'], flags: [],
        });
      }
      const junNote = month.key === `${config.year}-06` ? juneNotes[team.name.toLowerCase()] : null;
      return buildTeamMonth(team, month, entry.parsed, entry.override, junNote);
    });
    flagCopiedItems(records);
    return {
      id: team.id, name: team.name, icon: team.icon, colors: team.colors,
      months: records,
    };
  });

  const latestKey = months.length ? months[months.length - 1].key : null;
  const today = new Date().toISOString().slice(0, 10);
  const inProgress = months.find((m) => m.period && m.period.start <= today && today <= m.period.end);
  return {
    months: months.map(({ key, label, short, period }) => ({ key, label, short, period: period || null })),
    currentMonth: config.currentMonth && months.some((m) => m.key === config.currentMonth) ? config.currentMonth : (inProgress ? inProgress.key : latestKey),
    teams,
    loadedAt: new Date().toISOString(),
    sourceFile: path.basename(config.dataFile),
    tfs: {
      enabled: tfsEnabled, project: config.tfs.project, fromMonth: config.tfs.fromMonth,
      errors: Object.entries(tfs.byTeam).filter(([, r]) => r.error).map(([id, r]) => ({ team: id, message: r.error })),
      baselineOffsetDays: config.tfs.baselineOffsetDays,
      loadError: tfs.loadError || null,
    },
  };
}

module.exports = { loadData };
