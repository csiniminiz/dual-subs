/* "Add subtitles" window: search OpenSubtitles or load a .srt/.vtt file, then
 * hand the lines to the content script in the video's tab. Opened from the
 * toolbar panel with ?tab=<id>&title=<page title>. */
(() => {
  'use strict';

  const API = globalThis.browser;
  const C = globalThis.DualSubsCommon;

  const params = new URLSearchParams(location.search);
  const tabId = Number(params.get('tab'));
  const pageTitle = params.get('title') || '';

  const $ = (id) => document.getElementById(id);
  const el = {
    forTab: $('for-tab'),
    loaded: $('loaded'),
    loadedText: $('loaded-text'),
    offset: $('offset'),
    resetOffset: $('reset-offset'),
    remove: $('remove'),
    keySetup: $('key-setup'),
    keyInput: $('key-input'),
    keySave: $('key-save'),
    keyMessage: $('key-message'),
    form: $('search-form'),
    query: $('query'),
    season: $('season'),
    episode: $('episode'),
    langA: $('lang-a'),
    langB: $('lang-b'),
    langAName: $('lang-a-name'),
    langBName: $('lang-b-name'),
    searchButton: $('search-button'),
    changeKey: $('change-key'),
    searchMessage: $('search-message'),
    results: $('results'),
    drop: $('drop'),
    file: $('file'),
    fileLang: $('file-lang'),
    fileMessage: $('file-message'),
  };

  let settings = C.normalize(null);

  init().catch((error) => {
    console.error(error);
    message(el.searchMessage, 'Something went wrong. Close this window and try again.', 'bad');
  });

  async function init() {
    const stored = await API.storage.sync.get('settings');
    settings = C.normalize(stored.settings);
    const a = C.languageInfo(settings.langA);
    const b = C.languageInfo(settings.langB);
    el.langAName.textContent = `${a.flag} ${a.native}`;
    el.langBName.textContent = `${b.flag} ${b.native}`;
    for (const info of [a, b]) {
      const option = document.createElement('option');
      option.value = info.code;
      option.textContent = `${info.flag} ${info.native}`;
      el.fileLang.appendChild(option);
    }

    el.forTab.textContent = pageTitle ? `for: ${pageTitle}` : 'for the video in your current tab';
    el.query.value = C.titleToQuery(pageTitle);
    const episode = pageTitle.match(/\bS(\d{1,3})\s*E(\d{1,3})\b/i) || pageTitle.match(/(?:season|staffel)\s*(\d{1,3}).{0,12}?(?:episode|folge)\s*(\d{1,3})/i);
    if (episode) {
      el.season.value = String(Number(episode[1]));
      el.episode.value = String(Number(episode[2]));
    }

    bindTabs();
    bindSearch();
    bindFile();
    bindLoaded();
    await showKeyState();
    await refreshLoaded();
  }

  // ---------------------------------------------------------------------------
  // Tabs
  // ---------------------------------------------------------------------------

  function bindTabs() {
    const tabs = Array.from(document.querySelectorAll('[role="tab"]'));
    for (const tab of tabs) {
      tab.addEventListener('click', () => {
        for (const other of tabs) {
          const selected = other === tab;
          other.setAttribute('aria-selected', String(selected));
          $(other.getAttribute('aria-controls')).hidden = !selected;
        }
      });
    }
  }

  // ---------------------------------------------------------------------------
  // OpenSubtitles
  // ---------------------------------------------------------------------------

  async function showKeyState() {
    const stored = await API.storage.local.get('opensubtitlesKey');
    const hasKey = Boolean(String(stored.opensubtitlesKey || '').trim());
    el.keySetup.hidden = hasKey;
    el.form.hidden = !hasKey;
    if (!hasKey) el.keyInput.focus();
    else el.query.focus();
  }

  function bindSearch() {
    el.keySave.addEventListener('click', saveKey);
    el.keyInput.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') saveKey();
    });
    el.changeKey.addEventListener('click', async () => {
      const stored = await API.storage.local.get('opensubtitlesKey');
      el.keyInput.value = stored.opensubtitlesKey || '';
      el.keySetup.hidden = false;
      el.form.hidden = true;
      el.results.replaceChildren();
      message(el.searchMessage, '');
    });
    el.form.addEventListener('submit', (event) => {
      event.preventDefault();
      search();
    });
  }

  async function saveKey() {
    const key = el.keyInput.value.trim();
    if (!/^[A-Za-z0-9_-]{10,100}$/.test(key)) {
      message(el.keyMessage, "That doesn't look like an API key. Copy the whole key from the consumers page.", 'bad');
      return;
    }
    await API.storage.local.set({ opensubtitlesKey: key });
    message(el.keyMessage, '');
    await showKeyState();
  }

  async function search() {
    const query = el.query.value.trim();
    if (!query) return;
    const languages = [];
    if (el.langA.checked) languages.push(settings.langA);
    if (el.langB.checked) languages.push(settings.langB);
    const season = Number(el.season.value) || undefined;
    const episode = Number(el.episode.value) || undefined;

    el.searchButton.disabled = true;
    el.searchButton.textContent = 'Searching…';
    el.results.replaceChildren();
    message(el.searchMessage, '');

    let response;
    try {
      response = await API.runtime.sendMessage({ type: 'dualsubs:subs-search', query, languages, season, episode });
    } catch {
      response = null;
    }
    el.searchButton.disabled = false;
    el.searchButton.textContent = 'Search';

    if (!response || !response.ok) {
      handleError(response, el.searchMessage);
      return;
    }
    if (!response.results.length) {
      message(el.searchMessage, 'Nothing found. Try a shorter name, or remove the season and episode.', 'bad');
      return;
    }
    message(el.searchMessage, `${response.results.length} found. The most downloaded are at the top.`);
    for (const result of response.results) el.results.appendChild(resultRow(result));
  }

  function resultRow(result) {
    const li = document.createElement('li');
    li.className = 'result';

    const title = document.createElement('div');
    title.className = 'result-title';
    const lang = C.languageInfo(result.language);
    let name = `${lang.flag ? `${lang.flag} ` : ''}${result.title || result.fileName || 'Subtitles'}`;
    if (result.year) name += ` (${result.year})`;
    if (result.season && result.episode) name += ` · S${pad(result.season)}E${pad(result.episode)}`;
    title.textContent = name;
    if (result.hearingImpaired) title.appendChild(badge('with sound descriptions', ''));
    if (result.machineTranslated) title.appendChild(badge('machine-translated', 'warn'));

    const meta = document.createElement('div');
    meta.className = 'result-meta';
    const bits = [lang.name];
    if (result.release) bits.push(result.release);
    bits.push(`${Number(result.downloads || 0).toLocaleString()} downloads`);
    meta.textContent = bits.join(' · ');

    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'glossy small';
    button.textContent = 'Use';
    button.addEventListener('click', () => download(result, button));

    li.append(title, button, meta);
    return li;
  }

  async function download(result, button) {
    button.disabled = true;
    button.textContent = 'Getting…';
    let response;
    try {
      response = await API.runtime.sendMessage({ type: 'dualsubs:subs-download', fileId: result.fileId });
    } catch {
      response = null;
    }
    button.disabled = false;
    button.textContent = 'Use';
    if (!response || !response.ok) {
      handleError(response, el.searchMessage);
      return;
    }
    const cues = C.parseSubtitles(response.text);
    const name = `${result.title || response.fileName || 'Subtitles'}${result.release ? ` (${result.release})` : ''}`;
    const ok = await sendToTab(cues, name, result.language, el.searchMessage);
    if (ok && typeof response.remaining === 'number') {
      el.searchMessage.textContent += ` ${response.remaining} free download${response.remaining === 1 ? '' : 's'} left today.`;
    }
  }

  function handleError(response, target) {
    if (!response) {
      message(target, 'Dual Subs did not answer. Close this window and try again.', 'bad');
      return;
    }
    if (response.needsKey || response.badKey) {
      message(target, response.error, 'bad');
      el.keySetup.hidden = false;
      el.form.hidden = response.needsKey === true;
      return;
    }
    message(target, response.error || 'Something went wrong.', 'bad');
  }

  // ---------------------------------------------------------------------------
  // Local file
  // ---------------------------------------------------------------------------

  function bindFile() {
    el.file.addEventListener('change', () => {
      if (el.file.files && el.file.files[0]) readFile(el.file.files[0]);
      el.file.value = '';
    });
    for (const type of ['dragenter', 'dragover']) {
      el.drop.addEventListener(type, (event) => {
        event.preventDefault();
        el.drop.classList.add('over');
      });
    }
    for (const type of ['dragleave', 'drop']) {
      el.drop.addEventListener(type, () => el.drop.classList.remove('over'));
    }
    el.drop.addEventListener('drop', (event) => {
      event.preventDefault();
      const file = event.dataTransfer && event.dataTransfer.files && event.dataTransfer.files[0];
      if (file) readFile(file);
    });
  }

  async function readFile(file) {
    message(el.fileMessage, '');
    if (!/\.(srt|vtt)$/i.test(file.name)) {
      message(el.fileMessage, 'Please choose a .srt or .vtt subtitle file.', 'bad');
      return;
    }
    if (file.size > 5_000_000) {
      message(el.fileMessage, 'That file is too big to be a subtitle file.', 'bad');
      return;
    }
    const buffer = await file.arrayBuffer();
    let text;
    try {
      text = new TextDecoder('utf-8', { fatal: true }).decode(buffer);
    } catch {
      // Older subtitle files are often saved in the Windows Western encoding.
      text = new TextDecoder('windows-1252').decode(buffer);
    }
    const cues = C.parseSubtitles(text);
    await sendToTab(cues, file.name.replace(/\.(srt|vtt)$/i, ''), el.fileLang.value, el.fileMessage);
  }

  // ---------------------------------------------------------------------------
  // Talking to the video's tab
  // ---------------------------------------------------------------------------

  async function frameIds() {
    try {
      const frames = await API.webNavigation.getAllFrames({ tabId });
      if (frames && frames.length) return frames.map((frame) => frame.frameId);
    } catch {
      // Fall back to the top frame.
    }
    return [0];
  }

  async function toFrames(payload) {
    const ids = await frameIds();
    return Promise.all(ids.map((frameId) => API.tabs.sendMessage(tabId, payload, { frameId }).catch(() => null)));
  }

  async function sendToTab(cues, name, lang, target) {
    if (!cues.length) {
      message(target, "Couldn't read any subtitle lines from that file.", 'bad');
      return false;
    }
    if (!Number.isInteger(tabId)) {
      message(target, 'Open this window from the Dual Subs panel on the video tab.', 'bad');
      return false;
    }
    const results = await toFrames({ type: 'dualsubs:load-subs', cues, name, lang });
    const loaded = results.find((result) => result && result.loaded);
    if (!loaded) {
      message(
        target,
        results.every((result) => !result)
          ? 'The video tab was closed or reloaded. Open this window again from the panel.'
          : 'No video found in that tab. Start playing the video, then try again.',
        'bad'
      );
      return false;
    }
    message(
      target,
      loaded.enabled
        ? `Added ${cues.length} lines ✓ Play the video to see them.`
        : `Added ${cues.length} lines ✓ Press Start in the Dual Subs panel to see them.`,
      'ok'
    );
    showLoaded(loaded.loadedSubs);
    return true;
  }

  function bindLoaded() {
    for (const button of document.querySelectorAll('[data-delta]')) {
      button.addEventListener('click', () => changeOffset({ delta: Number(button.dataset.delta) }));
    }
    el.resetOffset.addEventListener('click', () => changeOffset({ value: 0 }));
    el.remove.addEventListener('click', async () => {
      await toFrames({ type: 'dualsubs:subs-clear' });
      el.loaded.hidden = true;
    });
  }

  async function changeOffset(change) {
    const results = await toFrames({ type: 'dualsubs:subs-offset', ...change });
    const hit = results.find((result) => result && result.ok);
    if (hit) showLoaded(hit.loadedSubs);
    else el.loaded.hidden = true;
  }

  async function refreshLoaded() {
    if (!Number.isInteger(tabId)) return;
    const results = await toFrames({ type: 'dualsubs:status' });
    const hit = results.find((result) => result && result.loadedSubs);
    if (hit) showLoaded(hit.loadedSubs);
  }

  function showLoaded(info) {
    if (!info) {
      el.loaded.hidden = true;
      return;
    }
    el.loaded.hidden = false;
    el.loadedText.textContent = `Using: ${info.name} (${info.count} lines)`;
    el.offset.textContent = `${info.offset > 0 ? '+' : info.offset < 0 ? '' : '±'}${info.offset.toFixed(1)} s`;
  }

  // ---------------------------------------------------------------------------

  function message(target, text, kind) {
    target.textContent = text || '';
    target.className = `message ${kind || ''}`.trim();
  }

  function badge(text, kind) {
    const span = document.createElement('span');
    span.className = `badge ${kind}`.trim();
    span.textContent = text;
    return span;
  }

  function pad(value) {
    return String(value).padStart(2, '0');
  }
})();
