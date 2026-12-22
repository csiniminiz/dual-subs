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

VERSION = "0.9.2"  # keep in step with extension/manifest.json

# Windows consoles and log files may not handle every character; never crash on one.
for _stream in (sys.stdout, sys.stderr):
    try:
        _stream.reconfigure(errors="replace")  # type: ignore[union-attr]
    except Exception:
        pass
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
ARGOS_CODE_ALIASES = {"nb": ["nb", "no"], "zh": ["zh", "zh-Hans", "zh_Hans"]}

INSTALL_LOCK = threading.Lock()
_INSTALLING: Dict[str, str] = {}  # "de>fr" -> "downloading" | error text

TRANSLATE_LOCK = threading.RLock()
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
_ARGOS_INIT_LOCK = threading.RLock()
_ARGOS_PACKAGE: Any = None
_CTRANSLATE2: Any = None
_PACKS: Dict[Tuple[str, str], Any] = {}  # ("de", "en") -> _PackTranslation
_FAILED: Dict[str, Tuple[float, str]] = {}  # recent failed downloads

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


def _use_bundled_certificates() -> None:
    """Python from python.org on a Mac has no HTTPS certificates until the user
    runs an extra step, which breaks every download. Use certifi's instead."""
    if sys.platform == "win32" or os.environ.get("SSL_CERT_FILE"):
        return
    try:
        import ssl

        paths = ssl.get_default_verify_paths()
        if paths.cafile or (paths.capath and any(os.scandir(paths.capath))):
            return
        import certifi

        os.environ["SSL_CERT_FILE"] = certifi.where()
    except Exception:
        pass


def init_argos() -> bool:
    """Load the translation engine once (safe to call from several threads).

    Only Argos' language packs and tokenizers are used. The translating itself
    is done by CTranslate2 directly (see _PackTranslation), so PyTorch and
    Stanza, which made every line slow and the install huge, are not needed.
    """
    global _ARGOS_PACKAGE, _CTRANSLATE2
    with _ARGOS_INIT_LOCK:
        if _ARGOS_STATE["checked"]:
            return bool(_ARGOS_STATE["module"])
        try:
            import argostranslate.package as argos_package
            import ctranslate2

            _ARGOS_PACKAGE = argos_package
            _CTRANSLATE2 = ctranslate2
            _ARGOS_STATE["module"] = True
            _load_installed_packs()
        except Exception as exc:  # ImportError or a broken dependency
            _ARGOS_STATE["error"] = f"The translation engine could not be loaded ({exc})."
            if os.name == "nt" and "DLL" in str(exc):
                _ARGOS_STATE["error"] += (
                    " Windows is missing a Microsoft component: install it from "
                    "https://aka.ms/vs/17/release/vc_redist.x64.exe and run the installer again."
                )
            _ARGOS_STATE["module"] = False
        _ARGOS_STATE["checked"] = True
        return bool(_ARGOS_STATE["module"])


# Subtitle text -> units -------------------------------------------------------

_DASH = re.compile(r"^\s*[-–—‐]\s*(?=\S)")
_SENTENCE_END = re.compile(r"([.!?…]+[\"'”’»)\]]*)\s+(?=\S)")
_CJK_END = re.compile(r"(?<=[。！？])(?=[^」』”）\s])")
_ABBREVIATIONS = {
    "mr", "mrs", "ms", "dr", "st", "prof", "vs", "etc", "hr", "fr", "nr", "bzw", "ca",
    "sr", "sra", "m", "mme", "mlle", "jr", "no", "dott", "sig", "pl", "kb", "ul", "tj",
}


