/* Test harness: makes extension/content.js runnable in a normal page.
 * It provides just enough of the Firefox WebExtension APIs for the overlay,
 * settings, picker, and a fake translation service. */
(() => {
  'use strict';

  const { DEFAULTS, normalize } = globalThis.DualSubsCommon;

  const initial = {
    settings: normalize({
      ...DEFAULTS,
      enabled: true,
      source: 'auto',
      hideNative: true,
      fontSize: 28,
    }),
  };
  const localStore = {
    settings: initial.settings,
    manualSelectors: {},
  };

  const storageListeners = [];

  function area(name, store) {
    return {
      async get(keys) {
        if (keys === null || keys === undefined) return { ...store };
        if (typeof keys === 'string') {
          return Object.prototype.hasOwnProperty.call(store, keys) ? { [keys]: store[keys] } : {};
        }
        if (Array.isArray(keys)) {
          const result = {};
          for (const key of keys) {
            if (Object.prototype.hasOwnProperty.call(store, key)) result[key] = store[key];
          }
          return result;
        }
        const result = { ...keys };
        for (const key of Object.keys(keys)) {
          if (Object.prototype.hasOwnProperty.call(store, key)) result[key] = store[key];
        }
        return result;
      },
      async set(values) {
        const changes = {};
        for (const [key, value] of Object.entries(values)) {
          changes[key] = { oldValue: store[key], newValue: value };
          store[key] = value;
        }
        for (const listener of storageListeners) {
          try {
            listener(changes, name);
          } catch (error) {
            console.error(error);
          }
        }
      },
    };
  }

  const demo = new Map([
    ['Hallo und willkommen zu dieser Demo.', 'Hello and welcome to this demo.'],
    ['Heute zeigen wir dir, wie duale Untertitel funktionieren.', 'Today we will show you how dual subtitles work.'],
    ['Die Übersetzung läuft vollständig auf deinem Gerät.', 'The translation runs entirely on your device.'],
    ['Viel Spaß beim Anschauen!', 'Enjoy watching!'],
    ['Hello and welcome to this demo.', 'Hallo und willkommen zu dieser Demo.'],
    ['Today we will show you how dual subtitles work.', 'Heute zeigen wir dir, wie duale Untertitel funktionieren.'],
    ['The translation runs entirely on your device.', 'Die Übersetzung läuft vollständig auf deinem Gerät.'],
    ['Enjoy watching!', 'Viel Spaß beim Anschauen!'],
    ['Guten Abend. Was möchtest du trinken?', 'Good evening. What would you like to drink?'],
    ['Good evening. What would you like to drink?', 'Guten Abend. Was möchtest du trinken?'],
    ['Ich nehme ein Glas Wasser, bitte.', 'I will have a glass of water, please.'],
    ['I will have a glass of water, please.', 'Ich nehme ein Glas Wasser, bitte.'],
  ]);

  const messageListeners = [];
  // Lets tests send messages to the content script, like the panel does.
  globalThis.__DUALSUBS_SEND__ = async (message) => {
    for (const listener of messageListeners) {
      const result = await listener(message);
      if (result !== undefined) return result;
    }
    return undefined;
  };

  globalThis.browser = {
    runtime: {
      id: 'dual-subs-test',
      getManifest: () => ({ version: '0.2.0-test' }),
      onMessage: {
        addListener(listener) {
          messageListeners.push(listener);
        },
      },
      async sendMessage(message) {
        if (message && message.type === 'dualsubs:health') {
          return {
            ok: true,
            provider: 'mock',
            model: 'test-harness',
            note: 'Fake translator used by the local test page.',
            version: '0.2.0-test',
          };
        }
        if (message && message.type === 'dualsubs:translate') {
          await new Promise((resolve) => setTimeout(resolve, 120));
          const translated =
            demo.get(message.text) || `[${String(message.target).toUpperCase()}] ${message.text}`;
          return {
            ok: true,
            translation: translated,
            provider: 'mock',
            model: 'test-harness',
          };
        }
        return { ok: false, error: 'Unknown test message.' };
      },
    },
    storage: {
      sync: area('sync', {}),
      local: area('local', localStore),
      onChanged: {
        addListener(listener) {
          storageListeners.push(listener);
        },
      },
    },
  };

  globalThis.__DUALSUBS_DEBUG__ = true;

  globalThis.testDualSubsMessage = async (message) => {
    for (const listener of messageListeners) {
      const result = await listener(message, {}, () => {});
      if (result !== undefined) return result;
    }
    return undefined;
  };

  globalThis.testSettings = (patch) => {
    const settings = normalize({ ...localStore.settings, ...patch });
    return globalThis.browser.storage.local.set({ settings });
  };
})();
