// One floating tooltip for every [data-tip] element (hover and keyboard focus).
const el = document.createElement('div');
el.id = 'tooltip';
el.setAttribute('role', 'tooltip');
document.body.appendChild(el);

function show(target) {
  el.textContent = target.dataset.tip;
  el.classList.add('show');
  const r = target.getBoundingClientRect();
  const w = el.offsetWidth;
  const h = el.offsetHeight;
  const left = Math.max(8, Math.min(r.left + r.width / 2 - w / 2, window.innerWidth - w - 8));
  const top = r.bottom + 8 + h > window.innerHeight - 8 ? r.top - h - 8 : r.bottom + 8;
  el.style.left = `${left}px`;
  el.style.top = `${Math.max(8, top)}px`;
}

const hide = () => el.classList.remove('show');
const tipOf = (e) => (e.target.closest ? e.target.closest('[data-tip]') : null);

document.addEventListener('mouseover', (e) => { const t = tipOf(e); if (t) show(t); });
document.addEventListener('mouseout', (e) => { if (tipOf(e)) hide(); });
document.addEventListener('focusin', (e) => { const t = tipOf(e); if (t) show(t); });
document.addEventListener('focusout', (e) => { if (tipOf(e)) hide(); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') hide(); });
window.addEventListener('scroll', hide, { passive: true });
window.addEventListener('hashchange', hide);