def split_sentences(text: str) -> List[str]:
    """Split a short line into sentences. The models are trained on single
    sentences and may drop the second one if they get two at once."""
    sentences: List[str] = []
    start = 0
    for match in _SENTENCE_END.finditer(text):
        following = text[match.end()]
        if following.islower():
            continue
        if match.group(1).startswith(".") and not match.group(1).startswith(".."):
            words = text[start:match.start()].split()
            last = words[-1].lower().lstrip("\"'(„“«") if words else ""
            if last in _ABBREVIATIONS or last.isdigit() or (len(last) == 1 and last.isalpha()):
                continue
        sentences.append(text[start:match.end()].strip())
        start = match.end()
    sentences.append(text[start:].strip())
    return [part for whole in sentences for part in _CJK_END.split(whole) if part.strip()]


def subtitle_units(text: str, source: str) -> List[Tuple[str, List[str]]]:
    """[(prefix, sentences)], one entry per speaker.

    Subtitles break lines to fit the screen, often in the middle of a sentence,
    so the lines are joined again before translating. Lines that start with a
    dash are different speakers and stay apart.
    """
    lines = [line.strip() for line in text.split("\n") if line.strip()]
    joiner = "" if source in {"zh", "ja"} else " "
    speakers: List[Tuple[str, str]] = []
    for line in lines:
        dash = _DASH.match(line)
        if dash:
            speakers.append(("- ", line[dash.end():]))
        elif speakers:
            prefix, so_far = speakers[-1]
            speakers[-1] = (prefix, so_far + joiner + line)
        else:
            speakers.append(("", line))
    return [(prefix, split_sentences(body)) for prefix, body in speakers]


class _PackTranslation:
    """One installed language pack (one direction)."""

    def __init__(self, pack: Any, source: str, target: str) -> None:
        self.pack = pack
        self.source = source
        self.target = target
        self.model: Any = None

    def sentences(self, items: List[str]) -> List[str]:
        if self.model is None:
            self.model = _CTRANSLATE2.Translator(str(self.pack.package_path / "model"), device="cpu")
        tokens = [self.pack.tokenizer.encode(item) for item in items]
        prefix = self.pack.target_prefix or ""
        results = self.model.translate_batch(
            tokens,
            target_prefix=[[prefix]] * len(tokens) if prefix else None,
            replace_unknowns=True,
            max_batch_size=32,
            beam_size=4,
            num_hypotheses=1,
            length_penalty=0.2,
        )
        output = []
        for result in results:
            value = self.pack.tokenizer.decode(result.hypotheses[0]).strip()
            if prefix and value.startswith(prefix):
                value = value[len(prefix):].strip()
            output.append(value)
        return output


class _PivotTranslation:
    """Two packs in a row, through English."""

    def __init__(self, first: _PackTranslation, second: _PackTranslation) -> None:
        self.first = first
        self.second = second
        self.source = first.source
        self.target = second.target

    def sentences(self, items: List[str]) -> List[str]:
        return self.second.sentences([item or "." for item in self.first.sentences(items)])


def run_translation(translation: Any, text: str) -> str:
    units = subtitle_units(text, translation.source)
    flat = [sentence for _prefix, sentences in units for sentence in sentences]
    if not flat:
        return ""
    done = iter(translation.sentences(flat))
    joiner = "" if translation.target in {"zh", "ja"} else " "
    lines = []
    for prefix, sentences in units:
        lines.append(prefix + joiner.join(part for part in (next(done) for _ in sentences) if part))
    return "\n".join(line for line in lines if line.strip(" -"))


# Installed packs --------------------------------------------------------------


def _load_installed_packs() -> None:
    """Read which packs are on disk. Keeps models that are already loaded."""
    ours = {alias: code for code, aliases in reversed(list(ARGOS_CODE_ALIASES.items())) for alias in reversed(aliases)}
    for directory in _ARGOS_PACKAGE.settings.package_dirs:
        for path in sorted(Path(directory).iterdir()):
            if not path.is_dir():
                continue
            try:
                pack = _ARGOS_PACKAGE.Package(path)
                if pack.type != "translate" or not (path / "model").is_dir() or not hasattr(pack, "tokenizer"):
                    continue
            except Exception as exc:  # half-finished or damaged pack
                log(f"Skipping the damaged language pack {path.name}: {exc}")
                continue
            source = ours.get(pack.from_code, pack.from_code)
            target = ours.get(pack.to_code, pack.to_code)
            known = _PACKS.get((source, target))
            if known is None or known.pack.package_path != path:
                _PACKS[(source, target)] = _PackTranslation(pack, source, target)
    _ARGOS_STATE["pairs"] = installed_argos_pairs()


