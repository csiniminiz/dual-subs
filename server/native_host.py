#!/usr/bin/env python3
"""
Firefox native-messaging helper for Dual Subtitles.

Firefox extensions cannot spawn processes, so this tiny stdlib-only host receives
start/stop/status requests from the extension, launches server/server.py
detached, and stops it again when the toolbar button is switched off.

Protocol: 4-byte little-endian length + UTF-8 JSON, one request and one response.
"""

from __future__ import annotations

import json
import os
import re
import signal
import socket
import struct
import subprocess
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any, Dict, Optional

HOST_NAME = "dual_subs_translator"
BASE = Path(__file__).resolve().parent
SERVER = BASE / "server.py"
PID_FILE = BASE / "server.pid"
LOG_FILE = BASE / "server.log"
UPDATE_FILE = BASE / "update.json"
VERSION_PATTERN = r"\d{1,4}(\.\d{1,4}){1,3}"


def read_message() -> Optional[Dict[str, Any]]:
    header = sys.stdin.buffer.read(4)
    if len(header) < 4:
        return None
    length = struct.unpack("<I", header)[0]
    if length <= 0 or length > 1_000_000:
        return None
    payload = sys.stdin.buffer.read(length)
    if len(payload) < length:
        return None
    return json.loads(payload.decode("utf-8"))


def send_message(payload: Dict[str, Any]) -> None:
    data = json.dumps(payload, ensure_ascii=False).encode("utf-8")
    sys.stdout.buffer.write(struct.pack("<I", len(data)))
    sys.stdout.buffer.write(data)
    sys.stdout.buffer.flush()


def server_python() -> str:
    candidates = [
        BASE / ".venv" / "bin" / "python",
        BASE / ".venv" / "Scripts" / "python.exe",
    ]
    for candidate in candidates:
        if candidate.exists():
            return str(candidate)
    return sys.executable or "python3"


def read_pid() -> Optional[int]:
    try:
        return int(PID_FILE.read_text(encoding="utf-8").strip())
    except Exception:
        return None


def helper_version(path: Optional[Path] = None) -> str:
    try:
        text = (path or SERVER).read_text(encoding="utf-8")
    except OSError:
        return ""
    match = re.search(r'^VERSION = "([^"]+)"', text, re.M)
    return match.group(1) if match else ""


def version_key(version: str) -> tuple:
    numbers = [int(part) for part in version.split(".")]
    return tuple(numbers + [0] * (4 - len(numbers)))


def update_state() -> Dict[str, Any]:
    """The last helper update: {} or {state: running/done/failed, version, error}."""
    try:
        data = json.loads(UPDATE_FILE.read_text(encoding="utf-8"))
        if data["state"] == "running" and (
            time.time() - data["at"] > (1800 if data["pid"] else 20) or (data["pid"] and not pid_alive(int(data["pid"])))
        ):
            data = {**data, "state": "failed", "error": "The update was interrupted. Try again."}
        return {key: data.get(key, "") for key in ("state", "version", "error")}
    except Exception:
        return {}


def start_update(version: str, port: int, phone_code: str) -> Dict[str, Any]:
    if not re.fullmatch(VERSION_PATTERN, version):
        return {"ok": False, "error": "That is not a version number."}
    if update_state().get("state") == "running":
        return {"ok": True, "update": update_state()}
    current = helper_version()
    retry = version == current and update_state().get("state") == "failed"
    if current and version_key(version) <= version_key(current) and not retry:
        return {"ok": False, "error": f"The helper program is already version {current}."}
    env = {**os.environ, "DUALSUBS_PHONE_CODE": phone_code, "PYTHONIOENCODING": "utf-8"}

    def save(state: str, error: str = "") -> None:
        UPDATE_FILE.write_text(
            json.dumps({"state": state, "version": version, "error": error, "pid": 0, "at": time.time()}), encoding="utf-8"
        )

    try:
        save("running")  # updater.py takes over this file as soon as it runs
        with open(BASE / "update.log", "wb", buffering=0) as log:
            spawn_detached([sys.executable, str(BASE / "updater.py"), version, str(port)], env, log)
    except Exception as exc:
        save("failed", f"Could not start the update: {exc}")
    return {"ok": True, "update": update_state()}


def remove_pid() -> None:
    try:
        PID_FILE.unlink()
    except Exception:
        pass


