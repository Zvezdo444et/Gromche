'use strict';

const popupUrl = chrome.runtime.getURL('popup.html');
const audioUrl = chrome.runtime.getURL('audio.html');
const normal = { level: 100, restore: 100 };

// The offscreen document owns the streams and survives worker suspension.
// Serialize requests so that opening and closing the last stream cannot race.
let queue = Promise.resolve();
function enqueue(task) {
  const result = queue.then(task);
  queue = result.catch(() => {});
  return result;
}

async function hasAudioPage() {
  const pages = await chrome.runtime.getContexts({
    contextTypes: ['OFFSCREEN_DOCUMENT'], documentUrls: [audioUrl]
  });
  return pages.length > 0;
}

async function audio(action, tabId, extra = {}) {
  const result = await chrome.runtime.sendMessage({ target: 'audio', action, tabId, ...extra });
  if (!result?.ok) throw new Error('Audio request failed');
  return result;
}

async function updateBadge(tabId, level) {
  const text = level === 100 ? '' : level + '%';
  try {
    if (text) await chrome.action.setBadgeBackgroundColor({ tabId, color: '#356329' });
    await chrome.action.setBadgeText({ tabId, text });
  } catch {
    // The target may have closed while Chrome was updating its badge.
  }
}

async function handle({ action, tabId, level, sliding }) {
  const change = action === 'set';
  const needStream = change && level !== 100;
  const open = await hasAudioPage();
  if (!open && !needStream) {
    if (action !== 'removed') await updateBadge(tabId, 100);
    return normal;
  }
  if (!open) {
    await chrome.offscreen.createDocument({
      url: 'audio.html',
      reasons: ['USER_MEDIA'],
      justification: 'Обработка и воспроизведение звука выбранных вкладок после закрытия панели.'
    });
  }

  let state;
  try {
    if (open) state = await audio(action, tabId, { level, sliding });
    if (needStream && !state?.active) {
      const tab = await chrome.tabs.get(tabId);
      if (!tab.active) throw new Error('Inactive tab');
      const streamId = await chrome.tabCapture.getMediaStreamId({ targetTabId: tabId });
      state = await audio('start', tabId, { level, streamId });
    }
  } catch {
    // A competing capture or a protected page can prevent startup. Keep
    // unrelated sessions intact, and report only the actual current level.
    state = await audio('get', tabId);
    state.failed = true;
  }
  if (action !== 'removed') await updateBadge(tabId, state.level);
  if (!state.count) await chrome.offscreen.closeDocument().catch(() => {});
  return { level: state.level, restore: state.restore, failed: !!state.failed };
}

chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (message?.target !== 'worker' || sender.id !== chrome.runtime.id) return;
  const { action, tabId, level } = message;
  if (!Number.isInteger(tabId) || tabId < 0) return;
  if (sender.url === audioUrl && action === 'ended') {
    enqueue(() => handle({ action: 'get', tabId })).then(reply, () => reply(null));
    return true;
  }
  if (sender.url !== popupUrl || !['get', 'set'].includes(action)) return;
  if (action === 'set' && (!Number.isInteger(level) || level < 0 || level > 500)) return;
  enqueue(() => handle(message)).then(reply, () => reply({ failed: true }));
  return true;
});

function removeTab(tabId) {
  enqueue(() => handle({ action: 'removed', tabId }));
}
chrome.tabs.onRemoved.addListener(removeTab);
chrome.tabs.onReplaced.addListener((_newTab, oldTab) => removeTab(oldTab));
