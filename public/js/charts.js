import { state } from './state.js';
import { ico } from './icons.js';
import { isEmpty } from './util.js';

export function destroyCharts() {
  state.charts.forEach((c) => c.destroy());
  state.charts = [];
}

export function drawCharts(m) {
  if (typeof Chart === 'undefined') return;
  Chart.defaults.font.family = '"Inter","Segoe UI",system-ui,sans-serif';
  Chart.defaults.font.size = 12;
  Chart.defaults.color = '#586579';
  const months = state.team.months;
  const labels = months.map((x) => x.short);
  const series = (kind, key) => months.map((x) => (isEmpty(x.status) ? null : x[kind][key]));
  const legend = { position: 'bottom', labels: { usePointStyle: true, pointStyle: 'rectRounded', boxWidth: 8, boxHeight: 8, padding: 16 } };
  const tooltip = { backgroundColor: '#0b1437', padding: 10, cornerRadius: 8, titleFont: { weight: '600' } };
  const grouped = (kind) => ({
    type: 'bar',
    data: {
      labels,
      datasets: [
        { label: 'Planned', data: series(kind, 'planned'), backgroundColor: '#6366f1', borderRadius: 5, maxBarThickness: 26 },
        { label: 'Completed', data: series(kind, 'done'), backgroundColor: '#10b981', borderRadius: 5, maxBarThickness: 26 },
        { label: 'Pull-ins', data: series(kind, 'pullIn'), backgroundColor: '#f59e0b', borderRadius: 5, maxBarThickness: 26 },
      ],
    },
    options: {
      maintainAspectRatio: false,
      plugins: { legend, tooltip },
      scales: { y: { beginAtZero: true, grid: { color: '#eef1f6' }, border: { display: false }, ticks: { precision: 0 } }, x: { grid: { display: false }, border: { color: '#e2e8f0' } } },
    },
  });
  const mk = (id, cfg) => state.charts.push(new Chart(document.getElementById(id), cfg));
  mk('chStories', grouped('stories'));
  mk('chFeatures', grouped('features'));

  const stateCounts = m.itemSummary.byState;
  const names = Object.keys(stateCounts);
  const palette = { Done: '#10b981', 'In Progress': '#3b82f6', Forecasted: '#8b5cf6', New: '#06b6d4', Active: '#6366f1' };
  const fallback = ['#f59e0b', '#ec4899', '#94a3b8'];
  if (names.length) {
    mk('chStates', {
      type: 'doughnut',
      data: { labels: names, datasets: [{ data: names.map((n) => stateCounts[n]), backgroundColor: names.map((n, i) => palette[n] || fallback[i % 3]), borderWidth: 3, borderColor: '#fff' }] },
      options: { maintainAspectRatio: false, cutout: '66%', plugins: { legend, tooltip } },
    });
  } else {
    document.getElementById('chStates').parentElement.innerHTML = `<div class="empty" style="padding-top:50px"><div class="big">${ico('pie')}</div>No work items listed for this month</div>`;
  }
}
