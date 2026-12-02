import { ico } from './icons.js';
import { esc } from './util.js';

export const $app = document.getElementById('app');
const $live = document.getElementById('live');
const $liveText = document.getElementById('liveText');
const $toast = document.getElementById('toast');

let toastTimer;
export function toast(msg) {
  $toast.innerHTML = `${ico('refresh')}<span>${esc(msg)}</span>`;
  $toast.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => $toast.classList.remove('show'), 3200);
}

export function setLive(on, text) {
  $live.className = 'live ' + (on ? 'on' : 'off');
  $liveText.textContent = text;
}
