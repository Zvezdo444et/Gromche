'use strict';

const popupUrl = chrome.runtime.getURL('popup.html');
const STORAGE_PREFIX = 'tab:';
const MAX_LEVEL = 500;

let queue = Promise.resolve();
function enqueue(task) {
  const result = queue.then(task);
  queue = result.catch(() => {});
  return result;
}

function storageKey(tabId) {
  return STORAGE_PREFIX + tabId;
}

async function getState(tabId) {
  const key = storageKey(tabId);
  const data = await chrome.storage.session.get(key);
  const saved = data[key];
  if (!saved || !Number.isInteger(saved.level) || saved.level < 0 || saved.level > MAX_LEVEL) {
    return { level: 100, restore: 100 };
  }
  return {
    level: saved.level,
    restore: Number.isInteger(saved.restore) && saved.restore > 0 ? saved.restore : 100
  };
}

async function saveState(tabId, state) {
  const key = storageKey(tabId);
  if (state.level === 100) {
    await chrome.storage.session.remove(key);
    return { level: 100, restore: 100 };
  }
  const saved = { level: state.level, restore: state.restore > 0 ? state.restore : 100 };
  await chrome.storage.session.set({ [key]: saved });
  return saved;
}

async function ensureContent(tabId) {
  try {
    const result = await chrome.tabs.sendMessage(tabId, { target: 'content', action: 'ping' });
    if (result?.ok) return true;
  } catch {}

  if (!chrome.scripting?.executeScript) return false;
  try {
    await chrome.scripting.executeScript({ target: { tabId, allFrames: true }, files: ['content.js'] });
    return true;
  } catch {}
  try {
    await chrome.scripting.executeScript({ target: { tabId }, files: ['content.js'] });
    return true;
  } catch {
    return false;
  }
}

async function pushToTab(tabId, message) {
  try {
    await chrome.tabs.sendMessage(tabId, message);
    return true;
  } catch {}

  if (!(await ensureContent(tabId))) return false;
  try {
    await chrome.tabs.sendMessage(tabId, message);
    return true;
  } catch {
    return false;
  }
}

async function handleGet(tabId) {
  const state = await getState(tabId);
  if (state.level !== 100) {
    const ok = await pushToTab(tabId, { target: 'content', action: 'set', level: state.level, restore: state.restore });
    if (!ok) return { ...state, failed: true };
  }
  return state;
}

async function handleSet(tabId, level) {
  const previous = await getState(tabId);
  let next;
  if (level === 100) {
    next = { level: 100, restore: 100 };
  } else {
    next = { level, restore: level > 0 ? level : previous.restore };
  }

  const ok = await pushToTab(tabId, { target: 'content', action: 'set', level: next.level, restore: next.restore });
  if (!ok) return { ...previous, failed: true };

  const saved = await saveState(tabId, next);
  return { level: saved.level, restore: saved.restore };
}

function removeTab(tabId) {
  chrome.storage.session.remove(storageKey(tabId)).catch(() => {});
}

chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (message?.target !== 'worker' || sender.id !== chrome.runtime.id) return;

  if (message.action === 'hello' && Number.isInteger(sender.tab?.id)) {
    enqueue(() => getState(sender.tab.id)).then(reply, () => reply(null));
    return true;
  }

  if (sender.url !== popupUrl) return;

  const { action, tabId, level } = message;
  if (!Number.isInteger(tabId) || tabId < 0) return;
  if (action === 'get') {
    enqueue(() => handleGet(tabId)).then(reply, () => reply({ failed: true }));
    return true;
  }
  if (action === 'set') {
    if (!Number.isInteger(level) || level < 0 || level > MAX_LEVEL) return;
    enqueue(() => handleSet(tabId, level)).then(reply, () => reply({ failed: true }));
    return true;
  }
});

chrome.tabs.onRemoved.addListener(removeTab);
chrome.tabs.onReplaced.addListener((_newTab, oldTab) => removeTab(oldTab));
