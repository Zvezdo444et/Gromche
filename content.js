'use strict';

(() => {
  if (globalThis.__gromcheContentLoaded) return;
  globalThis.__gromcheContentLoaded = true;

  const MAX_LEVEL = 500;
  const MEDIA_EVENTS = ['loadstart', 'loadedmetadata', 'durationchange', 'play', 'playing', 'canplay'];

  let level = 100;
  let context = null;
  let gain = null;
  let limiter = null;
  let graphPromise = null;
  let routeMode = null;
  let directTimer = 0;
  let observer = null;
  let receivedCommand = false;

  const attached = new WeakSet();
  const watched = new WeakSet();

  function clampLevel(value) {
    const number = Number(value);
    if (!Number.isFinite(number)) return null;
    return Math.max(0, Math.min(MAX_LEVEL, Math.round(number)));
  }

  function mediaList() {
    try {
      return document.querySelectorAll('video, audio');
    } catch {
      return [];
    }
  }

  function hasMedia() {
    return mediaList().length > 0;
  }

  function isSafeSource(el) {
    if (el.mediaKeys) return false;
    if (el.srcObject) return true;
    const src = el.currentSrc || el.src;
    if (!src) return false;
    try {
      const url = new URL(src, location.href);
      if (url.protocol === 'blob:' || url.protocol === 'data:') return true;
      if (url.origin === location.origin) return true;
      return !!el.crossOrigin;
    } catch {
      return false;
    }
  }

  function attach(el) {
    if (!context || !gain || attached.has(el)) return;
    if (context.state !== 'running' || !isSafeSource(el)) return;
    try {
      const source = context.createMediaElementSource(el);
      source.connect(gain);
      attached.add(el);
    } catch {
      // Another extension or the page may already own this media element.
    }
  }

  function watch(el) {
    if (watched.has(el)) return;
    watched.add(el);
    for (const name of MEDIA_EVENTS) {
      el.addEventListener(name, () => onMediaEvent(el), { passive: true });
    }
  }

  function onMediaEvent(el) {
    if (level === 100) return;
    watch(el);
    if (!context) {
      activateGraph();
      return;
    }
    if (context.state === 'running') attach(el);
    else resumeAudio();
  }

  function scanMedia() {
    if (level === 100) return;
    for (const el of mediaList()) {
      watch(el);
      if (context && context.state === 'running') attach(el);
    }
  }

  function stopObserving() {
    if (observer) {
      observer.disconnect();
      observer = null;
    }
  }

  function startObserving() {
    if (observer) return;
    if (!document.documentElement) {
      document.addEventListener('DOMContentLoaded', startObserving, { once: true });
      return;
    }
    scanMedia();
    observer = new MutationObserver(records => {
      if (level === 100) return;
      let found = false;
      for (const record of records) {
        for (const node of record.addedNodes) {
          if (node.nodeType !== Node.ELEMENT_NODE) continue;
          if (node.matches?.('video, audio')) {
            watch(node);
            found = true;
          }
          const nested = node.querySelectorAll?.('video, audio');
          if (nested?.length) {
            for (const el of nested) watch(el);
            found = true;
          }
        }
      }
      if (!found) return;
      if (!context) activateGraph();
      else scanMedia();
    });
    observer.observe(document.documentElement, { childList: true, subtree: true });
  }

  function setGain(value, immediate) {
    if (!context || !gain) return;
    const target = value / 100;
    const now = context.currentTime;
    if (immediate) gain.gain.setValueAtTime(target, now);
    else gain.gain.setTargetAtTime(target, now, 0.012);
  }

  function switchToDirect() {
    if (!context || !gain || routeMode === 'direct') return;
    try {
      gain.disconnect();
    } catch {}
    if (limiter) {
      try {
        limiter.disconnect();
      } catch {}
    }
    gain.connect(context.destination);
    routeMode = 'direct';
  }

  function switchToLimited() {
    clearTimeout(directTimer);
    directTimer = 0;
    if (!context || !gain || !limiter || routeMode === 'limited') return;
    try {
      gain.disconnect();
    } catch {}
    try {
      limiter.disconnect();
    } catch {}
    gain.connect(limiter);
    limiter.connect(context.destination);
    routeMode = 'limited';
  }

  function applyRouting() {
    if (!context || !gain) return;
    if (level > 100 && limiter) {
      switchToLimited();
      return;
    }
    if (routeMode === 'limited' && level <= 100) {
      clearTimeout(directTimer);
      directTimer = setTimeout(() => {
        directTimer = 0;
        if (level <= 100) switchToDirect();
      }, 150);
      return;
    }
    switchToDirect();
  }

  function resumeAudio() {
    if (context && context.state === 'suspended') {
      context.resume().catch(() => {});
    }
  }

  function makeCompressor(ctx) {
    const compressor = ctx.createDynamicsCompressor();
    compressor.threshold.value = -1;
    compressor.knee.value = 0;
    compressor.ratio.value = 20;
    compressor.attack.value = 0.003;
    compressor.release.value = 0.25;
    return compressor;
  }

  function ensureGraph() {
    if (graphPromise) return graphPromise;
    const AudioCtor = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtor) return Promise.reject(new Error('Web Audio unavailable'));

    let ctx;
    try {
      ctx = new AudioCtor({ latencyHint: 'interactive' });
    } catch {
      ctx = new AudioCtor();
    }
    context = ctx;
    gain = ctx.createGain();
    gain.gain.value = level / 100;

    ctx.addEventListener('statechange', () => {
      if (level !== 100 && ctx.state === 'running') scanMedia();
    });

    const resumeOnGesture = () => {
      if (level !== 100) resumeAudio();
    };
    window.addEventListener('pointerdown', resumeOnGesture, true);
    window.addEventListener('keydown', resumeOnGesture, true);

    graphPromise = (async () => {
      let node = null;
      try {
        if (ctx.audioWorklet && typeof AudioWorkletNode === 'function') {
          await ctx.audioWorklet.addModule(chrome.runtime.getURL('limiter.js'));
          node = new AudioWorkletNode(ctx, 'peak-limiter', {
            channelCount: 2,
            channelCountMode: 'explicit',
            outputChannelCount: [2]
          });
        }
      } catch {
        node = null;
      }
      if (!node) {
        try {
          node = makeCompressor(ctx);
        } catch {
          node = null;
        }
      }
      limiter = node;
      applyRouting();
      resumeAudio();
    })().catch(error => {
      graphPromise = null;
      throw error;
    });

    return graphPromise;
  }

  function activateGraph() {
    if (level === 100) return;
    if (context && gain) {
      setGain(level, false);
      applyRouting();
      resumeAudio();
      if (context.state === 'running') scanMedia();
      return;
    }
    ensureGraph().then(() => {
      if (!context || !gain) return;
      if (level === 100) {
        setGain(100, true);
        applyRouting();
        return;
      }
      setGain(level, true);
      applyRouting();
      resumeAudio();
      if (context.state === 'running') scanMedia();
    }).catch(() => {});
  }

  function applyLevel(nextLevel) {
    const value = clampLevel(nextLevel);
    if (value === null) return;
    level = value;

    if (level === 100) {
      if (context && gain) {
        setGain(100, false);
        applyRouting();
      }
      stopObserving();
      return;
    }

    startObserving();
    if (context && gain) {
      activateGraph();
    } else if (hasMedia()) {
      activateGraph();
    }
  }

  chrome.runtime.onMessage.addListener((message, sender, reply) => {
    if (sender.id !== chrome.runtime.id || message?.target !== 'content') return;
    if (message.action === 'ping') {
      reply({ ok: true });
      return;
    }
    if (message.action === 'set') {
      receivedCommand = true;
      applyLevel(message.level);
      reply({ ok: true });
    }
  });

  chrome.runtime.sendMessage({ target: 'worker', action: 'hello' })
    .then(state => {
      if (!receivedCommand && state && state.level != null) applyLevel(state.level);
    })
    .catch(() => {});
})();
