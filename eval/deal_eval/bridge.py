"""Starts the bridge and talks to it."""

import json
import os
import socket
import subprocess
import time
import urllib.error
import urllib.request
from collections.abc import Iterator
from contextlib import contextmanager
from pathlib import Path
from typing import Any

PORT = 3100
START_SECONDS = 60
# An agent reply may take 90 seconds, followed by two Salesforce calls.
TIMEOUT_SECONDS = 180


class BridgeError(Exception):
    pass


class Bridge:
    def __init__(self, url: str) -> None:
        self._url = url

    def available_messages(self) -> int:
        return self._call("GET", "/limit")["messages"]

    def start_session(self, body: dict[str, Any]) -> dict[str, Any]:
        return self._call("POST", "/sessions", body)

    def send(self, session_id: str, text: str) -> dict[str, Any]:
        return self._call("POST", f"/sessions/{session_id}/messages", {"text": text})

    def end_session(self, session_id: str) -> None:
        self._call("DELETE", f"/sessions/{session_id}")

    def _call(self, method: str, path: str, body: dict[str, Any] | None = None) -> Any:  # noqa: ANN401
        request = urllib.request.Request(
            self._url + path,
            method=method,
            headers={"Content-Type": "application/json"},
            data=None if body is None else json.dumps(body).encode(),
        )
        try:
            with urllib.request.urlopen(request, timeout=TIMEOUT_SECONDS) as response:
                text = response.read()
        except urllib.error.HTTPError as error:
            raise BridgeError(
                f"{method} {path}: HTTP {error.code} {error.read().decode()}"
            ) from error
        except OSError as error:
            raise BridgeError(f"{method} {path}: {error}") from error
        return json.loads(text) if text else None


@contextmanager
def running_bridge(directory: Path, log: Path) -> Iterator[Bridge]:
    # A bridge left over from a killed run would answer in place of the new one.
    with socket.socket() as probe:
        if probe.connect_ex(("127.0.0.1", PORT)) == 0:
            raise BridgeError(f"Port {PORT} is in use. Stop that program first.")
    with log.open("a", encoding="utf-8") as output:
        process = subprocess.Popen(
            ["node", "--env-file=../.env", "src/main.ts"],
            cwd=directory,
            env={**os.environ, "BRIDGE_PORT": str(PORT)},
            stdout=output,
            stderr=subprocess.STDOUT,
        )
        try:
            bridge = Bridge(f"http://127.0.0.1:{PORT}")
            _wait_until_ready(bridge, process, log)
            yield bridge
        finally:
            process.terminate()
            process.wait()


def _wait_until_ready(bridge: Bridge, process: subprocess.Popen, log: Path) -> None:
    deadline = time.monotonic() + START_SECONDS
    while True:
        if process.poll() is not None:
            raise BridgeError(f"The bridge stopped. See {log}")
        try:
            bridge.available_messages()
            return
        except BridgeError:
            if time.monotonic() > deadline:
                raise
            time.sleep(1)
