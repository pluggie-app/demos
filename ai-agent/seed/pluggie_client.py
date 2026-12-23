"""The only module that talks to Pluggie over HTTP.

There is no Python SDK yet (BACKLOG SDK-PY). When one exists, replace the body of
`PluggieClient` with it and keep the method names; `seed.py` does not change.
"""

from __future__ import annotations

import json
import urllib.error
import urllib.request
from typing import Any, Mapping


class PluggieError(Exception):
    def __init__(self, step: str, status: int, detail: str) -> None:
        super().__init__(f"{step} refused ({status}): {detail[:500]}")
        self.status = status


def _send(step: str, method: str, url: str, token: str, body: Any = None, accept: str = "application/json") -> Any:
    # The edge refuses urllib's default agent string (Cloudflare error 1010), so name the client.
    headers = {"authorization": f"Bearer {token}", "accept": accept, "user-agent": "beacon-support-seed/1.0"}
    data = None
    if body is not None:
        headers["content-type"] = "application/json"
        data = json.dumps(body).encode()
    request = urllib.request.Request(url, data=data, headers=headers, method=method)
    try:
        with urllib.request.urlopen(request, timeout=60) as res:
            text = res.read().decode()
    except urllib.error.HTTPError as err:
        raise PluggieError(step, err.code, err.read().decode()) from err
    return json.loads(text) if text else None


class PluggieClient:
    """Management calls with a personal token; content tools and services with an environment token."""

    def __init__(self, base_url: str, token: str, app_id: str, environment: str) -> None:
        self._base = base_url.rstrip("/")
        self._token = token
        self._env_path = f"{self._base}/api/manage/v1/apps/{app_id}/environments/{environment}"
        self._env_token: str | None = None

    def open_session(self, label: str) -> str:
        """Mints a short-lived environment token for the calls below; returns its id."""
        minted = _send("environmentTokens.create", "POST", f"{self._env_path}/tokens", self._token, {"label": label, "scope": "mcp"})
        self._env_token = minted["token"]
        return minted["info"]["id"]

    def close_session(self, token_id: str) -> None:
        _send("environmentTokens.revoke", "DELETE", f"{self._env_path}/tokens/{token_id}", self._token)
        self._env_token = None

    def tool(self, name: str, arguments: Mapping[str, Any]) -> Any:
        """One content MCP tool call (`tools/call` on /api/mcp)."""
        rpc = _send(
            name,
            "POST",
            f"{self._base}/api/mcp",
            self._need_env_token(),
            {"jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": {"name": name, "arguments": dict(arguments)}},
            accept="application/json, text/event-stream",
        )
        text = rpc["result"]["content"][0]["text"]
        if rpc["result"].get("isError"):
            raise PluggieError(name, 200, text)
        return json.loads(text)

    def service(self, step: str, method: str, path: str, body: Any = None) -> Any:
        return _send(step, method, f"{self._base}/api/v1/_svc{path}", self._need_env_token(), body)

    def _need_env_token(self) -> str:
        if self._env_token is None:
            raise RuntimeError("open_session() first")
        return self._env_token
