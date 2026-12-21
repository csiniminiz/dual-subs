#!/usr/bin/env python3
"""
Local translation service for the Dual Subtitles Firefox extension.

It listens only on loopback and translates subtitle lines between two languages
(German <-> English by default, plus many more) with either:

  * Argos Translate  (fast, fully offline after a one-time model download)
  * Ollama           (higher quality, slower; uses a local LLM)
  * mock             (tests only)

No subtitle text leaves the machine.

Usage:
    python3 server.py
    python3 server.py --provider ollama --model qwen3:4b
    python3 server.py --provider argos --install-models
    python3 server.py --provider argos --install-models --languages de,en,fr
"""

from __future__ import annotations

import argparse
import atexit
import json
import os
import re
import sys
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from collections import OrderedDict
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

VERSION = "0.5.0"
DEFAULT_PORT = 8766
DEFAULT_OLLAMA_URL = "http://127.0.0.1:11434"
MAX_TEXT = 2000
MAX_CACHE = 1000
SERVER_DIR = Path(__file__).resolve().parent
PID_FILE = SERVER_DIR / "server.pid"

# Languages the extension offers. Each has an Argos language pack paired with
# English; other pairs are translated through English.
LANG_NAMES = {
    "en": "English", "de": "German", "fr": "French", "es": "Spanish",
    "it": "Italian", "pt": "Portuguese", "nl": "Dutch", "hu": "Hungarian",
    "pl": "Polish", "cs": "Czech", "sk": "Slovak", "ro": "Romanian",
    "sv": "Swedish", "da": "Danish", "nb": "Norwegian", "fi": "Finnish",
    "el": "Greek", "tr": "Turkish", "ru": "Russian", "uk": "Ukrainian",
    "ar": "Arabic", "he": "Hebrew", "hi": "Hindi", "ja": "Japanese",
    "ko": "Korean", "zh": "Chinese",
}
SOURCE_LANGS = set(LANG_NAMES)
PIVOT = "en"

# Argos sometimes uses a different code than the extension.
ARGOS_CODE_ALIASES = {"nb": ["nb", "no"], "zh": ["zh", "zh-Hans", "zh_Hans", "zt"]}

INSTALL_LOCK = threading.Lock()
_INSTALLING: Dict[str, str] = {}  # "de>fr" -> "downloading" | error text

TRANSLATE_LOCK = threading.Lock()
CACHE_LOCK = threading.Lock()
CACHE: "OrderedDict[str, Dict[str, str]]" = OrderedDict()

CONFIG: Dict[str, Any] = {
    "provider": "auto",
    "model": os.environ.get("DUALSUBS_MODEL", "").strip(),
    "ollama_url": os.environ.get("OLLAMA_URL", DEFAULT_OLLAMA_URL).rstrip("/"),
    "auto_install": os.environ.get("DUALSUBS_AUTO_INSTALL", "1") not in {"0", "false", "no"},
}

_ARGOS_STATE: Dict[str, Any] = {
    "checked": False,
    "module": False,
    "error": "",
    "pairs": [],  # e.g. ["de>en", "en>de"]
}
_ARGOS_MODULE = None
_ARGOS_PACKAGE = None
_ARGOS_TRANSLATE = None

_OLLAMA_CACHE_LOCK = threading.Lock()
_OLLAMA_CACHE: Dict[str, Any] = {"at": 0.0, "value": None}


def log(message: str) -> None:
    print(f"[dual-subs] {message}", flush=True)


def write_pid_file() -> None:
    try:
        PID_FILE.write_text(str(os.getpid()), encoding="utf-8")
    except Exception as exc:
        log(f"Could not write {PID_FILE}: {exc}")
        return
    atexit.register(remove_pid_file)


def remove_pid_file() -> None:
    try:
        if PID_FILE.exists() and PID_FILE.read_text(encoding="utf-8").strip() == str(os.getpid()):
            PID_FILE.unlink()
    except Exception:
        pass


# ---------------------------------------------------------------------------
# Argos Translate
# ---------------------------------------------------------------------------


def init_argos() -> bool:
    global _ARGOS_MODULE, _ARGOS_PACKAGE, _ARGOS_TRANSLATE
    if _ARGOS_STATE["checked"]:
        return bool(_ARGOS_STATE["module"])
    _ARGOS_STATE["checked"] = True
    try:
        import argostranslate.package as argos_package
        import argostranslate.translate as argos_translate

        _ARGOS_PACKAGE = argos_package
        _ARGOS_TRANSLATE = argos_translate
        _ARGOS_MODULE = True
        _ARGOS_STATE["module"] = True
        _ARGOS_STATE["pairs"] = installed_argos_pairs()
        return True
    except Exception as exc:  # ImportError or a broken dependency
        _ARGOS_STATE["error"] = str(exc)
        _ARGOS_STATE["module"] = False
        return False


