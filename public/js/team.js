import { state } from './state.js';
import { $app } from './dom.js';
import { ico, infoTip, statusPill, STATUS_ICON, STATUS_LABEL } from './icons.js';
import { esc, fmt, pct, pctClass, isEmpty, periodText } from './util.js';
import { destroyCharts, drawCharts } from './charts.js';

const SCOPE_LABEL = { planned: 'Planned', 'pull-in': 'Pull-in', added: 'Added later' };

// Plain-language definitions shown in the "i" tooltips.
function definitions() {
  const days = state.meta.tfs && state.meta.tfs.baselineOffsetDays;
  const frozen = days === undefined ? 'shortly after each sprint started' : `${days} days after each sprint started`;
  return {
    planned: `Items in the month's sprints when the plan was frozen (${frozen}), excluding pull-ins. Later additions are not planned work.`,
    completed: 'Planned items that are Done, Closed or Resolved in TFS now. Completion % = completed ÷ planned.',
    pullIn: "Unplanned work that was completed and tagged with that month's pull-in tag (for example pull-in-nov26 for November).",
    added: "Items added to the sprints after the plan was frozen that don't count as pull-ins: not completed yet, or missing the month's pull-in tag.",
  };
}
const scopeHelp = () => {
  const d = definitions();
  return `Planned: ${d.planned}\n\nPull-in: ${d.pullIn}\n\nAdded later: ${d.added}`;
};

export function renderTeam() {
  destroyCharts();
  const t = state.team;
  const m = t.months.find((x) => x.key === state.selectedMonth);
  const submitted = t.months.filter((x) => x.status === 'submitted').length;
  const curRec = t.months.find((x) => x.key === state.meta.currentMonth);
  const { tfs } = state.meta;
  const usesTfs = tfs && tfs.enabled && t.months.some((x) => x.source === 'tfs' && x.status !== 'not_connected');
  const source = usesTfs ? `TFS (${esc(tfs.project)}) · earlier months from Excel reports` : 'Excel reports';

  $app.innerHTML = `
    <nav class="crumbs" aria-label="Breadcrumb"><a href="#/">${ico('arrowLeft')} Teams</a><span>/</span><b>${esc(t.name)}</b></nav>
    <section class="team-head" style="--c1:${esc(t.colors[0])};--c2:${esc(t.colors[1])}">
      <div class="th-left">
        <div class="team-ico">${ico(t.icon)}</div>
        <div><h1>${esc(t.name)}</h1><p>Submission status &amp; delivery tracking · source: ${source}</p></div>
      </div>
      <div class="th-right">
        <div class="th-stat"><small>${esc(curRec ? curRec.label : 'Current month')}</small><div class="v">${curRec ? statusPill(curRec.status) : '—'}</div></div>
        <div class="th-stat"><small>Months submitted</small><div class="v">${submitted} <span class="dim" style="font-weight:500;font-size:14px">of ${t.months.length}</span></div><div class="meter"><i style="width:${t.months.length ? (submitted / t.months.length) * 100 : 0}%"></i></div></div>
      </div>
    </section>

    <section class="section">
      <div class="section-head"><h2>Data submission status</h2><p>Current and past months — select a month to drill in</p></div>
      <div class="timeline">${t.months.map(timelineItem).join('')}</div>
    </section>

    <section class="section">
      <div class="section-head"><h2>${esc(m.label)} ${statusPill(m.status)}</h2></div>
      ${isEmpty(m.status) ? emptyMonth(m) : kpiGrid(m)}
    </section>

    <section class="section">
      <div class="section-head"><h2>Trends</h2><p>Bars cover all reported months · the donut follows the selected month</p></div>
      <div class="charts">
        <div class="card chart-card"><h4>Stories</h4><small>Planned · completed · pull-ins</small><div class="chart-wrap"><canvas id="chStories" role="img" aria-label="Bar chart of stories planned, completed and pulled in, by month"></canvas></div></div>
        <div class="card chart-card"><h4>Features</h4><small>Planned · completed · pull-ins</small><div class="chart-wrap"><canvas id="chFeatures" role="img" aria-label="Bar chart of features planned, completed and pulled in, by month"></canvas></div></div>
        <div class="card chart-card"><h4>Work items by state</h4><small>${esc(m.label)}</small><div class="chart-wrap"><canvas id="chStates" role="img" aria-label="Doughnut chart of work items by state for the selected month"></canvas></div></div>
      </div>
    </section>

    <section class="section">
      <div class="section-head"><h2>Insights &amp; data quality</h2><p>${esc(m.label)}</p></div>
      <div class="card">${insights(m)}</div>
    </section>

    <section class="section">
      <div class="section-head"><h2>Work items</h2><p>${esc(m.label)}</p></div>
      <div class="card">${itemsCard(m)}</div>
    </section>

    <section class="section">
      <div class="section-head"><h2>Month-by-month summary</h2><p>Select a row to switch month</p></div>
      <div class="card" style="padding:6px 8px;overflow-x:auto">${historyTable()}</div>
    </section>`;
  bindEvents();
  drawCharts(m);
  applyItemFilters();
}