def _argos_translation(source: str, target: str) -> Any:
    """A direct translation object, or a two-step one through English."""
    direct = _PACKS.get((source, target))
    if direct is not None:
        return direct
    if PIVOT in (source, target):
        return None
    first = _PACKS.get((source, PIVOT))
    second = _PACKS.get((PIVOT, target))
    return _PivotTranslation(first, second) if first and second else None


def installed_argos_pairs() -> List[str]:
    """Pairs among the offered languages that can be translated right now."""
    codes = {code for pair in list(_PACKS) for code in pair if code in LANG_NAMES}
    return sorted(f"{a}>{b}" for a in codes for b in codes if a != b and argos_pair_ready(a, b))


def argos_pair_ready(source: str, target: str) -> bool:
    return _argos_translation(source, target) is not None


def _packages_needed(source: str, target: str) -> List[Any]:
    """Packs to download for a pair (direct if offered, else via English)."""
    _ARGOS_PACKAGE.update_package_index()
    index = Path(_ARGOS_PACKAGE.settings.local_package_index)
    if not index.exists():
        raise RuntimeError("the list of language packs could not be downloaded")
    available = _ARGOS_PACKAGE.get_available_packages()

    def offered(a: str, b: str) -> Optional[Any]:
        for code_a in ARGOS_CODE_ALIASES.get(a, [a]):
            for code_b in ARGOS_CODE_ALIASES.get(b, [b]):
                for item in available:
                    if item.type == "translate" and item.from_code == code_a and item.to_code == code_b:
                        return item
        return None

    direct = offered(source, target)
    if direct is not None:
        return [direct]
    if PIVOT not in (source, target):
        legs = []
        for a, b in ((source, PIVOT), (PIVOT, target)):
            if (a, b) in _PACKS:
                continue
            legs.append(offered(a, b))
        if all(leg is not None for leg in legs):
            return legs
    raise RuntimeError(
        f"Argos does not offer language packs for {LANG_NAMES.get(source, source)} -> "
        f"{LANG_NAMES.get(target, target)}."
    )


def _install_pack(package: Any) -> None:
    import socket

    previous = socket.getdefaulttimeout()
    socket.setdefaulttimeout(60)  # never hang forever on a bad connection
    try:
        path = Path(package.download())
    finally:
        socket.setdefaulttimeout(previous)
    try:
        _ARGOS_PACKAGE.install_from_path(path)
    finally:
        try:
            path.unlink()  # a damaged download must not be reused; a good one is unpacked
        except OSError:
            pass


def ensure_argos_pair(source: str, target: str) -> None:
    if not init_argos():
        raise RuntimeError(_ARGOS_STATE["error"] or "The translation engine is not installed.")
    if argos_pair_ready(source, target):
        return
    names = f"{LANG_NAMES.get(source, source)} -> {LANG_NAMES.get(target, target)}"
    if not CONFIG["auto_install"]:
        raise RuntimeError(f"The {names} language pack is not installed.")

    key = f"{source}>{target}"
    failed_at, reason = _FAILED.get(key, (0.0, ""))
    if reason and time.monotonic() - failed_at < 60:
        raise RuntimeError(reason)  # do not retry a failed download for every line

    with INSTALL_LOCK:
        if argos_pair_ready(source, target):
            _INSTALLING.pop(key, None)
            return
        _INSTALLING[key] = "downloading"
        log(f"Language pack {key} is missing; downloading it once...")
        try:
            for package in _packages_needed(source, target):
                log(f"  downloading {package.from_code}->{package.to_code}...")
                _install_pack(package)
            _load_installed_packs()
            if not argos_pair_ready(source, target):
                raise RuntimeError("the pack could not be loaded")
        except Exception as exc:
            detail = str(exc).rstrip(".") or "download failed"
            if not detail.startswith("Argos does not offer"):
                detail = (
                    f"Could not download the {names} language pack ({detail}). "
                    "This one-time download needs an internet connection"
                )
            _INSTALLING[key] = detail + "."
            _FAILED[key] = (time.monotonic(), detail + ".")
            raise RuntimeError(detail + ".") from exc
        _INSTALLING.pop(key, None)
        _FAILED.pop(key, None)
        log(f"Language pack {key} installed.")