def _argos_languages() -> Dict[str, Any]:
    """Installed Argos languages keyed by the extension's language code."""
    if not _ARGOS_TRANSLATE:
        return {}
    try:
        languages = _ARGOS_TRANSLATE.get_installed_languages()
    except Exception:
        return {}
    by_code: Dict[str, Any] = {}
    for language in languages:
        code = str(language.code)
        by_code[code] = language
        for ours, aliases in ARGOS_CODE_ALIASES.items():
            if code in aliases:
                by_code.setdefault(ours, language)
    return by_code


def _argos_translation(source: str, target: str) -> Any:
    """A direct Argos translation object, or a two-step one through English."""
    by_code = _argos_languages()
    if source not in by_code or target not in by_code:
        return None
    try:
        translation = by_code[source].get_translation(by_code[target])
        if translation is not None:
            return translation
    except Exception:
        pass
    if PIVOT in by_code and PIVOT not in (source, target):
        try:
            first = by_code[source].get_translation(by_code[PIVOT])
            second = by_code[PIVOT].get_translation(by_code[target])
        except Exception:
            return None
        if first is not None and second is not None:
            return _PivotTranslation(first, second)
    return None


class _PivotTranslation:
    def __init__(self, first: Any, second: Any) -> None:
        self.first = first
        self.second = second

    def translate(self, text: str) -> str:
        return self.second.translate(self.first.translate(text))


def installed_argos_pairs() -> List[str]:
    """Pairs among the offered languages that can be translated right now."""
    by_code = _argos_languages()
    codes = [code for code in LANG_NAMES if code in by_code]
    pairs: List[str] = []
    for source in codes:
        for target in codes:
            if source != target and _argos_translation(source, target) is not None:
                pairs.append(f"{source}>{target}")
    return pairs


def argos_pair_ready(source: str, target: str) -> bool:
    return _argos_translation(source, target) is not None


def _packages_needed(source: str, target: str) -> List[Tuple[str, str]]:
    """Argos packages to download for a pair (direct if offered, else via English)."""
    assert _ARGOS_PACKAGE is not None
    _ARGOS_PACKAGE.update_package_index()
    available = _ARGOS_PACKAGE.get_available_packages()

    def offered(a: str, b: str) -> Optional[Any]:
        for code_a in ARGOS_CODE_ALIASES.get(a, [a]):
            for code_b in ARGOS_CODE_ALIASES.get(b, [b]):
                for item in available:
                    if item.from_code == code_a and item.to_code == code_b:
                        return item
        return None

    direct = offered(source, target)
    if direct is not None:
        return [direct]
    if PIVOT in (source, target):
        raise RuntimeError(
            f"Argos does not offer a {LANG_NAMES.get(source, source)} -> "
            f"{LANG_NAMES.get(target, target)} language pack."
        )
    first = offered(source, PIVOT)
    second = offered(PIVOT, target)
    if first is None or second is None:
        raise RuntimeError(
            f"Argos does not offer language packs for {LANG_NAMES.get(source, source)} -> "
            f"{LANG_NAMES.get(target, target)}."
        )
    return [first, second]


def ensure_argos_pair(source: str, target: str) -> None:
    if not init_argos():
        raise RuntimeError(
            "Argos Translate is not installed. Run the installer (Install on Mac.command), "
            "or start the server with --provider ollama."
        )

    if argos_pair_ready(source, target):
        return
    if not CONFIG["auto_install"]:
        raise RuntimeError(
            f"The {LANG_NAMES.get(source, source)} -> {LANG_NAMES.get(target, target)} language pack "
            "is not installed. Run the server with --install-models."
        )

    key = f"{source}>{target}"
    with INSTALL_LOCK:
        if argos_pair_ready(source, target):
            return
        _INSTALLING[key] = "downloading"
        log(f"Language pack {source}->{target} is missing; downloading it once…")
        try:
            assert _ARGOS_PACKAGE is not None
            for package in _packages_needed(source, target):
                if argos_pair_ready(package.from_code, package.to_code):
                    continue
                log(f"  downloading {package.from_code}->{package.to_code}…")
                _ARGOS_PACKAGE.install_from_path(package.download())
        except Exception as exc:
            detail = str(exc).rstrip(".") or "Download failed"
            if not detail.startswith("Argos does not offer"):
                detail = (
                    f"Could not download the {LANG_NAMES.get(source, source)} -> "
                    f"{LANG_NAMES.get(target, target)} language pack ({detail}). "
                    "This one-time download needs an internet connection"
                )
            _INSTALLING[key] = detail + "."
            raise RuntimeError(detail + ".") from exc
        _ARGOS_STATE["pairs"] = installed_argos_pairs()
        if not argos_pair_ready(source, target):
            _INSTALLING[key] = "Installed, but the pack could not be loaded."
            raise RuntimeError(f"Language pack {source}->{target} failed to install.")
        _INSTALLING.pop(key, None)
        log(f"Language pack {source}->{target} installed.")


