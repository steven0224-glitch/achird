"""End-to-end domain checks use temporary libraries; AI never contacts a provider."""
import asyncio
import io
import tempfile
import unittest
from pathlib import Path
from unittest.mock import AsyncMock, patch
from fastapi import UploadFile, HTTPException
import app
import storage


class Request:
    def __init__(self, data):
        self.data = data

    async def json(self):
        return self.data


class TestResearchTools(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        root = Path(self.tmp.name)
        self.patches = [patch.object(app, "LIB", root), patch.object(app, "DRAFT", root / "_draft.json")]
        for p in self.patches:
            p.start()
        self.paper = root / "aaaaaaaa"
        self.paper.mkdir()
        storage.write(self.paper / "meta.json", {"title": "A study", "authors": ["Kim"], "year": 2025})
        storage.write(self.paper / "text.json", {"pages": [{"text": "Main text has no SI measurement."}]})

    def tearDown(self):
        for p in reversed(self.patches):
            p.stop()
        self.tmp.cleanup()

    def si(self):
        item = app.upload_supplement("aaaaaaaa", UploadFile(filename="SI.txt", file=io.BytesIO(b"At pH 7, yield was 42 percent. n=3.")))
        q = asyncio.run(app.add_supplement_quote("aaaaaaaa", item["id"], Request({"quote": "yield was 42 percent", "page": 1, "locator": "Table S2"})))
        return item, q, app.library_evidence()["items"][0]

    def test_supplement_provenance_matching_and_retry(self):
        item, q, e = self.si()
        self.assertEqual(e["source_id"], item["id"])
        self.assertTrue(e["anchor"]["matched"])
        self.assertEqual(e["locator"], "Table S2")
        self.assertFalse(app._locate_evidence("aaaaaaaa", "yield was 42 percent", 1)["matched"])
        retry = asyncio.run(app.add_supplement_quote("aaaaaaaa", item["id"], Request({"quote": q["quote"], "page": 1, "locator": q["locator"]})))
        self.assertEqual(retry, q)
        asyncio.run(app.annotate_evidence("aaaaaaaa", e["key"], Request({"fingerprint": e["fingerprint"], "confirmed": True, "quote": e["text"], "page": 1})))
        self.assertTrue(app.library_evidence()["items"][0]["confirmed"])
        with self.assertRaises(HTTPException):
            app.supplement_file("aaaaaaaa", "../escape")
        with self.assertRaises(HTTPException):
            app.upload_supplement("aaaaaaaa", UploadFile(filename="bad.html", file=io.BytesIO(b"<script>")))

    def test_research_records_isolation_conflicts_and_exclusion_reason(self):
        initial = app.get_research("default")
        data = {**initial, "questions": [{"id": "q1", "text": "Which conditions?", "links": [], "note": "Controls unknown"}],
                "screening": [{"pid": "aaaaaaaa", "status": "exclude", "reason": ""}]}
        with self.assertRaises(HTTPException):
            asyncio.run(app.put_research("default", Request(data)))
        data["screening"][0]["reason"] = "Different population"
        saved = asyncio.run(app.put_research("default", Request(data)))
        with self.assertRaises(HTTPException) as err:
            asyncio.run(app.put_research("default", Request(data)))
        self.assertEqual(err.exception.status_code, 409)
        other = asyncio.run(app.create_workspace(Request({"title": "other"})))["id"]
        self.assertEqual(app.get_research(other)["screening"], [])
        asyncio.run(app.put_research("default", Request({**saved, "questions": []})))
        self.assertTrue(storage.versions(app._research_path("default")))

    def test_ai_uses_si_sources_and_never_confirms(self):
        _, _, e = self.si()
        with patch.object(app, "ask_claude_async", new_callable=AsyncMock, return_value="条件: n=3 only") as ai:
            r = asyncio.run(app.check_claim("default", Request({"text": "Yield is always 42%", "keys": [e["key"]]})))
            prompt = ai.call_args.args[0]
            self.assertIn("SI.txt", prompt)
            self.assertIn("Table S2", prompt)
            self.assertEqual(r["decision"], "pending")
            self.assertEqual(r["fingerprints"][e["key"]], e["fingerprint"])
        claim = {"id": "c1", "text": "Yield was 42%", "links": [{"key": e["key"], "stance": "support"}],
                 "assessment": r["assessment"], "fingerprints": r["fingerprints"], "decision": "accepted"}
        saved = asyncio.run(app.put_research("default", Request({**app.get_research("default"), "claims": [claim]})))
        path = self.paper / "supplements" / f"{e['source_id']}.text.json"
        storage.write(path, {"pages": [{"text": "Changed source"}]})
        with self.assertRaises(HTTPException):
            asyncio.run(app.put_research("default", Request(saved)))
        with patch.object(app, "ask_claude_async", new_callable=AsyncMock) as ai:
            with self.assertRaises(HTTPException):
                asyncio.run(app.check_claim("default", Request({"text": "Claim", "keys": [e["key"]]})))
            ai.assert_not_called()


if __name__ == "__main__":
    unittest.main()
