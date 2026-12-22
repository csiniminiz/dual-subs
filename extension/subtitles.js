/* "Add subtitles" window: find a file on opensubtitles.org (or search
 * opensubtitles.com with a key), read the .srt/.vtt/.zip, then hand the lines to the content script in the video's tab. Opened from the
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
    loadedA: $('loaded-a'),
    loadedB: $('loaded-b'),
    loadedAText: $('loaded-a-text'),
    loadedBText: $('loaded-b-text'),
    offsetA: $('offset-a'),
    offsetB: $('offset-b'),
    modeHint: $('mode-hint'),
    permissionBox: $('permission-box'),
    permissionButton: $('permission-button'),
    singleFile: $('single-file'),
    pairFiles: $('pair-files'),
    fileA: $('file-a'),
    fileB: $('file-b'),
    dropA: $('drop-a'),
    dropB: $('drop-b'),
    dropATitle: $('drop-a-title'),
    dropBTitle: $('drop-b-title'),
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
    orgForm: $('org-form'),
    orgQuery: $('org-query'),
    orgSeason: $('org-season'),
    orgEpisode: $('org-episode'),
    orgA: $('org-a'),
    orgB: $('org-b'),
    orgMessage: $('org-message'),
    zipFiles: $('zip-files'),
    drop: $('drop'),
    file: $('file'),
    fileLang: $('file-lang'),
    fileMessage: $('file-message'),
  };

  let settings = C.normalize(null);
  let mode = 'translate'; // 'translate' (one file + translator) | 'pair' (two files)
  let lastAction = null; // retried after the user allows opensubtitles.com
  const OS_ORIGINS = ['https://api.opensubtitles.com/*', 'https://*.opensubtitles.com/*', 'https://*.opensubtitles.org/*'];

  init().catch((error) => {
    console.error(error);
    message(el.searchMessage, 'Something went wrong. Close this window and try again.', 'bad');
  });

  async function init() {
    const stored = await API.storage.local.get('settings');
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
      // They have their own boxes, so the name should be just the name.
      const nameOnly = el.query.value.split(episode[0])[0].replace(/[\s|·•–—:,([-]+$/, '');
      if (nameOnly) el.query.value = nameOnly;
    }

    el.orgQuery.value = el.query.value;
    el.orgSeason.value = el.season.value;
    el.orgEpisode.value = el.episode.value;
    el.orgA.textContent = `${a.flag} Find ${a.name} subtitles`;
    el.orgB.textContent = `${b.flag} Find ${b.name} subtitles`;

    el.dropATitle.textContent = `${a.flag} ${a.native} file (top line)`;
    el.dropBTitle.textContent = `${b.flag} ${b.native} file (bottom line)`;
    const remembered = await API.storage.local.get('subsMode');
    let android = false;
    try {
      android = Boolean((await API.runtime.sendMessage({ type: 'dualsubs:platform' })).android);
    } catch {
      android = false;
    }
    setMode(remembered.subsMode || (android ? 'pair' : 'translate'));

    bindMode();
    bindTabs();
    bindOrg();
    bindSearch();
    bindFile();
    bindLoaded();
    await showKeyState();
    await refreshLoaded();
    if (!android) el.orgQuery.focus(); // on a phone this would pop up the keyboard
  }

  // ---------------------------------------------------------------------------
  // Mode: translate one file, or two files (one per language)
  // ---------------------------------------------------------------------------

  function setMode(next) {
    mode = next === 'pair' ? 'pair' : 'translate';
    for (const button of document.querySelectorAll('[data-mode]')) {
      button.setAttribute('aria-checked', String(button.dataset.mode === mode));
    }
    const a = C.languageInfo(settings.langA).name;
    const b = C.languageInfo(settings.langB).name;
    el.modeHint.textContent =
      mode === 'pair'
        ? `Add one ${a} file and one ${b} file. Both lines come straight from the files: no translator needed, so it also works without the helper program (and on a phone without a computer). Tip: pick files with the same release name so they line up.`
        : `Add one file; Dual Subs translates each line into the other language. Needs the translator (or, on a phone, your computer).`;
    el.singleFile.hidden = mode === 'pair';
    el.pairFiles.hidden = mode !== 'pair';
    el.results.replaceChildren();
    message(el.searchMessage, '');
    el.zipFiles.replaceChildren();
    message(el.fileMessage, '');
  }

  function bindMode() {
    for (const button of document.querySelectorAll('[data-mode]')) {
      button.addEventListener('click', () => {
        setMode(button.dataset.mode);
        API.storage.local.set({ subsMode: mode });
      });
    }
    el.permissionButton.addEventListener('click', async () => {
      // Must be called straight from the click, so no await before it.
      const granted = await API.permissions.request({ origins: OS_ORIGINS }).catch(() => false);
      el.permissionBox.hidden = granted;
      if (granted && lastAction) lastAction();
    });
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
  // opensubtitles.org: the user searches and downloads there, in a normal tab
  // ---------------------------------------------------------------------------

  function bindOrg() {
    // Both tabs ask for the same things, so keep their boxes the same.
    for (const [one, two] of [[el.orgQuery, el.query], [el.orgSeason, el.season], [el.orgEpisode, el.episode]]) {
      one.addEventListener('input', () => { two.value = one.value; updateOrgLinks(); });
      two.addEventListener('input', () => { one.value = two.value; updateOrgLinks(); });
    }
    for (const [link, lang] of [[el.orgA, settings.langA], [el.orgB, settings.langB]]) {
      link.addEventListener('click', (event) => {
        if (!link.hasAttribute('href')) {
          event.preventDefault();
          message(el.orgMessage, 'Type the name of the movie or show first.', 'bad');
          el.orgQuery.focus();
          return;
        }
        message(el.orgMessage, '');
        el.fileLang.value = lang; // the next file is most likely in this language
      });
    }
    el.orgForm.addEventListener('submit', (event) => event.preventDefault());
    for (const box of [el.orgQuery, el.orgSeason, el.orgEpisode]) {
      box.addEventListener('keydown', (event) => {
        if (event.key !== 'Enter') return;
        event.preventDefault();
        el.orgA.click(); // Enter opens the first language
      });
    }
    updateOrgLinks();
  }

  function updateOrgLinks() {
    for (const [link, lang] of [[el.orgA, settings.langA], [el.orgB, settings.langB]]) {
      const url = C.orgSearchUrl(el.orgQuery.value, lang, Number(el.orgSeason.value) || 0, Number(el.orgEpisode.value) || 0);
      if (url) link.href = url;
      else link.removeAttribute('href');
    }
  }

  // ---------------------------------------------------------------------------
  // opensubtitles.com, built in (needs the user's own free key)
  // ---------------------------------------------------------------------------

  async function showKeyState() {
    const stored = await API.storage.local.get('opensubtitlesKey');
    const hasKey = Boolean(String(stored.opensubtitlesKey || '').trim());
    el.keySetup.hidden = hasKey;
    el.form.hidden = !hasKey;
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
      // One search per language: a single list is often filled by one language.
      const answers = await Promise.all(
        (languages.length ? languages : [settings.langA, settings.langB]).map((language) =>
          API.runtime.sendMessage({ type: 'dualsubs:subs-search', query, languages: [language], season, episode })
        )
      );
      response = answers.find((answer) => !answer || !answer.ok) || {
        ok: true,
        results: answers.flatMap((answer) => answer.results.slice(0, 15)),
      };
      if (response.ok && mode !== 'pair') response.results.sort((a, b) => (b.downloads || 0) - (a.downloads || 0));
    } catch {
      response = null;
    }
    el.searchButton.disabled = false;
    el.searchButton.textContent = 'Search';

    if (!response || !response.ok) {
      lastAction = search;
      handleError(response, el.searchMessage);
      return;
    }
    if (!response.results.length) {
      message(el.searchMessage, 'Nothing found. Try a shorter name, or remove the season and episode.', 'bad');
      return;
    }
    message(
      el.searchMessage,
      mode === 'pair'
        ? `${response.results.length} found. Pick one for each language; each goes on its own line.`
        : `${response.results.length} found. The most downloaded are at the top.`
    );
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

    const slot = mode === 'pair' ? (result.language === settings.langB ? 'b' : 'a') : 'a';
    if (mode === 'pair') {
      const tag = document.createElement('span');
      tag.className = 'slot-tag';
      tag.textContent = slot === 'a' ? 'goes on the top line' : 'goes on the bottom line';
      meta.appendChild(tag);
    }
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'glossy small';
    button.textContent = 'Use';
    button.addEventListener('click', () => download(result, button, slot));

    li.append(title, button, meta);
    return li;
  }

  async function download(result, button, slot) {
    button.disabled = true;
    button.textContent = 'Getting…';
    let response;
    try {
      response = await API.runtime.sendMessage({ type: 'dualsubs:subs-download', fileId: result.fileId, language: result.language });
    } catch {
      response = null;
    }
    button.disabled = false;
    button.textContent = 'Use';
    if (!response || !response.ok) {
      lastAction = () => download(result, button, slot);
      handleError(response, el.searchMessage);
      return;
    }
    const cues = C.parseSubtitles(response.text);
    const name = `${result.title || response.fileName || 'Subtitles'}${result.release ? ` (${result.release})` : ''}`;
    const ok = await sendToTab(cues, name, result.language, el.searchMessage, slot);
    if (ok && typeof response.remaining === 'number') {
      el.searchMessage.textContent += ` ${response.remaining} free download${response.remaining === 1 ? '' : 's'} left today.`;
    }
  }

  function handleError(response, target) {
    if (!response) {
      message(target, 'Dual Subs did not answer. Close this window and try again.', 'bad');
      return;
    }
    if (response.needsPermission) {
      message(target, '');
      el.permissionBox.hidden = false;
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
    for (const [input, drop, slot] of [[el.fileA, el.dropA, 'a'], [el.fileB, el.dropB, 'b']]) {
      input.addEventListener('change', () => {
        if (input.files && input.files[0]) readFile(input.files[0], slot);
        input.value = '';
      });
      for (const type of ['dragenter', 'dragover']) {
        drop.addEventListener(type, (event) => {
          event.preventDefault();
          drop.classList.add('over');
        });
      }
      for (const type of ['dragleave', 'drop']) drop.addEventListener(type, () => drop.classList.remove('over'));
      drop.addEventListener('drop', (event) => {
        event.preventDefault();
        const file = event.dataTransfer && event.dataTransfer.files && event.dataTransfer.files[0];
        if (file) readFile(file, slot);
      });
    }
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

  async function readFile(file, slot) {
    message(el.fileMessage, '');
    el.zipFiles.replaceChildren();
    if (file.size > 5_000_000) {
      message(el.fileMessage, 'That file is too big to be a subtitle file.', 'bad');
      return;
    }
    let buffer;
    try {
      buffer = await file.arrayBuffer();
    } catch {
      message(el.fileMessage, "Couldn't open that file. Is the download finished?", 'bad');
      return;
    }
    if (!C.isZip(buffer)) {
      if (!/\.(srt|vtt)$/i.test(file.name)) {
        message(el.fileMessage, 'Please choose a .zip, .srt or .vtt subtitle file.', 'bad');
        return;
      }
      await useFile({ name: file.name, buffer }, slot);
      return;
    }
    let inside;
    try {
      inside = await C.subtitlesFromZip(buffer);
    } catch {
      message(el.fileMessage, "Couldn't open that .zip. Try downloading it again.", 'bad');
      return;
    }
    if (!inside.length) {
      message(el.fileMessage, 'That .zip has no .srt or .vtt file inside. Try another download from the list.', 'bad');
    } else if (inside.length === 1) {
      await useFile(inside[0], slot);
    } else {
      message(el.fileMessage, `This .zip has ${inside.length} subtitle files. Which one do you want?`);
      for (const entry of inside) el.zipFiles.appendChild(zipRow(entry, slot));
    }
  }

  function zipRow(entry, slot) {
    const li = document.createElement('li');
    li.className = 'result';
    const title = document.createElement('div');
    title.className = 'result-title';
    title.textContent = entry.name;
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'glossy small';
    button.textContent = 'Use';
    button.addEventListener('click', () => useFile(entry, slot));
    li.append(title, button);
    return li;
  }

  async function useFile({ name, buffer }, slot) {
    const lang = slot === 'a' ? settings.langA : slot === 'b' ? settings.langB : el.fileLang.value;
    const cues = C.parseSubtitles(C.decodeSubtitleBytes(buffer, lang));
    await sendToTab(cues, name.replace(/\.(srt|vtt)$/i, ''), lang, el.fileMessage, slot || 'a');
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

  async function sendToTab(cues, name, lang, target, slot) {
    if (!cues.length) {
      message(target, "Couldn't read any subtitle lines from that file.", 'bad');
      return false;
    }
    if (!Number.isInteger(tabId)) {
      message(target, 'Open this window from the Dual Subs panel on the video tab.', 'bad');
      return false;
    }
    const results = await toFrames({ type: 'dualsubs:load-subs', cues, name, lang, slot: slot || 'a', pair: mode === 'pair' });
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
    let enabled = loaded.enabled;
    if (!enabled && mode === 'pair') {
      // Two files need no translator: switch the subtitles on right away.
      await API.runtime.sendMessage({ type: 'dualsubs:show-only' }).catch(() => null);
      enabled = true;
    }
    const info = loaded.loadedSubs || {};
    const missing =
      mode === 'pair' && !(info.a && info.b)
        ? ` Now add the ${C.languageInfo(info.a ? settings.langB : settings.langA).name} file for the ${info.a ? 'bottom' : 'top'} line.`
        : '';
    message(
      target,
      enabled
        ? `Added ${cues.length} ${cues.length === 1 ? 'line' : 'lines'} ✓${missing || ' Play the video to see them.'}`
        : `Added ${cues.length} ${cues.length === 1 ? 'line' : 'lines'} ✓ Press Start in the Dual Subs panel to see them.`,
      'ok'
    );
    showLoaded(loaded.loadedSubs);
    return true;
  }

  function bindLoaded() {
    for (const button of document.querySelectorAll('[data-delta]')) {
      button.addEventListener('click', () =>
        changeOffset({ slot: button.dataset.slot, delta: Number(button.dataset.delta) })
      );
    }
    el.resetOffset.addEventListener('click', async () => {
      await changeOffset({ slot: 'a', value: 0 });
      await changeOffset({ slot: 'b', value: 0 });
    });
    el.remove.addEventListener('click', async () => {
      await toFrames({ type: 'dualsubs:subs-clear' });
      el.loaded.hidden = true;
    });
  }

  async function changeOffset(change) {
    const results = await toFrames({ type: 'dualsubs:subs-offset', ...change });
    const hit = results.find((result) => result && result.ok);
    if (hit) showLoaded(hit.loadedSubs);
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
    const format = (value) => `${value > 0 ? '+' : value < 0 ? '' : '±'}${value.toFixed(1)} s`;
    const label = (slot, line) => {
      const lang = slot.lang ? C.languageInfo(slot.lang) : null;
      return `${info.pair ? `${line}: ` : 'Using: '}${lang ? `${lang.flag} ` : ''}${slot.name} (${slot.count} lines)`;
    };
    el.loadedA.hidden = !info.a;
    el.loadedB.hidden = !info.b;
    if (info.a) {
      el.loadedAText.textContent = label(info.a, 'Top line');
      el.offsetA.textContent = format(info.a.offset);
    }
    if (info.b) {
      el.loadedBText.textContent = label(info.b, 'Bottom line');
      el.offsetB.textContent = format(info.b.offset);
    }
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