def translate_argos(text: str, source: str, target: str) -> str:
    ensure_argos_pair(source, target)
    with TRANSLATE_LOCK:
        translation = _argos_translation(source, target)
        if translation is None:
            raise RuntimeError(f"Argos has no {source}->{target} translation.")
        return translation.translate(text)


def pack_status(source: str, target: str) -> Dict[str, Any]:
    """Whether both directions of a language pair are ready for Argos."""
    installed = init_argos()
    result: Dict[str, Any] = {"argos": installed, "directions": {}}
    ready = True
    for a, b in ((source, target), (target, source)):
        key = f"{a}>{b}"
        if installed and argos_pair_ready(a, b):
            state = "ready"
        elif _INSTALLING.get(key) == "downloading":
            state = "downloading"
            ready = False
        elif _INSTALLING.get(key):
            state = "error"
            ready = False
            result["error"] = _INSTALLING[key]
        else:
            state = "missing"
            ready = False
        result["directions"][key] = state
    result["ready"] = installed and ready
    result["downloading"] = any(v == "downloading" for v in result["directions"].values())
    return result


def prepare_pair_async(source: str, target: str) -> Dict[str, Any]:
    """Start downloading both directions of a pair in the background."""
    status = pack_status(source, target)
    if status["ready"] or status["downloading"] or not status["argos"]:
        return status

    def work() -> None:
        for a, b in ((source, target), (target, source)):
            try:
                ensure_argos_pair(a, b)
            except Exception as exc:
                log(f"Language pack download failed ({a}->{b}): {exc}")
        warmup_pair(source, target)

    for a, b in ((source, target), (target, source)):
        if not argos_pair_ready(a, b):
            _INSTALLING[f"{a}>{b}"] = "downloading"
    threading.Thread(target=work, name="argos-download", daemon=True).start()
    return pack_status(source, target)


# ---------------------------------------------------------------------------
# Ollama
# ---------------------------------------------------------------------------


def ollama_json(path: str, payload: Optional[Dict[str, Any]] = None, timeout: float = 3.0) -> Dict[str, Any]:
    url = f"{CONFIG['ollama_url']}{path}"
    data = None
    headers = {"Accept": "application/json"}
    if payload is not None:
        data = json.dumps(payload).encode("utf-8")
        headers["Content-Type"] = "application/json"

    request = urllib.request.Request(url, data=data, headers=headers, method="POST" if data else "GET")
    with urllib.request.urlopen(request, timeout=timeout) as response:
        body = response.read().decode("utf-8")
    return json.loads(body)


def ollama_models() -> List[str]:
    try:
        data = ollama_json("/api/tags", timeout=2.0)
    except Exception:
        return []
    return [str(model.get("name", "")) for model in data.get("models", []) if model.get("name")]


def ollama_reachable() -> bool:
    try:
        ollama_json("/api/tags", timeout=2.0)
        return True
    except Exception:
        return False


def choose_ollama_model(models: List[str]) -> Optional[str]:
    requested = str(CONFIG.get("model") or "").strip()
    if requested:
        return requested
    if not models:
        return None

    # Order matters: these are all small enough for responsive subtitles.
    preferred = [
        "qwen3:4b",
        "qwen3:8b",
        "qwen2.5:7b",
        "qwen2.5:3b",
        "gemma3:4b",
        "gemma3:12b",
        "llama3.2:3b",
        "llama3.2",
        "mistral:7b",
        "aya-expanse:8b",
    ]
    for wanted in preferred:
        for model in models:
            if model == wanted or model.startswith(f"{wanted}:") or model == f"{wanted}:latest":
                return model

    # Prefer anything that is not an embedding model.
    for model in models:
        if "embed" not in model.lower():
            return model
    return models[0]


def ollama_status() -> Dict[str, Any]:
    now = time.monotonic()
    with _OLLAMA_CACHE_LOCK:
        cached = _OLLAMA_CACHE.get("value")
        if cached and now - float(_OLLAMA_CACHE.get("at", 0)) < 3.0:
            return cached

    models = ollama_models()
    reachable = bool(models) or ollama_reachable()
    model = choose_ollama_model(models)
    value = {"reachable": reachable, "models": models, "model": model}
    with _OLLAMA_CACHE_LOCK:
        _OLLAMA_CACHE["at"] = now
        _OLLAMA_CACHE["value"] = value
    return value


