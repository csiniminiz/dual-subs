/* Dual Subtitles
 *
 * Runs in every frame. It finds the subtitle text that the player is already
 * displaying (native TextTrack cues or a site-rendered caption element, also
 * inside shadow DOM), hides the original rendering, sends the line to a local
 * translation service, and draws a stacked overlay: original above,
 * translation below. Works with any two languages from common.js.
 */
(() => {
  'use strict';

  const C = globalThis.DualSubsCommon;
  if (!C) return;

  const ROOT = document.documentElement;
  if (globalThis.__DUALSUBS_ENGINE__) return;
  globalThis.__DUALSUBS_ENGINE__ = true;

  const API = globalThis.browser || globalThis.chrome;
  const DEBUG = Boolean(globalThis.__DUALSUBS_DEBUG__);
  const hiddenClass = 'dualsubs-native-hidden';

  const SITE_ADAPTERS = [
    {
      id: 'youtube',
      match: /(^|\.)youtube\.com$|(^|\.)youtu\.be$|(^|\.)youtube-nocookie\.com$/,
      text: ['.ytp-caption-window-container .caption-window'],
      hide: ['.ytp-caption-window-container'],
      single: true,
    },
    {
      id: 'netflix',
      match: /(^|\.)netflix\.com$/,
      text: ['.player-timedtext-text-container', '.player-timedtext'],
      hide: ['.player-timedtext'],
    },
    {
      id: 'prime-video',
      match: /(^|\.)primevideo\.com$|(^|\.)amazon\.(com|de|co\.uk|fr|it|es|ca|com\.au)$/,
      text: ['.atvwebplayersdk-captions-text', '.atvwebplayersdk-captions-overlay'],
      hide: ['.atvwebplayersdk-captions-overlay'],
    },
    {
      id: 'disney-plus',
      match: /(^|\.)disneyplus\.com$/,
      text: ['.dss-subtitle-renderer-cue', '.dss-subtitle-renderer'],
      hide: ['.dss-subtitle-renderer'],
    },
    {
      id: 'vimeo',
      match: /(^|\.)vimeo\.com$/,
      text: ['.vp-captions'],
      hide: ['.vp-captions'],
    },
    {
      id: 'twitch',
      match: /(^|\.)twitch\.tv$/,
      text: ['.player-captions-container'],
      hide: ['.player-captions-container'],
    },
    {
      // Common web caption engines used by many sites (public broadcasters,
      // news sites, Jellyfin, course platforms, ...). These are intentionally
      // specific class names; guessing arbitrary hashed classes can hide
      // player controls.
      id: 'common-web-engines',
      match: /.*/,
      text: [
        '.shaka-text-container',
        '[class*="shaka-text" i]',
        '.bmpui-ui-subtitle-label',
        '.vjs-text-track-display',
        '.vjs-text-track-cue',
        '.jw-text-track-display',
        '.jw-text-track-cue',
        '.plyr__captions',
        '.mejs__captions-text',
        '.mejs-captions-text',
        '.fp-captions',
        '.videoSubtitlesInner',
        '.videoSubtitles',
        '.theoplayer-texttracks',
      ],
      hide: [
        '.shaka-text-container',
        '[class*="shaka-text" i]',
        '.bmpui-ui-subtitle-label',
        '.vjs-text-track-display',
        '.jw-text-track-display',
        '.plyr__captions',
        '.mejs__captions-layer',
        '.mejs-captions-layer',
        '.fp-captions',
        '.videoSubtitles',
        '.theoplayer-texttracks',
      ],
      allowZeroHeight: true,
    },
  ];

  const GENERIC_CAPTION_SELECTORS = [
    '[class*="caption" i]',
    '[id*="caption" i]',
    '[class*="subtitle" i]',
    '[id*="subtitle" i]',
    '[class*="timedtext" i]',
    '[id*="timedtext" i]',
    '[class*="texttrack" i]',
    '[class*="text-track" i]',
    '[data-testid*="caption" i]',
    '[data-testid*="subtitle" i]',
    '[data-testid*="cue" i]',
    '[class*="bmpui-ui-subtitle" i]',
    '[class*="shaka-text" i]',
    // Class names in other languages, common on European broadcaster sites.
    '[class*="untertitel" i]',
    '[class*="sous-titre" i]',
    '[class*="soustitre" i]',
    '[class*="subtitul" i]',
    '[class*="sottotitol" i]',
    '[class*="ondertitel" i]',
    '[class*="napisy" i]',
    '[class*="titulky" i]',
    '[class*="felirat" i]',
    '[aria-live="polite"]',
  ];

  const CAPTION_MARKER_RE =
    /(caption|subtitle|timedtext|texttrack|text-track|closed-caption|untertitel|sous-?titre|subtitul|sottotitol|ondertitel|napisy|titulky|felirat)/;

  const CONTROL_SELECTOR = [
    'button',
    'a',
    'input',
    'select',
    'textarea',
    'option',
    'menu',
    'nav',
    'header',
    'footer',
    '[role="button"]',
    '[role="menu"]',
    '[role="menubar"]',
    '[role="menuitem"]',
    '[role="dialog"]',
    '[contenteditable="true"]',
  ].join(',');

  const siteKey = () => location.host || location.origin || 'unknown';
  const currentAdapter = () => SITE_ADAPTERS.find((adapter) => adapter.match.test(location.hostname));

  let initialized = false;
  let settings = C.normalize(null);
  let manualSelectors = {};
  let lastDetectedLang = null;
  let activeVideo = null;
  let sourceDomRoot = null;
  let overlayWanted = false;
  let supportsPopover = typeof HTMLElement !== 'undefined' && typeof HTMLElement.prototype.showPopover === 'function';

  const hiddenDom = new Set();
  const managedTracks = new Map(); // TextTrack -> { wasShowing, originalMode }
  let preferredTrack = null;

  let state = emptyState();
  let translationSeq = 0;
  let clearCaptionTimer = 0;
  let revealFallbackTimer = 0;
  let recentSourceLines = [];

  const translationCache = new Map();

  // Prefetch only runs with a fast local NMT provider (Argos). The visible
  // cue always has priority over these future lines.
  let activeTrack = null;
  let lastProvider = '';
  let prefetchQueue = [];
  const prefetchQueued = new Set();
  let prefetchBusy = false;
  let prefetchLangKey = '';

  // Open and closed shadow roots found in this frame. Firefox lets extensions
  // read closed roots through element.openOrClosedShadowRoot.
  let shadowRoots = [];
  let shadowScanAt = -Infinity;
  const observedRoots = new WeakSet();
  const cueTracks = new WeakSet();
  const inlineHidden = new WeakMap();
  let rootObserver = null;

  // Subtitles the user added from OpenSubtitles or a file (only in memory,
  // only for this page). Shaped like a TextTrack so the track code and the
  // look-ahead translation can use it unchanged.
  let loadedSubs = null;

  let loadedTimer = 0;

  let host = null;
  let shadow = null;
  let originalEl = null;
  let translationEl = null;
  let statusEl = null;
  let setupButton = null;
  let stackEl = null;

  function emptyState() {
    return {
      original: '',
      sourceLang: 'de',
      targetLang: 'en',
      translation: '',
      pending: false,
      status: '',
      setup: false,
      setupLabel: '',
      retry: false,
      pendingPair: null,
      sourceType: '',
      hiddenForSync: false,
      previousContext: '',
      nextContext: '',
      secondOnly: false,
    };
  }

  // -------------------------------------------------------------------------
  // Boot / settings
  // -------------------------------------------------------------------------

  async function init() {
    await loadSettings();
    createOverlay();
    attachSettingsListeners();
    attachMessageListener();
    attachObservers();
    applyActiveClass();
    initialized = true;
    if (DEBUG) {
      globalThis.__DUALSUBS_DIAG__ = {
        state: () => state,
        video: getPrimaryVideo,
        adapter: currentAdapter,
        readAdapter: readAdapterSource,
        readManual: readManualSource,
      };
    }
    tick();
  }

  async function loadSettings() {
    if (!API || !API.storage || !API.storage.local) return;
    try {
      const [sync, local] = await Promise.all([
        API.storage.local.get('settings'),
        API.storage.local.get('manualSelectors'),
      ]);
      settings = C.normalize(sync && sync.settings);
      manualSelectors = (local && local.manualSelectors) || {};
    } catch {
      // Keep defaults when storage is unavailable.
    }
  }

  function attachSettingsListeners() {
    if (!API || !API.storage || !API.storage.onChanged) return;
    API.storage.onChanged.addListener((changes, areaName) => {
      if (areaName === 'local' && changes.settings) {
        const previous = settings;
        settings = C.normalize(changes.settings.newValue);
        onSettingsChanged(previous);
      }
      if (areaName === 'local' && changes.manualSelectors) {
        manualSelectors = changes.manualSelectors.newValue || {};
        if (initialized) {
          clearDomHiding();
          tick();
        }
      }
    });
  }

  function onSettingsChanged(previous) {
    if (!initialized) return;

    applyActiveClass();

    if (!settings.enabled) {
      shutdown();
      return;
    }

    if (!previous.enabled && settings.enabled) {
      lastDetectedLang = null;
      tick();
      return;
    }

    if (previous.hideNative !== settings.hideNative) {
      if (!settings.hideNative) {
        clearDomHiding();
        restoreManagedTracks(false);
      }
      tick();
      return;
    }

    if (
      previous.source !== settings.source ||
      previous.langA !== settings.langA ||
      previous.langB !== settings.langB
    ) {
      lastDetectedLang = null;
      translationSeq += 1;
      state = emptyState();
      activeTrack = null;
      recentSourceLines = [];
      lastProvider = '';
      resetPrefetch();
      overlayWanted = false;
      hideOverlay();
      tick();
      return;
    }

    if (previous.serverUrl !== settings.serverUrl) {
      translationCache.clear();
      lastProvider = '';
      resetPrefetch();
      state = emptyState();
      overlayWanted = false;
      hideOverlay();
      tick();
      return;
    }

    if (
      previous.fontSize !== settings.fontSize ||
      previous.sourceColor !== settings.sourceColor ||
      previous.translationColor !== settings.translationColor ||
      previous.backgroundOpacity !== settings.backgroundOpacity ||
      previous.order !== settings.order
    ) {
      if (state.original) render();
    }

    if (previous.syncReveal !== settings.syncReveal && !settings.syncReveal) {
      state.hiddenForSync = false;
      cancelRevealFallback();
      if (state.original) render();
    }
  }

  function applyActiveClass() {
    ROOT.classList.toggle('dualsubs-active', Boolean(settings.enabled && settings.hideNative));
  }

  function attachMessageListener() {
    if (!API || !API.runtime || !API.runtime.onMessage) return;

    API.runtime.onMessage.addListener(async (message) => {
      if (!message || typeof message.type !== 'string') return undefined;

      if (message.type === 'dualsubs:pick') {
        return startPicker();
      }

      if (message.type === 'dualsubs:clear-picker') {
        try {
          return await clearManualSelection();
        } catch (error) {
          return { ok: false, error: String(error && error.message ? error.message : error) };
        }
      }

      if (message.type === 'dualsubs:load-subs') {
        return loadSubtitles(message);
      }

      if (message.type === 'dualsubs:subs-offset') {
        if (!loadedSubs) return { ok: false, reason: 'none' };
        const slotName = message.slot === 'b' ? 'b' : loadedSubs.a ? 'a' : 'b';
        const slot = loadedSubs[slotName];
        if (!slot) return { ok: false, reason: 'none' };
        const next = typeof message.value === 'number' ? message.value : slot.offset + Number(message.delta || 0);
        setSubsOffset(slotName, next);
        return { ok: true, loadedSubs: loadedSubsInfo() };
      }

      if (message.type === 'dualsubs:subs-clear') {
        if (!loadedSubs) return { ok: true, cleared: false };
        clearLoadedSubtitles(message.slot === 'a' || message.slot === 'b' ? message.slot : '');
        showToast('Added subtitles removed.');
        return { ok: true, cleared: true, loadedSubs: loadedSubsInfo() };
      }

      if (message.type === 'dualsubs:status') {
        const video = getPrimaryVideo();
        const videos = deepQueryAll('video').length;
        const tracks = video ? Array.from(video.textTracks) : [];
        const rect = video ? video.getBoundingClientRect() : null;
        return {
          ok: true,
          host: location.host,
          isTop: window.top === window,
          enabled: settings.enabled,
          videoCount: videos,
          hasVideo: Boolean(video),
          videoSize: rect ? [Math.round(rect.width), Math.round(rect.height)] : null,
          subtitleTracks: tracks.length,
          textTracks: tracks.map((track) => ({
            kind: track.kind,
            language: track.language,
            label: track.label,
            mode: track.mode,
          })),
          hasCaption: Boolean(state.original),
          sourceLang: state.sourceLang,
          targetLang: state.targetLang,
          sourceType: state.sourceType,
          provider: lastProvider,
          overlayVisible: Boolean(host && host.matches(':popover-open')),
          manual: Boolean(manualSelectors[siteKey()]),
          shaka: deepQueryAll('.shaka-text-container, [class*="shaka-text" i]').length,
          shadowRoots: collectShadowRoots().length,
          adapter: (currentAdapter() || {}).id || '',
          loadedSubs: loadedSubsInfo(),
        };
      }

      return undefined;
    });
  }

  function attachObservers() {
    let lastMutationAt = 0;
    let queued = false;

    const observer = (rootObserver = new MutationObserver(() => {
      if (!initialized || !settings.enabled || document.hidden) return;
      const now = performance.now();
      if (now - lastMutationAt < 260) {
        if (queued) return;
        queued = true;
        setTimeout(() => {
          queued = false;
          if (initialized && settings.enabled && !document.hidden) tick();
        }, 260);
        return;
      }
      lastMutationAt = now;
      tick();
    }));

    try {
      observer.observe(ROOT, { childList: true, subtree: true, characterData: true });
    } catch {
      // Ignore documents that cannot be observed.
    }

    setInterval(() => {
      if (initialized && settings.enabled && !document.hidden) tick();
    }, 350);

    let raf = 0;
    const schedulePosition = () => {
      if (raf) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        if (overlayWanted) updatePosition();
      });
    };

    window.addEventListener('scroll', schedulePosition, { capture: true, passive: true });
    window.addEventListener('resize', schedulePosition, { passive: true });
    // Phones and tablets: rotation, split screen, pinch-zoom and the browser's
    // toolbars sliding in and out all change the visible area.
    if (window.visualViewport) {
      window.visualViewport.addEventListener('resize', schedulePosition, { passive: true });
      window.visualViewport.addEventListener('scroll', schedulePosition, { passive: true });
    }
    const afterRotate = () => {
      schedulePosition();
      // Sizes settle a moment after the rotation animation.
      setTimeout(schedulePosition, 250);
      setTimeout(schedulePosition, 700);
    };
    window.addEventListener('orientationchange', afterRotate, { passive: true });
    if (screen.orientation && screen.orientation.addEventListener) {
      screen.orientation.addEventListener('change', afterRotate);
    }
    if (typeof ResizeObserver === 'function') {
      // The video element itself can change size (mini player, theater mode).
      let observed = null;
      const videoObserver = new ResizeObserver(schedulePosition);
      setInterval(() => {
        if (activeVideo !== observed) {
          if (observed) videoObserver.unobserve(observed);
          observed = activeVideo;
          if (observed) videoObserver.observe(observed);
        }
      }, 1000);
    }

    const onFullscreen = () => {
      if (supportsPopover && host && host.matches(':popover-open')) {
        try {
          host.hidePopover();
        } catch {
          // Ignore.
        }
      }
      setTimeout(() => {
        if (overlayWanted && settings.enabled) ensureOverlay();
        schedulePosition();
      }, 40);
    };
    document.addEventListener('fullscreenchange', onFullscreen);
    document.addEventListener('webkitfullscreenchange', onFullscreen);

    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) sayHello();
      if (!document.hidden && initialized && settings.enabled) tick();
    });
    document.addEventListener('play', sayHello, true);
    setTimeout(sayHello, 1500);
  }

  // Tell the background page "a video is in this tab". In Firefox for Android
  // the panel opens as its own page, so this is how it finds the video tab.
  let helloAt = 0;
  function sayHello() {
    if (document.hidden || !API || !API.runtime) return;
    const now = Date.now();
    if (now - helloAt < 3000) return;
    if (!getPrimaryVideo()) return;
    helloAt = now;
    const top = window.top === window;
    API.runtime
      .sendMessage({ type: 'dualsubs:hello', title: top ? document.title : '', host: top ? location.host : '' })
      .catch(() => {});
  }

  function shutdown() {
    ROOT.classList.remove('dualsubs-active');
    cancelScheduledClear();
    cancelRevealFallback();
    clearTimeout(loadedTimer);
    translationSeq += 1;
    state = emptyState();
    overlayWanted = false;
    activeVideo = null;
    activeTrack = null;
    recentSourceLines = [];
    resetPrefetch();
    hideOverlay();
    clearDomHiding();
    restoreManagedTracks(true);
    emitDebug();
  }

  // -------------------------------------------------------------------------
  // Main loop
  // -------------------------------------------------------------------------

  function tick() {
    if (!initialized || !settings.enabled) return;

    const video = getPrimaryVideo();
    activeVideo = video;

    if (loadedSubs && loadedSubs.page !== pageKey()) clearLoadedSubtitles(); // navigated away

    let source = null;
    if (loadedSubs) {
      // The user chose these subtitles, so use only them (also between lines).
      if (video) {
        source = readLoadedSource(video);
        scheduleLoadedTick(video);
        if (settings.hideNative) {
          hideNativeTracks(video);
          hideAdapterRoots();
        }
      }
    } else {
      source = readManualSource(video);
      if (!source && video) source = readTrackSource(video);
      if (!source && video) source = readAdapterSource(video);
      if (!source && video && isLargeVideo(video)) source = readGenericSource(video);
    }

    if (!source || !source.text) {
      // Do not hide caption layers before we have successfully read one. This
      // avoids making native captions disappear when a site uses an unexpected
      // container. Once captions have worked, keep them hidden across short gaps.
      if (settings.hideNative && state.original) hideAdapterRoots();
      scheduleClearCaption();
      return;
    }

    source.text = cleanText(source.text);
    if (!source.text) {
      scheduleClearCaption();
      return;
    }

    cancelScheduledClear();

    if (settings.source === 'auto' && !source.langHint && video) {
      source.langHint = siteLanguageHint(video);
    }

    applyNativeHiding(source);
    setCaption(source);
  }

  function siteLanguageHint(video) {
    const languages = new Set();
    for (let i = 0; i < video.textTracks.length; i += 1) {
      const track = video.textTracks[i];
      if (track.kind !== 'subtitles' && track.kind !== 'captions') continue;
      const lang = C.normalizeLang(track.language) || C.normalizeLang(track.label);
      if (lang) languages.add(lang);
    }
    return languages.size === 1 ? Array.from(languages)[0] : '';
  }

  function setCaption(source) {
    cancelScheduledClear();
    // Not while a new line waits for its translation: the old one would flash.
    if (overlayWanted) {
      ensureOverlay();
      updatePosition();
    }

    if (source.type === 'pair') {
      setPairCaption(source);
      return;
    }

    const sourceLang = resolveSourceLanguage(source);
    const targetLang = C.partner(sourceLang, settings);
    const same =
      source.text === state.original &&
      source.type === state.sourceType &&
      sourceLang === state.sourceLang;

    if (same) return;

    const previous = recentSourceLines.slice(-2).join('\n') || state.original;
    const next = (source.type === 'track' || source.type === 'file') && source.track && activeVideo
      ? nextCueContext(source.track, activeVideo.currentTime, source.text)
      : '';
    recentSourceLines.push(source.text);
    if (recentSourceLines.length > 3) recentSourceLines.shift();

    lastDetectedLang = sourceLang;
    translationSeq += 1;

    if ((source.type === 'track' || source.type === 'file') && source.track) {
      activeTrack = source.track;
    } else {
      activeTrack = null;
      resetPrefetch();
    }

    // The player told us the subtitles are in a language outside the chosen
    // pair: show them unchanged with a hint rather than a garbled translation.
    const trackLang = C.normalizeLang(source.langHint);
    const outsidePair =
      settings.source === 'auto' &&
      trackLang &&
      C.isSupported(trackLang) &&
      trackLang !== settings.langA &&
      trackLang !== settings.langB;

    state = {
      original: source.text,
      sourceLang: outsidePair ? trackLang : sourceLang,
      targetLang,
      translation: '',
      pending: false,
      status: outsidePair
        ? `These subtitles are in ${C.languageInfo(trackLang).name}. Choose ${C.languageInfo(trackLang).name} in the Dual Subs panel to translate them.`
        : '',
      setup: false,
      setupLabel: '',
      retry: false,
      pendingPair: null,
      sourceType: source.type,
      hiddenForSync: Boolean(settings.syncReveal),
      previousContext: previous,
      nextContext: next,
    };
    if (outsidePair) {
      state.hiddenForSync = false;
      render();
      return;
    }
    render();
    requestTranslation(source.text, sourceLang, targetLang, false, previous, next);
  }

  function cancelScheduledClear() {
    if (!clearCaptionTimer) return;
    clearTimeout(clearCaptionTimer);
    clearCaptionTimer = 0;
  }

  function cancelRevealFallback() {
    if (!revealFallbackTimer) return;
    clearTimeout(revealFallbackTimer);
    revealFallbackTimer = 0;
  }

  function scheduleRevealFallback() {
    cancelRevealFallback();
    if (!state.hiddenForSync) return;
    // If translation is unusually slow, do not leave the viewer with no
    // subtitles for long. Show the original plus a pending indicator.
    revealFallbackTimer = setTimeout(() => {
      revealFallbackTimer = 0;
      if (!state.hiddenForSync || !state.pending) return;
      state.hiddenForSync = false;
      render();
    }, 700);
  }

  function scheduleClearCaption() {
    if (clearCaptionTimer) return;
    // YouTube frequently removes/re-adds caption nodes between cues. Hiding
    // immediately causes a visible flash, so keep the last frame briefly.
    // Real subtitle tracks and files have exact end times and need no such wait.
    const exact = ['track', 'file', 'pair'].includes(state.sourceType);
    clearCaptionTimer = setTimeout(() => {
      clearCaptionTimer = 0;
      clearCaption();
    }, exact ? 120 : 800);
  }

  function clearCaption() {
    cancelScheduledClear();
    cancelRevealFallback();
    if (!state.original && !state.pending && !state.status && !state.setup) {
      if (overlayWanted) {
        overlayWanted = false;
        hideOverlay();
      }
      return;
    }
    translationSeq += 1;
    state = emptyState();
    recentSourceLines = [];
    overlayWanted = false;
    hideOverlay();
    emitDebug();
  }

  /** Two loaded files: show both lines as they are (no translation). */
  function setPairCaption(source) {
    const second = source.second || '';
    if (
      state.sourceType === 'pair' &&
      state.original === source.text &&
      state.translation === second &&
      Boolean(state.secondOnly) === source.secondOnly
    ) {
      return;
    }
    cancelScheduledClear();
    cancelRevealFallback();
    activeTrack = null;
    resetPrefetch();
    translationSeq += 1;
    const a = loadedSubs && loadedSubs.a;
    const b = loadedSubs && loadedSubs.b;
    state = {
      ...emptyState(),
      original: source.text,
      translation: second,
      secondOnly: source.secondOnly,
      sourceLang: (a && a.lang) || settings.langA,
      targetLang: (b && b.lang) || settings.langB,
      sourceType: 'pair',
    };
    render();
  }

  function resolveSourceLanguage(source) {
    if (settings.source === settings.langA || settings.source === settings.langB) return settings.source;
    return C.detectLanguage(source.text, source.langHint, lastDetectedLang, settings);
  }

  // -------------------------------------------------------------------------
  // Shadow DOM
  // -------------------------------------------------------------------------

  function shadowOf(element) {
    if (!element || element === host) return null;
    try {
      return element.openOrClosedShadowRoot || element.shadowRoot || null;
    } catch {
      return null;
    }
  }

  /** All shadow roots in this frame, refreshed at most every 1.5 s. */
  function collectShadowRoots() {
    const now = performance.now();
    // Pages without any shadow DOM are checked less often (saves battery).
    if (now - shadowScanAt < (shadowRoots.length || now < 15000 ? 1500 : 5000)) return shadowRoots;
    shadowScanAt = now;

    const found = [];
    const visit = (root, depth) => {
      if (depth > 6) return;
      let walker;
      try {
        walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT);
      } catch {
        return;
      }
      let node = walker.nextNode();
      let budget = 20000;
      while (node && budget-- > 0) {
        const inner = shadowOf(node);
        if (inner) {
          found.push(inner);
          visit(inner, depth + 1);
        }
        node = walker.nextNode();
      }
    };
    visit(document, 0);

    shadowRoots = found;
    if (rootObserver) {
      for (const root of found) {
        if (observedRoots.has(root)) continue;
        observedRoots.add(root);
        try {
          rootObserver.observe(root, { childList: true, subtree: true, characterData: true });
        } catch {
          // Ignore.
        }
      }
    }
    return shadowRoots;
  }

  /** querySelectorAll that also looks inside shadow roots. */
  function deepQueryAll(selector) {
    const results = [];
    try {
      results.push(...document.querySelectorAll(selector));
    } catch {
      return results;
    }
    for (const root of collectShadowRoots()) {
      try {
        results.push(...root.querySelectorAll(selector));
      } catch {
        // Ignore.
      }
    }
    return results;
  }

  function closestDeep(element, selector) {
    let current = element;
    while (current) {
      try {
        const match = current.closest(selector);
        if (match) return match;
      } catch {
        return null;
      }
      const root = current.getRootNode && current.getRootNode();
      current = root && root.host ? root.host : null;
    }
    return null;
  }

  // -------------------------------------------------------------------------
  // Video and subtitle discovery
  // -------------------------------------------------------------------------

  function getPrimaryVideo() {
    const videos = deepQueryAll('video');
    let best = null;
    let bestArea = 0;

    for (const video of videos) {
      if (!video.isConnected) continue;
      const rect = video.getBoundingClientRect();
      if (rect.width < 200 || rect.height < 110) continue;
      if (rect.right <= 0 || rect.bottom <= 0 || rect.left >= innerWidth || rect.top >= innerHeight) continue;

      const style = getComputedStyle(video);
      if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) continue;

      const visibleW = Math.min(rect.width, innerWidth);
      const visibleH = Math.min(rect.height, innerHeight);
      const area = visibleW * visibleH;
      if (area > bestArea) {
        bestArea = area;
        best = video;
      }
    }
    return best;
  }

  function isLargeVideo(video) {
    const rect = video.getBoundingClientRect();
    return (
      (rect.width >= 480 && rect.height >= 270) ||
      rect.width * rect.height >= innerWidth * innerHeight * 0.12
    );
  }

  function onCueChange() {
    // React to a new cue right away instead of waiting for the next poll.
    if (initialized && settings.enabled && !document.hidden) tick();
  }

  function readTrackSource(video) {
    let winner = null;
    let winnerScore = -1;
    const now = Number.isFinite(video.currentTime) ? video.currentTime : 0;

    for (let i = 0; i < video.textTracks.length; i += 1) {
      const track = video.textTracks[i];
      if (track.kind !== 'subtitles' && track.kind !== 'captions') continue;
      if (!cueTracks.has(track)) {
        cueTracks.add(track);
        try {
          track.addEventListener('cuechange', onCueChange);
        } catch {
          // Ignore.
        }
      }

      if (track.mode === 'disabled') {
        if (preferredTrack === track) preferredTrack = null;
        managedTracks.delete(track);
        continue;
      }

      const info = managedTracks.get(track);
      const canBeVisible = track.mode === 'showing' || Boolean(info && info.wasShowing);
      if (!canBeVisible) continue;

      const lang = C.normalizeLang(track.language) || C.normalizeLang(track.label);
      if (settings.source !== 'auto' && lang && lang !== settings.source) continue;

      const text = activeCueText(track, now);
      if (!text) continue;

      let score = 20;
      if (track === preferredTrack) score += 12;
      if (track.mode === 'showing') score += 5;
      if (lang) score += 2;
      if (lang === settings.langA || lang === settings.langB) score += 3;
      if (score > winnerScore) {
        winner = track;
        winnerScore = score;
      }
    }

    if (!winner) return null;

    preferredTrack = winner;
    let info = managedTracks.get(winner);
    if (!info) {
      info = { wasShowing: winner.mode === 'showing', originalMode: winner.mode };
      managedTracks.set(winner, info);
    } else if (winner.mode === 'showing') {
      info.wasShowing = true;
    }

    if (settings.hideNative) {
      if (winner.mode !== 'disabled' && winner.mode !== 'hidden') {
        try {
          winner.mode = 'hidden';
        } catch {
          // Some players do not allow changing mode.
        }
      }
    } else if (info.wasShowing && winner.mode === 'hidden') {
      try {
        winner.mode = 'showing';
      } catch {
        // Ignore.
      }
    }

    const lang = C.normalizeLang(winner.language) || C.normalizeLang(winner.label);
    return {
      type: 'track',
      text: activeCueText(winner, now),
      track: winner,
      root: null,
      langHint: lang,
    };
  }

  function activeCueText(track, now) {
    let cues;
    try {
      cues = track.cues;
    } catch {
      return ''; // Cross-origin track: fall back to site-rendered captions.
    }
    if (!cues) return '';

    const active = [];
    for (let i = 0; i < cues.length && active.length < 4; i += 1) {
      const cue = cues[i];
      if (now >= cue.startTime - 0.02 && now < cue.endTime - 0.01) active.push(cue);
    }
    active.sort((a, b) => a.startTime - b.startTime);

    return active.map(cueToText).filter(Boolean).join('\n');
  }

  function nextCueContext(track, now, currentText) {
    let cues;
    try {
      cues = track.cues;
    } catch {
      return '';
    }
    if (!cues) return '';
    const next = [];
    for (let i = 0; i < cues.length && next.length < 2; i += 1) {
      const cue = cues[i];
      if (cue.startTime <= now + 0.05) continue;
      const text = cueToText(cue);
      if (!text || text === currentText) continue;
      next.push(text);
    }
    return next.join('\n').slice(0, 500);
  }

  function cueToText(cue) {
    try {
      if (typeof cue.getCueAsHTML === 'function') {
        const fragment = cue.getCueAsHTML();
        const holder = document.createElement('div');
        holder.appendChild(fragment);
        return cleanText(holder.textContent || '');
      }
    } catch {
      // Fall back to cue.text below.
    }
    return cleanText(cue.text || '');
  }

  // -------------------------------------------------------------------------
  // Added subtitles (OpenSubtitles or a file)
  // -------------------------------------------------------------------------

  function pageKey() {
    // Some sites (YouTube) keep the same path and change only the video id.
    const query = new URLSearchParams(location.search);
    const id = ['v', 'id', 'video', 'videoId', 'episode'].map((name) => query.get(name) || '').join('|');
    return `${location.host}${location.pathname}|${id}`;
  }

  function loadSubtitles(message) {
    const video = getPrimaryVideo();
    if (!video) return { ok: false, reason: 'no-video' };
    const raw = Array.isArray(message.cues) ? message.cues : [];
    const cues = [];
    for (const cue of raw) {
      const startTime = Number(cue && cue.startTime);
      const endTime = Number(cue && cue.endTime);
      const text = cleanText(String((cue && cue.text) || '')).slice(0, 800);
      if (Number.isFinite(startTime) && Number.isFinite(endTime) && endTime > startTime && text) {
        cues.push({ startTime, endTime, text });
      }
      if (cues.length >= 20000) break;
    }
    if (!cues.length) return { ok: false, reason: 'empty' };
    cues.sort((a, b) => a.startTime - b.startTime);

    // Slot "a" is the top/original line. A file in slot "b" is shown as the
    // second line instead of a translation (two files, no translator needed).
    const slotName = message.slot === 'b' ? 'b' : 'a';
    if (!loadedSubs || loadedSubs.page !== pageKey()) loadedSubs = { page: pageKey(), a: null, b: null };
    loadedSubs.pair = slotName === 'b' || message.pair === true;
    if (!loadedSubs.pair) loadedSubs.b = null; // one translated file replaces a pair
    const lang = C.normalizeLang(message.lang);
    loadedSubs[slotName] = {
      name: String(message.name || 'Subtitles').slice(0, 120),
      lang: C.isSupported(lang) ? lang : '',
      cues,
      offset: 0,
      track: { mode: 'showing', kind: 'subtitles', cues: cues.slice() },
    };
    setSubsOffset(slotName, Number(message.offset) || 0, true);
    resetPrefetch();
    state.original = '';
    const lines = `${cues.length} subtitle ${cues.length === 1 ? 'line' : 'lines'}`;
    showToast(
      settings.enabled
        ? `Added ${lines} ✓`
        : `Added ${lines}. Press Start (or Show dual subtitles) in the Dual Subs panel to see them.`
    );
    tick();
    return { ok: true, loaded: true, enabled: settings.enabled, loadedSubs: loadedSubsInfo() };
  }

  function setSubsOffset(slotName, seconds, quiet) {
    const slot = loadedSubs && loadedSubs[slotName];
    if (!slot) return;
    const offset = Math.max(-600, Math.min(600, Math.round(seconds * 10) / 10));
    slot.offset = offset;
    // A positive offset shows every line later.
    slot.track.cues = slot.cues.map((cue) => ({
      startTime: cue.startTime + offset,
      endTime: cue.endTime + offset,
      text: cue.text,
    }));
    resetPrefetch();
    if (!quiet) {
      const which = loadedSubs.a && loadedSubs.b ? (slotName === 'a' ? 'Top line' : 'Bottom line') : 'Subtitle';
      showToast(`${which} timing: ${offset > 0 ? '+' : ''}${offset.toFixed(1)} s`);
    }
    if (initialized && settings.enabled) {
      state.original = '';
      tick();
    }
  }

  function clearLoadedSubtitles(slotName) {
    if (loadedSubs && slotName && loadedSubs[slotName]) {
      loadedSubs[slotName] = null;
      if (!loadedSubs.a && !loadedSubs.b) loadedSubs = null;
    } else {
      loadedSubs = null;
    }
    activeTrack = null;
    resetPrefetch();
    clearCaption();
    if (initialized && settings.enabled) tick();
  }

  function slotInfo(slot) {
    if (!slot) return null;
    return { name: slot.name, lang: slot.lang, count: slot.cues.length, offset: slot.offset };
  }

  function loadedSubsInfo() {
    if (!loadedSubs) return null;
    const first = loadedSubs.a || loadedSubs.b;
    return {
      ...slotInfo(first),
      pair: loadedSubs.pair,
      a: slotInfo(loadedSubs.a),
      b: slotInfo(loadedSubs.b),
    };
  }

  /** Wake up exactly when the next added line starts or ends. */
  function scheduleLoadedTick(video) {
    clearTimeout(loadedTimer);
    if (!loadedSubs || video.paused || video.ended) return;
    const now = video.currentTime;
    let next = Infinity;
    for (const slot of [loadedSubs.a, loadedSubs.b]) {
      if (!slot) continue;
      for (const cue of slot.track.cues) {
        if (cue.startTime > now + next) break;
        for (const time of [cue.startTime, cue.endTime]) {
          if (time > now + 0.005) next = Math.min(next, time - now);
        }
      }
    }
    const wait = (next * 1000) / (video.playbackRate || 1);
    if (wait < 350) loadedTimer = setTimeout(onCueChange, Math.max(4, wait + 4));
  }

  /** While added subtitles are used, the player's own must not show as well. */
  function hideNativeTracks(video) {
    for (const track of Array.from(video.textTracks)) {
      if (track.mode !== 'showing' || (track.kind !== 'subtitles' && track.kind !== 'captions')) continue;
      if (!managedTracks.has(track)) managedTracks.set(track, { wasShowing: true, originalMode: 'showing' });
      try {
        track.mode = 'hidden';
      } catch {
        // Ignore.
      }
    }
  }

  function readLoadedSource(video) {
    const now = Number.isFinite(video.currentTime) ? video.currentTime : 0;
    const a = loadedSubs.a;
    const b = loadedSubs.b;
    const textA = a ? activeCueText(a.track, now) : '';
    if (!loadedSubs.pair) {
      if (!textA) return null;
      return { type: 'file', text: textA, track: a.track, root: null, langHint: a.lang };
    }
    // Two files: each line comes from its own file, nothing is translated.
    const textB = b ? activeCueText(b.track, now) : '';
    if (!textA && !textB) return null;
    return {
      type: 'pair',
      text: textA || textB,
      second: textB,
      secondOnly: !textA,
      track: null,
      root: null,
      langHint: (a && a.lang) || '',
    };
  }

  function readManualSource(video) {
    const selector = manualSelectors[siteKey()];
    if (!selector) return null;

    const elements = deepQueryAll(selector);
    if (!elements.length) return null;

    let element = null;
    for (const candidate of elements) {
      if (isDisplayed(candidate)) {
        element = candidate;
        break;
      }
    }
    if (!element) element = elements[0];

    const text = textOf(element);
    if (!text) return null;
    return { type: 'manual', text, root: element, langHint: '' };
  }

  function readAdapterSource(video) {
    const adapter = currentAdapter();
    if (!adapter) return null;
    const videoRect = video.getBoundingClientRect();

    for (const selector of adapter.text) {
      const elements = deepQueryAll(selector);

      const parts = [];
      let root = null;

      for (const element of elements) {
        if (!isDisplayed(element, Boolean(adapter.allowZeroHeight))) continue;
        const rect = element.getBoundingClientRect();
        if (!overlapsRect(rect, videoRect, 0.12)) continue;

        const text = textOf(element);
        if (!text || text.length > 600 || C.isNoise(text) || !C.hasLetters(text)) continue;

        let opacity = 1;
        try {
          opacity = Number(getComputedStyle(element).opacity);
        } catch {
          opacity = 1;
        }
        // YouTube keeps fading-out caption windows in the DOM. Ignoring them
        // prevents the overlay from briefly joining the old and new lines.
        // Do not apply this to a layer we hid ourselves: Shaka uses the text
        // container itself as the root, so its computed opacity becomes 0.
        if (
          !element.classList.contains(hiddenClass) &&
          !isPrehiddenByUs(element) &&
          Number.isFinite(opacity) &&
          opacity < 0.25
        ) {
          continue;
        }

        if (parts.some((part) => part.text === text || part.text.includes(text) || text.includes(part.text))) {
          continue;
        }

        parts.push({ element, text, top: rect.top, opacity });
        if (!root) root = findAdapterRoot(element, adapter);
      }

      if (parts.length) {
        if (adapter.single && parts.length > 1) {
          // Prefer the fully visible/newest caption window; do not concatenate
          // a fading previous window with the current one.
          parts.sort((a, b) => b.opacity - a.opacity || b.top - a.top);
          parts.splice(1);
        } else {
          parts.sort((a, b) => a.top - b.top);
        }
        return {
          type: 'dom',
          text: parts.map((part) => part.text).join('\n'),
          root: root || parts[0].element,
          langHint: '',
          adapter,
        };
      }
    }
    return null;
  }

  function findAdapterRoot(element, adapter) {
    for (const selector of adapter.hide) {
      const closest = closestDeep(element, selector);
      if (closest) return closest;
    }
    return element;
  }

  function readGenericSource(video) {
    const videoRect = video.getBoundingClientRect();
    let best = null;
    let bestScore = 0;

    // One combined query is much faster than one per selector.
    for (const element of deepQueryAll(GENERIC_CAPTION_SELECTORS.join(',')).slice(0, 1500)) {
      const candidate = scoreGenericCandidate(element, videoRect);
      if (candidate && candidate.score > bestScore) {
        best = candidate;
        bestScore = candidate.score;
      }
    }

    if (!best || bestScore < 11) return null;
    return { type: 'dom', text: best.text, root: best.element, langHint: '' };
  }

  function scoreGenericCandidate(element, videoRect) {
    if (!(element instanceof Element)) return null;
    if (element === ROOT || element === document.body || element === host) return null;
    if (element.closest('[data-dualsubs-ui]')) return null;
    if (!isDisplayed(element)) return null;
    if (element.matches('video, canvas, audio, img, picture, svg')) return null;
    if (element.querySelector('video, audio, canvas')) return null;

    const rect = element.getBoundingClientRect();
    if (rect.width < 18 || rect.height < 8) return null;
    if (!overlapsRect(rect, videoRect, 0.1)) return null;
    if (rect.height > videoRect.height * 0.45) return null;
    if (rect.width > videoRect.width * 1.35) return null;

    const text = textOf(element);
    if (!text || text.length > 300) return null;
    if (!C.hasLetters(text) || C.isNoise(text)) return null;

    const control = element.closest(CONTROL_SELECTOR);
    if (control) {
      const marker = hasCaptionMarker(control);
      if (!marker) return null;
    }

    if (element.getAttribute('aria-hidden') === 'true') return null;

    let score = 0;
    if (hasCaptionMarker(element)) score += 10;
    if (element.hasAttribute('aria-live')) score += 2;

    const centerOffset = Math.abs(rect.left + rect.width / 2 - (videoRect.left + videoRect.width / 2));
    if (centerOffset < videoRect.width * 0.18) score += 2;

    if (rect.top > videoRect.top + videoRect.height * 0.45) score += 3;
    if (rect.top > videoRect.top + videoRect.height * 0.72) score += 3;

    if (rect.width > videoRect.width * 0.18) score += 2;
    if (text.length >= 2 && text.length <= 180) score += 2;
    if (element.children.length <= 6) score += 2;
    if (element.children.length === 0) score += 1;

    try {
      const style = getComputedStyle(element);
      if (style.textShadow && style.textShadow !== 'none') score += 1;
    } catch {
      // Ignore.
    }

    if (score < 11) return null;
    return { element, text, score };
  }

  function hasCaptionMarker(element) {
    if (!element) return false;
    let className = '';
    try {
      className = typeof element.className === 'string' ? element.className : element.className.baseVal || '';
    } catch {
      className = '';
    }
    const signature = [
      element.id,
      className,
      element.getAttribute('data-testid') || '',
      element.getAttribute('aria-label') || '',
    ]
      .join(' ')
      .toLowerCase();
    return CAPTION_MARKER_RE.test(signature);
  }

  function overlapsRect(rect, videoRect, paddingRatio) {
    const padX = videoRect.width * paddingRatio;
    const padY = videoRect.height * paddingRatio;
    return (
      rect.right > videoRect.left - padX &&
      rect.left < videoRect.right + padX &&
      rect.bottom > videoRect.top - padY &&
      rect.top < videoRect.bottom + padY
    );
  }

  const PREHIDDEN_SELECTOR = [
    '.shaka-text-container',
    '[class*="shaka-text" i]',
    '.bmpui-ui-subtitle-label',
    '.vjs-text-track-display',
    '.jw-text-track-display',
  ].join(',');

  function isPrehiddenByUs(element) {
    if (!ROOT.classList.contains('dualsubs-active')) return false;
    if (inlineHidden.has(element)) return true;
    try {
      return Boolean(element.closest(PREHIDDEN_SELECTOR));
    } catch {
      return false;
    }
  }

  function isDisplayed(element, allowZeroHeight) {
    if (!element || !element.isConnected) return false;
    let style;
    try {
      style = getComputedStyle(element);
    } catch {
      return false;
    }
    if (style.display === 'none' || style.visibility === 'hidden' || style.visibility === 'collapse') return false;

    const hiddenByUs = element.classList.contains(hiddenClass) || isPrehiddenByUs(element);
    if (!hiddenByUs && Number(style.opacity) === 0) return false;

    // Zero-height caption containers (Shaka) can report zero-size visibility
    // in some Firefox versions. They are valid as long as their children and
    // CSS visibility are present, so skip the size-based check for them.
    if (!allowZeroHeight && typeof element.checkVisibility === 'function') {
      try {
        if (!element.checkVisibility({ checkOpacity: false, checkVisibilityCSS: true })) return false;
      } catch {
        // Fall back to rect checks.
      }
    }

    const rect = element.getBoundingClientRect();
    return rect.width > 3 && (allowZeroHeight || rect.height > 3);
  }

  function textOf(element) {
    if (!element) return '';
    let text = '';
    try {
      text = element.innerText;
    } catch {
      text = '';
    }
    if (!text) text = element.textContent || '';
    return cleanText(text);
  }

  function cleanText(value) {
    return String(value || '')
      .replace(/\u00a0/g, ' ')
      .replace(/\u200b/g, '')
      .replace(/\r/g, '')
      .replace(/[ \t]+/g, ' ')
      .replace(/ *\n */g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  }

  // -------------------------------------------------------------------------
  // Native caption hiding
  // -------------------------------------------------------------------------

  function applyNativeHiding(source) {
    if (!settings.hideNative) {
      clearDomHiding();
      restoreManagedTracks(false);
      return;
    }

    hideAdapterRoots();

    if (source.type === 'track') {
      releaseSourceDomRoot();
      if (source.track && source.track.mode !== 'disabled' && source.track.mode !== 'hidden') {
        try {
          source.track.mode = 'hidden';
        } catch {
          // Ignore.
        }
      }
      return;
    }

    if (source.root) setSourceDomRoot(source.root);
  }

  function hideAdapterRoots() {
    const adapter = currentAdapter();
    if (!adapter) return;
    for (const selector of adapter.hide) {
      for (const element of deepQueryAll(selector)) hideDomElement(element);
    }
  }

  function setSourceDomRoot(element) {
    if (sourceDomRoot && sourceDomRoot !== element) {
      if (!isInsideAdapter(sourceDomRoot)) unhideDomElement(sourceDomRoot);
    }
    sourceDomRoot = element;
    hideDomElement(element);
  }

  function releaseSourceDomRoot() {
    if (sourceDomRoot && !isInsideAdapter(sourceDomRoot)) unhideDomElement(sourceDomRoot);
    sourceDomRoot = null;
  }

  function isInsideAdapter(element) {
    const adapter = currentAdapter();
    if (!adapter) return false;
    for (const selector of adapter.hide) {
      if (closestDeep(element, selector)) return true;
    }
    return false;
  }

  function hideDomElement(element) {
    if (!element || !element.isConnected) return;
    if (element === ROOT || element === document.body || element === host) return;
    if (element.matches('video, canvas, html, body')) return;
    if (!element.classList.contains(hiddenClass)) {
      element.classList.add(hiddenClass);
    }
    // Page style sheets (including content.css) do not reach inside shadow
    // DOM, so hide those elements with an inline style instead.
    if (element.getRootNode() !== document && !inlineHidden.has(element)) {
      inlineHidden.set(element, {
        opacity: element.style.getPropertyValue('opacity'),
        priority: element.style.getPropertyPriority('opacity'),
      });
      element.style.setProperty('opacity', '0', 'important');
    }
    hiddenDom.add(element);
  }

  function restoreInline(element) {
    const saved = inlineHidden.get(element);
    if (!saved) return;
    inlineHidden.delete(element);
    try {
      if (saved.opacity) element.style.setProperty('opacity', saved.opacity, saved.priority);
      else element.style.removeProperty('opacity');
    } catch {
      // Ignore.
    }
  }

  function unhideDomElement(element) {
    if (!element) return;
    try {
      element.classList.remove(hiddenClass);
    } catch {
      // Ignore.
    }
    restoreInline(element);
    hiddenDom.delete(element);
  }

  function clearDomHiding() {
    for (const element of hiddenDom) {
      try {
        element.classList.remove(hiddenClass);
      } catch {
        // Ignore.
      }
      restoreInline(element);
    }
    hiddenDom.clear();
    sourceDomRoot = null;
  }

  function restoreManagedTracks(clear) {
    for (const [track, info] of managedTracks) {
      try {
        if (info.originalMode === 'showing' && track.mode === 'hidden') {
          track.mode = 'showing';
        }
      } catch {
        // Ignore.
      }
    }
    if (clear) {
      managedTracks.clear();
      preferredTrack = null;
    }
  }

  // -------------------------------------------------------------------------
  // Overlay
  // -------------------------------------------------------------------------

  function createOverlay() {
    if (host) return;

    host = document.createElement('div');
    host.id = 'dualsubs-overlay-host';
    host.setAttribute('data-dualsubs-ui', '');
    host.setAttribute('translate', 'no');
    host.setAttribute('aria-label', 'Dual subtitles');
    host.style.cssText = [
      'position: fixed',
      'inset: auto',
      'left: 0px',
      'top: auto',
      'right: auto',
      'bottom: 8vh',
      'width: 100px',
      'height: auto',
      'margin: 0',
      'padding: 0',
      'border: 0',
      'background: transparent',
      'color: #fff',
      'max-width: none',
      'max-height: none',
      'overflow: visible',
      'pointer-events: none',
      'z-index: 2147483647',
      'font-size: initial',
      'visibility: hidden',
    ].join(';');

    if (supportsPopover) {
      host.setAttribute('popover', 'manual');
    }

    shadow = host.attachShadow({ mode: DEBUG ? 'open' : 'closed' });
    shadow.innerHTML = `
      <style>
        :host { display: block; }
        .stack {
          box-sizing: border-box;
          display: flex;
          flex-direction: column;
          width: fit-content;
          max-width: min(100%, 1200px);
          -webkit-text-size-adjust: 100%;
          text-size-adjust: 100%;
          margin: 0 auto;
          padding: .18em .4em .22em;
          border-radius: .35em;
          background: rgba(0, 0, 0, var(--ds-bg-alpha, 0));
          color: #fff;
          font-family: ui-sans-serif, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Arial, sans-serif;
          font-weight: 700;
          line-height: 1.24;
          text-align: center;
          text-shadow: 0 1px 2px #000, 0 0 5px rgba(0,0,0,.95);
          pointer-events: none;
        }
        .line {
          margin: 0;
          white-space: pre-line;
          overflow-wrap: anywhere;
          text-wrap: balance;
        }
        .original {
          order: 1;
          color: var(--ds-source-color, #fff);
          font-size: calc(var(--ds-font-size, 28) * .9px);
          opacity: .95;
        }
        .translation {
          order: 2;
          margin-top: .1em;
          color: var(--ds-translation-color, #ffe082);
          font-size: calc(var(--ds-font-size, 28) * 1px);
        }
        .translation-first .translation { order: 1; }
        .translation-first .original { order: 2; margin-top: .1em; }
        .status { order: 3; }
        .setup { order: 4; }
        .translation.pending { opacity: .65; }
        .status {
          margin-top: .22em;
          font-size: max(10px, min(12px, calc(var(--ds-font-size, 28) * .5px)));
          font-weight: 500;
          line-height: 1.3;
          color: #d6f1ff;
          opacity: .95;
        }
        .setup {
          pointer-events: auto;
          margin: .38em auto 0;
          padding: .38em .9em;
          border: 1px solid #1e5f95;
          border-radius: 4px;
          background: linear-gradient(180deg, #a8dcfb 0%, #6cbdf0 49%, #2f93dd 50%, #4fb0ec 100%);
          box-shadow: inset 0 0 0 1px rgba(255,255,255,.7);
          color: #fff;
          font: 700 12px/1.25 "Segoe UI", "Helvetica Neue", ui-sans-serif, -apple-system, BlinkMacSystemFont, sans-serif;
          text-shadow: none;
          cursor: pointer;
        }
        .setup:hover { filter: brightness(1.08); }
        [hidden] { display: none !important; }
      </style>
      <div class="stack" role="region" aria-live="polite" aria-atomic="true">
        <div class="line original" lang="de" dir="auto"></div>
        <div class="line translation" lang="en" dir="auto"></div>
        <div class="status" hidden></div>
        <button class="setup" type="button" hidden></button>
      </div>
    `;

    stackEl = shadow.querySelector('.stack');
    originalEl = shadow.querySelector('.original');
    translationEl = shadow.querySelector('.translation');
    statusEl = shadow.querySelector('.status');
    setupButton = shadow.querySelector('.setup');

    setupButton.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      retryCurrentTranslation();
    });

    (document.body || ROOT).appendChild(host);
  }

  function render() {
    if (!host) createOverlay();

    if (!state.original) {
      overlayWanted = false;
      hideOverlay();
      emitDebug();
      return;
    }

    if (state.hiddenForSync && state.pending && !state.translation) {
      overlayWanted = false;
      hideOverlay();
      emitDebug();
      return;
    }

    ensureOverlay();
    overlayWanted = true;

    stackEl.classList.toggle('translation-first', settings.order === 'translation-top');
    host.style.setProperty('--ds-bg-alpha', String(settings.backgroundOpacity / 100));
    host.style.setProperty('--ds-source-color', settings.sourceColor);
    host.style.setProperty('--ds-translation-color', settings.translationColor);

    originalEl.textContent = state.original;
    originalEl.lang = state.sourceLang;
    originalEl.hidden = Boolean(state.secondOnly);

    const translationText = state.translation || (state.pending ? '…' : '');
    translationEl.textContent = translationText;
    translationEl.lang = state.targetLang;
    translationEl.hidden = !translationText;
    translationEl.classList.toggle('pending', !state.translation && state.pending);

    statusEl.textContent = state.status || '';
    statusEl.hidden = !state.status;

    setupButton.hidden = !state.setup;
    setupButton.textContent = state.setupLabel || 'Download offline language pack';

    updatePosition();
    emitDebug();
  }

  function ensureOverlay() {
    if (!host) createOverlay();
    if (!host.isConnected) (document.body || ROOT).appendChild(host);

    if (supportsPopover) {
      if (!host.matches(':popover-open')) {
        try {
          host.showPopover();
        } catch {
          supportsPopover = false;
          host.removeAttribute('popover');
          host.style.display = 'block';
        }
      }
    } else {
      host.style.display = 'block';
    }
  }

  function hideOverlay() {
    if (!host) return;
    if (supportsPopover) {
      try {
        if (host.matches(':popover-open')) host.hidePopover();
      } catch {
        // Ignore.
      }
    } else {
      host.style.display = 'none';
    }
    host.style.visibility = 'hidden';
  }

  function updatePosition() {
    if (!host || !state.original) return;

    const rect = anchorRect();
    if (!rect) {
      host.style.visibility = 'hidden';
      return;
    }

    const onScreen =
      rect.bottom > 0 &&
      rect.top < innerHeight &&
      rect.right > 0 &&
      rect.left < innerWidth &&
      rect.width > 80;
    if (!onScreen) {
      host.style.visibility = 'hidden';
      return;
    }

    // Only the part of the video that is actually on screen counts (a phone
    // in portrait often shows the player half scrolled away or zoomed).
    const viewWidth = document.documentElement.clientWidth || innerWidth;
    const viewHeight = innerHeight;
    const visLeft = Math.max(0, rect.left);
    const visRight = Math.min(viewWidth, rect.right);
    const visBottom = Math.min(viewHeight, rect.bottom);
    const visWidth = Math.max(0, visRight - visLeft);
    const visHeight = Math.max(0, visBottom - Math.max(0, rect.top));

    const gap = Math.max(6, Math.min(72, visHeight * 0.06));
    const inset = Math.min(visWidth * 0.02, 20);
    const left = visLeft + inset;
    const width = Math.max(80, visWidth - inset * 2);
    const bottom = Math.max(4, viewHeight - visBottom + gap);

    // Start from the chosen size, scaled down for small players
    // (phones, split screen, mini players).
    let font = Math.max(
      12,
      Math.min(settings.fontSize, Math.round(visWidth / 15), Math.round(visHeight / 9))
    );

    host.style.left = `${left}px`;
    host.style.width = `${width}px`;
    host.style.bottom = `${bottom}px`;
    host.style.top = 'auto';
    host.style.right = 'auto';
    host.style.setProperty('--ds-font-size', String(font));

    // Shrink further if both lines would cover too much of the picture.
    // Never below 12 px, so it stays readable on a phone; a very long line on a
    // tiny player may then reach a little higher up the picture instead.
    const limit = Math.max(40, visHeight * 0.42);
    for (let i = 0; i < 6 && font > 12 && host.offsetHeight > limit; i += 1) {
      font = Math.max(12, Math.round(font * 0.87));
      host.style.setProperty('--ds-font-size', String(font));
    }
    host.style.visibility = 'visible';
  }

  function anchorRect() {
    if (activeVideo && activeVideo.isConnected) {
      const rect = activeVideo.getBoundingClientRect();
      if (rect.width > 2 && rect.height > 2) return rect;
    }
    if (sourceDomRoot && sourceDomRoot.isConnected) {
      return sourceDomRoot.getBoundingClientRect();
    }
    return null;
  }

  function emitDebug() {
    if (!DEBUG) return;
    try {
      document.dispatchEvent(
        new CustomEvent('dualsubs:debug', {
          detail: {
            original: state.original,
            translation: state.translation,
            sourceLang: state.sourceLang,
            targetLang: state.targetLang,
            pending: state.pending,
            status: state.status,
            setup: state.setup,
            sourceType: state.sourceType,
            enabled: settings.enabled,
            hiddenNative: hiddenDom.size,
            managedTracks: managedTracks.size,
            provider: lastProvider,
            prefetchQueue: prefetchQueue.length,
            prefetching: prefetchBusy,
          },
        })
      );
    } catch {
      // Ignore.
    }
  }

  // -------------------------------------------------------------------------
  // Translation
  // -------------------------------------------------------------------------

  async function requestServerTranslation(text, source, target, previous, next) {
    if (!API || !API.runtime || !API.runtime.sendMessage) {
      throw new Error('The extension background page is not available.');
    }

    let response;
    try {
      response = await API.runtime.sendMessage({
        type: 'dualsubs:translate',
        text,
        source,
        target,
        previous: String(previous || '').slice(0, 800),
        next: String(next || '').slice(0, 500),
      });
    } catch (error) {
      throw new Error(
        'Could not reach the local translator. Press Start in the extension popup, then press Retry.'
      );
    }

    if (!response) {
      throw new Error('The local translator did not respond. Press Start in the extension popup.');
    }
    if (!response.ok) {
      const hint = response.hint ? ` ${response.hint}` : '';
      throw new Error(`${response.error || 'Translation failed.'}${hint}`);
    }
    if (!response.translation) {
      throw new Error('The local translator returned an empty result.');
    }
    return response;
  }

  function requestTranslation(text, source, target, force, previous, next) {
    const seq = ++translationSeq;
    const key = `${source}|${target}|${text}`;

    state.pending = false;
    state.status = '';
    state.setup = false;
    state.setupLabel = '';
    state.retry = false;
    state.pendingPair = null;

    if (!C.hasLetters(text)) {
      state.hiddenForSync = false;
      cancelRevealFallback();
      render();
      return;
    }

    if (!force && translationCache.has(key)) {
      state.translation = translationCache.get(key);
      state.hiddenForSync = false;
      cancelRevealFallback();
      render();
      maybePrefetch();
      return;
    }

    state.pending = true;
    render();
    scheduleRevealFallback();

    requestServerTranslation(text, source, target, previous, next)
      .then((response) => {
        const output = cleanText(response.translation || '');
        if (!output) throw new Error('The local translator returned an empty result.');
        if (response.provider) lastProvider = response.provider;
        cacheTranslation(key, output);
        if (seq !== translationSeq || state.original !== text) return;

        state.translation = output;
        state.pending = false;
        state.hiddenForSync = false;
        state.status = '';
        state.setup = false;
        state.retry = false;
        state.pendingPair = null;
        cancelRevealFallback();
        render();
        maybePrefetch();
      })
      .catch((error) => {
        if (seq !== translationSeq || state.original !== text) return;
        state.pending = false;
        state.hiddenForSync = false;
        state.translation = '';
        state.status = errorText(error);
        cancelRevealFallback();
        state.setup = true;
        state.setupLabel = 'Retry translation';
        state.retry = true;
        state.pendingPair = { source, target };
        render();
      });
  }

  function isFastProvider(provider) {
    return provider === 'argos' || provider === 'mock';
  }

  function maybePrefetch() {
    if (!settings.enabled || !activeTrack || !state.original) return;
    if (!isFastProvider(lastProvider)) return;
    if (activeTrack.mode === 'disabled') return;

    const video = activeVideo;
    if (!video) return;

    const langKey = `${state.sourceLang}>${state.targetLang}`;
    if (prefetchLangKey !== langKey) {
      resetPrefetch();
      prefetchLangKey = langKey;
    }

    const now = Number.isFinite(video.currentTime) ? video.currentTime : 0;
    const upcoming = upcomingCueTexts(activeTrack, now, 60, 6);
    const valid = new Set(upcoming);

    // Drop queue entries that are no longer in the upcoming window (seek,
    // pause, or a captions-off toggle).
    prefetchQueue = prefetchQueue.filter((item) => valid.has(item.text));

    for (const text of upcoming) {
      const key = `${state.sourceLang}|${state.targetLang}|${text}`;
      if (translationCache.has(key) || prefetchQueued.has(key)) continue;
      prefetchQueue.push({
        text,
        source: state.sourceLang,
        target: state.targetLang,
        previous: state.original,
      });
    }

    pumpPrefetch();
  }

  function upcomingCueTexts(track, now, horizonSeconds, limit) {
    let cues;
    try {
      cues = track.cues;
    } catch {
      return [];
    }
    if (!cues) return [];

    const found = [];
    const seen = new Set();
    for (let i = 0; i < cues.length; i += 1) {
      const cue = cues[i];
      if (cue.startTime <= now + 0.05) continue;
      if (cue.startTime > now + horizonSeconds) break;
      const text = cueToText(cue);
      if (!text || text.length > 800 || seen.has(text)) continue;
      seen.add(text);
      found.push({ text, start: cue.startTime });
      if (found.length >= limit) break;
    }
    found.sort((a, b) => a.start - b.start);
    return found.map((item) => item.text);
  }

  function pumpPrefetch() {
    if (prefetchBusy || !isFastProvider(lastProvider)) return;

    while (prefetchQueue.length) {
      const item = prefetchQueue.shift();
      const key = `${item.source}|${item.target}|${item.text}`;
      if (translationCache.has(key) || prefetchQueued.has(key)) continue;

      prefetchBusy = true;
      prefetchQueued.add(key);

      API.runtime
        .sendMessage({
          type: 'dualsubs:translate',
          text: item.text,
          source: item.source,
          target: item.target,
          previous: item.previous,
          prefetch: true,
        })
        .then((response) => {
          if (response && response.provider) lastProvider = response.provider;
          if (response && response.ok && response.translation) {
            cacheTranslation(key, cleanText(response.translation));
          }
          if (response && response.skipped) {
            prefetchQueue = [];
          }
        })
        .catch(() => {
          // Prefetch is optional; the current-cue path shows any real error.
        })
        .finally(() => {
          prefetchQueued.delete(key);
          prefetchBusy = false;
          pumpPrefetch();
        });
      return;
    }
  }

  function resetPrefetch() {
    prefetchQueue = [];
    prefetchQueued.clear();
    prefetchLangKey = '';
  }

  function retryCurrentTranslation() {
    if (!state.original) return;
    state.setup = false;
    state.retry = false;
    state.status = '';
    requestTranslation(
      state.original,
      state.sourceLang,
      state.targetLang,
      true,
      state.previousContext || '',
      state.nextContext || ''
    );
  }

  function cacheTranslation(key, value) {
    translationCache.set(key, value);
    if (translationCache.size > 800) {
      const oldest = translationCache.keys().next().value;
      if (oldest !== undefined) translationCache.delete(oldest);
    }
  }

  function errorText(error) {
    const text = String(error && error.message ? error.message : error || 'Unknown error');
    return text.length > 220 ? `${text.slice(0, 217)}…` : text;
  }

  // -------------------------------------------------------------------------
  // Manual subtitle picker
  // -------------------------------------------------------------------------

  let picker = null;
  let highlight = null;
  let pickerTarget = null;
  let pickerTimer = 0;
  let pickerCandidates = [];
  let pickerIndex = 0;
  let pickerPoint = { x: 0, y: 0 };
  let pickerScanAt = 0;

  function startPicker() {
    if (!initialized || !settings.enabled) {
      return { ok: false, reason: 'disabled' };
    }
    if (picker) {
      stopPicker();
      return { ok: true, started: false, reason: 'cancelled' };
    }
    if (!getPrimaryVideo() && !state.original) {
      return { ok: false, reason: 'no-video' };
    }
    if (!document.body) return { ok: false, reason: 'no-video' };

    picker = createPickerBanner();
    highlight = createHighlightBox();
    document.body.appendChild(picker);
    document.body.appendChild(highlight);

    pickerCandidates = [];
    pickerIndex = 0;
    pickerPoint = { x: 0, y: 0 };
    pickerScanAt = 0;

    document.addEventListener('pointermove', onPickerMove, true);
    document.addEventListener('click', onPickerClick, true);
    document.addEventListener('keydown', onPickerKey, true);
    document.addEventListener('wheel', onPickerWheel, { capture: true, passive: false });
    window.addEventListener('scroll', onPickerScroll, true);

    pickerTimer = setTimeout(() => stopPicker(), 45000);
    updatePickerBanner();
    showToast('Wait for a subtitle to appear, then click it.');
    return { ok: true, started: true };
  }

  function stopPicker() {
    if (pickerTimer) clearTimeout(pickerTimer);
    pickerTimer = 0;
    pickerTarget = null;
    pickerCandidates = [];
    pickerIndex = 0;

    document.removeEventListener('pointermove', onPickerMove, true);
    document.removeEventListener('click', onPickerClick, true);
    document.removeEventListener('keydown', onPickerKey, true);
    document.removeEventListener('wheel', onPickerWheel, true);
    window.removeEventListener('scroll', onPickerScroll, true);

    if (picker) picker.remove();
    if (highlight) highlight.remove();
    picker = null;
    highlight = null;
  }

  function onPickerKey(event) {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      stopPicker();
      showToast('Subtitle picker cancelled.');
      return;
    }

    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      if (pickerCandidates.length < 2) return;
      event.preventDefault();
      event.stopPropagation();
      cyclePicker(event.key === 'ArrowDown' ? 1 : -1);
    }
  }

  function onPickerWheel(event) {
    if (pickerCandidates.length < 2) return;
    event.preventDefault();
    event.stopPropagation();
    cyclePicker(event.deltaY >= 0 ? 1 : -1);
  }

  function cyclePicker(step) {
    if (!pickerCandidates.length) return;
    pickerIndex = (pickerIndex + step + pickerCandidates.length) % pickerCandidates.length;
    pickerTarget = pickerCandidates[pickerIndex].element;
    drawHighlight(pickerTarget);
    updatePickerBanner();
  }

  function onPickerMove(event) {
    const path = event.composedPath ? event.composedPath() : [event.target];
    if (path.some(isOurUiNode)) return;

    pickerPoint = { x: event.clientX, y: event.clientY };
    const candidates = pickerCandidatesAtPoint(event.clientX, event.clientY, path[0]);
    const same =
      candidates.length === pickerCandidates.length &&
      candidates.every((candidate, index) => candidate.element === pickerCandidates[index].element);

    if (!same) {
      pickerCandidates = candidates;
      pickerIndex = 0;
    }

    const target = candidates[pickerIndex] ? candidates[pickerIndex].element : pickTargetFrom(path[0]);
    if (target === pickerTarget && same) return;
    pickerTarget = target;
    drawHighlight(target);
    updatePickerBanner();
  }

  function onPickerClick(event) {
    const path = event.composedPath ? event.composedPath() : [event.target];
    if (path.some(isOurUiNode)) return;

    event.preventDefault();
    event.stopPropagation();
    event.stopImmediatePropagation();

    const candidates = pickerCandidatesAtPoint(event.clientX, event.clientY, path[0]);
    if (candidates.length) {
      pickerCandidates = candidates;
      pickerIndex = Math.min(pickerIndex, candidates.length - 1);
      pickerTarget = candidates[pickerIndex].element;
    }

    const target = pickerTarget || pickTargetFrom(path[0]);
    stopPicker();
    if (!target) {
      showToast('Could not use that element. Try clicking the caption box itself.');
      return;
    }

    const selector = cssSelectorFor(target);
    if (!selector) {
      showToast('Could not build a stable selector for that element.');
      return;
    }

    manualSelectors[siteKey()] = selector;
    saveManualSelectors();
    translationSeq += 1;
    state = emptyState();
    overlayWanted = false;
    hideOverlay();
    tick();
    showToast('Got it! Dual Subs will remember this for this site.');
  }

  function onPickerScroll() {
    if (pickerTarget) drawHighlight(pickerTarget);
  }

  function pickerCandidatesAtPoint(x, y, topNode) {
    const video = getPrimaryVideo();
    const videoRect = video ? video.getBoundingClientRect() : null;
    const nodes = [];
    const add = (node) => {
      if (!node) return;
      const element = node.nodeType === 1 ? node : node.parentElement;
      if (element) nodes.push(element);
    };

    // The caption may sit below a transparent player/controls layer. Walk the
    // actual hit-test stack rather than only looking at event.target.
    let stack = [];
    try {
      stack = document.elementsFromPoint(x, y) || [];
    } catch {
      stack = [];
    }
    for (const element of stack) add(element);

    let current = topNode;
    for (let depth = 0; depth < 4 && current; depth += 1) {
      add(current);
      current = current.parentElement;
    }

    // pointer-events: none and obscured caption layers may not be returned by
    // elementsFromPoint, so also probe caption-like elements containing the point.
    const now = performance.now();
    if (now - pickerScanAt > 250) {
      pickerScanAt = now;
      for (const selector of GENERIC_CAPTION_SELECTORS) {
        const elements = deepQueryAll(selector);
        let count = 0;
        for (const element of elements) {
          if (count++ > 300) break;
          const rect = element.getBoundingClientRect();
          if (pointInRect(rect, x, y)) add(element);
        }
      }
    }

    const seen = new Set();
    const candidates = [];
    for (const node of nodes) {
      const target = pickTargetFrom(node);
      if (!target || seen.has(target)) continue;
      const score = pickerScore(target, x, y, videoRect);
      if (score <= 0) continue;
      seen.add(target);
      candidates.push({ element: target, score });
    }

    candidates.sort((a, b) => b.score - a.score);
    return candidates;
  }

  function pickerScore(element, x, y, videoRect) {
    if (!(element instanceof Element)) return -1;
    if (element === ROOT || element === document.body || element === host) return -1;
    if (!element.isConnected || !isDisplayed(element)) return -1;
    if (element.matches('video, canvas, audio, img, picture, svg, html, body')) return -1;
    if (element.querySelector('video, audio, canvas')) return -1;

    const rect = element.getBoundingClientRect();
    if (!pointInRect(rect, x, y)) return -1;
    if (rect.width < 4 || rect.height < 4) return -1;

    const text = textOf(element);
    if (!text || text.length > 400 || !C.hasLetters(text) || C.isNoise(text)) return -1;

    const marked = hasCaptionMarker(element) || element.hasAttribute('aria-live');
    if (!marked && rect.height > innerHeight * 0.55) return -1;

    const control = element.closest(CONTROL_SELECTOR);
    if (control && !hasCaptionMarker(control)) return -1;

    let score = 0;
    if (marked) score += 30;
    if (element.hasAttribute('aria-live')) score += 8;
    if (text.length >= 2 && text.length <= 200) score += 5;
    if (element.children.length <= 6) score += 3;
    if (element.children.length === 0) score += 2;

    if (videoRect) {
      const centerOffset = Math.abs(rect.left + rect.width / 2 - (videoRect.left + videoRect.width / 2));
      if (centerOffset < videoRect.width * 0.2) score += 5;
      if (rect.top > videoRect.top + videoRect.height * 0.55) score += 5;
      if (rect.width > videoRect.width * 0.12) score += 3;
    }

    try {
      const style = getComputedStyle(element);
      if (style.textShadow && style.textShadow !== 'none') score += 1;
    } catch {
      // Ignore.
    }

    return score;
  }

  function pointInRect(rect, x, y) {
    return x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom;
  }

  function updatePickerBanner() {
    if (!picker) return;
    if (pickerCandidates.length > 1) {
      picker.textContent = `Click the subtitle text · ↑/↓ tries another layer (${pickerIndex + 1}/${pickerCandidates.length}) · Esc to cancel`;
    } else {
      picker.textContent = 'Click the subtitle text · Esc to cancel';
    }
  }

  function isOurUiNode(node) {
    if (!node) return false;
    if (node === picker || node === highlight || node === host) return true;
    const element = node.nodeType === 1 ? node : node.parentElement;
    if (!element) return false;
    return Boolean(
      element.closest('[data-dualsubs-ui]') ||
        element.closest('[data-dualsubs-picker]') ||
        element.closest('[data-dualsubs-highlight]')
    );
  }

  function pickTargetFrom(node) {
    let element = node && node.nodeType === 1 ? node : node && node.parentElement;
    if (!element || element === ROOT || element === document.body) return null;
    if (element.closest('[data-dualsubs-ui]')) return null;

    let best = element;
    let current = element;
    for (let depth = 0; depth < 5 && current && current !== document.body && current !== ROOT; depth += 1) {
      if (current.matches('video, canvas, html, body')) break;
      if (current.closest('[data-dualsubs-ui]')) break;

      const text = textOf(current);
      if (text.length > 400) break;
      if (hasCaptionMarker(current) || current.hasAttribute('aria-live')) best = current;
      current = current.parentElement;
    }
    return best;
  }

  function drawHighlight(element) {
    if (!highlight || !element || !element.isConnected) return;
    const rect = element.getBoundingClientRect();
    highlight.style.left = `${rect.left}px`;
    highlight.style.top = `${rect.top}px`;
    highlight.style.width = `${rect.width}px`;
    highlight.style.height = `${rect.height}px`;
    highlight.style.visibility = rect.width > 2 && rect.height > 2 ? 'visible' : 'hidden';
  }

  function cssSelectorFor(element) {
    if (!element || !(element instanceof Element)) return '';
    if (element.id) {
      const idSelector = `#${cssEscape(element.id)}`;
      if (deepQueryAll(idSelector).length === 1) return idSelector;
    }

    const parts = [];
    let current = element;
    for (let depth = 0; depth < 7 && current && current !== document.body && current !== ROOT; depth += 1) {
      let part = current.tagName.toLowerCase();
      const classes = Array.from(current.classList || [])
        .filter((name) => name && !/^(active|show|visible|fade|playing|paused)$/i.test(name))
        .slice(0, 2);
      if (classes.length) part += `.${classes.map(cssEscape).join('.')}`;

      const parent = current.parentElement;
      if (parent) {
        const sameTag = Array.from(parent.children).filter((child) => child.tagName === current.tagName);
        if (sameTag.length > 1) part += `:nth-of-type(${sameTag.indexOf(current) + 1})`;
      }

      parts.unshift(part);
      const selector = parts.join(' > ');
      if (deepQueryAll(selector).length === 1) return selector;
      current = parent;
    }
    return parts.join(' > ');
  }

  function cssEscape(value) {
    if (globalThis.CSS && typeof globalThis.CSS.escape === 'function') return globalThis.CSS.escape(value);
    return String(value).replace(/[^a-zA-Z0-9_-]/g, (character) => `\\${character}`);
  }

  async function saveManualSelectors() {
    if (!API || !API.storage || !API.storage.local) return;
    try {
      await API.storage.local.set({ manualSelectors });
    } catch {
      // Ignore; the current frame still has it in memory.
    }
  }

  async function clearManualSelection() {
    const key = siteKey();
    if (manualSelectors[key]) {
      delete manualSelectors[key];
      await saveManualSelectors();
    }
    stopPicker();
    translationSeq += 1;
    state = emptyState();
    overlayWanted = false;
    hideOverlay();
    clearDomHiding();
    sourceDomRoot = null;
    tick();
    showToast('Saved subtitle box cleared.');
    return { ok: true };
  }

  function createPickerBanner() {
    const element = document.createElement('div');
    element.setAttribute('data-dualsubs-picker', '');
    element.style.cssText = [
      'position: fixed',
      'top: 16px',
      'left: 50%',
      'transform: translateX(-50%)',
      'z-index: 2147483647',
      'padding: 10px 14px',
      'border-radius: 5px',
      'background: linear-gradient(180deg, #8ddcff 0%, #1592d8 50%, #0a72b8 51%, #1a9ae0 100%)',
      'border: 1px solid rgba(255,255,255,.85)',
      'box-shadow: inset 0 1px 0 rgba(255,255,255,.7), 0 8px 28px rgba(0,50,100,.45)',
      'color: #fff',
      'font: 700 14px/1.3 "Segoe UI", "Helvetica Neue", ui-sans-serif, -apple-system, BlinkMacSystemFont, sans-serif',
      'text-shadow: 0 1px 2px rgba(0,40,80,.6)',
      'pointer-events: none',
      'max-width: calc(100vw - 32px)',
      'text-align: center',
    ].join(';');
    element.textContent = 'Click the subtitle text · Esc to cancel';
    return element;
  }

  function createHighlightBox() {
    const element = document.createElement('div');
    element.setAttribute('data-dualsubs-highlight', '');
    element.style.cssText = [
      'position: fixed',
      'left: 0',
      'top: 0',
      'width: 0',
      'height: 0',
      'z-index: 2147483646',
      'border: 3px solid #36b6ff',
      'background: rgba(54,182,255,.16)',
      'box-shadow: 0 0 14px rgba(54,182,255,.7)',
      'box-sizing: border-box',
      'pointer-events: none',
      'visibility: hidden',
      'border-radius: 4px',
    ].join(';');
    return element;
  }

  let toast = null;
  let toastTimer = 0;

  function showToast(message) {
    if (toast) toast.remove();
    if (toastTimer) clearTimeout(toastTimer);

    toast = document.createElement('div');
    toast.setAttribute('data-dualsubs-ui', '');
    toast.style.cssText = [
      'position: fixed',
      'left: 50%',
      // Top of the screen, so it never covers the subtitles at the bottom.
      'top: max(12px, env(safe-area-inset-top, 0px))',
      'transform: translateX(-50%)',
      'z-index: 2147483647',
      'padding: 9px 13px',
      'border-radius: 5px',
      'background: linear-gradient(180deg, #8ddcff 0%, #1592d8 50%, #0a72b8 51%, #1a9ae0 100%)',
      'border: 1px solid rgba(255,255,255,.85)',
      'box-shadow: inset 0 1px 0 rgba(255,255,255,.7), 0 8px 24px rgba(0,50,100,.4)',
      'color: #fff',
      'font: 700 13px/1.3 "Segoe UI", "Helvetica Neue", ui-sans-serif, -apple-system, BlinkMacSystemFont, sans-serif',
      'pointer-events: none',
      'max-width: min(90vw, 520px)',
      'text-align: center',
    ].join(';');
    toast.textContent = message;
    document.body.appendChild(toast);
    toastTimer = setTimeout(() => {
      if (toast) toast.remove();
      toast = null;
      toastTimer = 0;
    }, 3200);
  }

  // -------------------------------------------------------------------------
  // Go
  // -------------------------------------------------------------------------

  init().catch(() => {
    // A content script must never break the host page.
  });
})();
