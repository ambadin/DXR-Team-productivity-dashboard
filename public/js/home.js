import { state } from './state.js';
import { $app } from './dom.js';
import { ico, statusPill, STATUS_LABEL } from './icons.js';
import { esc, periodText } from './util.js';

const monthRec = (team, key) => team.submission.find((s) => s.key === key);
const currentStatus = (team) => (monthRec(team, state.meta.currentMonth) || { status: 'not_submitted' }).status;

export function renderHome() {
  const { teams, months, currentMonth } = state.meta;
  const cur = months.find((m) => m.key === currentMonth);
  const counts = { all: teams.length, submitted: 0, partial: 0, not_submitted: 0, not_connected: 0 };
  teams.forEach((t) => counts[currentStatus(t)]++);

  const chip = (key, label, dot) => `<button class="chip ${state.home.status === key ? 'on' : ''}" data-status="${key}">${dot ? `<span class="sw" style="background:${dot}"></span>` : ''}${label}<b>${counts[key]}</b></button>`;

  $app.innerHTML = `
    <section class="page-head">
      <div>
        <h1>Teams</h1>
      </div>
      <label class="search">${ico('search')}<input id="hq" type="search" placeholder="Search teams…" aria-label="Search teams" value="${esc(state.home.q)}" /></label>
    </section>
    <div class="filters">
      ${chip('all', 'All teams')}
      ${chip('submitted', 'Submitted', '#10b981')}
      ${chip('partial', 'Partial', '#f59e0b')}
      ${chip('not_submitted', 'Not submitted', '#f43f5e')}
      ${counts.not_connected ? chip('not_connected', 'Not connected', '#94a3b8') : ''}
      <span class="period">${ico('calendar')} Status for <b>${esc(cur ? cur.label : '')}</b>${cur && cur.period ? ` <span class="dim">(${esc(periodText(cur.period))})</span>` : ''}</span>
    </div>
    <section class="team-grid" id="teamGrid"></section>
    <div class="legend">
      <span><i style="background:#10b981"></i>Submitted — a plan was frozen for the sprints</span>
      <span><i style="background:#f59e0b"></i>Partial — work exists but nothing was planned</span>
      <span><i style="background:#f43f5e"></i>Not submitted</span>
      ${counts.not_connected ? '<span><i style="background:#cbd5e1"></i>Not connected — team not yet linked to TFS</span>' : ''}
    </div>`;
  renderGrid();

  $app.querySelectorAll('.chip').forEach((el) => el.addEventListener('click', () => { state.home.status = el.dataset.status; renderHome(); }));
  document.getElementById('hq').addEventListener('input', (e) => { state.home.q = e.target.value; renderGrid(); });
}

function renderGrid() {
  const { teams, currentMonth, months } = state.meta;
  const curShort = (months.find((m) => m.key === currentMonth) || {}).short || '';
  const q = state.home.q.trim().toLowerCase();
  const list = teams.filter((t) => (state.home.status === 'all' || currentStatus(t) === state.home.status) && (!q || t.name.toLowerCase().includes(q)));
  const grid = document.getElementById('teamGrid');
  if (!list.length) {
    grid.innerHTML = `<div class="card empty" style="grid-column:1/-1"><div class="big">${ico('search')}</div><h3>No teams match</h3><p>Try a different filter or search term.</p></div>`;
    return;
  }
  grid.innerHTML = list.map((t, i) => {
    const st = currentStatus(t);
    return `
    <a class="tile" href="#/team/${esc(t.id)}" style="--c1:${esc(t.colors[0])};--c2:${esc(t.colors[1])};animation-delay:${i * 35}ms">
      <div class="tile-top"><div class="team-ico">${ico(t.icon)}</div>${statusPill(st)}</div>
      <div><h3>${esc(t.name)}</h3><div class="sub">${esc(curShort)} data: ${STATUS_LABEL[st].toLowerCase()}</div></div>
      <div class="strip">${t.submission.map((s) => `<div class="mini st-${esc(s.status)} ${s.key === currentMonth ? 'now' : ''}" title="${esc(s.label)} — ${STATUS_LABEL[s.status]}"><i></i>${esc(s.short)}</div>`).join('')}</div>
      <div class="tile-foot"><span>View details</span>${ico('arrowRight')}</div>
    </a>`;
  }).join('');
}