def ollama_translate(text: str, source: str, target: str, previous: str, next_text: str) -> Tuple[str, str]:
    status = ollama_status()
    if not status["reachable"]:
        raise RuntimeError(
            "Ollama is not reachable at "
            f"{CONFIG['ollama_url']}. Start Ollama, or use --provider argos."
        )
    model = status["model"]
    if not model:
        raise RuntimeError(
            "No Ollama model is installed. Run: ollama pull qwen3:4b (or set --model)."
        )

    source_name = LANG_NAMES.get(source, source)
    target_name = LANG_NAMES.get(target, target)
    system = (
        f"You are a professional subtitle translator. Translate only the current subtitle "
        f"from {source_name} to {target_name}. Preserve names, tone, and meaning. "
        "Keep the line as short as a natural subtitle. Do not explain, annotate, add "
        "information, or answer the subtitle as if it were a question. Preserve line "
        "breaks. Output only the translation."
    )
    if model.lower().startswith("qwen3"):
        system += " /no_think"

    user = ""
    if previous:
        user += (
            "Previous subtitle, provided only as context. Do not translate or repeat it:\n"
            f"{previous}\n\n"
        )
    user += f"Current subtitle:\n{text}"
    if next_text:
        user += (
            "\n\nNext subtitle, provided only as context for resolving the current "
            "sentence. Do not translate or repeat it yet:\n"
            f"{next_text}"
        )

    payload = {
        "model": model,
        "messages": [
            {"role": "system", "content": system},
            {"role": "user", "content": user},
        ],
        "stream": False,
        "options": {
            "temperature": 0,
            "top_p": 0.9,
            "repeat_penalty": 1.05,
            "num_predict": 300,
        },
    }

    try:
        data = ollama_json("/api/chat", payload, timeout=60.0)
    except urllib.error.URLError as exc:
        raise RuntimeError(f"Could not reach Ollama: {exc}") from exc
    except Exception as exc:
        raise RuntimeError(f"Ollama request failed: {exc}") from exc

    message = data.get("message") or {}
    content = message.get("content")
    if not content:
        raise RuntimeError("Ollama returned an empty response.")
    return clean_translation(str(content)), model


def clean_translation(text: str) -> str:
    result = text.strip()
    if result.startswith("```") and result.endswith("```"):
        result = re.sub(r"^```[a-zA-Z]*\s*", "", result)
        result = re.sub(r"\s*```$", "", result).strip()
    result = re.sub(r"^(translation|übersetzung)\s*:\s*", "", result, flags=re.IGNORECASE)
    if len(result) >= 2 and result[0] == result[-1] and result[0] in {'"', "'", "“", "”"}:
        result = result[1:-1].strip()
    return result


# ---------------------------------------------------------------------------
# Provider selection / health
# ---------------------------------------------------------------------------


def resolve_provider() -> Optional[str]:
    requested = str(CONFIG["provider"]).lower()
    if requested in {"argos", "ollama", "mock"}:
        return requested

    argos_installed = init_argos()
    argos_ready = argos_installed and bool(_ARGOS_STATE.get("pairs"))
    if argos_ready:
        return "argos"

    ollama = ollama_status()
    ollama_ready = bool(ollama["reachable"] and ollama["model"])

    if ollama_ready:
        return "ollama"
    if argos_installed:
        return "argos"  # models can be downloaded on first use
    if ollama["reachable"]:
        return "ollama"  # report the missing model clearly
    return None


def health_payload() -> Dict[str, Any]:
    argos_installed = init_argos()
    argos_pairs = list(_ARGOS_STATE.get("pairs") or [])
    ollama = ollama_status()

    provider = resolve_provider()
    error = ""
    note = ""
    if provider is None:
        error = (
            "No translation engine is installed yet. Run the installer "
            "(Install on Mac.command), or install Ollama and pull a model."
        )
    elif provider == "argos":
        if argos_installed and not argos_pairs:
            note = "Language packs will download on first use."
        elif not argos_installed:
            error = _ARGOS_STATE.get("error") or "Argos Translate is not installed."
    elif provider == "ollama" and not ollama.get("model"):
        error = "Ollama is running, but no model is installed. Run: ollama pull qwen3:4b"

    return {
        "ok": provider is not None,
        "provider": provider or "",
        "model": (ollama.get("model") or "") if provider == "ollama" else "",
        "error": error,
        "note": note,
        "argos": {
            "installed": argos_installed,
            "pairs": argos_pairs,
            "error": _ARGOS_STATE.get("error", ""),
            "downloading": sorted(k for k, v in _INSTALLING.items() if v == "downloading"),
        },
        "languages": sorted(SOURCE_LANGS),
        "ollama": {
            "reachable": bool(ollama.get("reachable")),
            "model": ollama.get("model") or "",
            "models": ollama.get("models") or [],
        },
        "version": VERSION,
    }


