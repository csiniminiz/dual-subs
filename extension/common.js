/* Shared constants and small helpers. Loaded by the content script, popup,
 * help page and background page. Kept dependency-free so the extension stays
 * buildless (no npm, no bundler). */
(() => {
  'use strict';

  /* Languages offered in the popup. Every one of these has an offline Argos
   * Translate language pack (paired with English). Pairs that do not include
   * English are translated through English automatically by the server. */
  const LANGUAGES = Object.freeze([
    { code: 'en', name: 'English', native: 'English', flag: '🇬🇧' },
    { code: 'de', name: 'German', native: 'Deutsch', flag: '🇩🇪' },
    { code: 'fr', name: 'French', native: 'Français', flag: '🇫🇷' },
    { code: 'es', name: 'Spanish', native: 'Español', flag: '🇪🇸' },
    { code: 'it', name: 'Italian', native: 'Italiano', flag: '🇮🇹' },
    { code: 'pt', name: 'Portuguese', native: 'Português', flag: '🇵🇹' },
    { code: 'nl', name: 'Dutch', native: 'Nederlands', flag: '🇳🇱' },
    { code: 'hu', name: 'Hungarian', native: 'Magyar', flag: '🇭🇺' },
    { code: 'pl', name: 'Polish', native: 'Polski', flag: '🇵🇱' },
    { code: 'cs', name: 'Czech', native: 'Čeština', flag: '🇨🇿' },
    { code: 'sk', name: 'Slovak', native: 'Slovenčina', flag: '🇸🇰' },
    { code: 'ro', name: 'Romanian', native: 'Română', flag: '🇷🇴' },
    { code: 'sv', name: 'Swedish', native: 'Svenska', flag: '🇸🇪' },
    { code: 'da', name: 'Danish', native: 'Dansk', flag: '🇩🇰' },
    { code: 'nb', name: 'Norwegian', native: 'Norsk', flag: '🇳🇴' },
    { code: 'fi', name: 'Finnish', native: 'Suomi', flag: '🇫🇮' },
    { code: 'el', name: 'Greek', native: 'Ελληνικά', flag: '🇬🇷' },
    { code: 'tr', name: 'Turkish', native: 'Türkçe', flag: '🇹🇷' },
    { code: 'ru', name: 'Russian', native: 'Русский', flag: '🇷🇺' },
    { code: 'uk', name: 'Ukrainian', native: 'Українська', flag: '🇺🇦' },
    { code: 'ar', name: 'Arabic', native: 'العربية', flag: '🇸🇦' },
    { code: 'he', name: 'Hebrew', native: 'עברית', flag: '🇮🇱' },
    { code: 'hi', name: 'Hindi', native: 'हिन्दी', flag: '🇮🇳' },
    { code: 'ja', name: 'Japanese', native: '日本語', flag: '🇯🇵' },
    { code: 'ko', name: 'Korean', native: '한국어', flag: '🇰🇷' },
    { code: 'zh', name: 'Chinese', native: '中文', flag: '🇨🇳' },
  ]);

  const CODES = new Set(LANGUAGES.map((language) => language.code));
  const RTL = new Set(['ar', 'he']);

  const DEFAULTS = Object.freeze({
    enabled: false, // dormant until the popup starts the local translator
    langA: 'de', // the two languages of the pair: a line in A is translated to B
    langB: 'en', // and a line in B is translated to A
    source: 'auto', // 'auto' | langA | langB (which one the subtitles are in)
    hideNative: true,
    fontSize: 28,
    sourceColor: '#ffffff',
    translationColor: '#ffe082',
    backgroundOpacity: 0, // 0 = no box behind the captions
    order: 'source-top', // 'source-top' | 'translation-top'
    syncReveal: true,
    serverUrl: 'http://127.0.0.1:8766',
    theme: 'auto', // 'auto' | 'light' | 'dark' (look of the panel and pages)
  });

  /* Very common short words. Used to tell the two chosen languages apart on
   * short subtitle lines, where general-purpose language detection is weak. */
  const STOPWORDS = {
    de: `aber alle allem allen aller alles als also am an auch auf aus bei bin bis bist
      da damit dann das dass dein deine dem den der des dich die dies diese einem
      einen einer eines ein eine er es etwas für gegen gestern habe haben hat hatte
      hatten hier ich ihm ihn ihnen ihr ihre im in ist ja jede jedem jeden jeder jedes
      kein keine können könnte machen man mein meine mich mir mit muss musste nach
      nicht nichts noch nun nur ob oder ohne sehr sein seine sind so soll sollte
      sondern über um und uns unser unsere unter viel vom von vor war waren was weil
      weiter welche welcher wenn wer werden wie wieder wir wird wirst wo wollen wollte
      wurde wurden zu zum zur zwischen bitte danke hallo guten tag nein doch schon
      immer jetzt heute morgen abend nacht leben liebe zeit mensch menschen welt
      du hast kann will gibt geht weiß komm warum`,
    en: `a about above after again against all am an and any are as at be because been
      before being below between both but by can could did do does doing down during
      each few for from further get got had has have having he her here hers herself
      him himself his how i if in into is it its itself just know let like me more
      most my myself no nor not now of off on once only or other our ours ourselves
      out over own really right said same say see she should so some such than that
      the their theirs them themselves then there these they this those through to
      too under until up us very want was we were what when where which while who
      whom why will with would you your yours yourself yourselves yes okay ok
      please thanks thank hello hi hey well gonna gotta wanna don't doesn't didn't
      isn't aren't wasn't weren't can't couldn't shouldn't wouldn't i'm you're
      we're they're it's that's what's there's here's`,
    fr: `le la les un une des du de et est sont je tu il elle nous vous ils elles ne pas
      que qui quoi dans pour sur avec mais ou où donc ce cette ces mon ma mes ton ta
      tes son sa ses leur au aux suis es était avoir être fait faire bien très oui non
      merci bonjour salut c'est j'ai qu'il n'est rien tout tous aussi encore comme`,
    es: `el la los las un una unos unas y es son yo tú él ella nosotros vosotros ellos
      no sí que qué quien en para por con pero o donde este esta estos estas mi mis tu
      tus su sus al del muy bien gracias hola está estoy estás hay tengo tiene vamos
      porque cuando como también nada todo ya aquí eso`,
    it: `il lo la gli le un uno una e è sono io tu lui lei noi voi loro non che chi cosa
      in per con ma o dove questo questa questi mio mia tuo tua suo sua al del della
      molto bene grazie ciao sì perché quando come anche niente tutto qui ho hai ha
      siamo sei`,
    pt: `o a os as um uma e é são eu tu ele ela nós vós eles elas não sim que quem em
      para por com mas ou onde este esta isto meu minha teu tua seu sua ao do da muito
      bem obrigado obrigada olá está estou tenho tem vamos porque quando como também
      nada tudo aqui você`,
    nl: `de het een en is zijn ik jij je hij zij wij we jullie niet geen dat wat wie in
      voor op met maar of waar dit deze mijn jouw zijn haar ons heel goed dank bedankt
      hallo ja nee ben bent heb hebt heeft gaan waarom wanneer hoe ook niets alles hier`,
    hu: `a az egy és is nem igen hogy mi ki mit van vagy volt lesz én te ő mi ti ők meg
      de ha csak már még itt ott ez azt ezt nagyon jó köszönöm szia mert mikor hogyan
      minden semmi vagyok vagyunk kell lehet`,
    pl: `i w nie na się to że jest jak co ale z do o tak ja ty on ona my wy oni czy już
      tylko jestem jesteś być mam masz bardzo dziękuję cześć dlaczego kiedy gdzie tu`,
    cs: `a v se na to že je jak co ale s do o tak já ty on ona my vy oni ne ano už jen
      jsem jsi být mám máš moc děkuji ahoj proč kdy kde tady`,
    sk: `a v sa na to že je ako čo ale s do o tak ja ty on ona my vy oni nie áno už len
      som si byť mám máš veľmi ďakujem ahoj prečo kedy kde tu`,
    ro: `și în nu pe se că este cum ce dar cu la o un eu tu el ea noi voi ei da sunt
      ești am ai foarte mulțumesc bună de ce când unde aici`,
    sv: `och i att det som en på är av för med till den har inte jag du han hon vi ni de
      om men var så ja nej tack hej varför när hur här`,
    da: `og i at det som en på er af for med til den har ikke jeg du han hun vi i de om
      men var så ja nej tak hej hvorfor hvornår hvordan her`,
    nb: `og i at det som en på er av for med til den har ikke jeg du han hun vi dere de
      om men var så ja nei takk hei hvorfor når hvordan her`,
    fi: `ja on ei se että mitä kuka missä minä sinä hän me te he olen olet oli kiitos
      hei kyllä miksi milloin miten täällä mutta tai`,
    tr: `ve bir bu da de ne için ben sen o biz siz onlar değil evet hayır var yok çok
      teşekkürler merhaba neden ne zaman nasıl burada ama ile`,
  };

  const STOPWORD_SETS = {};
  for (const [code, words] of Object.entries(STOPWORDS)) {
    STOPWORD_SETS[code] = new Set(words.trim().split(/\s+/).filter(Boolean));
  }

  /* Characters that are typical of one language (within Latin script). */
  const LATIN_MARKERS = {
    de: /[äöüß]/,
    fr: /[àâçèéêëîïôœùûÿ]/,
    es: /[ñ¿¡áéíóú]/,
    it: /[àèéìòù]/,
    pt: /[ãõçáâêéíóôú]/,
    hu: /[őűáéíóöú]/,
    pl: /[ąćęłńóśźż]/,
    cs: /[ěščřžýáíéůú]/,
    sk: /[ľščťžýáíéäôň]/,
    ro: /[ăâîșşțţ]/,
    sv: /[åäö]/,
    da: /[æøå]/,
    nb: /[æøå]/,
    fi: /[äö]/,
    tr: /[çğıöşü]/,
    nl: /ij/,
  };

  /* Non-Latin scripts: a line in one of these scripts is easy to identify. */
  const SCRIPTS = [
    { re: /[\u3040-\u30ff]/, langs: ['ja'] },
    { re: /[\uac00-\ud7af]/, langs: ['ko'] },
    { re: /[\u4e00-\u9fff]/, langs: ['zh', 'ja'] },
    { re: /[\u0600-\u06ff]/, langs: ['ar'] },
    { re: /[\u0590-\u05ff]/, langs: ['he'] },
    { re: /[\u0900-\u097f]/, langs: ['hi'] },
    { re: /[\u0370-\u03ff]/, langs: ['el'] },
    { re: /[\u0400-\u04ff]/, langs: ['ru', 'uk'] },
  ];

  /* ISO 639-2 codes and language names that players put in track labels. */
  const ALIASES = {
    ger: 'de', deu: 'de', german: 'de', deutsch: 'de',
    eng: 'en', english: 'en', englisch: 'en',
    fre: 'fr', fra: 'fr', french: 'fr', français: 'fr', francais: 'fr',
    spa: 'es', spanish: 'es', español: 'es', espanol: 'es', castellano: 'es',
    ita: 'it', italian: 'it', italiano: 'it',
    por: 'pt', portuguese: 'pt', português: 'pt', portugues: 'pt',
    dut: 'nl', nld: 'nl', dutch: 'nl', nederlands: 'nl',
    hun: 'hu', hungarian: 'hu', magyar: 'hu',
    pol: 'pl', polish: 'pl', polski: 'pl',
    cze: 'cs', ces: 'cs', czech: 'cs', čeština: 'cs',
    slo: 'sk', slk: 'sk', slovak: 'sk',
    rum: 'ro', ron: 'ro', romanian: 'ro',
    swe: 'sv', swedish: 'sv', svenska: 'sv',
    dan: 'da', danish: 'da', dansk: 'da',
    nor: 'nb', nob: 'nb', no: 'nb', norwegian: 'nb', norsk: 'nb',
    fin: 'fi', finnish: 'fi', suomi: 'fi',
    gre: 'el', ell: 'el', greek: 'el',
    tur: 'tr', turkish: 'tr', türkçe: 'tr',
    rus: 'ru', russian: 'ru',
    ukr: 'uk', ukrainian: 'uk',
    ara: 'ar', arabic: 'ar',
    heb: 'he', iw: 'he', hebrew: 'he',
    hin: 'hi', hindi: 'hi',
    jpn: 'ja', japanese: 'ja',
    kor: 'ko', korean: 'ko',
    chi: 'zh', zho: 'zh', chinese: 'zh', cmn: 'zh',
  };

  /* Player buttons and menu labels that sit near the video but are not
   * subtitles. Compared against the whole (lower-cased) text of an element. */
  const UI_NOISE = new Set([
    'subtitles', 'captions', 'subtitle', 'caption', 'audio', 'settings', 'setting',
    'fullscreen', 'full screen', 'play', 'pause', 'next episode', 'previous episode',
    'skip intro', 'skip recap', 'skip', 'more info', 'watch now', 'sign in', 'sign up',
    'search', 'home', 'profile', 'untertitel', 'audio subtitles', 'audio and subtitles',
    'cc', 'off', 'on', 'live', 'mute', 'unmute', 'volume',
  ]);

  function normalize(raw) {
    const s = Object.assign({}, DEFAULTS, raw || {});
    s.enabled = s.enabled === true;
    s.langA = CODES.has(s.langA) ? s.langA : DEFAULTS.langA;
    s.langB = CODES.has(s.langB) ? s.langB : DEFAULTS.langB;
    if (s.langA === s.langB) s.langB = s.langA === 'en' ? 'de' : 'en';
    if (s.source !== 'auto' && s.source !== s.langA && s.source !== s.langB) s.source = 'auto';
    s.hideNative = s.hideNative !== false;
    const size = Number(s.fontSize);
    s.fontSize = Number.isFinite(size) ? Math.min(44, Math.max(16, Math.round(size))) : DEFAULTS.fontSize;

    s.sourceColor = validColor(s.sourceColor) ? s.sourceColor.toLowerCase() : DEFAULTS.sourceColor;
    s.translationColor = validColor(s.translationColor) ? s.translationColor.toLowerCase() : DEFAULTS.translationColor;

    const bg = Number(s.backgroundOpacity);
    s.backgroundOpacity = Number.isFinite(bg) ? Math.min(100, Math.max(0, Math.round(bg))) : DEFAULTS.backgroundOpacity;
    s.order = s.order === 'translation-top' ? 'translation-top' : 'source-top';
    s.syncReveal = s.syncReveal !== false;
    s.theme = s.theme === 'light' || s.theme === 'dark' ? s.theme : 'auto';

    const url = String(s.serverUrl || DEFAULTS.serverUrl).trim().replace(/\/+$/, '');
    s.serverUrl = /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/i.test(url) ? url : DEFAULTS.serverUrl;
    return s;
  }

  function validColor(value) {
    return typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value);
  }

  function isSupported(lang) {
    return CODES.has(lang);
  }

  function languageInfo(code) {
    return LANGUAGES.find((language) => language.code === code) || { code, name: code, native: code, flag: '' };
  }

  /** The other language of the chosen pair. */
  function partner(lang, settings) {
    return lang === settings.langA ? settings.langB : settings.langA;
  }

  function isRtl(lang) {
    return RTL.has(lang);
  }

  function normalizeLang(value) {
    if (!value) return '';
    const text = String(value).trim().toLowerCase();
    if (!text) return '';
    const first = text.split(/[-_\s([,]/)[0];
    if (CODES.has(first)) return first;
    if (ALIASES[first]) return ALIASES[first];
    // Labels such as "Deutsch [CC]" or "English (auto-generated)".
    const word = text.match(/\p{L}+/u);
    if (word && ALIASES[word[0]]) return ALIASES[word[0]];
    if (word && CODES.has(word[0])) return word[0];
    return '';
  }

  function scoreLanguage(clean, words, lang) {
    let score = 0;
    const set = STOPWORD_SETS[lang];
    if (set && set.size) {
      for (const word of words) if (set.has(word)) score += 1;
    }
    const marker = LATIN_MARKERS[lang];
    if (marker && marker.test(clean)) score += 1.5;
    return score;
  }

  /**
   * Decide which of the two chosen languages a short subtitle line is in.
   * Short lines are inherently ambiguous, so a track/site hint wins, then the
   * script, then common words and accents, then the previous line.
   */
  function detectLanguage(text, hint, previous, settings) {
    const pair = [settings.langA, settings.langB];
    const hinted = normalizeLang(hint);
    if (hinted && pair.includes(hinted)) return hinted;

    const clean = String(text || '')
      .toLowerCase()
      .replace(/[’‘]/g, "'")
      .replace(/[“”]/g, '"');

    // Script-based: Cyrillic, CJK, Arabic, etc.
    for (const script of SCRIPTS) {
      if (!script.re.test(clean)) continue;
      const match = pair.find((lang) => script.langs.includes(lang));
      if (match) {
        // Russian vs Ukrainian: both Cyrillic. Ukrainian has і, ї, є, ґ.
        if (pair.includes('ru') && pair.includes('uk')) return /[іїєґ]/.test(clean) ? 'uk' : 'ru';
        return match;
      }
    }

    const nonLatin = pair.filter((lang) => SCRIPTS.some((script) => script.langs.includes(lang)));
    if (nonLatin.length === 1 && /\p{Script=Latin}/u.test(clean)) {
      // One language uses another script and this line is in Latin letters.
      return pair.find((lang) => lang !== nonLatin[0]);
    }

    const words = clean.match(/[\p{L}']+/gu) || [];
    const a = scoreLanguage(clean, words, pair[0]);
    const b = scoreLanguage(clean, words, pair[1]);
    if (a >= b + 1.5) return pair[0];
    if (b >= a + 1.5) return pair[1];
    if (a > b && a >= 2) return pair[0];
    if (b > a && b >= 2) return pair[1];

    if (previous && pair.includes(previous)) return previous;
    if (a > b) return pair[0];
    if (b > a) return pair[1];
    const ui = normalizeLang(navigator.language || '');
    // Subtitles are usually in the language the viewer is learning, not the UI
    // language, so prefer the other one when we truly cannot tell.
    if (ui && pair.includes(ui)) return pair.find((lang) => lang !== ui);
    return pair[0];
  }

  function isNoise(text) {
    const normalized = String(text || '')
      .toLowerCase()
      .replace(/[^\p{L}\p{N} ]+/gu, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    return UI_NOISE.has(normalized);
  }

  function hasLetters(text) {
    return /\p{L}/u.test(String(text || ''));
  }

  /* ---------------------------------------------------------------------
   * Subtitle files (.srt and .vtt). Returns [{startTime, endTime, text}]
   * sorted by start time, in seconds.
   * ------------------------------------------------------------------- */
  function parseTimestamp(value) {
    const match = String(value).trim().match(/^(?:(\d+):)?(\d{1,2}):(\d{1,2})(?:[.,](\d{1,3}))?/);
    if (!match) return NaN;
    const hours = Number(match[1] || 0);
    const minutes = Number(match[2]);
    const seconds = Number(match[3]);
    const millis = Number((match[4] || '0').padEnd(3, '0'));
    return hours * 3600 + minutes * 60 + seconds + millis / 1000;
  }

  function cleanCueText(text) {
    return String(text)
      .replace(/\{\\[^}]*\}/g, '') // {\an8} style codes
      .replace(/<[^>]+>/g, '') // <i>, <b>, <font>, <c.yellow>, <00:01.000>
      .replace(/&amp;/g, '&')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&nbsp;/g, ' ')
      .split('\n')
      .map((line) => line.replace(/[ \t]+/g, ' ').trim())
      .filter(Boolean)
      .join('\n');
  }

  function parseSubtitles(raw) {
    const text = String(raw || '')
      .replace(/^\uFEFF/, '')
      .replace(/\r\n?/g, '\n');
    const blocks = text.split(/\n{2,}/);
    const cues = [];
    for (const block of blocks) {
      const lines = block.split('\n');
      const timeIndex = lines.findIndex((line) => line.includes('-->'));
      if (timeIndex < 0) continue; // WEBVTT header, NOTE, STYLE, cue numbers alone
      const [startRaw, endRaw] = lines[timeIndex].split('-->');
      const startTime = parseTimestamp(startRaw);
      const endTime = parseTimestamp(String(endRaw || '').trim().split(/\s+/)[0]);
      if (!Number.isFinite(startTime) || !Number.isFinite(endTime) || endTime <= startTime) continue;
      const body = cleanCueText(lines.slice(timeIndex + 1).join('\n'));
      if (!body) continue;
      cues.push({ startTime, endTime, text: body });
    }
    cues.sort((a, b) => a.startTime - b.startTime || a.endTime - b.endTime);
    return cues;
  }

  /* Subtitle files are usually UTF-8, but many older ones use the Windows
   * encoding of their language. Guessing wrong turns ő into õ, for example. */
  const OLD_ENCODINGS = {
    hu: 'windows-1250', pl: 'windows-1250', cs: 'windows-1250', sk: 'windows-1250', ro: 'windows-1250',
    ru: 'windows-1251', uk: 'windows-1251', el: 'windows-1253', tr: 'windows-1254',
    he: 'windows-1255', ar: 'windows-1256', zh: 'gb18030', ja: 'shift_jis', ko: 'euc-kr',
  };

  function decodeSubtitleBytes(buffer, lang) {
    const bytes = new Uint8Array(buffer);
    if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes);
    if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes);
    try {
      return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    } catch {
      return new TextDecoder(OLD_ENCODINGS[lang] || 'windows-1252').decode(bytes);
    }
  }

  /* opensubtitles.org has its own three-letter language codes. Where a language
   * has regional versions (Brazilian Portuguese...), ask for all of them. */
  const ORG_CODES = {
    en: 'eng', de: 'ger', fr: 'fre', es: 'spa,spn,spl', it: 'ita', pt: 'por,pob', nl: 'dut', hu: 'hun', pl: 'pol',
    cs: 'cze', sk: 'slo', ro: 'rum', sv: 'swe', da: 'dan', nb: 'nor', fi: 'fin', el: 'ell', tr: 'tur', ru: 'rus',
    uk: 'ukr', ar: 'ara', he: 'heb', hi: 'hin', ja: 'jpn', ko: 'kor', zh: 'chi,zht',
  };

  /** The opensubtitles.org results page for a movie or show, to open in a tab. */
  function orgSearchUrl(query, lang, season, episode) {
    const name = String(query || '').replace(/[\/\\?#]+/g, ' ').replace(/\s+/g, ' ').trim();
    if (!name) return '';
    const parts = [`sublanguageid-${ORG_CODES[lang] || 'all'}`];
    if (season) parts.push(`season-${season}`);
    if (episode) parts.push(`episode-${episode}`);
    parts.push(`moviename-${encodeURIComponent(name).replace(/%20/g, '+')}`);
    return `https://www.opensubtitles.org/en/search/${parts.join('/')}`;
  }

  function isZip(buffer) {
    const b = new Uint8Array(buffer);
    return b[0] === 0x50 && b[1] === 0x4b && (b[2] === 3 || b[2] === 5);
  }

  /** Read the .srt/.vtt files out of a .zip: [{ name, buffer }]. Throws if the zip is damaged. */
  async function subtitlesFromZip(buffer, maxBytes = 5_000_000) {
    const view = new DataView(buffer);
    let end = buffer.byteLength - 22;
    const lowest = Math.max(0, end - 65535);
    while (end >= lowest && view.getUint32(end, true) !== 0x06054b50) end -= 1;
    if (end < lowest) throw new Error('damaged zip');
    const count = view.getUint16(end + 10, true);
    let at = view.getUint32(end + 16, true);
    const found = [];
    for (let i = 0; i < count && found.length < 20; i += 1) {
      if (view.getUint32(at, true) !== 0x02014b50) throw new Error('damaged zip');
      const flags = view.getUint16(at + 8, true);
      const method = view.getUint16(at + 10, true);
      const packed = view.getUint32(at + 20, true);
      const nameLength = view.getUint16(at + 28, true);
      const local = view.getUint32(at + 42, true);
      const path = new TextDecoder().decode(new Uint8Array(buffer, at + 46, nameLength));
      at += 46 + nameLength + view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
      const name = path.split('/').pop();
      const usable = /\.(srt|vtt)$/i.test(name) && !name.startsWith('.') && !path.startsWith('__MACOSX/');
      if (!usable || flags & 1 || (method !== 0 && method !== 8)) continue;
      const start = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
      const data = new Uint8Array(buffer, start, packed);
      found.push({ name, buffer: method === 0 ? data.slice().buffer : await inflate(data, maxBytes) });
    }
    return found;
  }

  async function inflate(data, maxBytes) {
    const reader = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();
    const chunks = [];
    let size = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > maxBytes) {
        reader.cancel().catch(() => {});
        throw new Error('too big');
      }
      chunks.push(value);
    }
    return new Blob(chunks).arrayBuffer();
  }

  /** Turn a browser tab title into a likely movie/show name for searching. */
  function titleToQuery(title) {
    let text = String(title || '');
    // Drop site names such as " | Netflix", " - YouTube", " – ARD Mediathek".
    text = text.replace(/\s*[|·•–—-]\s*(netflix|youtube|prime video|amazon[^|]*|disney\+?|max|hbo max|vimeo|twitch|rtl\+?|ard[^|]*|zdf[^|]*|orf[^|]*|apple tv\+?|paramount\+?|mubi|crunchyroll|jellyfin|plex|watch.*)\s*$/i, '');
    text = text.replace(/^\(\d+\)\s*/, ''); // "(3) " notification counters
    text = text.replace(/^(watch|ansehen|schauen)\s+/i, '');
    text = text.replace(/\s*[|·•–—-]\s*[^|·•–—-]{0,25}$/, (tail) => (/\b(s\d|season|staffel|episode|folge)\b/i.test(tail) ? tail : ''));
    return text.replace(/\s+/g, ' ').trim().slice(0, 120);
  }

  globalThis.DualSubsCommon = {
    DEFAULTS,
    LANGUAGES,
    normalize,
    partner,
    isSupported,
    isRtl,
    languageInfo,
    normalizeLang,
    detectLanguage,
    isNoise,
    hasLetters,
    parseSubtitles,
    decodeSubtitleBytes,
    titleToQuery,
    orgSearchUrl,
    isZip,
    subtitlesFromZip,
  };
})();