def translate_argos(text: str, source: str, target: str) -> str:
    ensure_argos_pair(source, target)
    return run_translation(_argos_translation(source, target), text)


def pack_status(source: str, target: str) -> Dict[str, Any]:
    """Whether both directions of a language pair are ready for Argos."""
    installed = init_argos()
    result: Dict[str, Any] = {"argos": installed, "directions": {}}
    for a, b in ((source, target), (target, source)):
        key = f"{a}>{b}"
        progress = _INSTALLING.get(key)
        if installed and argos_pair_ready(a, b):
            state = "ready"
        elif progress == "downloading":
            state = "downloading"
        elif progress:
            state = "error"
            result["error"] = progress
        else:
            state = "missing"
        result["directions"][key] = state
    states = list(result["directions"].values())
    result["ready"] = states == ["ready", "ready"]
    result["downloading"] = "downloading" in states
    return result


def prepare_pair_async(source: str, target: str) -> Dict[str, Any]:
    """Start downloading both directions of a pair in the background."""
    status = pack_status(source, target)
    if status["ready"] or status["downloading"] or not status["argos"]:
        return status

    pairs = [(a, b) for a, b in ((source, target), (target, source)) if not argos_pair_ready(a, b)]
    for a, b in pairs:
        _FAILED.pop(f"{a}>{b}", None)
        _INSTALLING[f"{a}>{b}"] = "downloading"

    def work() -> None:
        for a, b in pairs:
            try:
                ensure_argos_pair(a, b)
            except Exception as exc:
                log(f"Language pack download failed ({a}->{b}): {exc}")
        warmup_pair(source, target)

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
        if cached and now - float(_OLLAMA_CACHE.get("at", 0)) < (10.0 if cached["reachable"] else 5.0):
            return cached

    try:
        data = ollama_json("/api/tags", timeout=1.5)
        reachable = True
    except Exception:
        data = {}
        reachable = False
    models = [str(item.get("name", "")) for item in data.get("models") or [] if item.get("name")]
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
    provider = resolve_provider()
    # Looking for Ollama can take seconds on Windows, so skip it when not needed.
    ollama = {} if provider in {"argos", "mock"} else ollama_status()
    error = ""
    note = ""
    if provider is None:
        broken = _ARGOS_STATE.get("error") or ""
        error = broken if "No module named" not in broken and broken else (
            "No translation engine is installed yet. Run the installer "
            "(Install on Mac / Install on Windows), or install Ollama and pull a model."
        )
    elif provider == "argos":
        if argos_installed and not argos_pairs:
            note = "Language packs will download on first use."
        elif not argos_installed:
            error = _ARGOS_STATE.get("error") or "Argos Translate is not installed."
        elif _ARGOS_STATE.get("warmup_error"):
            error = _ARGOS_STATE["warmup_error"]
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
                "(Install on Mac / Install on Windows) or run Ollama with a model."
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
            ensure_argos_pair(source, target)
            with TRANSLATE_LOCK:
                cached = cache_get(key)  # may have been prepared while waiting
                if cached:
                    return {"ok": True, **cached, "cached": True}
                translation = translate_argos(text, source, target)
                model = f"argos-{source}-{target}"
                if translation:
                    cache_set(key, {"translation": translation, "provider": provider, "model": model})
        elif provider == "ollama":
            translation, model = ollama_translate(text, source, target, previous, next_text)
        else:  # mock
            translation = f"[mock {target}] {text}"
            model = "mock"
    except Exception as exc:
        return {"ok": False, "error": str(exc), "provider": provider, "model": model}

    if provider == "ollama":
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
OS_LANG_OUT = {"pt": "pt-br,pt-pt", "zh": "zh-cn,zh-tw", "nb": "no"}
OLD_ENCODINGS = {  # for subtitle files that are not UTF-8
    "hu": "cp1250", "pl": "cp1250", "cs": "cp1250", "sk": "cp1250", "ro": "cp1250",
    "ru": "cp1251", "uk": "cp1251", "el": "cp1253", "tr": "cp1254", "he": "cp1255", "ar": "cp1256",
    "zh": "gb18030", "ja": "cp932", "ko": "cp949",
}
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
        if exc.code == 406 or "quota" in detail.lower():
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

    params: Dict[str, str] = {"query": query, "order_by": "download_count", "order_direction": "desc"}
    if languages:
        params["languages"] = ",".join(sorted(",".join(OS_LANG_OUT.get(code, code) for code in languages).split(",")))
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
        text = raw.decode(OLD_ENCODINGS.get(str(payload.get("language") or ""), "cp1252"), errors="replace")
    return {
        "ok": True,
        "text": text,
        "fileName": info.get("file_name") or "",
        "remaining": info.get("remaining"),
        "resetTime": info.get("reset_time") or "",
    }


