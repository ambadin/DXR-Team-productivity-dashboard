import { state } from './state.js';
import { $app, toast, setLive } from './dom.js';
import { ico } from './icons.js';
import { api, esc, stamp } from './util.js';
import { renderHome } from './home.js';
import { renderTeam } from './team.js';
import { destroyCharts } from './charts.js';
import './tooltip.js';

function parseRoute() {
  const parts = location.hash.replace(/^#\/?/, '').split('/').filter(Boolean);
  if (parts[0] === 'team' && parts[1]) return { name: 'team', id: parts[1], month: parts[2] || null };
  return { name: 'home' };
}

async function route() {
  destroyCharts();
  const r = parseRoute();
  // Only jump to the top when navigating to a different page, not when switching months within a team.
  const routeKey = r.name === 'team' ? 'team:' + r.id : 'home';
  if (routeKey !== state.routeKey) window.scrollTo({ top: 0 });
  state.routeKey = routeKey;
  try {
    state.meta = await api('/api/meta');
    if (r.name === 'team') {
      if (!state.team || state.team.id !== r.id) state.filters = { q: '', type: '', pullInOnly: false };
      state.team = await api('/api/teams/' + encodeURIComponent(r.id));
      const keys = state.team.months.map((m) => m.key);
      state.selectedMonth = keys.includes(r.month) ? r.month : state.meta.currentMonth;
      renderTeam();
    } else {
      state.team = null;
      renderHome();
    }
  } catch (err) {
    $app.innerHTML = `<div class="card empty"><div class="big">${ico('alert')}</div><h3>Could not load data</h3><p>${esc(err.message)}</p></div>`;
  }
}

const asOf = () => (state.meta ? 'Data as of ' + stamp(state.meta.loadedAt) : 'Connected');

function connect() {
  const es = new EventSource('/api/events');
  es.addEventListener('hello', () => setLive(true, asOf()));
  es.addEventListener('update', async (e) => {
    state.meta = await api('/api/meta');
    setLive(true, asOf());
    toast('Dashboard data updated');
    const r = parseRoute();
    const y = window.scrollY;
    if (r.name === 'team') {
      try {
        state.team = await api('/api/teams/' + encodeURIComponent(r.id));
        renderTeam();
      } catch (_) { /* keep current view */ }
    } else renderHome();
    window.scrollTo({ top: y });
  });
  es.addEventListener('error', (e) => { if (e.data) toast(JSON.parse(e.data).message); });
  es.onerror = () => setLive(false, 'Reconnecting…');
  es.onopen = () => setLive(true, asOf());
}

window.addEventListener('hashchange', route);
api('/api/meta').then((m) => { state.meta = state.meta || m; setLive(true, asOf()); }).catch(() => {});
route();
connect();