function timelineItem(x) {
  const sel = x.key === state.selectedMonth ? ' sel' : '';
  const note = x.period ? esc(periodText(x.period)) : x.approval ? `Plan approval: ${esc(x.approval.status)}` : x.source === 'email' ? 'From status email' : '';
  return `<button class="tl tls-${esc(x.status)}${sel}" data-month="${esc(x.key)}">
    <span class="tl-ico">${ico(STATUS_ICON[x.status])}</span>
    <span>
      <span class="tl-m">${esc(x.label)}${x.key === state.meta.currentMonth ? '<span class="cur">Current</span>' : ''}</span>
      <span class="tl-st">${STATUS_LABEL[x.status]}</span>
      ${note ? `<span class="tl-note" style="display:block">${note}</span>` : ''}
    </span>
  </button>`;
}

function emptyMonth(m) {
  const notConnected = m.status === 'not_connected';
  const why = m.notes.length ? esc(m.notes[0]) : notConnected ? 'This team is not linked to TFS yet.' : 'No Feature or Story data has been submitted for this month.';
  return `<div class="card empty"><div class="big">${ico('inbox')}</div><h3>${notConnected ? `No TFS data for ${esc(m.label)}` : `No data submitted for ${esc(m.label)}`}</h3><p>${why}</p></div>`;
}

function kpiGrid(m) {
  const { stories: s, features: f } = m;
  const d = definitions();
  const fc = pct(m.metrics.featureCompletion), sc = pct(m.metrics.storyCompletion);
  const card = (cls, icon, label, val, sub, bar, help) => `
    <div class="kpi ${cls}">
      <div class="kpi-top"><span class="kpi-ico">${ico(icon)}</span><span class="kpi-label">${label}</span>${infoTip(help, label)}</div>
      <div class="kpi-val ${val === null ? 'na' : ''}">${fmt(val)}</div>
      <div class="kpi-sub">${sub}</div>
      ${bar === undefined ? '' : `<div class="meter"><i style="width:${Math.min(bar ?? 0, 100)}%"></i></div>`}
    </div>`;
  const piTotal = m.metrics.pullInTotal;
  return `<div class="kpis">
    ${card('k-fp', 'target', 'Features planned', f.planned, f.planned === null ? 'Not planned this month' : 'Committed in plan', undefined, d.planned)}
    ${card('k-fc', 'checkCircle', 'Features completed', f.done, fc === null ? 'No feature plan' : `<b>${fc}%</b> of planned`, fc, d.completed)}
    ${card('k-sp', 'list', 'Stories planned', s.planned, s.planned === null ? 'Not planned this month' : 'Committed in plan', undefined, d.planned)}
    ${card('k-sc', 'flag', 'Stories completed', s.done, sc === null ? 'No story plan' : `<b>${sc}%</b> of planned`, sc, d.completed)}
    <div class="kpi k-pi">
      <div class="kpi-top"><span class="kpi-ico">${ico('zap')}</span><span class="kpi-label">Unplanned pull-ins</span>${infoTip(d.pullIn, 'Unplanned pull-ins')}</div>
      <div class="kpi-val ${piTotal === null ? 'na' : ''}">${fmt(piTotal)}</div>
      <div class="kpi-sub">Completed outside the plan</div>
      <div class="split"><span><b>${fmt(s.pullIn)}</b>Stories</span><span><b>${fmt(f.pullIn)}</b>Features</span></div>
    </div>
  </div>`;
}

function insights(m) {
  const rows = [];
  if (m.status === 'partial') rows.push(['info', 'info', esc('This month is only partially submitted.')]);
  for (const f of m.flags) rows.push([f.level, f.level === 'warn' ? 'alert' : 'info', esc(f.text)]);
  for (const n of m.notes) rows.push(['note', 'file', esc(n)]);
  if (m.approval && m.approval.status) {
    rows.push(['info', 'shield', `Monthly plan approval: <b>${esc(m.approval.status)}</b>${m.approval.approvedOn ? ` (approved ${esc(m.approval.approvedOn)})` : ''}`]);
  }
  if (!m.flags.length && !isEmpty(m.status)) rows.unshift(['ok', 'checkCircle', 'No data-quality issues detected for this month.']);
  return rows.map(([lvl, icon, html]) => `<div class="flag ${esc(lvl)}">${ico(icon)}<span>${html}</span></div>`).join('')
    || `<div class="flag info">${ico('info')}<span>Nothing to report for this month.</span></div>`;
}