def pid_alive(pid: int) -> bool:
    if pid <= 0:
        return False
    if os.name == "nt":
        # On Windows os.kill(pid, 0) would terminate the process instead of
        # checking it, so ask tasklist.
        try:
            output = subprocess.check_output(
                ["tasklist", "/FI", f"PID eq {pid}", "/NH"], errors="replace", timeout=5, stderr=subprocess.DEVNULL
            )
        except Exception:
            return False
        return str(pid) in output
    try:
        os.kill(pid, 0)
    except OSError:
        return False
    return True


def looks_like_our_server(pid: int) -> bool:
    """Avoid killing an unrelated process if the PID file is stale."""
    if os.name == "nt":
        try:
            output = subprocess.check_output(
                ["tasklist", "/FI", f"PID eq {pid}", "/FO", "CSV", "/NH"],
                errors="replace",
                timeout=5,
                stderr=subprocess.DEVNULL,
            )
        except Exception:
            return True
        return "python" in output.lower()
    try:
        output = subprocess.check_output(
            ["ps", "-p", str(pid), "-o", "command="],
            text=True,
            timeout=3,
            stderr=subprocess.DEVNULL,
        )
    except Exception:
        return True
    command = output.strip()
    return str(SERVER) in command or ("server.py" in command and "DualSubtitles" in command)


def port_open(port: int) -> bool:
    try:
        with socket.create_connection(("127.0.0.1", port), timeout=0.35):
            return True
    except OSError:
        return False


def health(port: int) -> Optional[Dict[str, Any]]:
    if not port_open(port):  # much faster than a failed request on Windows
        return None
    try:
        with urllib.request.urlopen(f"http://127.0.0.1:{port}/health", timeout=4) as response:
            return json.loads(response.read().decode("utf-8"))
    except Exception:
        return None


def log_tail(lines: int = 8) -> str:
    try:
        content = LOG_FILE.read_text(encoding="utf-8", errors="replace").splitlines()
        return "\n".join(content[-lines:])
    except Exception:
        return ""


def spawn_detached(command: list, env: Dict[str, str], log: Any) -> "subprocess.Popen[bytes]":
    """Start a program that keeps running after this helper has exited."""
    kwargs: Dict[str, Any] = {
        "cwd": str(BASE),
        "env": env,
        "stdin": subprocess.DEVNULL,
        "stdout": log,
        "stderr": subprocess.STDOUT,
        "close_fds": True,
    }
    if os.name != "nt":
        return subprocess.Popen(command, start_new_session=True, **kwargs)
    # Firefox runs this helper inside a Windows "job" that is closed when the
    # helper exits. CREATE_BREAKAWAY_FROM_JOB keeps the program running after
    # that; CREATE_NO_WINDOW avoids a console window.
    flags = subprocess.CREATE_NEW_PROCESS_GROUP | getattr(subprocess, "CREATE_NO_WINDOW", 0x08000000)
    try:
        return subprocess.Popen(
            command, creationflags=flags | getattr(subprocess, "CREATE_BREAKAWAY_FROM_JOB", 0x01000000), **kwargs
        )
    except PermissionError:
        # Breaking away from the job is not allowed here; start normally.
        return subprocess.Popen(command, creationflags=flags, **kwargs)


