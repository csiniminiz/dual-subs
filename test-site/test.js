(() => {
  'use strict';

  const video = document.getElementById('video');
  const domCaption = document.getElementById('dom-caption');
  const manualDemo = document.getElementById('manual-demo');
  const playButton = document.getElementById('btn-play');

  const buttons = {
    de: document.getElementById('btn-de'),
    en: document.getElementById('btn-en'),
    off: document.getElementById('btn-off'),
    dom: document.getElementById('btn-dom'),
    shadow: document.getElementById('btn-shadow'),
  };

  // A web component that renders its captions inside a shadow root, like
  // many modern players (media-chrome, Mux, Vidstack, Apple TV+).
  const shadowHost = document.getElementById('shadow-host');
  const shadowRoot = shadowHost.attachShadow({ mode: 'open' });
  shadowRoot.innerHTML = `
    <style>
      :host { position: absolute; left: 0; right: 0; bottom: 9%; display: flex; justify-content: center; pointer-events: none; }
      :host([hidden]) { display: none; }
      .subtitle-line { padding: .1em .4em; background: rgba(0,0,0,.6); color: #fff; font: 600 24px/1.3 system-ui, sans-serif; }
    </style>
    <div class="subtitle-line" aria-live="polite"></div>`;
  const shadowLine = shadowRoot.querySelector('.subtitle-line');

  const debug = {
    status: document.getElementById('dbg-status'),
    source: document.getElementById('dbg-source'),
    original: document.getElementById('dbg-original'),
    translation: document.getElementById('dbg-translation'),
    hidden: document.getElementById('dbg-hidden'),
    tracks: document.getElementById('dbg-tracks'),
    provider: document.getElementById('dbg-provider'),
    prefetch: document.getElementById('dbg-prefetch'),
  };

  const german = [
    ['Hallo und willkommen zu dieser Demo.', 0.4, 4.4],
    ['Heute zeigen wir dir, wie duale Untertitel funktionieren.', 4.4, 8.4],
    ['Die Übersetzung läuft vollständig auf deinem Gerät.', 8.4, 12.4],
    ['Viel Spaß beim Anschauen!', 12.4, 15.7],
  ];

  const english = [
    ['Hello and welcome to this demo.', 0.4, 4.4],
    ['Today we will show you how dual subtitles work.', 4.4, 8.4],
    ['The translation runs entirely on your device.', 8.4, 12.4],
    ['Enjoy watching!', 12.4, 15.7],
  ];

  const domLines = [
    'Guten Abend. Was möchtest du trinken?',
    'Good evening. What would you like to drink?',
    'Ich nehme ein Glas Wasser, bitte.',
    'I will have a glass of water, please.',
  ];

  let domTimer = 0;
  let domIndex = 0;

  const deTrack = video.addTextTrack('subtitles', 'Deutsch', 'de');
  const enTrack = video.addTextTrack('subtitles', 'English', 'en');
  deTrack.mode = 'showing';
  enTrack.mode = 'disabled';

  addCues(deTrack, german);
  addCues(enTrack, english);

  video.src = makeSilentWav(16);
  video.loop = true;
  video.muted = true;
  video.addEventListener('loadedmetadata', () => {
    video.play().then(updatePlayButton).catch(() => {
      playButton.textContent = 'Play';
    });
  });
  video.addEventListener('play', updatePlayButton);
  video.addEventListener('pause', updatePlayButton);
  updatePlayButton();

  buttons.de.addEventListener('click', () => showTrack('de'));
  buttons.en.addEventListener('click', () => showTrack('en'));
  buttons.off.addEventListener('click', () => showTrack('off'));
  buttons.dom.addEventListener('click', () => showDomDemo());
  buttons.shadow.addEventListener('click', () => showShadowDemo());
  playButton.addEventListener('click', () => {
    if (video.paused) video.play().catch(() => {});
    else video.pause();
  });

  document.getElementById('btn-manual').addEventListener('click', () => {
    manualDemo.hidden = !manualDemo.hidden;
  });

  document.getElementById('btn-pick').addEventListener('click', async () => {
    manualDemo.hidden = false;
    await globalThis.testDualSubsMessage({ type: 'dualsubs:pick' });
  });

  document.getElementById('btn-clear-pick').addEventListener('click', async () => {
    await globalThis.testDualSubsMessage({ type: 'dualsubs:clear-picker' });
    manualDemo.hidden = true;
  });

  document.addEventListener('dualsubs:debug', (event) => {
    const detail = event.detail || {};
    debug.status.textContent = detail.status || (detail.pending ? 'Translating…' : detail.original ? 'Caption visible' : 'No caption');
    debug.status.className = detail.status ? 'bad' : detail.original ? 'ok' : '';
    debug.source.textContent = detail.original ? `${detail.sourceType || '?'} · ${String(detail.sourceLang).toUpperCase()} → ${String(detail.targetLang).toUpperCase()}` : '—';
    debug.original.textContent = detail.original || '—';
    debug.translation.textContent = detail.translation || (detail.pending ? '…' : '—');
    debug.hidden.textContent = String(detail.hiddenNative ?? '—');
    debug.tracks.textContent = String(detail.managedTracks ?? '—');
    debug.provider.textContent = detail.provider || '—';
    debug.prefetch.textContent = detail.prefetching
      ? `${detail.prefetchQueue || 0} queued · running`
      : `${detail.prefetchQueue || 0} queued`;
  });

  function addCues(track, lines) {
    for (const [text, start, end] of lines) {
      try {
        const cue = new VTTCue(start, end, text);
        cue.snapToLines = true;
        track.addCue(cue);
      } catch (error) {
        console.error(error);
      }
    }
  }

  function showTrack(which) {
    stopDomDemo();
    domCaption.hidden = true;
    if (which === 'de') {
      deTrack.mode = 'showing';
      enTrack.mode = 'disabled';
      setActive(buttons.de);
    } else if (which === 'en') {
      enTrack.mode = 'showing';
      deTrack.mode = 'disabled';
      setActive(buttons.en);
    } else {
      deTrack.mode = 'disabled';
      enTrack.mode = 'disabled';
      setActive(buttons.off);
    }
  }

  function showDomDemo() {
    deTrack.mode = 'disabled';
    enTrack.mode = 'disabled';
    setActive(buttons.dom);
    stopDomDemo();
    domCaption.hidden = false;
    domCaption.textContent = domLines[domIndex % domLines.length];
    domIndex += 1;
    domTimer = setInterval(() => {
      domCaption.textContent = domLines[domIndex % domLines.length];
      domIndex += 1;
    }, 3400);
  }

  function showShadowDemo() {
    deTrack.mode = 'disabled';
    enTrack.mode = 'disabled';
    setActive(buttons.shadow);
    stopDomDemo();
    domCaption.hidden = true;
    shadowHost.hidden = false;
    shadowLine.textContent = domLines[domIndex % domLines.length];
    domIndex += 1;
    domTimer = setInterval(() => {
      shadowLine.textContent = domLines[domIndex % domLines.length];
      domIndex += 1;
    }, 3400);
  }

  function stopDomDemo() {
    if (domTimer) clearInterval(domTimer);
    domTimer = 0;
    if (shadowHost) shadowHost.hidden = true;
  }

  function setActive(button) {
    for (const candidate of Object.values(buttons)) candidate.classList.toggle('active', candidate === button);
  }

  function updatePlayButton() {
    playButton.textContent = video.paused ? 'Play' : 'Pause';
  }

  function makeSilentWav(seconds) {
    const sampleRate = 8000;
    const samples = Math.floor(seconds * sampleRate);
    const buffer = new ArrayBuffer(44 + samples);
    const view = new DataView(buffer);

    writeString(view, 0, 'RIFF');
    view.setUint32(4, 36 + samples, true);
    writeString(view, 8, 'WAVE');
    writeString(view, 12, 'fmt ');
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);
    view.setUint16(22, 1, true);
    view.setUint32(24, sampleRate, true);
    view.setUint32(28, sampleRate, true);
    view.setUint16(32, 1, true);
    view.setUint16(34, 8, true);
    writeString(view, 36, 'data');
    view.setUint32(40, samples, true);

    new Uint8Array(buffer, 44).fill(128);
    return URL.createObjectURL(new Blob([buffer], { type: 'audio/wav' }));
  }

  function writeString(view, offset, value) {
    for (let i = 0; i < value.length; i += 1) {
      view.setUint8(offset + i, value.charCodeAt(i));
    }
  }
})();
