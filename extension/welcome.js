/* Welcome page: OS tabs and a live "is the helper installed?" check. */
(() => {
  'use strict';

  const API = globalThis.browser;

  const tabs = Array.from(document.querySelectorAll('[role="tab"]'));
  function selectTab(tab) {
    for (const other of tabs) {
      const selected = other === tab;
      other.setAttribute('aria-selected', String(selected));
      document.getElementById(other.getAttribute('aria-controls')).hidden = !selected;
    }
  }
  for (const tab of tabs) tab.addEventListener('click', () => selectTab(tab));

  const platform = (navigator.platform || '').toLowerCase();
  const isAndroid = /android/i.test(navigator.userAgent || '');
  if (isAndroid) selectTab(document.getElementById('tab-android'));
  else if (platform.includes('win')) selectTab(document.getElementById('tab-windows'));
  else if (platform.includes('linux')) selectTab(document.getElementById('tab-linux'));

  const item = document.getElementById('check-helper');
  const text = document.getElementById('check-helper-text');
  const mark = item.querySelector('.mark');

  function show(kind, symbol, message) {
    item.className = kind;
    mark.textContent = symbol;
    text.textContent = message;
  }

  async function check() {
    show('', '…', 'Checking the helper program on this computer…');
    let status = null;
    try {
      status = await API.runtime.sendMessage({ type: 'dualsubs:translator-status' });
    } catch {
      status = null;
    }
    if (!status) {
      show('bad', '!', 'Could not check. Reload this page and try again.');
    } else if (status.remote) {
      if (status.connected) show('ok', '✓', `Connected to the translator on your computer (${status.address}). You're all set.`);
      else if (status.address) show('bad', '✗', status.error || "Can't reach your computer right now.");
      else show('bad', '✗', 'Not connected yet. Follow the Android steps below, then connect from the Dual Subs panel.');
    } else if (status.state === 'running' && status.providerError) {
      show('warn', '!', `The helper is installed, but the translator reports a problem: ${status.providerError}`);
    } else if (status.state === 'running') {
      show('ok', '✓', 'The helper is installed and running. You are all set.');
    } else if (status.nativeAvailable === false) {
      show('bad', '✗', 'The helper is not installed yet. Follow the one-time setup below.');
    } else {
      show('ok', '✓', 'The helper is installed. Press Start in the Dual Subs panel when you want to watch.');
    }
  }

  // Language chooser (saved straight into the add-on's settings).
  const C = globalThis.DualSubsCommon;
  const selectA = document.getElementById('w-lang-a');
  const selectB = document.getElementById('w-lang-b');
  const saved = document.getElementById('w-lang-saved');
  let settings = C.normalize(null);

  for (const select of [selectA, selectB]) {
    for (const language of C.LANGUAGES) {
      const option = document.createElement('option');
      option.value = language.code;
      option.textContent = `${language.flag} ${language.native}${language.native !== language.name ? ` (${language.name})` : ''}`;
      select.appendChild(option);
    }
  }

  API.storage.local.get('settings').then((stored) => {
    settings = C.normalize(stored.settings);
    selectA.value = settings.langA;
    selectB.value = settings.langB;
  });

  async function savePair(a, b, changed) {
    if (a === b) {
      if (changed === 'a') b = settings.langA;
      else a = settings.langB;
    }
    const stored = await API.storage.local.get('settings');
    settings = C.normalize({ ...C.normalize(stored.settings), langA: a, langB: b, source: 'auto' });
    await API.storage.local.set({ settings });
    selectA.value = settings.langA;
    selectB.value = settings.langB;
    saved.textContent = `Saved: ${C.languageInfo(settings.langA).name} ↔ ${C.languageInfo(settings.langB).name}. If a language pack is missing, the panel offers to download it.`;
  }

  selectA.addEventListener('change', () => savePair(selectA.value, settings.langB, 'a'));
  selectB.addEventListener('change', () => savePair(settings.langA, selectB.value, 'b'));
  document.getElementById('w-swap').addEventListener('click', () => savePair(settings.langB, settings.langA));

  document.getElementById('recheck').addEventListener('click', check);
  try {
    document.getElementById('version').textContent = `v${API.runtime.getManifest().version}`;
  } catch {
    // Ignore.
  }
  check();
})();
