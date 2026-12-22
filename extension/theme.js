/* Applies the chosen color mode (Auto / Light / Dark) to extension pages.
 * Loaded first in <head> so the page never flashes in the wrong colors. */
(() => {
  'use strict';
  const KEY = 'dualsubs-theme';
  const media = globalThis.matchMedia ? globalThis.matchMedia('(prefers-color-scheme: dark)') : null;
  let choice = 'auto';

  function apply() {
    const dark = choice === 'dark' || (choice === 'auto' && media && media.matches);
    document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  }

  function set(value) {
    choice = value === 'light' || value === 'dark' ? value : 'auto';
    try {
      localStorage.setItem(KEY, choice);
    } catch {
      // Ignore: storage can be unavailable.
    }
    apply();
  }

  try {
    choice = localStorage.getItem(KEY) || 'auto';
  } catch {
    choice = 'auto';
  }
  apply();
  if (media && media.addEventListener) media.addEventListener('change', apply);

  // The setting itself lives in the extension's settings.
  const API = globalThis.browser;
  if (API && API.storage && API.storage.local) {
    API.storage.local
      .get('settings')
      .then((stored) => set(stored && stored.settings && stored.settings.theme))
      .catch(() => {});
    if (API.storage.onChanged) {
      API.storage.onChanged.addListener((changes) => {
        if (changes.settings && changes.settings.newValue) set(changes.settings.newValue.theme);
      });
    }
  }

  globalThis.DualSubsTheme = { set };
})();
