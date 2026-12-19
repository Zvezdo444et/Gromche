'use strict';

const sessions = new Map();

function status(tabId) {
  const session = sessions.get(tabId);
  return {
    ok: true, active: !!session, count: sessions.size,
    level: session?.level ?? 100, restore: session?.restore ?? 100
  };
}

function disconnect(session) {
  clearTimeout(session.timer);
  session.stream?.getTracks().forEach(track => track.stop());
  session.context.close().catch(() => {});
}

function stop(tabId, session, notify = false) {
  if (!session || sessions.get(tabId) !== session) return;
  sessions.delete(tabId);
  disconnect(session);
  if (notify) {
    chrome.runtime.sendMessage({ target: 'worker', action: 'ended', tabId }).catch(() => {});
  }
}

function adjust(tabId, session, level, sliding) {
  clearTimeout(session.timer);
  if (level === 100) {
    if (!sliding) return stop(tabId, session);
    // Keep the stream when a drag crosses 100%. Also handle a popup that
    // disappears before it can send the final change event.
    session.timer = setTimeout(() => stop(tabId, session, true), 450);
  }
  session.level = level;
  if (level > 0) session.restore = level;
  session.gain.gain.setTargetAtTime(level / 100, session.context.currentTime, 0.012);
}

async function start({ tabId, streamId, level }) {
  if (sessions.has(tabId) || !streamId) throw new Error('Invalid capture');
  const context = new AudioContext({ latencyHint: 'interactive' });
  const session = { context, restore: 100 };
  let timeout;
  try {
    await context.audioWorklet.addModule('limiter.js');
    session.stream = await navigator.mediaDevices.getUserMedia({
      audio: { mandatory: { chromeMediaSource: 'tab', chromeMediaSourceId: streamId } },
      video: false
    });
    const [track] = session.stream.getAudioTracks();
    const source = context.createMediaStreamSource(session.stream);
    const gain = context.createGain();
    const limiter = new AudioWorkletNode(context, 'peak-limiter', {
      channelCount: 2, channelCountMode: 'explicit', outputChannelCount: [2]
    });
    Object.assign(session, { source, gain, limiter });
    gain.gain.value = Math.min(level / 100, 1);
    source.connect(gain).connect(limiter).connect(context.destination);
    const ended = () => stop(tabId, session, true);
    track.addEventListener('ended', ended);
    session.stream.addEventListener('inactive', ended);
    limiter.addEventListener('processorerror', ended);
    await Promise.race([
      context.resume(),
      new Promise((_, reject) => {
        timeout = setTimeout(() => reject(new Error('Audio unavailable')), 3000);
      })
    ]);
    if (track.readyState !== 'live' || context.state !== 'running') throw new Error('No audio');
    adjust(tabId, session, level, false);
    sessions.set(tabId, session);
  } catch (error) {
    disconnect(session);
    throw error;
  } finally {
    clearTimeout(timeout);
  }
}

async function handle(message) {
  const { action, tabId, level, sliding } = message;
  const session = sessions.get(tabId);
  if (action === 'start') await start(message);
  if (action === 'set' && session) adjust(tabId, session, level, sliding);
  if (action === 'removed') stop(tabId, session);
  return status(tabId);
}

chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (message?.target !== 'audio' || sender.id !== chrome.runtime.id) return;
  handle(message).then(reply, () => reply({ ok: false }));
  return true;
});