def start_server(port: int, phone_code: str = "") -> Dict[str, Any]:
    existing = health(port)
    wants_phone = bool(phone_code)
    if existing is not None and bool((existing.get("phone") or {}).get("enabled")) != wants_phone:
        # Phone access was switched on or off: restart with the new setting.
        stop_server()
        time.sleep(0.4)
        existing = health(port)
    if existing is not None:
        return {
            "ok": True,
            "state": "running",
            "already": True,
            "port": port,
            "pid": read_pid(),
            "version": existing.get("version", ""),
            "provider": existing.get("provider", ""),
            "model": existing.get("model", ""),
            "providerError": existing.get("error", ""),
        }

    if port_open(port):
        return {
            "ok": False,
            "state": "error",
            "error": f"Port {port} is already in use by another program.",
        }

    LOG_FILE.parent.mkdir(parents=True, exist_ok=True)
    # Start a fresh log each time so it cannot grow forever.
    log = open(LOG_FILE, "wb", buffering=0)
    command = [server_python(), str(SERVER), "--port", str(port)]
    env = dict(os.environ)
    env.pop("DUALSUBS_PHONE_CODE", None)
    if wants_phone:
        command.append("--phone")
        env["DUALSUBS_PHONE_CODE"] = phone_code  # not on the command line, so other users can't see it
    try:
        process = spawn_detached(command, env, log)
    except Exception as exc:
        log.close()
        return {"ok": False, "state": "error", "error": f"Could not start translator: {exc}"}
    finally:
        try:
            log.close()
        except Exception:
            pass

    deadline = time.monotonic() + 18.0
    while time.monotonic() < deadline:
        if process.poll() is not None:
            return {
                "ok": False,
                "state": "error",
                "error": "Translator exited during startup.",
                "log": log_tail(),
            }
        if port_open(port):
            break
        time.sleep(0.2)
    else:
        return {
            "ok": True,
            "state": "starting",
            "port": port,
            "pid": process.pid,
        }

    data = health(port)
    pid = read_pid() or process.pid
    if data is None:
        return {
            "ok": True,
            "state": "starting",
            "port": port,
            "pid": pid,
            "log": log_tail(),
        }

    return {
        "ok": True,
        "state": "running",
        "port": port,
        "pid": pid,
        "version": data.get("version", ""),
        "provider": data.get("provider", ""),
        "model": data.get("model", ""),
        "providerError": data.get("error", ""),
        "note": data.get("note", ""),
    }


def stop_server() -> Dict[str, Any]:
    pid = read_pid()
    if pid is None:
        return {"ok": True, "state": "dormant", "already": True}

    if not pid_alive(pid):
        remove_pid()
        return {"ok": True, "state": "dormant", "already": True}

    if not looks_like_our_server(pid):
        remove_pid()
        return {
            "ok": False,
            "state": "error",
            "error": "The saved PID does not belong to the Dual Subtitles server; not stopping it.",
        }

    try:
        if os.name == "nt":
            subprocess.run(["taskkill", "/PID", str(pid), "/T", "/F"], capture_output=True, timeout=10)
        else:
            os.kill(pid, signal.SIGTERM)
    except Exception as exc:
        return {"ok": False, "state": "error", "error": f"Could not stop translator: {exc}"}

    deadline = time.monotonic() + 5.0
    while time.monotonic() < deadline:
        if not pid_alive(pid):
            remove_pid()
            return {"ok": True, "state": "dormant"}
        time.sleep(0.1)

    try:
        os.kill(pid, getattr(signal, "SIGKILL", signal.SIGTERM))
    except Exception:
        pass
    time.sleep(0.2)
    remove_pid()
    return {"ok": True, "state": "dormant", "forced": True}


def status(port: int) -> Dict[str, Any]:
    data = health(port)
    pid = read_pid()
    if data is not None:
        return {
            "ok": True,
            "state": "running",
            "port": port,
            "pid": pid,
            "version": data.get("version", ""),
            "provider": data.get("provider", ""),
            "model": data.get("model", ""),
            "providerError": data.get("error", ""),
            "note": data.get("note", ""),
        }
    if pid is not None and pid_alive(pid):
        return {"ok": True, "state": "starting", "port": port, "pid": pid}
    if pid is not None:
        remove_pid()
    return {"ok": True, "state": "dormant", "port": port}


def dispatch(message: Dict[str, Any]) -> Dict[str, Any]:
    command = str(message.get("command") or "status").lower()
    try:
        port = int(message.get("port") or 8766)
    except (TypeError, ValueError):
        port = 8766
    if port < 1 or port > 65535:
        port = 8766

    phone_code = str(message.get("phoneCode") or "").strip()[:32]
    if not all(ch.isalnum() or ch == "-" for ch in phone_code):
        phone_code = ""

    if command == "start":
        if update_state().get("state") == "running":
            return {"ok": False, "state": "error", "error": "The helper program is being updated. Try again in a minute."}
        return start_server(port, phone_code)
    if command == "update":
        return start_update(str(message.get("version") or ""), port, phone_code)
    if command == "stop":
        return stop_server()
    if command == "status":
        return {**status(port), "helperVersion": helper_version(), "update": update_state()}
    return {"ok": False, "state": "error", "error": f"Unknown command: {command}"}


def main() -> int:
    try:
        message = read_message()
        if message is None:
            return 0
        send_message(dispatch(message))
    except Exception as exc:
        try:
            send_message({"ok": False, "state": "error", "error": str(exc)})
        except Exception:
            pass
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
