"""Loads the sample knowledge base and demo orders. Run: python seed/seed.py"""

from __future__ import annotations

import json
import os
import re
import sys
from pathlib import Path
from typing import Any, Protocol

CATEGORIES = {"orders", "shipping", "returns", "account", "billing"}
ARTICLE = re.compile(r"^---\s*\ncategory:\s*(\w+)\s*\n---\s*\n#\s+(.+)\n([\s\S]+)$")


class Client(Protocol):
    def tool(self, name: str, arguments: dict[str, Any]) -> Any: ...
    def service(self, step: str, method: str, path: str, body: Any = None) -> Any: ...


def slugify(title: str) -> str:
    return re.sub(r"^-+|-+$", "", re.sub(r"[^a-z0-9]+", "-", title.lower()))[:80]


def parse_article(filename: str, text: str) -> dict[str, str]:
    match = ARTICLE.match(text.strip() + "\n")
    if match is None:
        raise ValueError(f'{filename}: expected a "category:" header and a "# Title" line')
    category, title, body = match.group(1), match.group(2).strip(), match.group(3).strip()
    if category not in CATEGORIES:
        raise ValueError(f'{filename}: unknown category "{category}"')
    return {"slug": slugify(title), "title": title, "body": body, "category": category, "source_file": filename}


def load_kb(directory: Path) -> list[dict[str, str]]:
    files = sorted(directory.glob("*.md"))
    if not files:
        raise ValueError(f"no .md files in {directory}")
    return [parse_article(f.name, f.read_text(encoding="utf-8")) for f in files]


def put_article(client: Client, article: dict[str, str]) -> None:
    found = client.tool("query_entries", {"collection": "articles", "limit": 1, "where": [{"field": "slug", "op": "eq", "value": article["slug"]}]})
    entries = found["entries"]
    if entries:
        client.tool("update_entry", {"collection": "articles", "id": entries[0]["id"], "data": article})
    else:
        client.tool("create_entry", {"collection": "articles", "data": article})


def index_articles(client: Client, articles: list[dict[str, str]]) -> None:
    for start in range(0, len(articles), 100):
        documents = [
            {"id": a["slug"], "data": {k: a[k] for k in ("slug", "title", "body", "category")}}
            for a in articles[start : start + 100]
        ]
        client.service("search.documents.put", "POST", "/search/indexes/kb/documents", {"documents": documents})


def put_order(client: Client, order: dict[str, Any]) -> bool:
    found = client.tool("query_entries", {"collection": "orders", "limit": 1, "where": [{"field": "order_no", "op": "eq", "value": order["order_no"]}]})
    if found["entries"]:
        return False
    client.tool("create_entry", {"collection": "orders", "data": order})
    return True


def seed(client: Client, root: Path, out=print) -> None:
    out("1. knowledge base")
    articles = load_kb(root / "kb")
    for article in articles:
        put_article(client, article)
        out(f"  {article['slug']} ({article['category']})")
    index_articles(client, articles)
    out(f"  {len(articles)} articles indexed")
    out("2. demo orders")
    for order in json.loads((root / "seed" / "orders.json").read_text(encoding="utf-8")):
        out(f"  {order['order_no']}" + ("" if put_order(client, order) else ": exists, skipped"))
    out("done")


def load_dotenv(path: Path) -> None:
    if not path.exists():
        return
    for line in path.read_text(encoding="utf-8").splitlines():
        key, sep, value = line.partition("=")
        if sep and not key.startswith("#") and key.strip():
            os.environ.setdefault(key.strip(), value.strip())


def main() -> int:
    load_dotenv(Path(__file__).resolve().parent.parent / ".env")
    from pluggie_client import PluggieClient

    try:
        client = PluggieClient(
            os.environ["PLUGGIE_URL"],
            os.environ["PLUGGIE_TOKEN"],
            os.environ["PLUGGIE_APP_ID"],
            os.environ.get("PLUGGIE_ENVIRONMENT", "dev"),
        )
    except KeyError as missing:
        print(f"{missing.args[0]} is not set (see .env.example)", file=sys.stderr)
        return 1
    token_id = client.open_session("ai-agent-seed")
    try:
        seed(client, Path(__file__).resolve().parent.parent)
    finally:
        client.close_session(token_id)
        print("seed token revoked")
    return 0


if __name__ == "__main__":
    sys.exit(main())
