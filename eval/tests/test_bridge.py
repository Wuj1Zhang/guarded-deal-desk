import socket
from pathlib import Path

import pytest

from deal_eval import bridge


def test_does_not_use_a_bridge_that_is_already_running(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    with socket.create_server(("127.0.0.1", 0)) as other:
        monkeypatch.setattr(bridge, "PORT", other.getsockname()[1])
        with (
            pytest.raises(bridge.BridgeError, match="in use"),
            bridge.running_bridge(tmp_path, tmp_path / "bridge.log"),
        ):
            pass
