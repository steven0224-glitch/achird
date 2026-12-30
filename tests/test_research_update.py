"""Research integrity and user-data regression checks. All writes use temporary libraries."""
import asyncio
import json
import tempfile
import unittest
import urllib.error
from pathlib import Path
from unittest.mock import AsyncMock, patch

import app
import storage


class Request:
    def __init__(self, body):
        self.body = body

    async def json(self):
        return self.body


class TestResearchUpdate(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        root = Path(self.tmp.name)
        self.patches = [patch.object(app, "LIB", root), patch.object(app, "DRAFT", root / "_draft.json"),
                        patch.object(app, "LIB_GLOSS", root / "_glossary.json"),
                        patch.object(app, "load_config", return_value={})]
        for p in self.patches:
            p.start()
        self.paper("aaaaaaaa", "Alpha", "Kim", "alpha2024", ["Unrelated first page.", "Actual result ends here."])
        self.paper("bbbbbbbb", "Beta", "Lee", "beta2024", ["Control group: ten observations."])

    def tearDown(self):
        for p in reversed(self.patches):
            p.stop()
        self.tmp.cleanup()

    def paper(self, pid, title, author, key, pages):
        d = app.LIB / pid
        d.mkdir(exist_ok=True)
        app.write_json(d / "meta.json", {"id":pid, "title":title, "authors":[author], "year":2024,
                                        "pages":len(pages), "citekey":key, "doi":"10.9999/example"})
        app.write_json(d / "text.json", {"pages":[{"n":i+1, "text":t} for i,t in enumerate(pages)]})
        return d

    def test_stale_draft_is_rejected_and_history_restores(self):
        first = app.get_draft()
        saved = asyncio.run(app.put_draft(Request({**first, "sections":[{"id":"s1", "text":"first"}]})))
        latest = asyncio.run(app.put_draft(Request({**saved, "sections":[{"id":"s1", "text":"second"}]})))
        with self.assertRaises(app.HTTPException) as err:
            asyncio.run(app.put_draft(Request(saved)))
        self.assertEqual(err.exception.status_code, 409)
        version = app.history_list("draft", "default")["items"][0]["id"]
        asyncio.run(app.history_restore("draft", "default", version, Request({"revision":latest["revision"]})))
        self.assertEqual(app.get_draft()["sections"][0]["text"], "first")

    def test_oversized_draft_never_overwrites_file(self):
        old = app.get_draft()
        with self.assertRaises(app.HTTPException):
            asyncio.run(app.put_draft(Request({**old, "sections":[{"text":"x"*60001}]})))
        self.assertFalse(app.DRAFT.exists())

    def test_corrupt_draft_is_not_an_empty_draft(self):
        app.DRAFT.write_text("{broken", encoding="utf-8")
        with self.assertRaises(app.HTTPException):
            app.get_draft()
        self.assertEqual(app.DRAFT.read_text(), "{broken")

    def test_workspaces_keep_legacy_draft_and_terms_separate(self):
        old = app.get_draft()
        asyncio.run(app.put_draft(Request({**old, "title":"legacy", "sections":[]})))
        wid = asyncio.run(app.create_workspace(Request({"title":"new"})))["id"]
        new = app.get_draft(wid)
        asyncio.run(app.put_draft(Request({**new, "terms":{"sample":"시료"}, "paper_ids":["bbbbbbbb"]})))
        self.assertEqual(app.get_draft()["title"], "legacy")
        self.assertEqual(app.get_draft(wid)["terms"], {"sample":"시료"})

    def test_actual_anchor_page_replaces_ai_page(self):
        app.write_json(app.LIB / "aaaaaaaa/keypoints.json", {"items":[{"p":1,"s":"Actual result","se":"ends here.","c":"res"}]})
        item = app.library_evidence()["items"][0]
        self.assertEqual(item["page"], 2)
        self.assertTrue(item["anchor"]["matched"])
        self.assertEqual(item["text"], "Actual result ends here.")

    def test_unmatched_evidence_has_no_certified_page(self):
        app.write_json(app.LIB / "aaaaaaaa/keypoints.json", {"items":[{"p":1,"s":"invented words","c":"res"}]})
        item = app.library_evidence()["items"][0]
        self.assertEqual(item["page"], 0)
        self.assertFalse(item["anchor"]["matched"])

    def test_confirmation_expires_when_source_changes(self):
        app.write_json(app.LIB / "aaaaaaaa/highlights.json", {"items":[{"id":"h1","page":2,"text":"Actual result ends here."}]})
        it = app.library_evidence()["items"][0]
        asyncio.run(app.annotate_evidence("aaaaaaaa", it["key"], Request({"fingerprint":it["fingerprint"], "confirmed":True})))
        self.assertTrue(app.library_evidence()["items"][0]["confirmed"])
        app.write_json(app.LIB / "aaaaaaaa/text.json", {"pages":[{"n":1,"text":"Different extraction."}]})
        self.assertFalse(app.library_evidence()["items"][0]["confirmed"])

    def test_full_and_partial_context_are_explicit(self):
        _, scope = app._source_context("aaaaaaaa")
        self.assertTrue(scope["complete"])
        txt, scope = app._source_context("aaaaaaaa", 8)
        self.assertFalse(scope["complete"])
        self.assertIn("검토 범위에서 확인 못 함", txt)

    def test_doi_network_failure_is_never_verified(self):
        error = urllib.error.HTTPError("mock",404,"not found",{},None)
        with patch.object(app, "_http_json", side_effect=error), patch.object(app, "_oa_get", side_effect=error):
            result = app._verify_one("DOI: 10.9999/missing", [])
        self.assertEqual(result["verification"], "lookup_failed")

    def test_registered_doi_is_not_reference_match(self):
        work = {"message":{"DOI":"10.9999/example", "title":["A different publication title"], "author":[{"family":"Lee"}]}}
        with patch.object(app, "_http_json", return_value=work):
            result = app._verify_one("Kim, wrong title. 10.9999/example", [])
        self.assertEqual(result["verification"], "registered")

    def test_numbered_references_keep_mapping_and_skip_unused(self):
        d = {"citation_order":["bbbbbbbb","aaaaaaaa"], "sections":[{"text":"As shown in [2].", "ev":[]}]}
        refs = app._numbered_refs(app._draft_references(d), "acs")
        self.assertEqual([(r["n"],r["pid"]) for r in refs], [(2,"aaaaaaaa")])

    def test_citekey_reference_needs_no_attached_evidence(self):
        d = {"sections":[{"text":"See [@beta2024, p.1].", "ev":[]}]}
        self.assertEqual(app._draft_references(d)[0]["id"], "bbbbbbbb")

    def test_unmapped_number_is_blocked(self):
        with self.assertRaises(app.HTTPException):
            app._draft_references({"sections":[{"text":"See [3]."}]})

    def test_notes_retry_is_idempotent_and_history_exists(self):
        body = {"page":2,"quote":"Actual result ends here.","client_id":"12345678-1234-1234-1234-123456789abc"}
        a = asyncio.run(app.add_note("aaaaaaaa", Request(body)))
        b = asyncio.run(app.add_note("aaaaaaaa", Request(body)))
        self.assertEqual(a["id"], b["id"])
        app.del_note("aaaaaaaa", a["id"])
        self.assertEqual(len(app.history_list("notes","aaaaaaaa")["items"]), 1)

    def test_highlight_stale_revision_cannot_erase_new_item(self):
        old = app.get_highlights("aaaaaaaa")
        asyncio.run(app.put_highlights("aaaaaaaa", Request({**old,"items":[{"id":"h1"}]})))
        with self.assertRaises(app.HTTPException):
            asyncio.run(app.put_highlights("aaaaaaaa", Request(old)))
        self.assertEqual(app.get_highlights("aaaaaaaa")["items"], [{"id":"h1"}])

    def test_publication_notice_and_failure_are_distinct(self):
        responses = [{"message":{"DOI":"10.9999/example"}}, {"message":{"items":[
            {"DOI":"10.9999/notice","title":["Retraction"],"update-to":[{"DOI":"10.9999/example","type":"retraction"}]}]}}]
        with patch.object(app, "_http_json", side_effect=responses):
            result = app._publication_status("aaaaaaaa", True)
        self.assertEqual(result["state"], "notice")
        self.assertEqual(result["notices"][0]["type"], "retraction")
        with patch.object(app, "_http_json", side_effect=urllib.error.URLError("offline")):
            self.assertEqual(app._publication_status("aaaaaaaa",True)["state"], "lookup_failed")

    def test_table_reads_original_pages_and_verifies_each_source(self):
        fake = json.dumps({"cells":["result"]*10, "sources":[{"quote":"Actual result ends here.","page":1}]*10})
        with patch.object(app, "ask_claude_async", new=AsyncMock(return_value=fake)) as ai:
            result = asyncio.run(app.library_table(Request({"ids":["aaaaaaaa","bbbbbbbb"]})))
        self.assertIn("Actual result ends here.", ai.call_args_list[0].args[0])
        self.assertEqual(result["rows"][0]["sources"][0]["page"], 2)
        self.assertFalse(result["rows"][1]["sources"][0]["matched"])
        self.assertEqual(len(result["columns"]), 10)


if __name__ == "__main__":
    unittest.main()