function itemsCard(m) {
  if (!m.items.length) {
    return `<div class="empty"><div class="big">${ico('file')}</div><h3>No work items listed</h3><p>No work-item rows were submitted for ${esc(m.label)}${m.source === 'sheet' ? ' — only summary counts are available.' : '.'}</p></div>`;
  }
  const types = [...new Set(m.items.map((i) => i.type))].sort();
  const hasScope = m.items.some((i) => i.scope);
  return `
    <div class="toolbar">
      <input id="fq" type="search" placeholder="Search by ID, title or tag…" aria-label="Search work items" value="${esc(state.filters.q)}" />
      <select id="ftype" aria-label="Filter by type"><option value="">All types</option>${types.map((t) => `<option ${state.filters.type === t ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select>
      <label class="chk"><input type="checkbox" id="fpull" ${state.filters.pullInOnly ? 'checked' : ''}/> Pull-ins only</label>
      <span id="fcount" class="chk" style="margin-left:auto" aria-live="polite"></span>
    </div>
    <div class="tbl-wrap"><table>
      <thead><tr><th>ID</th><th>Type</th><th>Title</th>${hasScope ? `<th>Scope ${infoTip(scopeHelp(), 'Scope')}</th>` : ''}<th>State</th><th>Tags</th></tr></thead>
      <tbody id="itemRows">${m.items.map((i) => itemRow(i, hasScope)).join('')}</tbody>
    </table></div>`;
}

function itemRow(i, hasScope) {
  const tags = i.tags.map((t) => `<span class="tag ${/pull-?in/i.test(t) ? 'pull' : /^spillover/i.test(t) ? 'spill' : ''}">${esc(t)}</span>`).join('');
  const norm = i.state.replace(/\s/g, '');
  const sc = 's-' + (['Done', 'InProgress', 'Forecasted', 'New', 'Active'].includes(norm) ? norm : 'Other');
  const hay = `${i.id} ${i.title} ${i.tags.join(' ')}`.toLowerCase();
  const id = i.url ? `<a href="${esc(i.url)}" target="_blank" rel="noopener">${i.id}</a>` : i.id;
  return `<tr data-type="${esc(i.type)}" data-pull="${i.isPullIn ? 1 : 0}" data-hay="${esc(hay)}">
    <td class="id">${id}</td><td><span class="type ${esc(i.type)}">${esc(i.type)}${i.typeInferred ? '*' : ''}</span></td>
    <td>${esc(i.title)}${i.movedTo ? `<div class="moved">Carried over → now in ${esc(i.movedTo)}</div>` : i.iteration ? `<div class="dim" style="font-size:11.5px">${esc(i.iteration)}</div>` : ''}</td>
    ${hasScope ? `<td><span class="scope sc-${esc(i.scope)}">${esc(SCOPE_LABEL[i.scope] || i.scope)}</span></td>` : ''}
    <td><span class="state ${sc}">${esc(i.state)}</span></td><td>${tags || '<span class="dim">—</span>'}</td></tr>`;
}

function applyItemFilters() {
  const rows = document.querySelectorAll('#itemRows tr');
  if (!rows.length) return;
  const { q, type, pullInOnly } = state.filters;
  const needle = q.trim().toLowerCase();
  let shown = 0;
  rows.forEach((tr) => {
    const ok = (!needle || tr.dataset.hay.includes(needle)) && (!type || tr.dataset.type === type) && (!pullInOnly || tr.dataset.pull === '1');
    tr.style.display = ok ? '' : 'none';
    if (ok) shown++;
  });
  const c = document.getElementById('fcount');
  if (c) c.textContent = `${shown} of ${rows.length} items`;
}

function historyTable() {
  const rows = state.team.months.map((x) => {
    const sc = pct(x.metrics.storyCompletion), fc = pct(x.metrics.featureCompletion);
    const cell = (p) => (p === null ? '<span class="dim">—</span>' : `<span class="pct ${pctClass(p)}">${p}%</span>`);
    return `<tr data-month="${esc(x.key)}" class="${x.key === state.selectedMonth ? 'sel' : ''}"><td>${esc(x.label)}</td>
      <td>${statusPill(x.status)}</td>
      <td>${fmt(x.features.planned)} / ${fmt(x.features.done)}</td><td>${cell(fc)}</td>
      <td>${fmt(x.stories.planned)} / ${fmt(x.stories.done)}</td><td>${cell(sc)}</td>
      <td>${fmt(x.stories.pullIn)} / ${fmt(x.features.pullIn)}</td></tr>`;
  }).join('');
  return `<table class="hist"><thead><tr><th>Month</th><th>Submission</th><th>Features<br>planned / done</th><th>Feature<br>completion</th><th>Stories<br>planned / done</th><th>Story<br>completion</th><th>Pull-ins<br>stories / features</th></tr></thead><tbody>${rows}</tbody></table>`;
}

function bindEvents() {
  $app.querySelectorAll('[data-month]').forEach((el) => el.addEventListener('click', () => {
    location.hash = `#/team/${state.team.id}/${el.dataset.month}`;
  }));
  const q = document.getElementById('fq');
  if (q) {
    q.addEventListener('input', () => { state.filters.q = q.value; applyItemFilters(); });
    document.getElementById('ftype').addEventListener('change', (e) => { state.filters.type = e.target.value; applyItemFilters(); });
    document.getElementById('fpull').addEventListener('change', (e) => { state.filters.pullInOnly = e.target.checked; applyItemFilters(); });
  }
}