ALLOWED_ORIGIN_PREFIXES = ("moz-extension://", "chrome-extension://")
LOOPBACK_HOSTS = {"127.0.0.1", "localhost", "[::1]", "::1"}

# ---------------------------------------------------------------------------
# Phone access (optional): Dual Subs in Firefox for Android uses this
# computer's translator over the home network. Off unless the user turns it on
# in the panel. Only devices on a private network that send the pairing code
# are answered; too many wrong codes lock that device out for a while.
# ---------------------------------------------------------------------------

PHONE: Dict[str, Any] = {"enabled": False, "code": ""}
_BAD_CODES: Dict[str, Dict[str, float]] = {}
_BAD_LOCK = threading.Lock()


def _is_private_client(address: str) -> bool:
    import ipaddress

    try:
        ip = ipaddress.ip_address(address.split("%")[0])
    except ValueError:
        return False
    if ip.version == 6 and ip.ipv4_mapped:
        ip = ip.ipv4_mapped
    return (ip.is_private or ip.is_link_local) and not ip.is_loopback


def _is_loopback_client(address: str) -> bool:
    import ipaddress

    try:
        ip = ipaddress.ip_address(address.split("%")[0])
    except ValueError:
        return False
    if ip.version == 6 and ip.ipv4_mapped:
        ip = ip.ipv4_mapped
    return ip.is_loopback


def _locked_out(address: str) -> bool:
    now = time.monotonic()
    with _BAD_LOCK:
        recent = {code: at for code, at in _BAD_CODES.get(address, {}).items() if now - at < 300}
        _BAD_CODES[address] = recent
        return len(recent) >= 10


def _note_bad_code(address: str, code: str) -> None:
    # Count different codes, not requests: a phone that still has an old code
    # sends it for every subtitle and must not lock itself out.
    with _BAD_LOCK:
        _BAD_CODES.setdefault(address, {})[code[:40]] = time.monotonic()


