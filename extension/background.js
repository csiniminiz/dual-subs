/* Firefox background page: settings, badge, keyboard shortcut, and the bridge
 * to the local translation HTTP service. */
(() => {
  'use strict';

  const API = globalThis.browser;
  const { DEFAULTS, normalize, isSupported } = globalThis.DualSubsCommon;
  const NATIVE_HOST = 'dual_subs_translator';

  const translationCache = new Map(); // key -> { translation, provider, model }
  const MAX_CACHE = 600;

  // Current-cue requests go to priority 0, prefetched future cues to 10.
  // Only one HTTP translation is in flight at a time so a prefetch cannot
  // create a long queue ahead of the line that is on screen right now.
  const translationJobs = [];
  let translationJobSeq = 0;
  let translationJobRunning = false;
  let activePrefetchController = null;
  let lastProvider = '';

  async function readSettings() {
    const stored = await API.storage.sync.get('settings');
    return normalize(stored.settings);
  }

  async function updateBadge() {
    try {
      const settings = await readSettings();
      await API.browserAction.setBadgeText({ text: settings.enabled ? 'ON' : '' });
      await API.browserAction.setBadgeBackgroundColor({
        color: settings.enabled ? '#2a9a1a' : '#6f8796',
      });
      if (API.browserAction.setBadgeTextColor) {
        await API.browserAction.setBadgeTextColor({ color: '#ffffff' });
      }
    } catch {
      // The event page may be unloading.
    }
  }

  async function setEnabled(enabled) {
    const settings = await readSettings();
    if (settings.enabled === enabled) {
      updateBadge();
      return settings;
    }
    const next = { ...settings, enabled };
    await API.storage.sync.set({ settings: next });
    updateBadge();
    return next;
  }

  function portFromUrl(value) {
    try {
      const url = new URL(value);
      if (url.port) return Number(url.port);
      return url.protocol === 'https:' ? 443 : 80;
    } catch {
      return 8766;
    }
  }

  async function nativeCommand(message) {
    try {
      const response = await API.runtime.sendNativeMessage(NATIVE_HOST, message);
      return response || {
        ok: false,
        state: 'error',
        error: 'The native helper returned no response.',
      };
    } catch (error) {
      const detail = error && error.message ? error.message : String(error);
      const missing = /no such native application/i.test(detail);
      return {
        ok: false,
        state: 'dormant',
        code: missing ? 'native-missing' : 'native-error',
        error: missing
          ? 'The Firefox native helper is not installed.'
          : 'The Firefox native helper could not be started.',
        hint: missing
          ? 'Run the installer once (Install on Mac.command), then restart Firefox.'
          : `Try running the installer again. Details: ${detail}`,
        detail,
      };
    }
  }

  async function startTranslator() {
    const settings = await readSettings();
    const port = portFromUrl(settings.serverUrl);
    const native = await nativeCommand({ command: 'start', port });

    if (native.ok) {
      await setEnabled(true);
      return { ...native, enabled: true, nativeAvailable: true };
    }

    // Allow manual server starts even if the native helper is missing.
    const manual = await health();
    if (manual.ok) {
      await setEnabled(true);
      return {
        ok: true,
        state: 'running',
        external: true,
        enabled: true,
        provider: manual.provider || '',
        model: manual.model || '',
        warning: 'Translator was already running. The native helper is not needed while it runs.',
      };
    }

    return {
      ok: false,
      state: native.state || 'error',
      enabled: false,
      nativeAvailable: native.code !== 'native-missing',
      error: native.error || manual.error || 'Could not start the local translator.',
      hint: native.hint || '',
    };
  }

  async function stopTranslator() {
    const native = await nativeCommand({ command: 'stop' });
    await setEnabled(false);

    if (native.ok) {
      return { ...native, enabled: false, nativeAvailable: true };
    }

    const manual = await health();
    return {
      ok: !manual.ok,
      state: manual.ok ? 'running' : 'dormant',
      enabled: false,
      nativeAvailable: native.code !== 'native-missing',
      error: native.error || '',
      warning: manual.ok
        ? 'Subtitles are off, but the translator was started outside Firefox and is still running.'
        : '',
    };
  }

  async function translatorStatus() {
    const settings = await readSettings();
    const port = portFromUrl(settings.serverUrl);
    const native = await nativeCommand({ command: 'status', port });

    if (native && native.state && native.state !== 'error' && native.code !== 'native-missing') {
      return {
        ...native,
        ok: true,
        enabled: settings.enabled,
        nativeAvailable: true,
      };
    }

    const manual = await health();
    if (manual.ok) {
      return {
        ok: true,
        state: 'running',
        enabled: settings.enabled,
        nativeAvailable: native.code !== 'native-missing',
        external: true,
        provider: manual.provider || '',
        model: manual.model || '',
        providerError: manual.error || '',
        note: manual.note || '',
      };
    }

    return {
      ok: true,
      state: 'dormant',
      enabled: settings.enabled,
      nativeAvailable: native.code !== 'native-missing',
      error: native.error || manual.error || '',
      hint: native.hint || '',
    };
  }

  async function fetchWithTimeout(url, options, timeoutMs, controller) {
    const abortController = controller || new AbortController();
    const timer = setTimeout(() => abortController.abort(), timeoutMs);
    try {
      return await fetch(url, { ...options, signal: abortController.signal });
    } finally {
      clearTimeout(timer);
    }
  }

  async function readJson(response) {
    try {
      return await response.json();
    } catch {
      return null;
    }
  }

  function offlineMessage() {
    return 'The translator is switched off. Click the Dual Subs icon in the toolbar and press Start.';
  }

  function isFastProvider(provider) {
    return provider === 'argos' || provider === 'mock';
  }

  function cacheGet(key) {
    if (!translationCache.has(key)) return null;
    const value = translationCache.get(key);
    translationCache.delete(key);
    translationCache.set(key, value);
    return value;
  }

  function cacheSet(key, value) {
    translationCache.set(key, value);
    if (translationCache.size > MAX_CACHE) {
      const oldest = translationCache.keys().next().value;
      if (oldest !== undefined) translationCache.delete(oldest);
    }
  }

  function enqueueTranslation(priority, job) {
    return new Promise((resolve) => {
      // A line that just appeared on screen must not wait for a speculative
      // prefetch request. Abort any in-flight prefetch immediately.
      if (priority === 0 && activePrefetchController) {
        try {
          activePrefetchController.abort();
        } catch {
          // Ignore.
        }
      }

      translationJobs.push({
        priority,
        seq: translationJobSeq++,
        job,
        resolve,
      });
      translationJobs.sort((a, b) => a.priority - b.priority || a.seq - b.seq);
      drainTranslationJobs();
    });
  }

  async function drainTranslationJobs() {
    if (translationJobRunning) return;
    translationJobRunning = true;
    try {
      while (translationJobs.length) {
        const item = translationJobs.shift();
        try {
          item.resolve(await item.job());
        } catch (error) {
          item.resolve({
            ok: false,
            error: error && error.message ? error.message : String(error),
          });
        }
      }
    } finally {
      translationJobRunning = false;
    }
  }

  async function performTranslation(settings, message, key, text, source, target, isPrefetch) {
    const cached = cacheGet(key);
    if (cached) return { ok: true, ...cached, cached: true };

    const controller = isPrefetch ? new AbortController() : null;
    if (controller) activePrefetchController = controller;

    let response;
    try {
      response = await fetchWithTimeout(
        `${settings.serverUrl}/translate`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            text,
            source,
            target,
            previous: String(message.previous || '').slice(0, 800),
            next: String(message.next || '').slice(0, 500),
          }),
        },
        isPrefetch ? 5000 : 90000,
        controller || undefined
      );
    } catch (error) {
      const timedOut = error && error.name === 'AbortError';
      return {
        ok: false,
        offline: !timedOut,
        error: timedOut ? 'The local translation request timed out.' : offlineMessage(),
      };
    } finally {
      if (controller && activePrefetchController === controller) {
        activePrefetchController = null;
      }
    }

    const data = await readJson(response);
    if (!response.ok || !data || data.ok === false) {
      return {
        ok: false,
        error:
          (data && data.error) ||
          `Local translator returned HTTP ${response.status}.`,
        hint: data && data.hint ? data.hint : '',
      };
    }
    if (!data.translation) {
      return { ok: false, error: 'The local translator returned an empty result.' };
    }

    const result = {
      translation: String(data.translation).trim(),
      provider: data.provider || '',
      model: data.model || '',
    };

    lastProvider = result.provider || lastProvider;
    cacheSet(key, result);
    return { ok: true, ...result, cached: Boolean(data.cached) };
  }

  async function translate(message) {
    const settings = await readSettings();
    const text = String(message.text || '').trim();
    const source = String(message.source || '');
    const target = String(message.target || '');
    const isPrefetch = message.prefetch === true;

    if (!text) return { ok: true, translation: '' };
    if (text.length > 2000) return { ok: false, error: 'Subtitle line is too long.' };
    if (!isSupported(source) || !isSupported(target) || source === target) {
      return { ok: false, error: `Unsupported language pair: ${source} → ${target}.` };
    }

    const key = `${settings.serverUrl}|${source}|${target}|${text}`;

    // Future lines are only worth preparing with a fast NMT engine. Prefetching
    // through a local LLM can make the current line wait behind it.
    if (isPrefetch && lastProvider && !isFastProvider(lastProvider)) {
      return { ok: true, skipped: true, provider: lastProvider };
    }

    const cached = cacheGet(key);
    if (cached) return { ok: true, ...cached, cached: true };

    return enqueueTranslation(isPrefetch ? 10 : 0, () =>
      performTranslation(settings, message, key, text, source, target, isPrefetch)
    );
  }

  async function health() {
    const settings = await readSettings();
    let response;
    try {
      response = await fetchWithTimeout(`${settings.serverUrl}/health`, { method: 'GET' }, 4000);
    } catch {
      return { ok: false, offline: true, error: offlineMessage() };
    }

    const data = await readJson(response);
    if (!response.ok || !data) {
      return {
        ok: false,
        error: `Local translator returned HTTP ${response.status}.`,
      };
    }
    if (data.provider) lastProvider = data.provider;
    return { ...data, ok: Boolean(data.ok), serverUrl: settings.serverUrl };
  }

  /* Language packs: ask the local service whether the chosen pair is ready,
   * and optionally start the one-time download. */
  async function packs(message) {
    const settings = await readSettings();
    const source = String(message.source || settings.langA);
    const target = String(message.target || settings.langB);
    let response;
    try {
      response = await fetchWithTimeout(
        `${settings.serverUrl}/packs`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ source, target, download: message.download === true }),
        },
        8000
      );
    } catch {
      return { ok: false, offline: true, error: offlineMessage() };
    }
    const data = await readJson(response);
    if (!response.ok || !data) {
      // Older servers do not have /packs; assume packs download on first use.
      return { ok: false, unsupported: response.status === 404, error: (data && data.error) || `HTTP ${response.status}` };
    }
    if (data.ready && message.download) translationCache.clear();
    return data;
  }

  /* OpenSubtitles: the local service talks to OpenSubtitles, so only the
   * search words and the chosen file id leave this computer. The API key is
   * kept in local (not synced) storage. */
  async function readSubtitleKey() {
    const stored = await API.storage.local.get('opensubtitlesKey');
    return String(stored.opensubtitlesKey || '').trim();
  }

  async function subtitles(message) {
    const settings = await readSettings();
    const apiKey = await readSubtitleKey();
    if (!apiKey) return { ok: false, needsKey: true, error: 'Add your free OpenSubtitles API key first.' };
    const isSearch = message.type === 'dualsubs:subs-search';
    const body = isSearch
      ? {
          apiKey,
          query: String(message.query || '').slice(0, 200),
          languages: Array.isArray(message.languages) ? message.languages.slice(0, 4) : [],
          season_number: Number.isInteger(message.season) ? message.season : undefined,
          episode_number: Number.isInteger(message.episode) ? message.episode : undefined,
        }
      : { apiKey, fileId: Number(message.fileId) };
    let response;
    try {
      response = await fetchWithTimeout(
        `${settings.serverUrl}${isSearch ? '/subs/search' : '/subs/download'}`,
        { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) },
        45000
      );
    } catch {
      return { ok: false, offline: true, error: 'Switch Dual Subs on first (step 1 in the panel), then try again.' };
    }
    const data = await readJson(response);
    if (response.status === 404) {
      return { ok: false, error: 'The helper program is out of date. Run the installer again, then restart Firefox.' };
    }
    if (!data) return { ok: false, error: `Unexpected answer (HTTP ${response.status}).` };
    if (response.status === 401) data.badKey = true;
    return data;
  }

  function dropPrefetchJobs() {
    for (let index = translationJobs.length - 1; index >= 0; index -= 1) {
      if (translationJobs[index].priority > 0) {
        const [job] = translationJobs.splice(index, 1);
        job.resolve({ ok: true, skipped: true, provider: lastProvider });
      }
    }
  }

  API.runtime.onMessage.addListener((message) => {
    if (!message || typeof message.type !== 'string') return undefined;
    if (message.type === 'dualsubs:translate') return translate(message);
    if (message.type === 'dualsubs:health') return health();
    if (message.type === 'dualsubs:start-translator') return startTranslator();
    if (message.type === 'dualsubs:stop-translator') return stopTranslator();
    if (message.type === 'dualsubs:translator-status') return translatorStatus();
    if (message.type === 'dualsubs:packs') return packs(message);
    if (message.type === 'dualsubs:subs-search' || message.type === 'dualsubs:subs-download') {
      return subtitles(message);
    }
    if (message.type === 'dualsubs:clear-cache') {
      translationCache.clear();
      return Promise.resolve({ ok: true });
    }
    return undefined;
  });

  API.runtime.onInstalled.addListener(async (details) => {
    const stored = await API.storage.sync.get('settings');
    if (!stored.settings) {
      await API.storage.sync.set({ settings: { ...DEFAULTS } });
    } else {
      // Bring settings from older versions (DE/EN only) up to date.
      await API.storage.sync.set({ settings: normalize(stored.settings) });
    }
    await updateBadge();
    if (details && details.reason === 'install') {
      // First install: open the friendly setup guide.
      try {
        await API.tabs.create({ url: API.runtime.getURL('welcome.html') });
      } catch {
        // Ignore.
      }
    }
  });

  API.runtime.onStartup.addListener(async () => {
    const settings = await readSettings();
    const port = portFromUrl(settings.serverUrl);
    const status = await nativeCommand({ command: 'status', port });
    if (status && (status.state === 'running' || status.state === 'starting')) {
      await nativeCommand({ command: 'stop' });
    }
    await setEnabled(false);
    updateBadge();
  });

  API.storage.onChanged.addListener((changes, area) => {
    if (area !== 'sync' || !changes.settings) return;
    updateBadge();
    const before = changes.settings.oldValue || {};
    const after = changes.settings.newValue || {};
    if (before.serverUrl !== after.serverUrl || before.langA !== after.langA || before.langB !== after.langB) {
      translationCache.clear();
      lastProvider = '';
      dropPrefetchJobs();
    }
    if (before.enabled !== false && after.enabled === false) {
      if (activePrefetchController) {
        try {
          activePrefetchController.abort();
        } catch {
          // Ignore.
        }
      }
      dropPrefetchJobs();
    }
  });

  updateBadge();
})();