# ---------------------------------------------------------------------------
# HTTP server
# ---------------------------------------------------------------------------


def cache_get(key: str) -> Optional[Dict[str, str]]:
    with CACHE_LOCK:
        if key not in CACHE:
            return None
        value = CACHE.pop(key)
        CACHE[key] = value
        return value


def cache_set(key: str, value: Dict[str, str]) -> None:
    with CACHE_LOCK:
        CACHE[key] = value
        CACHE.move_to_end(key)
        while len(CACHE) > MAX_CACHE:
            CACHE.popitem(last=False)


def translate_request(
    text: str, source: str, target: str, previous: str, next_text: str
) -> Dict[str, Any]:
    provider = resolve_provider()
    if provider is None:
        return {
            "ok": False,
            "error": (
                "No local translation engine is installed. Run the installer "
                "(Install on Mac.command) or run Ollama with a model."
            ),
        }

    model = ""
    if provider == "ollama":
        status = ollama_status()
        model = status.get("model") or ""
        if not model:
            return {
                "ok": False,
                "error": "Ollama is running, but no model is installed.",
                "hint": "Run: ollama pull qwen3:4b",
            }

    context_key = f"{previous}|{next_text}" if provider == "ollama" else ""
    key = f"{provider}|{model}|{source}>{target}|{text}|{context_key}"
    cached = cache_get(key)
    if cached:
        return {"ok": True, **cached, "cached": True}

    try:
        if provider == "argos":
            translation = translate_argos(text, source, target)
            model = f"argos-{source}-{target}"
        elif provider == "ollama":
            translation, model = ollama_translate(text, source, target, previous, next_text)
        else:  # mock
            translation = f"[mock {target}] {text}"
            model = "mock"
    except Exception as exc:
        return {"ok": False, "error": str(exc), "provider": provider, "model": model}

    translation = clean_translation(translation)
    if not translation:
        return {"ok": False, "error": "The translator returned an empty result.", "provider": provider}

    result = {"translation": translation, "provider": provider, "model": model}
    cache_set(key, result)
    return {"ok": True, **result}


# ---------------------------------------------------------------------------
# OpenSubtitles (optional, only when the user searches for subtitles)
# ---------------------------------------------------------------------------

OPENSUBTITLES_API = "https://api.opensubtitles.com/api/v1"
OPENSUBTITLES_UA = f"DualSubs v{VERSION}"
# OpenSubtitles uses a few codes that differ from ours.
OS_LANG_OUT = {"pt": "pt-pt", "zh": "zh-cn"}
OS_LANG_IN = {"pt-pt": "pt", "pt-br": "pt", "zh-cn": "zh", "zh-tw": "zh", "ze": "zh", "no": "nb"}


class SubtitleServiceError(Exception):
    def __init__(self, message: str, status: int = HTTPStatus.BAD_GATEWAY) -> None:
        super().__init__(message)
        self.status = status