def local_addresses() -> List[str]:
    """This computer's addresses on the home network (for the pairing screen)."""
    import socket

    found: List[str] = []
    try:
        probe = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        probe.connect(("10.255.255.255", 1))  # no packet is sent
        found.append(probe.getsockname()[0])
        probe.close()
    except Exception:
        pass
    try:
        for info in socket.getaddrinfo(socket.gethostname(), None, socket.AF_INET):
            address = info[4][0]
            if address not in found:
                found.append(address)
    except Exception:
        pass
    return [a for a in found if _is_private_client(a)]


class Handler(BaseHTTPRequestHandler):
    server_version = f"DualSubtitles/{VERSION}"
    disable_nagle_algorithm = True  # answer at once instead of waiting to fill a packet
    timeout = 60

    def log_message(self, fmt: str, *args: Any) -> None:
        log(f"{self.client_address[0]} {fmt % args}")

    def log_request(self, code: Any = "-", size: Any = "-") -> None:
        # One log line per subtitle would grow forever; keep only problems.
        if str(getattr(code, "value", code)) >= "400":
            super().log_request(code, size)

    def _send(self, status: int, payload: Dict[str, Any]) -> None:
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self._cors()
        try:
            self.end_headers()
            self.wfile.write(body)
        except ConnectionError:
            self.close_connection = True  # Firefox stopped waiting; nothing to report

    def _cors(self) -> None:
        """Firefox for Android calls this computer from a moz-extension:// page."""
        origin = (self.headers.get("Origin") or "").strip()
        if origin.lower().startswith(ALLOWED_ORIGIN_PREFIXES):
            self.send_header("Access-Control-Allow-Origin", origin)
            self.send_header("Vary", "Origin")

    def _from_phone(self) -> bool:
        return not _is_loopback_client(self.client_address[0])

    def _allowed(self) -> bool:
        """Only the extension (or a local tool such as curl) may use the service.

        Web pages you visit could otherwise send requests to 127.0.0.1 and use
        your translator or see which models you have. Browsers attach an Origin
        header to such requests; the extension's own requests use a
        moz-extension:// origin. The Host check blocks DNS-rebinding tricks.

        With phone access on, other devices on the home network are answered
        only if they send the pairing code.
        """
        origin = (self.headers.get("Origin") or "").strip().lower()
        if origin and not origin.startswith(ALLOWED_ORIGIN_PREFIXES):
            return False
        client = self.client_address[0]
        if self._from_phone():
            if not PHONE["enabled"] or not PHONE["code"] or not _is_private_client(client):
                return False
            if _locked_out(client):
                return False
            import hmac

            given = (self.headers.get("X-DualSubs-Key") or "").strip().upper().replace("-", "")
            right = PHONE["code"].upper().replace("-", "")
            if not hmac.compare_digest(given.encode("utf-8", "replace"), right.encode("utf-8")):
                _note_bad_code(client, given)
                return False
            return True
        host = (self.headers.get("Host") or "").strip().lower()
        hostname = host.rsplit(":", 1)[0] if not host.startswith("[") else host.split("]")[0] + "]"
        if hostname and hostname not in LOOPBACK_HOSTS:
            return False
        return True

    def _reject(self) -> None:
        self._send(HTTPStatus.FORBIDDEN, {"ok": False, "error": "Only the Dual Subtitles extension may use this service."})

    def do_OPTIONS(self) -> None:  # noqa: N802
        # Only the extension gets a CORS answer (needed by Firefox for Android).
        # Web pages are not allowed to call the translator.
        origin = (self.headers.get("Origin") or "").strip()
        if not origin.lower().startswith(ALLOWED_ORIGIN_PREFIXES):
            self.send_response(HTTPStatus.FORBIDDEN)
            self.send_header("Content-Length", "0")
            self.end_headers()
            return
        self.send_response(HTTPStatus.NO_CONTENT)
        self._cors()
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type, X-DualSubs-Key")
        self.send_header("Access-Control-Max-Age", "600")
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
            payload = health_payload()
            payload["phone"] = {"enabled": PHONE["enabled"]}
            if not self._from_phone():
                payload["phone"]["addresses"] = local_addresses() if PHONE["enabled"] else []
            self._send(HTTPStatus.OK, payload)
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
        if status["ready"]:
            threading.Thread(target=warmup_pair, args=(source, target), daemon=True).start()
        self._send(HTTPStatus.OK, {"ok": True, "provider": provider, "needsPacks": True, **status})


