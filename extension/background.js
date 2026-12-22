/* Firefox background page: settings, badge, keyboard shortcut, and the bridge
 * to the local translation HTTP service. */
(() => {
  'use strict';

  const API = globalThis.browser;
  const { DEFAULTS, normalize, isSupported, decodeSubtitleBytes } = globalThis.DualSubsCommon;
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
  let activePrefetchKey = '';
  let lastProvider = '';

  // ---------------------------------------------------------------------------
  // Where the translator is: this computer (desktop), or, in Firefox for
  // Android, the user's computer on the home network ("remote").
  // ---------------------------------------------------------------------------

  let platformPromise = null;
  function isAndroid() {
    if (!platformPromise) {
      platformPromise = API.runtime
        .getPlatformInfo()
        .then((info) => info.os === 'android')
        .catch(() => false);
    }
    return platformPromise;
  }

  const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  function newPairingCode() {
    const bytes = new Uint8Array(8);
    crypto.getRandomValues(bytes);
    const chars = Array.from(bytes, (byte) => CODE_ALPHABET[byte % CODE_ALPHABET.length]).join('');
    return `${chars.slice(0, 4)}-${chars.slice(4)}`;
  }

  /** "192.168.1.23", "192.168.1.23:8766" or "my-mac.local" → "host:port", or "" */
  function cleanAddress(value) {
    let text = String(value || '').trim().toLowerCase();
    text = text.replace(/^https?:\/\//, '').replace(/\/.*$/, '');
    const match = text.match(/^([a-z0-9.-]+)(?::(\d{1,5}))?$/);
    if (!match) return '';
    const host = match[1];
    const port = match[2] ? Number(match[2]) : 8766;
    if (port < 1 || port > 65535) return '';
    const octets = host.split('.').map(Number);
    const ipv4 = octets.length === 4 && octets.every((n) => Number.isInteger(n) && n >= 0 && n <= 255);
    const privateIp =
      ipv4 &&
      (octets[0] === 10 ||
        (octets[0] === 172 && octets[1] >= 16 && octets[1] <= 31) ||
        (octets[0] === 192 && octets[1] === 168) ||
        (octets[0] === 169 && octets[1] === 254) ||
        (octets[0] === 100 && octets[1] >= 64 && octets[1] <= 127));
    const localName = !ipv4 && /\.(local|lan|home|internal)$/.test(host);
    if (!privateIp && !localName) return '';
    return `${host}:${port}`;
  }

  async function readRemote() {
    const stored = await API.storage.local.get('remote');
    const remote = stored.remote || {};
    return { address: String(remote.address || ''), code: String(remote.code || '') };
  }

  async function readPhone() {
    const stored = await API.storage.local.get('phone');
    const phone = stored.phone || {};
    return { enabled: phone.enabled === true, code: String(phone.code || '') };
  }

  async function endpoint() {
    const settings = await readSettings();
    if (await isAndroid()) {
      const remote = await readRemote();
      if (!remote.address || !remote.code) return { base: '', headers: {}, remote: true, settings };
      return { base: `http://${remote.address}`, headers: { 'X-DualSubs-Key': remote.code }, remote: true, settings };
    }
    return { base: settings.serverUrl, headers: {}, remote: false, settings };
  }

  /** fetch() to the translator, wherever it is. Throws if not connected. */
  async function serverFetch(path, options, timeoutMs, controller) {
    const ep = await endpoint();
    if (!ep.base) {
      const error = new Error('not-connected');
      error.notConnected = true;
      throw error;
    }
    const headers = { ...((options && options.headers) || {}), ...ep.headers };
    return fetchWithTimeout(`${ep.base}${path}`, { ...(options || {}), headers }, timeoutMs, controller);
  }

  // Up to 0.8 settings were in synced storage, so switching off on the phone
  // could also switch off the computer. Copy them once to this device.
  const settingsReady = (async () => {
    try {
      const local = await API.storage.local.get('settings');
      if (local.settings) return;
      const synced = API.storage.sync ? await API.storage.sync.get('settings') : {};
      if (synced.settings) await API.storage.local.set({ settings: normalize({ ...synced.settings, enabled: false }) });
    } catch {
      // Defaults are used.
    }
  })();

  async function readSettings() {
    await settingsReady;
    const stored = await API.storage.local.get('settings');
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
    await API.storage.local.set({ settings: next });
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
          ? 'Run the installer once ("Install on Mac" or "Install on Windows"), then restart Firefox.'
          : `Try running the installer again. Details: ${detail}`,
        detail,
      };
    }
  }

  async function remoteStatus() {
    const remote = await readRemote();
    if (!remote.address || !remote.code) {
      return { ok: true, state: 'dormant', remote: true, connected: false, nativeAvailable: true };
    }
    const data = await health();
    if (data.ok || data.provider) {
      return {
        ok: true,
        state: 'running',
        remote: true,
        connected: true,
        address: remote.address,
        provider: data.provider || '',
        model: data.model || '',
        providerError: data.error || '',
        nativeAvailable: true,
      };
    }
    return {
      ok: true,
      state: 'error',
      remote: true,
      connected: false,
      address: remote.address,
      nativeAvailable: true,
      error: data.forbidden
        ? 'Your computer refused the code. Check the code, or make a new one on the computer.'
        : "Can't reach your computer. Is it on, with Dual Subs started and phone access on, and on the same WiFi?",
    };
  }

  async function startTranslator() {
    const settings = await readSettings();
    if (await isAndroid()) {
      // Subtitles can be shown without a computer when two subtitle files are
      // added (one per language); translating needs the computer.
      const status = await remoteStatus();
      await setEnabled(true);
      return { ...status, ok: true, enabled: true };
    }
    const port = portFromUrl(settings.serverUrl);
    const phone = await readPhone();
    const native = await nativeCommand({ command: 'start', port, phoneCode: phone.enabled ? phone.code : '' });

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
    if (await isAndroid()) {
      // The translator belongs to the computer; on the phone we only hide the subtitles.
      await setEnabled(false);
      return { ...(await remoteStatus()), enabled: false };
    }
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

  /** Is the helper program from another version than the add-on, and can it update itself? */
  function helperAge(native) {
    const mine = API.runtime.getManifest().version;
    const helper = native.helperVersion || native.version || '';
    const parts = (version) => version.split('.').map(Number);
    let order = 0;
    for (let i = 0; i < 4 && !order; i += 1) order = (parts(helper)[i] || 0) - (parts(mine)[i] || 0);
    return {
      helperOutdated: Boolean(helper) && order !== 0,
      helperNewer: Boolean(helper) && order > 0,
      canUpdateHelper: 
        // Helpers before 0.9.2 can't. After a failed update, offer it again.
        Boolean(native.helperVersion) && (order < 0 || (order === 0 && (native.update || {}).state === 'failed')),
    };
  }

  // Firefox gets new versions from GitHub by itself. Having this listener makes
  // it wait until Firefox restarts, so an update never interrupts a video.
  if (API.runtime.onUpdateAvailable) API.runtime.onUpdateAvailable.addListener(() => {});

  /** The user pressed "Update the helper": get this add-on's version of it from GitHub. */
  async function updateHelper() {
    const settings = await readSettings();
    const phone = await readPhone();
    return nativeCommand({
      command: 'update',
      version: API.runtime.getManifest().version,
      port: portFromUrl(settings.serverUrl),
      phoneCode: phone.enabled ? phone.code : '',
    });
  }

  async function translatorStatus() {
    const settings = await readSettings();
    if (await isAndroid()) return { ...(await remoteStatus()), enabled: settings.enabled };
    const port = portFromUrl(settings.serverUrl);
    const native = await nativeCommand({ command: 'status', port });

    if (native && native.state && native.state !== 'error' && native.code !== 'native-missing') {
      return {
        ...native,
        ok: true,
        enabled: settings.enabled,
        nativeAvailable: true,
        ...helperAge(native),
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

  async function offlineMessage() {
    if (await isAndroid()) {
      return "Can't reach the translator on your computer. Is it on, with Dual Subs started, on the same WiFi?";
    }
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

  function enqueueTranslation(priority, key, owner, job) {
    return new Promise((resolve) => {
      if (priority === 0) {
        // Older lines from the same player are off the screen by now. Skip
        // them, or a slow translator would fall further and further behind.
        for (let index = translationJobs.length - 1; index >= 0; index -= 1) {
          const waiting = translationJobs[index];
          if (waiting.priority !== 0 || waiting.owner !== owner) continue;
          translationJobs.splice(index, 1);
          waiting.resolve({ ok: false, stale: true, error: 'A newer line replaced this one.' });
        }
      }
      // A line that just appeared on screen must not wait for a speculative
      // prefetch request, unless that request is for this very line.
      if (priority === 0 && activePrefetchController && activePrefetchKey !== key) {
        try {
          activePrefetchController.abort();
        } catch {
          // Ignore.
        }
      }

      translationJobs.push({
        priority,
        owner,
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
    if (controller) {
      activePrefetchController = controller;
      activePrefetchKey = key;
    }

    let response;
    try {
      response = await serverFetch(
        '/translate',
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
        error: timedOut ? 'The translation request timed out.' : await offlineMessage(),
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

  async function translate(message, sender) {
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

    const owner = sender && sender.tab ? `${sender.tab.id}:${sender.frameId}` : '';
    return enqueueTranslation(isPrefetch ? 10 : 0, key, owner, () =>
      performTranslation(settings, message, key, text, source, target, isPrefetch)
    );
  }

  async function health() {
    const settings = await readSettings();
    let response;
    try {
      response = await serverFetch('/health', { method: 'GET' }, 5000);
    } catch (error) {
      return { ok: false, offline: true, notConnected: Boolean(error && error.notConnected), error: (await offlineMessage()) };
    }

    const data = await readJson(response);
    if (!response.ok || !data) {
      return {
        ok: false,
        forbidden: response.status === 403,
        error: `The translator answered with error ${response.status}.`,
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
      response = await serverFetch(
        '/packs',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ source, target, download: message.download === true }),
        },
        8000
      );
    } catch {
      return { ok: false, offline: true, error: (await offlineMessage()) };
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

  // Direct OpenSubtitles access from the add-on. Used on Android (where there
  // may be no computer to ask) and on the computer when the translator is off.
  const OS_API = 'https://api.opensubtitles.com/api/v1';
  const OS_ORIGINS = [
    'https://api.opensubtitles.com/*',
    'https://*.opensubtitles.com/*',
    'https://*.opensubtitles.org/*',
  ];
  const OS_LANG_OUT = { pt: 'pt-br,pt-pt', zh: 'zh-cn,zh-tw', nb: 'no' };
  const OS_LANG_IN = { 'pt-pt': 'pt', 'pt-br': 'pt', 'zh-cn': 'zh', 'zh-tw': 'zh', ze: 'zh', no: 'nb' };

  async function osHeaders(apiKey) {
    const agent = `DualSubs v${API.runtime.getManifest().version}`;
    // Browsers may not let us replace User-Agent; OpenSubtitles also reads X-User-Agent.
    return { 'Api-Key': apiKey, Accept: 'application/json', 'X-User-Agent': agent, 'User-Agent': agent };
  }

  async function osError(response) {
    let detail = '';
    try {
      const data = await response.json();
      detail = String((data && (data.message || data.errors)) || '');
    } catch {
      // Ignore.
    }
    if (response.status === 401 || response.status === 403) {
      return { ok: false, badKey: true, error: 'OpenSubtitles did not accept the API key. Check that you copied the whole key.' };
    }
    if (response.status === 406 || /quota|allowed/i.test(detail)) {
      return { ok: false, error: detail || "You have used today's free OpenSubtitles downloads. Try again tomorrow." };
    }
    if (response.status === 429) return { ok: false, error: 'OpenSubtitles is busy. Wait a few seconds and try again.' };
    return { ok: false, error: detail || `OpenSubtitles answered with error ${response.status}.` };
  }

  async function subtitlesDirect(message, apiKey) {
    let allowed = false;
    try {
      allowed = await API.permissions.contains({ origins: OS_ORIGINS });
    } catch {
      allowed = false;
    }
    if (!allowed) return { ok: false, needsPermission: true, error: 'Dual Subs needs permission to talk to opensubtitles.com.' };
    const headers = await osHeaders(apiKey);
    try {
      if (message.type === 'dualsubs:subs-search') {
        const params = { query: String(message.query || '').slice(0, 200).toLowerCase(), order_by: 'download_count', order_direction: 'desc' };
        const languages = (Array.isArray(message.languages) ? message.languages : [])
          .filter((code) => isSupported(code))
          .map((code) => OS_LANG_OUT[code] || code);
        if (languages.length) params.languages = languages.join(',').split(',').sort().join(',');
        if (Number.isInteger(message.season)) params.season_number = String(message.season);
        if (Number.isInteger(message.episode)) params.episode_number = String(message.episode);
        // OpenSubtitles wants sorted parameters and "+" for spaces.
        const query = new URLSearchParams(Object.entries(params).sort((a, b) => (a[0] < b[0] ? -1 : 1))).toString();
        const response = await fetchWithTimeout(`${OS_API}/subtitles?${query}`, { headers }, 20000);
        if (!response.ok) return osError(response);
        const data = await response.json();
        const results = [];
        for (const item of data.data || []) {
          const attributes = item.attributes || {};
          const files = attributes.files || [];
          if (!files.length) continue;
          const feature = attributes.feature_details || {};
          const lang = String(attributes.language || '').toLowerCase();
          results.push({
            fileId: files[0].file_id,
            fileName: files[0].file_name || '',
            language: OS_LANG_IN[lang] || lang,
            title: feature.title || feature.movie_name || '',
            year: feature.year || '',
            season: feature.season_number || '',
            episode: feature.episode_number || '',
            release: attributes.release || '',
            downloads: attributes.download_count || 0,
            hearingImpaired: Boolean(attributes.hearing_impaired),
            machineTranslated: Boolean(attributes.machine_translated || attributes.ai_translated),
          });
          if (results.length >= 40) break;
        }
        return { ok: true, results, total: data.total_count || results.length };
      }

      const info = await fetchWithTimeout(
        `${OS_API}/download`,
        {
          method: 'POST',
          headers: { ...headers, 'Content-Type': 'application/json' },
          body: JSON.stringify({ file_id: Number(message.fileId), sub_format: 'srt' }),
        },
        20000
      );
      if (!info.ok) return osError(info);
      const data = await info.json();
      if (!data.link || !/^https:\/\//.test(data.link)) {
        return { ok: false, error: data.message || 'OpenSubtitles did not return a download link.' };
      }
      const file = await fetchWithTimeout(data.link, {}, 30000);
      if (!file.ok) return { ok: false, error: 'The subtitle download failed. Try again.' };
      const text = decodeSubtitleBytes(await file.arrayBuffer(), message.language);
      return { ok: true, text, fileName: data.file_name || '', remaining: data.remaining, resetTime: data.reset_time || '' };
    } catch {
      return { ok: false, error: 'Could not reach OpenSubtitles. Check your internet connection.' };
    }
  }

  async function subtitles(message) {
    const settings = await readSettings();
    const apiKey = await readSubtitleKey();
    if (!apiKey) return { ok: false, needsKey: true, error: 'Add your free OpenSubtitles API key first.' };
    // On a phone, talk to OpenSubtitles directly (no computer needed).
    if (await isAndroid()) return subtitlesDirect(message, apiKey);
    const isSearch = message.type === 'dualsubs:subs-search';
    const body = isSearch
      ? {
          apiKey,
          query: String(message.query || '').slice(0, 200),
          languages: Array.isArray(message.languages) ? message.languages.slice(0, 4) : [],
          season_number: Number.isInteger(message.season) ? message.season : undefined,
          episode_number: Number.isInteger(message.episode) ? message.episode : undefined,
        }
      : { apiKey, fileId: Number(message.fileId), language: String(message.language || '') };
    let response;
    try {
      response = await serverFetch(
        isSearch ? '/subs/search' : '/subs/download',
        { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) },
        45000
      );
    } catch {
      // The translator is off: go to OpenSubtitles directly instead.
      return subtitlesDirect(message, apiKey);
    }
    const data = await readJson(response);
    if (response.status === 404) {
      return { ok: false, error: 'The helper program is out of date. Run the installer again, then restart Firefox.' };
    }
    if (response.status === 403) {
      return { ok: false, error: 'Your computer refused the connection. Check the pairing code in the panel.' };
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

  // ---------------------------------------------------------------------------
  // Android: connect to the computer. Desktop: let a phone connect.
  // ---------------------------------------------------------------------------

  async function remoteGet() {
    const remote = await readRemote();
    return { address: remote.address, hasCode: Boolean(remote.code) };
  }

  async function remoteConnect(message) {
    const address = cleanAddress(message.address);
    const code = String(message.code || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (!address) {
      return { ok: false, error: 'Type the address exactly as your computer shows it, for example 192.168.1.23:8766.' };
    }
    if (code.length !== 8) return { ok: false, error: 'The code has 8 letters and numbers, like ABCD-2345.' };
    await API.storage.local.set({ remote: { address, code: `${code.slice(0, 4)}-${code.slice(4)}` } });
    translationCache.clear();
    lastProvider = '';
    const status = await remoteStatus();
    return { ...status, ok: status.state === 'running', address };
  }

  async function remoteForget() {
    await API.storage.local.remove('remote');
    await setEnabled(false);
    translationCache.clear();
    return { ok: true };
  }

  async function phoneGet() {
    const phone = await readPhone();
    const data = await health();
    const info = (data && data.phone) || {};
    const port = portFromUrl((await readSettings()).serverUrl);
    return {
      ok: true,
      enabled: phone.enabled,
      code: phone.code,
      running: Boolean(data && (data.ok || data.provider)),
      active: Boolean(info.enabled),
      addresses: (info.addresses || []).map((address) => `${address}:${port}`),
    };
  }

  async function phoneSet(message) {
    const phone = await readPhone();
    const next = {
      enabled: message.enabled === undefined ? phone.enabled : message.enabled === true,
      code: phone.code && !message.newCode ? phone.code : newPairingCode(),
    };
    await API.storage.local.set({ phone: next });
    // If the translator is running, restart it with the new setting.
    const settings = await readSettings();
    const port = portFromUrl(settings.serverUrl);
    const status = await nativeCommand({ command: 'status', port });
    if (status && status.state === 'running') {
      await nativeCommand({ command: 'start', port, phoneCode: next.enabled ? next.code : '' });
    }
    return phoneGet();
  }

  // The video tab most recently in front. On Android the panel opens as its
  // own page, so "the current tab" there is the panel, not the video.
  // Firefox may unload this page when idle, so it is also kept in storage.
  let lastMediaTab = null;
  const tabStore = API.storage.session || API.storage.local;
  async function targetTab() {
    if (!lastMediaTab) {
      try {
        lastMediaTab = (await tabStore.get('lastMediaTab')).lastMediaTab || null;
      } catch {
        // Ignore.
      }
    }
    return lastMediaTab;
  }

  async function hello(message, sender) {
    if (!sender || !sender.tab || typeof sender.tab.id !== 'number') return { ok: false };
    await targetTab();
    const title = String(message.title || '').slice(0, 200);
    if (!lastMediaTab || lastMediaTab.tabId !== sender.tab.id || title) {
      lastMediaTab = {
        tabId: sender.tab.id,
        title: title || (lastMediaTab && lastMediaTab.tabId === sender.tab.id ? lastMediaTab.title : ''),
        host: String(message.host || '').slice(0, 200),
      };
    }
    await Promise.resolve(tabStore.set({ lastMediaTab })).catch(() => {});
    return { ok: true };
  }

  API.runtime.onMessage.addListener((message, sender) => {
    if (!message || typeof message.type !== 'string') return undefined;
    if (message.type === 'dualsubs:translate') return translate(message, sender);
    if (message.type === 'dualsubs:health') return health();
    if (message.type === 'dualsubs:start-translator') return startTranslator();
    if (message.type === 'dualsubs:update-helper') return updateHelper();
    if (message.type === 'dualsubs:stop-translator') return stopTranslator();
    if (message.type === 'dualsubs:translator-status') return translatorStatus();
    if (message.type === 'dualsubs:packs') return packs(message);
    if (message.type === 'dualsubs:subs-search' || message.type === 'dualsubs:subs-download') {
      return subtitles(message);
    }
    if (message.type === 'dualsubs:platform') return isAndroid().then((android) => ({ android }));
    if (message.type === 'dualsubs:show-only') return setEnabled(true).then(() => ({ ok: true }));
    if (message.type === 'dualsubs:remote-get') return remoteGet();
    if (message.type === 'dualsubs:remote-connect') return remoteConnect(message);
    if (message.type === 'dualsubs:remote-forget') return remoteForget();
    if (message.type === 'dualsubs:phone-get') return phoneGet();
    if (message.type === 'dualsubs:phone-set') return phoneSet(message);
    if (message.type === 'dualsubs:hello') return hello(message, sender);
    if (message.type === 'dualsubs:target-tab') return targetTab();
    if (message.type === 'dualsubs:clear-cache') {
      translationCache.clear();
      return Promise.resolve({ ok: true });
    }
    return undefined;
  });

  /* First install: start with the browser's own language plus English
   * (or German + English for English-speaking browsers). The welcome page
   * and the panel let people pick any other pair. */
  function defaultLanguages() {
    const ui = String((API.i18n && API.i18n.getUILanguage && API.i18n.getUILanguage()) || navigator.language || '')
      .toLowerCase()
      .split(/[-_]/)[0];
    const known = globalThis.DualSubsCommon.isSupported(ui === 'no' ? 'nb' : ui) ? (ui === 'no' ? 'nb' : ui) : '';
    if (!known || known === 'en') return { langA: 'de', langB: 'en' };
    return { langA: 'en', langB: known };
  }

  API.runtime.onInstalled.addListener(async (details) => {
    await settingsReady;
    const stored = await API.storage.local.get('settings');
    if (!stored.settings) {
      await API.storage.local.set({ settings: normalize({ ...DEFAULTS, ...defaultLanguages() }) });
    } else {
      // Bring settings from older versions (DE/EN only) up to date.
      await API.storage.local.set({ settings: normalize(stored.settings) });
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
    if (await isAndroid()) {
      await setEnabled(false);
      return;
    }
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
    if (area !== 'local' || !changes.settings) return;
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