def _os_request(method: str, path: str, api_key: str, query: Optional[Dict[str, str]] = None,
                body: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
    url = OPENSUBTITLES_API + path
    if query:
        # OpenSubtitles asks clients to send parameters sorted and lower-case.
        url += "?" + urllib.parse.urlencode(sorted((k, str(v).lower()) for k, v in query.items()))
    data = json.dumps(body).encode("utf-8") if body is not None else None
    request = urllib.request.Request(url, data=data, method=method)
    request.add_header("Api-Key", api_key)
    request.add_header("User-Agent", OPENSUBTITLES_UA)
    request.add_header("Accept", "application/json")
    if data is not None:
        request.add_header("Content-Type", "application/json")
    try:
        with urllib.request.urlopen(request, timeout=20) as response:
            return json.loads(response.read().decode("utf-8") or "{}")
    except urllib.error.HTTPError as exc:
        detail = ""
        try:
            payload = json.loads(exc.read().decode("utf-8") or "{}")
            detail = str(payload.get("message") or payload.get("errors") or "")
        except Exception:
            pass
        if exc.code in (401, 403):
            raise SubtitleServiceError(
                "OpenSubtitles did not accept the API key. Check that you copied the whole key.",
                HTTPStatus.UNAUTHORIZED,
            ) from exc
        if exc.code == 406 or "quota" in detail.lower() or "download" in detail.lower() and exc.code == 429:
            raise SubtitleServiceError(
                detail or "You have used today's free OpenSubtitles downloads. Try again tomorrow.",
                HTTPStatus.TOO_MANY_REQUESTS,
            ) from exc
        if exc.code == 429:
            raise SubtitleServiceError("OpenSubtitles is busy. Wait a few seconds and try again.", HTTPStatus.TOO_MANY_REQUESTS) from exc
        raise SubtitleServiceError(detail or f"OpenSubtitles answered with error {exc.code}.") from exc
    except urllib.error.URLError as exc:
        raise SubtitleServiceError(
            "Could not reach OpenSubtitles. Check your internet connection."
        ) from exc


def opensubtitles_search(payload: Dict[str, Any]) -> Dict[str, Any]:
    api_key = str(payload.get("apiKey") or "").strip()
    query = re.sub(r"\s+", " ", str(payload.get("query") or "")).strip()[:200]
    languages = [str(code).lower() for code in (payload.get("languages") or []) if str(code).lower() in SOURCE_LANGS]
    if not api_key:
        raise SubtitleServiceError("An OpenSubtitles API key is needed to search.", HTTPStatus.BAD_REQUEST)
    if not query:
        raise SubtitleServiceError("Type the name of the movie or show.", HTTPStatus.BAD_REQUEST)

    params: Dict[str, str] = {"query": query, "order_by": "download_count"}
    if languages:
        params["languages"] = ",".join(sorted(OS_LANG_OUT.get(code, code) for code in languages))
    for key in ("season_number", "episode_number"):
        value = payload.get(key)
        if isinstance(value, int) and 0 < value < 1000:
            params[key] = str(value)

    data = _os_request("GET", "/subtitles", api_key, query=params)
    results = []
    for item in data.get("data") or []:
        attributes = item.get("attributes") or {}
        files = attributes.get("files") or []
        if not files:
            continue
        feature = attributes.get("feature_details") or {}
        lang = str(attributes.get("language") or "").lower()
        results.append({
            "fileId": files[0].get("file_id"),
            "fileName": files[0].get("file_name") or "",
            "language": OS_LANG_IN.get(lang, lang),
            "title": feature.get("title") or feature.get("movie_name") or "",
            "year": feature.get("year") or "",
            "season": feature.get("season_number") or "",
            "episode": feature.get("episode_number") or "",
            "release": attributes.get("release") or "",
            "downloads": attributes.get("download_count") or 0,
            "hearingImpaired": bool(attributes.get("hearing_impaired")),
            "machineTranslated": bool(attributes.get("machine_translated") or attributes.get("ai_translated")),
        })
        if len(results) >= 40:
            break
    return {"ok": True, "results": results, "total": data.get("total_count", len(results))}


def opensubtitles_download(payload: Dict[str, Any]) -> Dict[str, Any]:
    api_key = str(payload.get("apiKey") or "").strip()
    file_id = payload.get("fileId")
    if not api_key:
        raise SubtitleServiceError("An OpenSubtitles API key is needed.", HTTPStatus.BAD_REQUEST)
    if not isinstance(file_id, int):
        raise SubtitleServiceError("Missing subtitle file.", HTTPStatus.BAD_REQUEST)

    info = _os_request("POST", "/download", api_key, body={"file_id": file_id, "sub_format": "srt"})
    link = info.get("link")
    if not link or not str(link).startswith("https://"):
        raise SubtitleServiceError(str(info.get("message") or "OpenSubtitles did not return a download link."))
    request = urllib.request.Request(str(link), headers={"User-Agent": OPENSUBTITLES_UA})
    try:
        with urllib.request.urlopen(request, timeout=30) as response:
            raw = response.read(5_000_000)
    except urllib.error.URLError as exc:
        raise SubtitleServiceError("The subtitle download failed. Try again.") from exc
    try:
        text = raw.decode("utf-8-sig")
    except UnicodeDecodeError:
        text = raw.decode("cp1252", errors="replace")
    return {
        "ok": True,
        "text": text,
        "fileName": info.get("file_name") or "",
        "remaining": info.get("remaining"),
        "resetTime": info.get("reset_time") or "",
    }


ALLOWED_ORIGIN_PREFIXES = ("moz-extension://", "chrome-extension://")
LOOPBACK_HOSTS = {"127.0.0.1", "localhost", "[::1]", "::1"}


class Handler(BaseHTTPRequestHandler):
    server_version = f"DualSubtitles/{VERSION}"

    def log_message(self, fmt: str, *args: Any) -> None:
        log(f"{self.address_string()} {fmt % args}")

    def _send(self, status: int, payload: Dict[str, Any]) -> None:
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def _allowed(self) -> bool:
        """Only the extension (or a local tool such as curl) may use the service.

        Web pages you visit could otherwise send requests to 127.0.0.1 and use
        your translator or see which models you have. Browsers attach an Origin
        header to such requests; the extension's own requests use a
        moz-extension:// origin. The Host check blocks DNS-rebinding tricks.
        """
        host = (self.headers.get("Host") or "").strip().lower()
        hostname = host.rsplit(":", 1)[0] if not host.startswith("[") else host.split("]")[0] + "]"
        if hostname and hostname not in LOOPBACK_HOSTS:
            return False
        origin = (self.headers.get("Origin") or "").strip().lower()
        if origin and not origin.startswith(ALLOWED_ORIGIN_PREFIXES):
            return False
        return True

    def _reject(self) -> None:
        self._send(HTTPStatus.FORBIDDEN, {"ok": False, "error": "Only the Dual Subtitles extension may use this service."})

    def do_OPTIONS(self) -> None:  # noqa: N802
        # No CORS: web pages are not allowed to call the local translator.
        self.send_response(HTTPStatus.FORBIDDEN)
        self.send_header("Content-Length", "0")
        self.end_headers()

    def _read_json(self) -> Optional[Dict[str, Any]]:
        try:
            length = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            length = 0
        if length <= 0 or length > 64_000:
            self._send(HTTPStatus.BAD_REQUEST, {"ok": False, "error": "Invalid request body."})
            return None
        try:
            payload = json.loads(self.rfile.read(length).decode("utf-8"))
        except Exception:
            payload = None
        if not isinstance(payload, dict):
            self._send(HTTPStatus.BAD_REQUEST, {"ok": False, "error": "Invalid JSON."})
            return None
        return payload

    def do_GET(self) -> None:  # noqa: N802
        if not self._allowed():
            self._reject()
            return
        if self.path.rstrip("/") == "/health":
            self._send(HTTPStatus.OK, health_payload())
            return
        if self.path in {"/", "/index.html"}:
            self._send(
                HTTPStatus.OK,
                {
                    "name": "Dual Subtitles local translator",
                    "version": VERSION,
                    "endpoints": ["GET /health", "POST /translate", "POST /packs", "POST /subs/search", "POST /subs/download"],
                    "privacy": "Loopback only. Subtitle text is never sent to the internet.",
                },
            )
            return
        self._send(HTTPStatus.NOT_FOUND, {"ok": False, "error": "Not found."})

    def do_POST(self) -> None:  # noqa: N802
        if not self._allowed():
            self._reject()
            return
        path = self.path.rstrip("/")
        if path not in {"/translate", "/packs", "/subs/search", "/subs/download"}:
            self._send(HTTPStatus.NOT_FOUND, {"ok": False, "error": "Not found."})
            return

        payload = self._read_json()
        if payload is None:
            return

        if path == "/packs":
            self._packs(payload)
            return

        if path in {"/subs/search", "/subs/download"}:
            try:
                result = opensubtitles_search(payload) if path == "/subs/search" else opensubtitles_download(payload)
                self._send(HTTPStatus.OK, result)
            except SubtitleServiceError as exc:
                self._send(exc.status, {"ok": False, "error": str(exc)})
            except Exception as exc:  # noqa: BLE001
                log(f"OpenSubtitles error: {exc}")
                self._send(HTTPStatus.BAD_GATEWAY, {"ok": False, "error": "Something went wrong talking to OpenSubtitles."})
            return

        text = str(payload.get("text") or "").strip()
        source = str(payload.get("source") or "").lower()
        target = str(payload.get("target") or "").lower()
        previous = str(payload.get("previous") or "").strip()
        next_text = str(payload.get("next") or "").strip()

        if not text:
            self._send(HTTPStatus.BAD_REQUEST, {"ok": False, "error": "Missing text."})
            return
        if len(text) > MAX_TEXT:
            self._send(HTTPStatus.BAD_REQUEST, {"ok": False, "error": "Text is too long."})
            return
        if source not in SOURCE_LANGS or target not in SOURCE_LANGS or source == target:
            self._send(
                HTTPStatus.BAD_REQUEST,
                {"ok": False, "error": f"Unsupported language pair {source!r} -> {target!r}."},
            )
            return

        started = time.perf_counter()
        result = translate_request(text, source, target, previous[:800], next_text[:500])
        elapsed_ms = round((time.perf_counter() - started) * 1000)
        status = HTTPStatus.OK if result.get("ok") else HTTPStatus.BAD_GATEWAY
        if not result.get("ok"):
            log(
                "translation failed "
                f"({source}->{target}, {text[:80]!r}): {result.get('error', 'unknown error')}"
            )
        self._send(status, {**result, "elapsedMs": elapsed_ms})

    def _packs(self, payload: Dict[str, Any]) -> None:
        """Report (and optionally start downloading) a language pair's packs."""
        source = str(payload.get("source") or "").lower()
        target = str(payload.get("target") or "").lower()
        if source not in SOURCE_LANGS or target not in SOURCE_LANGS or source == target:
            self._send(HTTPStatus.BAD_REQUEST, {"ok": False, "error": "Unsupported language pair."})
            return
        provider = resolve_provider()
        if provider != "argos":
            # Ollama and the mock translator need no language packs.
            self._send(HTTPStatus.OK, {"ok": True, "ready": True, "provider": provider or "", "needsPacks": False})
            return
        if payload.get("download"):
            status = prepare_pair_async(source, target)
        else:
            status = pack_status(source, target)
        self._send(HTTPStatus.OK, {"ok": True, "provider": provider, "needsPacks": True, **status})


def install_models(languages: List[str]) -> None:
    if not init_argos():
        raise SystemExit(
            "Argos Translate is not installed. Run setup.sh first, or use --provider ollama."
        )
    CONFIG["auto_install"] = True
    others = [code for code in languages if code != PIVOT]
    for code in others:
        # Every language is installed paired with English, in both directions.
        ensure_argos_pair(code, PIVOT)
        ensure_argos_pair(PIVOT, code)
    log("Language packs are installed: " + ", ".join(languages))


def warmup_provider() -> None:
    """Load Argos models before the first subtitle arrives.

    The very first CTranslate2/Torch translation can take several seconds. Paying
    that cost during Start is better than lagging behind the first video cue.
    """
    if resolve_provider() != "argos":
        return
    pairs = list(_ARGOS_STATE.get("pairs") or [])
    if not pairs:
        log("No language packs installed yet; skipping warmup.")
        return
    # Load the packs that involve English first (that covers the default pair
    # and every two-step translation). Loading is what takes the time.
    seen = set()
    for pair in sorted(pairs, key=lambda p: (PIVOT not in p.split(">"), p)):
        source, target = pair.split(">")
        if len(seen) >= 4:
            break
        if pair in seen:
            continue
        seen.add(pair)
        warmup_pair(source, target, both=False)


def warmup_pair(source: str, target: str, both: bool = True) -> None:
    started = time.perf_counter()
    directions = ((source, target), (target, source)) if both else ((source, target),)
    try:
        for a, b in directions:
            if argos_pair_ready(a, b):
                translate_argos("Hello.", a, b)
        log(f"Warmed up {source}<->{target} in {time.perf_counter() - started:.1f}s.")
    except Exception as exc:
        log(f"Warmup failed for {source}<->{target}: {exc}")


def main(argv: Optional[List[str]] = None) -> int:
    parser = argparse.ArgumentParser(description="Local subtitle translation service")
    parser.add_argument("--host", default="127.0.0.1", help="bind address (loopback only by default)")
    parser.add_argument("--port", type=int, default=int(os.environ.get("DUALSUBS_PORT", DEFAULT_PORT)))
    parser.add_argument(
        "--provider",
        default=os.environ.get("DUALSUBS_PROVIDER", "auto"),
        choices=["auto", "argos", "ollama", "mock"],
        help="translation provider (default: auto)",
    )
    parser.add_argument("--model", default=CONFIG["model"], help="Ollama model name")
    parser.add_argument("--ollama-url", default=CONFIG["ollama_url"], help="Ollama base URL")
    parser.add_argument("--install-models", action="store_true", help="download Argos language packs and exit")
    parser.add_argument(
        "--languages",
        default="de,en",
        help="comma-separated languages for --install-models (default: de,en)",
    )
    parser.add_argument(
        "--no-auto-install",
        action="store_true",
        help="do not download missing Argos models automatically",
    )
    args = parser.parse_args(argv)

    CONFIG["provider"] = args.provider
    CONFIG["model"] = args.model.strip()
    CONFIG["ollama_url"] = args.ollama_url.rstrip("/")
    if args.no_auto_install:
        CONFIG["auto_install"] = False

    if args.install_models:
        languages = [code.strip().lower() for code in args.languages.split(",") if code.strip()]
        unknown = [code for code in languages if code not in SOURCE_LANGS]
        if unknown:
            raise SystemExit(f"Unknown language code(s): {', '.join(unknown)}. Known: {', '.join(sorted(SOURCE_LANGS))}")
        if PIVOT not in languages:
            languages.append(PIVOT)
        install_models(languages)
        return 0

    if args.host not in {"127.0.0.1", "localhost", "::1"}:
        log(f"WARNING: binding to {args.host}; subtitle text will be reachable on your network.")

    warmup_provider()
    server = ThreadingHTTPServer((args.host, args.port), Handler)
    write_pid_file()
    log(f"Listening on http://{args.host}:{args.port}")
    log(f"Provider: {CONFIG['provider']}  ·  Ollama: {CONFIG['ollama_url']}")
    health = health_payload()
    if health["ok"]:
        log(f"Ready with {health['provider']} {health.get('model') or ''}".rstrip())
        if health.get("note"):
            log(health["note"])
    else:
        log(f"Not ready yet: {health.get('error')}")

    try:
        server.serve_forever()
    except KeyboardInterrupt:
        log("Stopping.")
    finally:
        server.server_close()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