def install_models(languages: List[str]) -> None:
    if not init_argos():
        raise SystemExit(
            _ARGOS_STATE["error"] or "The translation engine is not installed. Run the installer first."
        )
    CONFIG["auto_install"] = True
    others = [code for code in languages if code != PIVOT]
    for code in others:
        # Every language is installed paired with English, in both directions.
        ensure_argos_pair(code, PIVOT)
        ensure_argos_pair(PIVOT, code)
    log("Language packs are installed: " + ", ".join(languages))


def warmup_provider() -> None:
    """Load the engine and models before the first subtitle arrives.

    With many packs installed, only the pair chosen in the panel is loaded
    (the panel asks for it through /packs), to save memory.
    """
    if resolve_provider() != "argos":
        return
    packs = list(_PACKS)
    if len(packs) == 2:
        warmup_pair(*packs[0])


_WARM: set = set()


def warmup_pair(source: str, target: str) -> None:
    for a, b in ((source, target), (target, source)):
        if (a, b) in _WARM or not argos_pair_ready(a, b):
            continue
        started = time.perf_counter()
        try:
            with TRANSLATE_LOCK:
                if (a, b) in _WARM:
                    continue
                if not translate_argos("Hello.", a, b):
                    raise RuntimeError("empty result")
                _WARM.add((a, b))
            _ARGOS_STATE.pop("warmup_error", None)
            log(f"Loaded {a}->{b} in {time.perf_counter() - started:.1f}s.")
        except Exception as exc:
            log(f"Loading {a}->{b} failed: {exc}")
            _ARGOS_STATE["warmup_error"] = (
                f"The {LANG_NAMES.get(a, a)} to {LANG_NAMES.get(b, b)} language pack could not be loaded. "
                f"Run the installer again. ({str(exc)[:160]})"
            )


class TranslatorServer(ThreadingHTTPServer):
    # On Windows "reuse address" would let two translators share one port.
    allow_reuse_address = os.name != "nt"
    daemon_threads = True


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
    parser.add_argument(
        "--phone",
        action="store_true",
        help="let Dual Subs on a phone in the same home network use this translator "
        "(pairing code in the DUALSUBS_PHONE_CODE environment variable)",
    )
    args = parser.parse_args(argv)
    if args.phone:
        code = os.environ.get("DUALSUBS_PHONE_CODE", "").strip()
        if len(code.replace("-", "")) < 8:
            raise SystemExit("--phone needs a pairing code of at least 8 characters in DUALSUBS_PHONE_CODE.")
        PHONE["enabled"] = True
        PHONE["code"] = code
        if args.host in {"127.0.0.1", "localhost"}:
            args.host = "0.0.0.0"

    _use_bundled_certificates()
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

    if PHONE["enabled"]:
        log("Phone access is ON: devices on your home network with the pairing code can use this translator.")
    elif args.host not in {"127.0.0.1", "localhost", "::1"}:
        log(f"WARNING: binding to {args.host}; subtitle text will be reachable on your network.")

    try:
        server = TranslatorServer((args.host, args.port), Handler)
    except OSError as exc:
        log(f"Could not use port {args.port}: {exc}. Is Dual Subs already running?")
        return 1
    write_pid_file()
    log(f"Dual Subs {VERSION} listening on http://{args.host}:{args.port}")
    # Answer right away and load the models meanwhile.
    threading.Thread(target=warmup_provider, name="warmup", daemon=True).start()

    try:
        server.serve_forever()
    except KeyboardInterrupt:
        log("Stopping.")
    finally:
        server.server_close()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
