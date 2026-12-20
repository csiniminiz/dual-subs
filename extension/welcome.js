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
  if (platform.includes('win')) selectTab(document.getElementById('tab-windows'));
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
    } else if (status.state === 'running' && status.providerError) {
      show('warn', '!', "The helper is installed, but the translation engine isn't. Run the installer again.");
    } else if (status.state === 'running') {
      show('ok', '✓', 'The helper is installed and running. You are all set.');
    } else if (status.nativeAvailable === false) {
      show('bad', '✗', 'The helper is not installed yet. Follow the one-time setup below.');
    } else {
      show('ok', '✓', 'The helper is installed. Press Start in the Dual Subs panel when you want to watch.');
    }
  }

  document.getElementById('recheck').addEventListener('click', check);
  try {
    document.getElementById('version').textContent = `v${API.runtime.getManifest().version}`;
  } catch {
    // Ignore.
  }
  check();
})();
