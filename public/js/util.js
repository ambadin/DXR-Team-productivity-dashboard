export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const fmt = (v) => (v === null || v === undefined ? '—' : v);
export const pct = (v) => (v === null || v === undefined ? null : Math.round(v * 100));
export const pctClass = (p) => (p === null ? 'dim' : p >= 90 ? 'good' : p >= 70 ? 'mid' : 'bad');
export const isEmpty = (status) => status === 'not_submitted' || status === 'not_connected';

const fmtDay = (iso) => new Date(iso + 'T00:00:00').toLocaleDateString([], { day: 'numeric', month: 'short' });
export const periodText = (p) => (p ? `${fmtDay(p.start)} – ${fmtDay(p.end)}${p.inProgress ? ' · in progress' : ''}` : '');
export const stamp = (iso) => new Date(iso).toLocaleString([], { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });

export async function api(path) {
  const res = await fetch(path);
  if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || res.statusText);
  return res.json();
}
