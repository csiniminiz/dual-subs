/* Toolbar panel. Written for first-time users: three numbered steps
 * (switch on → languages → play), with plain-language status messages. */
(() => {
  'use strict';

  const API = globalThis.browser;
  const C = globalThis.DualSubsCommon;
  const { DEFAULTS, normalize } = C;

  const $ = (id) => document.getElementById(id);
  const el = {
    statusDot: $('status-dot'),
    statusTitle: $('status-title'),
    statusDetail: $('status-detail'),
    toggle: $('translator-toggle'),
    setupNeeded: $('setup-needed'),
    setupText: $('setup-text'),
    updateHelper: $('update-helper'),
    setupLink: $('setup-link'),
    langA: $('lang-a'),
    langB: $('lang-b'),
    swap: $('swap'),
    sourceA: $('source-a'),
    sourceB: $('source-b'),
    packBox: $('pack-box'),
    packIcon: $('pack-icon'),
    packText: $('pack-text'),
    packDownload: $('pack-download'),
    pick: $('pick'),
    addSubs: $('add-subs'),
    added: $('added'),
    addedText: $('added-text'),
    addedOffset: $('added-offset'),
    addedRemove: $('added-remove'),
    clearPick: $('clear-pick'),
    pickMessage: $('pick-message'),
    previewStack: $('preview-stack'),
    previewOriginal: $('preview-original'),
    previewTranslation: $('preview-translation'),
    sourceColor: $('source-color'),
    translationColor: $('translation-color'),
    fontSize: $('font-size'),
    fontValue: $('font-value'),
    backgroundOpacity: $('background-opacity'),
    backgroundValue: $('background-value'),
    hideNative: $('hide-native'),
    syncReveal: $('sync-reveal'),
    checkFrames: $('check-frames'),
    frameResults: $('frame-results'),
    serverUrl: $('server-url'),
    site: $('site'),
    version: $('version'),
    remoteBox: $('remote-box'),
    remoteAddress: $('remote-address'),
    remoteCode: $('remote-code'),
    remoteConnect: $('remote-connect'),
    remoteMessage: $('remote-message'),
    remoteConnected: $('remote-connected'),
    remoteConnectedText: $('remote-connected-text'),
    remoteChange: $('remote-change'),
    phoneFold: $('phone-fold'),
    phoneToggle: $('phone-toggle'),
    phoneInfo: $('phone-info'),
    phoneAddress: $('phone-address'),
    phoneCode: $('phone-code'),
    phoneNote: $('phone-note'),
    phoneNewCode: $('phone-newcode'),
  };

  let android = false;
  let pairLoaded = false;
  let editingRemote = false;

  const sourceButtons = Array.from(document.querySelectorAll('[data-source]'));
  const orderButtons = Array.from(document.querySelectorAll('[data-order]'));
  const presetButtons = Array.from(document.querySelectorAll('[data-preset]'));
  const themeButtons = Array.from(document.querySelectorAll('[data-theme-choice]'));

  const PRESETS = {
    classic: { sourceColor: '#ffffff', translationColor: '#ffe082' },
    aqua: { sourceColor: '#ffffff', translationColor: '#7fdcff' },
    lime: { sourceColor: '#ffffff', translationColor: '#b8f27a' },
    pearl: { sourceColor: '#cfeaff', translationColor: '#ffffff' },
  };

  /* Short sample lines for the look & feel preview. */
  const SAMPLES = {
    en: 'Hi, how are you?', de: "Hallo, wie geht's?", fr: 'Salut, ça va ?', es: 'Hola, ¿qué tal?',
    it: 'Ciao, come stai?', pt: 'Olá, tudo bem?', nl: 'Hoi, hoe gaat het?', hu: 'Szia, hogy vagy?',
    pl: 'Cześć, jak się masz?', cs: 'Ahoj, jak se máš?', sk: 'Ahoj, ako sa máš?', ro: 'Salut, ce mai faci?',
    sv: 'Hej, hur mår du?', da: 'Hej, hvordan går det?', nb: 'Hei, hvordan går det?', fi: 'Hei, mitä kuuluu?',
    el: 'Γεια, τι κάνεις;', tr: 'Merhaba, nasılsın?', ru: 'Привет, как дела?', uk: 'Привіт, як справи?',
    ar: 'مرحبا، كيف حالك؟', he: 'היי, מה שלומך?', hi: 'नमस्ते, आप कैसे हैं?', ja: 'やあ、元気？',
    ko: '안녕, 잘 지내?', zh: '嗨，你好吗？',
  };

  let settings = normalize(null);
  let activeTab = null;
  let translator = { state: 'unknown' };
  let busy = false;
  let refreshTimer = 0;
  let packTimer = 0;
  let saveTimer = 0;

  init().catch((error) => {
    console.error(error);
    setStatus('bad', 'Something went wrong', 'Close this panel and open it again.');
  });

  async function init() {
    fillLanguageMenus();
    const stored = await API.storage.local.get('settings');
    settings = normalize(stored.settings);
    applySettingsToUi();

    try {
      android = Boolean((await API.runtime.sendMessage({ type: 'dualsubs:platform' })).android);
    } catch {
      android = false;
    }
    document.body.classList.toggle('android', android);

    const tabs = await API.tabs.query({ active: true, currentWindow: true });
    activeTab = tabs && tabs[0] ? tabs[0] : null;
    if (!activeTab || !/^https?:/i.test(activeTab.url || '')) {
      // On Android the panel is its own page: use the video tab the add-on saw last.
      const target = await API.runtime.sendMessage({ type: 'dualsubs:target-tab' }).catch(() => null);
      if (target && typeof target.tabId === 'number') {
        activeTab = { id: target.tabId, title: target.title || '', url: target.host ? `https://${target.host}/` : '' };
      }
    }
    const host = hostOf(activeTab && activeTab.url);
    el.site.textContent = host ? `This site: ${host}` : 'This site: —';
    el.version.textContent = `v${API.runtime.getManifest().version}`;

    bindEvents();
    if (android) {
      const remote = await API.runtime.sendMessage({ type: 'dualsubs:remote-get' }).catch(() => null);
      if (remote && remote.address) el.remoteAddress.value = remote.address;
    } else {
      refreshPhone();
    }
    await refreshStatus();
    refreshAdded();
  }

  // ---------------------------------------------------------------------------
  // Android: connect to the computer
  // ---------------------------------------------------------------------------

  async function connectRemote() {
    el.remoteMessage.textContent = 'Connecting…';
    el.remoteMessage.className = 'hint';
    el.remoteConnect.disabled = true;
    let result;
    try {
      result = await API.runtime.sendMessage({
        type: 'dualsubs:remote-connect',
        address: el.remoteAddress.value,
        code: el.remoteCode.value,
      });
    } catch {
      result = null;
    }
    el.remoteConnect.disabled = false;
    if (result && result.ok) {
      editingRemote = false;
      el.remoteCode.value = '';
      el.remoteMessage.textContent = '';
      await refreshStatus();
      checkPacks(false);
      return;
    }
    el.remoteMessage.textContent = (result && result.error) || 'Could not connect.';
    el.remoteMessage.className = 'hint bad';
  }

  // ---------------------------------------------------------------------------
  // Desktop: let a phone use this translator
  // ---------------------------------------------------------------------------

  function showPhone(info) {
    if (!info) return;
    el.phoneToggle.checked = info.enabled;
    el.phoneInfo.hidden = !info.enabled;
    el.phoneCode.textContent = info.code || '—';
    if (!info.enabled) return;
    if (!info.running) {
      el.phoneAddress.textContent = '—';
      el.phoneNote.textContent = 'Press Start (step 1) so your phone can connect. The address appears then.';
    } else if (!info.active) {
      el.phoneAddress.textContent = '—';
      el.phoneNote.textContent = 'Switching phone access on…';
      setTimeout(refreshPhone, 1500);
    } else {
      el.phoneAddress.textContent = info.addresses.length ? info.addresses.join('  or  ') : '(no WiFi address found)';
      el.phoneNote.textContent =
        'If your computer asks whether Python may accept incoming connections, choose Allow. ' +
        'Keep the code private: anyone on your WiFi with it can use this translator.';
    }
  }

  async function refreshPhone() {
    const info = await API.runtime.sendMessage({ type: 'dualsubs:phone-get' }).catch(() => null);
    showPhone(info);
  }

  async function setPhone(change) {
    el.phoneToggle.disabled = true;
    el.phoneNewCode.disabled = true;
    const info = await API.runtime.sendMessage({ type: 'dualsubs:phone-set', ...change }).catch(() => null);
    el.phoneToggle.disabled = false;
    el.phoneNewCode.disabled = false;
    showPhone(info);
  }

  // ---------------------------------------------------------------------------
  // Settings
  // ---------------------------------------------------------------------------

  function fillLanguageMenus() {
    for (const select of [el.langA, el.langB]) {
      select.replaceChildren();
      for (const language of C.LANGUAGES) {
        const option = document.createElement('option');
        option.value = language.code;
        option.textContent = `${language.flag} ${language.native}`;
        if (language.native !== language.name) option.title = language.name;
        select.appendChild(option);
      }
    }
  }

  /* The popup never writes `enabled`; only the background page does. Saving
   * is debounced so dragging a slider does not flood storage.local. */
  function saveSettings() {
    settings = normalize(settings);
    clearTimeout(saveTimer);
    saveTimer = setTimeout(async () => {
      saveTimer = 0;
      try {
        const stored = await API.storage.local.get('settings');
        const current = normalize(stored.settings);
        await API.storage.local.set({ settings: normalize({ ...settings, enabled: current.enabled }) });
      } catch (error) {
        console.error(error);
      }
    }, 180);
  }

  function applySettingsToUi() {
    el.langA.value = settings.langA;
    el.langB.value = settings.langB;
    el.hideNative.checked = settings.hideNative;
    el.fontSize.value = String(settings.fontSize);
    el.fontValue.textContent = `${settings.fontSize} px`;
    el.sourceColor.value = settings.sourceColor;
    el.translationColor.value = settings.translationColor;
    el.backgroundOpacity.value = String(settings.backgroundOpacity);
    el.backgroundValue.textContent = settings.backgroundOpacity ? `${settings.backgroundOpacity}%` : 'None';
    el.syncReveal.checked = settings.syncReveal;
    el.serverUrl.value = settings.serverUrl;
    applyLanguageUi();
    applyOrderButtons();
    applyThemeButtons();
    applyPreview();
  }

  function applyThemeButtons() {
    for (const button of themeButtons) {
      button.setAttribute('aria-checked', String(button.dataset.themeChoice === settings.theme));
    }
  }

  function applyLanguageUi() {
    const a = C.languageInfo(settings.langA);
    const b = C.languageInfo(settings.langB);
    el.sourceA.textContent = a.native;
    el.sourceA.title = a.name;
    el.sourceB.textContent = b.native;
    el.sourceB.title = b.name;
    for (const button of sourceButtons) {
      const value = button.dataset.source === 'a' ? settings.langA : button.dataset.source === 'b' ? settings.langB : 'auto';
      button.setAttribute('aria-checked', String(settings.source === value));
    }
  }

  function applyOrderButtons() {
    for (const button of orderButtons) {
      button.setAttribute('aria-checked', String(button.dataset.order === settings.order));
    }
  }

  function applyPreview() {
    const sourceLang = settings.source === 'auto' ? settings.langA : settings.source;
    const targetLang = C.partner(sourceLang, settings);
    el.previewOriginal.textContent = SAMPLES[sourceLang] || SAMPLES.en;
    el.previewTranslation.textContent = SAMPLES[targetLang] || SAMPLES.en;
    el.previewOriginal.style.color = settings.sourceColor;
    el.previewTranslation.style.color = settings.translationColor;
    el.previewStack.style.setProperty('--bg-alpha', String(settings.backgroundOpacity / 100));
    el.previewStack.style.fontSize = `${Math.round(settings.fontSize * 0.55)}px`;
    el.previewStack.classList.toggle('translation-first', settings.order === 'translation-top');
    for (const button of presetButtons) {
      const preset = PRESETS[button.dataset.preset];
      const on = preset.sourceColor === settings.sourceColor && preset.translationColor === settings.translationColor;
      button.setAttribute('aria-pressed', String(on));
    }
  }

  function bindEvents() {
    el.toggle.addEventListener('click', toggleTranslator);
    el.updateHelper.addEventListener('click', async () => {
      el.updateHelper.disabled = true;
      const reply = await API.runtime.sendMessage({ type: 'dualsubs:update-helper' }).catch(() => null);
      el.updateHelper.disabled = false;
      await refreshStatus();
      if (!reply || !reply.ok) el.setupText.textContent = (reply && reply.error) || 'The update could not start. Try again.';
    });
    el.remoteConnect.addEventListener('click', connectRemote);
    el.remoteCode.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') connectRemote();
    });
    el.remoteChange.addEventListener('click', () => {
      editingRemote = true;
      renderPower(translator);
      el.remoteAddress.focus();
    });
    el.phoneToggle.addEventListener('change', () => setPhone({ enabled: el.phoneToggle.checked }));
    el.phoneNewCode.addEventListener('click', () => setPhone({ newCode: true }));

    el.langA.addEventListener('change', () => setPair(el.langA.value, settings.langB, 'a'));
    el.langB.addEventListener('change', () => setPair(settings.langA, el.langB.value, 'b'));
    el.swap.addEventListener('click', () => setPair(settings.langB, settings.langA));

    for (const button of sourceButtons) {
      button.addEventListener('click', () => {
        const which = button.dataset.source;
        settings.source = which === 'a' ? settings.langA : which === 'b' ? settings.langB : 'auto';
        applyLanguageUi();
        applyPreview();
        saveSettings();
      });
    }

    el.packDownload.addEventListener('click', () => checkPacks(true));

    for (const button of orderButtons) {
      button.addEventListener('click', () => {
        settings.order = button.dataset.order;
        applyOrderButtons();
        applyPreview();
        saveSettings();
      });
    }

    for (const button of themeButtons) {
      button.addEventListener('click', () => {
        settings.theme = button.dataset.themeChoice;
        if (globalThis.DualSubsTheme) globalThis.DualSubsTheme.set(settings.theme);
        applyThemeButtons();
        saveSettings();
      });
    }

    for (const button of presetButtons) {
      button.addEventListener('click', () => {
        Object.assign(settings, PRESETS[button.dataset.preset]);
        el.sourceColor.value = settings.sourceColor;
        el.translationColor.value = settings.translationColor;
        applyPreview();
        saveSettings();
      });
    }

    el.sourceColor.addEventListener('input', () => {
      settings.sourceColor = el.sourceColor.value;
      applyPreview();
      saveSettings();
    });
    el.translationColor.addEventListener('input', () => {
      settings.translationColor = el.translationColor.value;
      applyPreview();
      saveSettings();
    });
    el.fontSize.addEventListener('input', () => {
      settings.fontSize = Number(el.fontSize.value);
      el.fontValue.textContent = `${settings.fontSize} px`;
      applyPreview();
      saveSettings();
    });
    el.backgroundOpacity.addEventListener('input', () => {
      settings.backgroundOpacity = Number(el.backgroundOpacity.value);
      el.backgroundValue.textContent = settings.backgroundOpacity ? `${settings.backgroundOpacity}%` : 'None';
      applyPreview();
      saveSettings();
    });
    el.hideNative.addEventListener('change', () => {
      settings.hideNative = el.hideNative.checked;
      saveSettings();
    });
    el.syncReveal.addEventListener('change', () => {
      settings.syncReveal = el.syncReveal.checked;
      saveSettings();
    });

    el.serverUrl.addEventListener('change', async () => {
      const candidate = String(el.serverUrl.value || '').trim().replace(/\/+$/, '');
      const next = normalize({ ...settings, serverUrl: candidate });
      if (next.serverUrl !== candidate) {
        el.serverUrl.value = DEFAULTS.serverUrl;
        settings.serverUrl = DEFAULTS.serverUrl;
        setStatus('bad', 'That address is not allowed', 'Use an address on this computer, like http://127.0.0.1:8766');
      } else {
        settings.serverUrl = candidate;
      }
      saveSettings();
      setTimeout(refreshStatus, 250);
    });

    el.pick.addEventListener('click', startPicker);
    el.addSubs.addEventListener('click', openSubtitleWindow);
    for (const button of el.added.querySelectorAll('[data-delta]')) {
      button.addEventListener('click', () => changeOffset(Number(button.dataset.delta)));
    }
    el.addedRemove.addEventListener('click', async () => {
      await toFrames({ type: 'dualsubs:subs-clear' });
      el.added.hidden = true;
    });
    el.clearPick.addEventListener('click', clearPicker);
    el.checkFrames.addEventListener('click', checkFrames);
  }

  function setPair(a, b, changed) {
    if (a === b) {
      // Picking the same language on both sides: swap instead.
      if (changed === 'a') b = settings.langA;
      else a = settings.langB;
    }
    const keepSource = settings.source === 'auto' ? 'auto' : settings.source;
    settings.langA = a;
    settings.langB = b;
    settings.source = keepSource === a || keepSource === b ? keepSource : 'auto';
    el.langA.value = a;
    el.langB.value = b;
    applyLanguageUi();
    applyPreview();
    saveSettings();
    if (translator.state === 'running') setTimeout(() => checkPacks(false), 250);
  }

  // ---------------------------------------------------------------------------
  // Start / stop and status
  // ---------------------------------------------------------------------------

  async function toggleTranslator() {
    if (busy) return;
    busy = true;
    clearTimeout(refreshTimer);
    // On means "subtitles are shown": with two added files that works even
    // while the translator is off, so Stop simply hides them again.
    const stopping = settings.enabled && (translator.state === 'running' || translator.state === 'starting' || pairLoaded);
    renderPower({ ...translator, state: stopping ? 'stopping' : 'starting' });

    let response;
    try {
      response = await API.runtime.sendMessage({
        type: stopping ? 'dualsubs:stop-translator' : 'dualsubs:start-translator',
      });
    } catch {
      response = { ok: false, error: 'The extension did not respond. Close this panel and try again.' };
    }
    busy = false;

    if (response && response.ok) {
      settings.enabled = !stopping;
    } else if (response) {
      settings.enabled = Boolean(response.enabled);
    }
    await refreshStatus();

    if (response && !response.ok && response.nativeAvailable !== false) {
      setStatus('bad', stopping ? "Couldn't switch off" : "Couldn't switch on", response.error || '');
    } else if (response && response.warning) {
      setStatus('warn', 'Heads up', response.warning);
    }
  }

  async function refreshStatus() {
    clearTimeout(refreshTimer);
    let status;
    try {
      status = await API.runtime.sendMessage({ type: 'dualsubs:translator-status' });
    } catch {
      status = null;
    }
    if (!status) {
      translator = { state: 'error' };
      setStatus('bad', 'The extension is not responding', 'Close this panel and open it again.');
      return;
    }
    translator = status;
    if (typeof status.enabled === 'boolean') settings.enabled = status.enabled;
    renderPower(status);
    if (status.state === 'running') checkPacks(false);
    else hidePacks();
  }

  function renderPower(status) {
    const state = status.state || 'dormant';
    const running = state === 'running';
    const changing = state === 'starting' || state === 'stopping';
    const active = running && settings.enabled;
    const nativeMissing = status.nativeAvailable === false;
    const engineMissing = running && Boolean(status.providerError);

    if (status.remote) {
      renderRemote(status, changing);
      return;
    }
    el.remoteBox.hidden = true;
    el.remoteConnected.hidden = true;
    el.toggle.hidden = false;

    let dot = 'idle';
    let title = 'Off';
    let detail = 'Press Start when you want to watch something.';

    if (changing) {
      dot = 'warn';
      title = state === 'stopping' ? 'Switching off…' : 'Waking up…';
      detail = state === 'stopping' ? '' : 'The very first start can take up to 20 seconds.';
    } else if (engineMissing) {
      dot = 'warn';
      title = 'The translator has a problem';
      detail = status.providerError;
    } else if (active) {
      dot = 'ok';
      title = 'On';
      detail =
        status.provider === 'ollama'
          ? `Using Ollama (${status.model || 'local model'}). Translations take a moment.`
          : status.provider === 'mock'
            ? 'Test mode: lines are not really translated.'
            : 'Play a video and turn its subtitles on.';
    } else if (running) {
      dot = 'warn';
      title = 'Ready, but paused';
      detail = 'Press the button to show dual subtitles.';
    } else if (settings.enabled && pairLoaded) {
      dot = 'ok';
      title = 'On: two subtitle files';
      detail = 'Showing your two added files. The translator is off, which is fine for this.';
    } else if (nativeMissing) {
      dot = 'bad';
      title = 'One-time setup needed';
      detail = 'The small helper program is not installed on this computer yet.';
    } else if (status.error) {
      dot = 'bad';
      title = "Couldn't start";
      detail = status.error;
    }

    setStatus(dot, title, detail);

    el.toggle.disabled = busy || changing;
    const filesOnly = !running && settings.enabled && pairLoaded;
    el.toggle.classList.toggle('green', !active && !changing && !filesOnly);
    if (changing) el.toggle.textContent = state === 'stopping' ? 'Switching off…' : 'Starting…';
    else if (active || filesOnly) el.toggle.textContent = 'Stop';
    else if (running) el.toggle.textContent = 'Show dual subtitles';
    else el.toggle.textContent = 'Start';

    const update = status.update || {};
    const updating = update.state === 'running';
    const outdated = !changing && (status.canUpdateHelper === true || (!engineMissing && status.helperOutdated === true));
    const needsSetup = updating || (nativeMissing && !running) || engineMissing || outdated;
    el.setupNeeded.hidden = !needsSetup;
    el.updateHelper.hidden = updating || !(outdated && status.canUpdateHelper);
    el.setupLink.hidden = updating || !el.updateHelper.hidden || (outdated && status.helperNewer === true);
    if (updating) {
      el.toggle.disabled = true;
      el.setupText.textContent = 'Updating the helper program… This takes about a minute. You can close this panel.';
    } else if (outdated && status.canUpdateHelper) {
      el.setupText.textContent =
        update.state === 'failed'
          ? `The update didn't work. ${update.error}`
          : 'Dual Subs was updated. Its helper program needs the update too. This downloads it from GitHub.';
    } else if (outdated && status.helperNewer) {
      el.setupText.textContent = 'The helper program is newer than this add-on. Install the newest add-on file from GitHub.';
    } else if (outdated) {
      el.setupText.textContent = 'The helper program is from another version. Download the newest version and run its installer once.';
    } else if (engineMissing) {
      el.setupText.textContent = 'Running the installer again usually fixes this. Then restart Firefox.';
    } else if (nativeMissing) {
      el.setupText.textContent = 'Dual Subs needs a one-time setup on this computer before it can translate. It takes about 5 minutes.';
    }

    el.serverUrl.disabled = running || changing;

    if ((changing || updating) && !busy) refreshTimer = setTimeout(refreshStatus, 1500);
  }

  /** Firefox for Android: the translator lives on the user's computer. */
  function renderRemote(status, changing) {
    const connected = status.connected === true && !editingRemote;
    const active = settings.enabled;
    el.setupNeeded.hidden = true;
    el.remoteBox.hidden = connected;
    el.remoteConnected.hidden = !connected;
    el.toggle.hidden = false;
    el.toggle.disabled = busy || changing;
    el.toggle.classList.toggle('green', !active);
    el.toggle.textContent = changing ? 'One moment…' : active ? 'Hide dual subtitles' : 'Show dual subtitles';

    if (connected) {
      el.remoteConnectedText.textContent = `Connected to your computer (${status.address})`;
      if (status.providerError) setStatus('warn', "Your computer's translator has a problem", status.providerError);
      else if (active) setStatus('ok', 'On', 'Play a video and turn its subtitles on.');
      else setStatus('warn', 'Connected, but paused', 'Press the button to show dual subtitles.');
      return;
    }
    const noComputer = active
      ? 'On, without a computer: add two subtitle files in step 3 (one per language).'
      : 'Without a computer, you can still add two subtitle files in step 3, one per language.';
    if (status.address && !editingRemote) {
      setStatus(active ? 'warn' : 'bad', "Can't reach your computer", `${status.error || ''} ${noComputer}`.trim());
      if (!el.remoteAddress.value) el.remoteAddress.value = status.address;
    } else {
      setStatus(active ? 'warn' : 'idle', active ? 'On (no computer connected)' : 'Not connected to a computer', `To translate, connect to your computer below. ${noComputer}`);
    }
  }

  function setStatus(kind, title, detail) {
    el.statusDot.className = `dot ${kind === 'ok' || kind === 'warn' || kind === 'bad' ? kind : 'idle'}`;
    el.statusTitle.textContent = title;
    el.statusDetail.textContent = detail || '';
  }

  // ---------------------------------------------------------------------------
  // Language packs
  // ---------------------------------------------------------------------------

  function hidePacks() {
    clearTimeout(packTimer);
    el.packBox.hidden = true;
  }

  async function checkPacks(download) {
    clearTimeout(packTimer);
    let result;
    try {
      result = await API.runtime.sendMessage({
        type: 'dualsubs:packs',
        source: settings.langA,
        target: settings.langB,
        download,
      });
    } catch {
      result = null;
    }

    const a = C.languageInfo(settings.langA).name;
    const b = C.languageInfo(settings.langB).name;
    el.packBox.hidden = false;
    el.packBox.classList.remove('ready', 'busy', 'error');
    el.packDownload.hidden = true;

    if (!result || result.unsupported) {
      el.packBox.hidden = true;
      return;
    }
    if (result.offline) {
      el.packBox.hidden = true;
      return;
    }
    if (result.needsPacks === false || result.ready) {
      el.packBox.classList.add('ready');
      el.packIcon.textContent = '✓';
      el.packText.textContent =
        result.needsPacks === false ? `${a} ↔ ${b} is ready.` : `${a} ↔ ${b} language pack is ready.`;
      return;
    }
    if (result.downloading) {
      el.packBox.classList.add('busy');
      el.packIcon.textContent = '◌';
      el.packText.textContent = `Downloading ${a} ↔ ${b}… You can close this panel; it keeps going.`;
      packTimer = setTimeout(() => checkPacks(false), 2000);
      return;
    }
    if (result.error) {
      el.packBox.classList.add('error');
      el.packIcon.textContent = '!';
      el.packText.textContent = result.error;
      el.packDownload.hidden = false;
      el.packDownload.textContent = 'Try again';
      return;
    }
    el.packIcon.textContent = '⬇';
    el.packText.textContent = `${a} ↔ ${b} needs a one-time download (about 100 MB per language, needs internet).`;
    el.packDownload.hidden = false;
    el.packDownload.textContent = 'Download';
  }

  // ---------------------------------------------------------------------------
  // Picker: ask every frame of the tab; frames with a video will start it.
  // ---------------------------------------------------------------------------

  async function framesOfTab() {
    try {
      const frames = await API.webNavigation.getAllFrames({ tabId: activeTab.id });
      if (frames && frames.length) return frames.map((frame) => frame.frameId);
    } catch {
      // Fall back to the top frame only.
    }
    return [0];
  }

  // ---------------------------------------------------------------------------
  // Added subtitles (OpenSubtitles or a file)
  // ---------------------------------------------------------------------------

  async function toFrames(payload) {
    if (!activeTab || !activeTab.id) return [];
    const frameIds = await framesOfTab();
    return Promise.all(
      frameIds.map((frameId) => API.tabs.sendMessage(activeTab.id, payload, { frameId }).catch(() => null))
    );
  }

  async function openSubtitleWindow() {
    if (!activeTab || !activeTab.id) return;
    const url = API.runtime.getURL(
      `subtitles.html?tab=${activeTab.id}&title=${encodeURIComponent(activeTab.title || '')}`
    );
    try {
      await API.windows.create({ url, type: 'popup', width: 500, height: 720 });
    } catch {
      await API.tabs.create({ url });
    }
    window.close();
  }

  async function refreshAdded() {
    const results = await toFrames({ type: 'dualsubs:status' });
    const hit = results.find((result) => result && result.loadedSubs);
    showAdded(hit ? hit.loadedSubs : null);
  }

  async function changeOffset(delta) {
    const results = await toFrames({ type: 'dualsubs:subs-offset', delta });
    const hit = results.find((result) => result && result.ok);
    showAdded(hit ? hit.loadedSubs : null);
  }

  function showAdded(info) {
    el.added.hidden = !info;
    const wasPair = pairLoaded;
    pairLoaded = Boolean(info && info.pair);
    if (wasPair !== pairLoaded) renderPower(translator);
    if (!info) return;
    const format = (value) => `${value > 0 ? '+' : value < 0 ? '' : '±'}${value.toFixed(1)} s`;
    if (info.pair) {
      const names = [info.a && info.a.name, info.b && info.b.name].filter(Boolean).join(' + ');
      el.addedText.textContent = `Using two subtitle files: ${names}`;
      el.addedOffset.textContent = `${format(info.a ? info.a.offset : 0)} / ${format(info.b ? info.b.offset : 0)}`;
      el.addedOffset.title = 'Top line / bottom line. Open Add subtitles… to set each line separately.';
    } else {
      el.addedText.textContent = `Using added subtitles: ${info.name}`;
      el.addedOffset.textContent = format(info.offset);
      el.addedOffset.title = '';
    }
  }

  async function startPicker() {
    el.pickMessage.textContent = '';
    if (!activeTab || !activeTab.id) return;
    if (!settings.enabled) {
      el.pickMessage.textContent = 'Switch Dual Subs on first (step 1), then try again.';
      return;
    }
    const frameIds = await framesOfTab();
    const results = await Promise.all(
      frameIds.map((frameId) =>
        API.tabs.sendMessage(activeTab.id, { type: 'dualsubs:pick' }, { frameId }).catch(() => null)
      )
    );
    if (results.some((result) => result && result.started)) {
      window.close();
      return;
    }
    if (results.some((result) => result && result.reason === 'cancelled')) {
      el.pickMessage.textContent = 'Pointing cancelled.';
      return;
    }
    if (results.every((result) => !result)) {
      el.pickMessage.textContent = "Dual Subs can't work on this page. Open a video page (and reload it if you just installed Dual Subs).";
      return;
    }
    el.pickMessage.textContent = 'No video found on this page. Start playing a video first, then try again.';
  }

  async function clearPicker() {
    el.pickMessage.textContent = '';
    if (!activeTab || !activeTab.id) return;
    const frameIds = await framesOfTab();
    await Promise.all(
      frameIds.map((frameId) =>
        API.tabs.sendMessage(activeTab.id, { type: 'dualsubs:clear-picker' }, { frameId }).catch(() => null)
      )
    );
    el.pickMessage.textContent = 'Done. Dual Subs is back to finding subtitles automatically on this site.';
  }

  // ---------------------------------------------------------------------------
  // Frame check
  // ---------------------------------------------------------------------------

  async function checkFrames() {
    if (!activeTab || !activeTab.id) return;
    el.checkFrames.disabled = true;
    el.checkFrames.textContent = 'Checking…';
    el.frameResults.replaceChildren();

    let frames = [];
    try {
      frames = await API.webNavigation.getAllFrames({ tabId: activeTab.id });
    } catch (error) {
      renderFrameError(`Could not check this page: ${error && error.message ? error.message : error}`);
    }
    el.checkFrames.disabled = false;
    el.checkFrames.textContent = 'Check this page';
    if (!frames || !frames.length) {
      if (!el.frameResults.children.length) renderFrameError('Nothing to check on this page.');
      return;
    }

    frames.sort((a, b) => (a.frameId === 0 ? -1 : b.frameId === 0 ? 1 : a.frameId - b.frameId));
    let anyVideo = false;
    for (const frame of frames) {
      let status = null;
      let error = '';
      try {
        status = await API.tabs.sendMessage(activeTab.id, { type: 'dualsubs:status' }, { frameId: frame.frameId });
      } catch {
        error = 'Dual Subs is not running in this part of the page. Try reloading the page.';
      }
      if (status && status.hasVideo) anyVideo = true;
      renderFrameRow(frame, status, error);
    }
    if (!anyVideo) {
      renderFrameError('No playing video was found. Start the video, then check again.');
    }
  }

  function renderFrameError(message) {
    const row = document.createElement('div');
    row.className = 'frame-row';
    row.textContent = message;
    el.frameResults.appendChild(row);
  }

  function renderFrameRow(frame, status, error) {
    const row = document.createElement('div');
    row.className = 'frame-row';

    const hostLine = document.createElement('div');
    hostLine.className = 'frame-host';
    hostLine.appendChild(badge(frame.frameId === 0 ? 'main page' : 'embedded', ''));
    const name = document.createElement('span');
    name.textContent = frameHost(frame.url);
    hostLine.appendChild(name);
    if (status && status.hasVideo) hostLine.appendChild(badge('video', 'video'));
    if (status && status.hasCaption) hostLine.appendChild(badge('subtitles found', 'caption'));
    if (error) hostLine.appendChild(badge('not reachable', 'error'));
    row.appendChild(hostLine);

    const meta = document.createElement('div');
    meta.className = 'frame-meta';
    if (error) {
      meta.textContent = error;
    } else if (!status) {
      meta.textContent = 'No answer from this part of the page.';
    } else {
      const bits = [];
      bits.push(`${status.videoCount || 0} video${status.videoCount === 1 ? '' : 's'}`);
      bits.push(`${status.subtitleTracks || 0} subtitle track${status.subtitleTracks === 1 ? '' : 's'}`);
      if (status.adapter && status.adapter !== 'common-web-engines') bits.push(`player: ${status.adapter}`);
      if (status.shaka) bits.push(`${status.shaka} Shaka layer${status.shaka === 1 ? '' : 's'}`);
      if (status.shadowRoots) bits.push(`${status.shadowRoots} shadow root${status.shadowRoots === 1 ? '' : 's'}`);
      if (status.sourceType) bits.push(`reading: ${status.sourceType}`);
      if (status.hasCaption) bits.push(`${String(status.sourceLang).toUpperCase()} → ${String(status.targetLang).toUpperCase()}`);
      if (status.manual) bits.push('uses the box you pointed at');
      meta.textContent = bits.join(' · ');

      if (status.textTracks && status.textTracks.length) {
        const tracks = document.createElement('div');
        tracks.textContent = `Tracks: ${status.textTracks
          .map((track) => `${track.label || track.language || '?'} (${track.mode || '?'})`)
          .join(', ')}`;
        meta.appendChild(tracks);
      }
    }
    row.appendChild(meta);
    el.frameResults.appendChild(row);
  }

  function badge(text, kind) {
    const span = document.createElement('span');
    span.className = `frame-badge ${kind}`.trim();
    span.textContent = text;
    return span;
  }

  function frameHost(url) {
    if (!url) return '(unknown)';
    if (url.startsWith('about:')) return url;
    try {
      return new URL(url).host || url;
    } catch {
      return url;
    }
  }

  function hostOf(url) {
    if (!url) return '';
    try {
      return new URL(url).host;
    } catch {
      return '';
    }
  }
})();
