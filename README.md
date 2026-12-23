# Gromche

**English** | [Русский](README.ru.md)

![Manifest V3](https://img.shields.io/badge/Manifest-V3-orange?style=flat-square) ![Chrome](https://img.shields.io/badge/Chrome-116%2B-blue?style=flat-square)

Gromche (Громче) is a small Chrome extension that lets you change the volume of a single tab. You can turn a quiet video up to 200% and keep music at 50% in another tab, even if both tabs are on the same site.

## Features

- **Per-tab volume** — use the slider to set a level from 0 to 500%, or adjust it in 10-point steps with the − and + buttons.
- **Presets** — switch to 100%, 150%, 200% or 300% in one click.
- **Mute** — click the speaker to mute the tab. Click again to restore the previous volume.
- **Peak limiter** — reduces the gain on loud peaks to keep the boosted signal from clipping.
- **Fullscreen-safe** — processes the page's own audio with Web Audio, so native video fullscreen keeps working without a capture indicator.

## Installation and usage

1. Download [Gromche.zip](https://github.com/Zvezdo444et/Gromche/releases/latest/download/Gromche.zip) from the [latest release](https://github.com/Zvezdo444et/Gromche/releases/latest) and extract it to a folder you can keep.
2. Open `chrome://extensions` in Chrome 116 or later and enable **Developer mode**.
3. Click **Load unpacked** and select the folder containing `manifest.json`.
4. Pin **Громче** in the Extensions menu. Open the tab you want to adjust and click the green waveform icon.

The controls are in Russian. Try **150%** for a quiet video. The level stays with the tab when you close the popup or switch tabs. Click **Сброс** (Reset) or select **100%** to stop processing and restore normal playback.

## How it works

Gromche injects a content script into pages and processes the page's own `<video>` and `<audio>` elements with the Web Audio API. Each media element is routed through a gain node and, above 100%, a peak limiter. The chosen level is stored per tab in `chrome.storage.session`, so playback continues after the popup closes.

Because the extension does not use `chrome.tabCapture`, Chrome's native fullscreen keeps working and no capture indicator appears. Gromche processes audio locally, never records or uploads it, and does not use the microphone or capture video. Media from cross-origin sources without CORS and DRM-protected media is left untouched so sound is never lost.

## Running from source

Clone this repository and load its root folder using **Load unpacked**. There is no build step or dependency to install.
