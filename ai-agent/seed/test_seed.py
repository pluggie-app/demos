import json
import unittest
from pathlib import Path

import seed

ROOT = Path(__file__).resolve().parent.parent


class FakeClient:
    def __init__(self) -> None:
        self.calls: list[tuple[str, dict]] = []
        self.existing: set[str] = set()

    def tool(self, name, arguments):
        self.calls.append((name, arguments))
        if name == "query_entries":
            slug = arguments["where"][0]["value"]
            return {"entries": [{"id": "e1"}] if slug in self.existing else []}
        return {"id": "new"}

    def service(self, step, method, path, body=None):
        self.calls.append((step, body))
        return {"written": len(body["documents"])}


class SeedTest(unittest.TestCase):
    def test_parse_article(self):
        a = seed.parse_article("x.md", "---\ncategory: returns\n---\n# Returns & Refunds\nbody text")
        self.assertEqual((a["slug"], a["title"], a["body"]), ("returns-refunds", "Returns & Refunds", "body text"))

    def test_rejects_bad_files(self):
        with self.assertRaisesRegex(ValueError, "category"):
            seed.parse_article("x.md", "# T\nbody")
        with self.assertRaisesRegex(ValueError, "unknown category"):
            seed.parse_article("x.md", "---\ncategory: nope\n---\n# T\nb")

    def test_loads_the_sample_kb(self):
        slugs = [a["slug"] for a in seed.load_kb(ROOT / "kb")]
        self.assertEqual(len(slugs), 8)
        self.assertIn("returns-and-refunds", slugs)

    def test_seed_creates_then_skips(self):
        client = FakeClient()
        lines: list[str] = []
        seed.seed(client, ROOT, out=lines.append)
        creates = [c for c in client.calls if c[0] == "create_entry"]
        self.assertEqual(len(creates), 8 + 4)
        self.assertTrue(any(c[0] == "search.documents.put" and len(c[1]["documents"]) == 8 for c in client.calls))
        self.assertIn("  8 articles indexed", lines)

    def test_seed_updates_existing_article_and_skips_existing_order(self):
        client = FakeClient()
        client.existing = {"returns-and-refunds", "BX-1042"}
        seed.seed(client, ROOT, out=lambda _l: None)
        self.assertIn("update_entry", [c[0] for c in client.calls])
        self.assertEqual(len([c for c in client.calls if c[0] == "create_entry"]), 7 + 3)

    def test_orders_file_matches_the_collection(self):
        orders = json.loads((ROOT / "seed" / "orders.json").read_text())
        self.assertEqual({o["status"] for o in orders} - {"processing", "shipped", "delivered", "cancelled"}, set())


if __name__ == "__main__":
    unittest.main()
