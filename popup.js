'use strict';

const $ = id => document.getElementById(id);
const range = $('volume');
const presets = document.querySelectorAll('[data-level]');
const max = Number(range.max);
const bars = [
  9, 15, 23, 12, 19, 28, 39, 31, 44, 24, 16, 22, 14, 8, 12, 20, 32, 24, 36, 20,
  12, 17, 26, 34, 45, 37, 29, 40, 26, 17, 22, 12, 7, 14, 21, 28, 19, 35, 40, 24,
  32, 18, 12, 20, 14, 9, 17, 28, 33, 22, 38, 45, 28, 17, 23, 34, 20, 26, 13, 18, 9
].map(height => {
  const bar = document.createElement('i');
  bar.style.height = height + 'px';
  $('wave').append(bar);
  return bar;
});

let tabId;
let level = 100;
let restore = 100;
let revision = 0;
let sourceHint = '';

function notice(text) {
  $('notice').textContent = text;
  $('notice').hidden = !text;
}

function render(value, previous) {
  level = value;
  restore = previous;
  $('number').textContent = value;
  range.value = value;
  range.setAttribute('aria-valuetext', value + '%');
  $('down').disabled = value === 0;
  $('up').disabled = value === max;
  $('reset').disabled = value === 100;
  const label = value ? 'Выключить звук' : 'Вернуть звук (' + restore + '%)';
  $('mute').title = label;
  $('mute').setAttribute('aria-label', label);
  $('mute').setAttribute('aria-pressed', value === 0);
  presets.forEach(button => button.setAttribute('aria-pressed', Number(button.dataset.level) === value));
  bars.forEach((bar, i) => bar.classList.toggle('lit', i < (bars.length - 1) * value / max));
}

function request(action, params = {}) {
  return chrome.runtime.sendMessage({ target: 'worker', action, tabId, ...params });
}

async function change(value, sliding = false) {
  const current = ++revision;
  value = Math.max(0, Math.min(max, value));
  render(value, value || restore);
  notice(sourceHint);
  const state = await request('set', { level: value, sliding }).catch(() => null);
  if (current !== revision) return;
  if (state?.level != null) render(state.level, state.restore);
  else render(100, 100);
  if (!state || state.failed) {
    notice('Не удалось подключить звук. Если вкладка уже транслируется, остановите трансляцию и повторите попытку.');
  }
}

async function init() {
  render(100, 100);
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!Number.isInteger(tab?.id)) throw new Error('Missing tab');
  tabId = tab.id;
  const state = await request('get');
  if (!state || state.failed) throw new Error('Unavailable');
  const url = tab.url && new URL(tab.url);
  const site = url?.hostname?.replace(/^www\./, '');
  const isFile = url?.protocol === 'file:';
  $('host').textContent = isFile ? 'Локальный файл' : site || 'Текущая вкладка';
  $('host').title = $('host').textContent;
  render(state.level, state.restore);
  if (state.level === 100 && !isFile && !['https:', 'http:'].includes(url?.protocol)) {
    notice('Откройте вкладку с сайтом и нажмите на значок «Громче» ещё раз.');
    return;
  }
  if (tab.mutedInfo?.muted) {
    sourceHint = 'В Chrome отключён звук этой вкладки. Включите звук через меню вкладки.';
  }
  notice(sourceHint);
  $('controls').disabled = false;
}

$('down').onclick = () => change(level - 10);
$('up').onclick = () => change(level + 10);
$('mute').onclick = () => change(level === 0 ? restore : 0);
$('reset').onclick = () => change(100);
presets.forEach(button => button.onclick = () => change(Number(button.dataset.level)));
range.oninput = () => change(Number(range.value), true);
range.onchange = () => { if (Number(range.value) === 100) change(100); };

init().catch(() => notice('Не удалось открыть настройки звука. Закройте панель и откройте её снова.'));
