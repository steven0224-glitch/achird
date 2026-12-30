"""2026-11-02 audit regressions. Temporary libraries/vaults and fake AI only."""
import asyncio
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import sys
import tempfile
import threading
import time
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import app
from fastapi import HTTPException


class Request:
    async def json(self):
        return {"keys": ["AAAAAAAA"]}


class AuditFixture(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name)
        self.lib = self.root / "library"
        self.lib.mkdir()
        self.paper = self.lib / "aaaaaaaa"
        self.paper.mkdir()
        self.meta = {"id": "aaaaaaaa", "title": "Same title"}
        app.write_json(self.paper / "meta.json", self.meta)
        self.vault = self.root / "vault"
        self.out = self.vault / "Achird"
        self.out.mkdir(parents=True)
        p = patch.multiple(app, LIB=self.lib, EXPORT_STAMP=self.lib / "_obsidian_export.json")
        p.start()
        self.addCleanup(p.stop)


class TestExport(AuditFixture):
    def export(self):
        with patch.object(app, "write_flashcard_file", return_value=None):
            return app.export_obsidian_one("aaaaaaaa", {"obsidian_vault_path": str(self.vault)})

    def test_export_refuses_collision_in_both_names(self):
        base = self.out / "Same title.md"
        fallback = self.out / "Same title (aaaaaaaa).md"
        base.write_text("USER BASE", encoding="utf-8")
        fallback.write_text("USER FALLBACK", encoding="utf-8")
        with self.assertRaises(HTTPException) as cm:
            self.export()
        self.assertEqual(cm.exception.status_code, 409)
        self.assertEqual(base.read_text(), "USER BASE")
        self.assertEqual(fallback.read_text(), "USER FALLBACK")

    def test_export_reuses_owned_fallback_and_keeps_memo(self):
        base = self.out / "Same title.md"
        base.write_text("USER BASE", encoding="utf-8")
        path = self.export()
        path.write_text(path.read_text() + "\nMY RESEARCH MEMO", encoding="utf-8")
        self.assertEqual(self.export(), path)
        self.assertIn("MY RESEARCH MEMO", path.read_text())
        self.assertEqual(base.read_text(), "USER BASE")

    def cards(self):
        with patch.object(app, "make_flashcards", return_value={"cards": [{"q": "Q", "a": "A"}], "changed": True}):
            return app.write_flashcard_file("aaaaaaaa", self.out)

    def test_flashcard_citekey_cannot_escape_folder(self):
        app.write_json(self.paper / "meta.json", {**self.meta, "citekey": "x/../../../outside"})
        outside = self.vault / "outside.md"
        outside.write_text("USER OUTSIDE", encoding="utf-8")
        path = self.cards()
        self.assertTrue(path.resolve().is_relative_to((self.out / "flashcards").resolve()))
        self.assertEqual(outside.read_text(), "USER OUTSIDE")

    def test_flashcard_collision_preserves_other_paper(self):
        app.write_json(self.paper / "meta.json", {**self.meta, "citekey": "Shared2026"})
        folder = self.out / "flashcards"
        folder.mkdir()
        other = folder / "@Shared2026.md"
        other.write_text("---\npaper_id: bbbbbbbb\ntags: [flashcards]\n---\nOTHER CARDS", encoding="utf-8")
        path = self.cards()
        self.assertEqual(path.name, "aaaaaaaa.md")
        self.assertIn("OTHER CARDS", other.read_text())
        self.assertEqual(self.cards(), path)

    def test_flashcard_refuses_user_fallback_collision(self):
        app.write_json(self.paper / "meta.json", {**self.meta, "citekey": "Shared2026"})
        folder = self.out / "flashcards"
        folder.mkdir()
        for name in ("@Shared2026.md", "aaaaaaaa.md"):
            (folder / name).write_text("USER CARDS", encoding="utf-8")
        with self.assertRaises(HTTPException) as cm:
            self.cards()
        self.assertEqual(cm.exception.status_code, 409)
        self.assertTrue(all(p.read_text() == "USER CARDS" for p in folder.iterdir()))


class TestPrepFailure(unittest.TestCase):
    def job(self):
        return {"id": "fixture", "kind": "prep", "total": 4, "done": 0, "failed": 0,
                "state": "running", "started": 0, "errs": {}, "stop": False, "task": "sentinel"}

    def test_extraction_failure_finishes_and_continues_other_papers(self):
        job = self.job()
        calls = []
        def extract(pid):
            if pid == "aaaaaaaa":
                raise HTTPException(404, "논문이 없습니다")
            return True
        async def step(pid, name):
            calls.append((pid, name))
        with patch.object(app, "_extract_text_pypdf", side_effect=extract), patch.object(app, "_prep_step", side_effect=step):
            asyncio.run(app._run_prep_job(job, [("aaaaaaaa", ["text", "meta"]), ("bbbbbbbb", ["text", "meta"])]))
        self.assertEqual(job["state"], "done")
        self.assertEqual((job["done"], job["failed"]), (4, 1))
        self.assertIsNone(job["task"])
        self.assertIn("논문이 없습니다", job["errs"]["aaaaaaaa:text"])
        self.assertEqual(calls, [("bbbbbbbb", "meta")])

    def test_all_extraction_failures_finish_with_errors(self):
        job = self.job()
        with patch.object(app, "_extract_text_pypdf", side_effect=OSError("fixture disk error")):
            asyncio.run(app._run_prep_job(job, [("aaaaaaaa", ["text", "meta"]), ("bbbbbbbb", ["text", "meta"])]))
        self.assertEqual((job["state"], job["done"], job["failed"]), ("done", 4, 2))
        self.assertTrue(all("fixture disk error" in message for message in job["errs"].values()))

    def test_cancelled_prep_is_stopped(self):
        job = self.job()
        async def step(*args):
            raise asyncio.CancelledError()
        with patch.object(app, "_prep_step", side_effect=step):
            with self.assertRaises(asyncio.CancelledError):
                asyncio.run(app._run_prep_job(job, [("aaaaaaaa", ["meta"])]))
        self.assertEqual(job["state"], "stopped")
        self.assertIsNone(job["task"])


class TestZoteroThreading(AuditFixture):
    def test_import_does_not_block_event_loop(self):
        released = threading.Event()
        observed = []
        def importing(*args):
            observed.append(released.wait(timeout=0.3))
            return {"imported": [], "skipped": []}
        async def go():
            async def pulse():
                released.set()
            pulse_task = asyncio.create_task(pulse())
            result = await app.import_do(Request())
            await pulse_task
            return result
        with patch.object(app, "import_zotero", side_effect=importing), patch.object(app, "load_config", return_value={}):
            result = asyncio.run(go())
        self.assertEqual(observed, [True])
        self.assertEqual(result["imported"], [])

    def test_threaded_import_schedules_prep_on_main_loop(self):
        src = self.root / "source.pdf"
        src.write_bytes(b"%PDF-1.4 fixture")
        scanned = [{"att_key": "AAAAAAAA", "resolved": True, "pdf": str(src), "title": "Imported"}]
        observed = []
        async def go():
            loop = asyncio.get_running_loop()
            prepared = asyncio.Event()
            async def prep(job, papers):
                observed.append(asyncio.get_running_loop() is loop)
                prepared.set()
            with patch.multiple(app, MAIN_LOOP=loop, JOBS={}), patch.object(app, "_run_prep_job", side_effect=prep):
                result = await app.import_do(Request())
                await asyncio.wait_for(prepared.wait(), timeout=2)
                return result
        with patch.object(app, "scan_zotero", return_value=scanned), patch.object(app, "load_config", return_value={"auto_prep": True}):
            result = asyncio.run(go())
        self.assertEqual(len(result["imported"]), 1)
        self.assertEqual(observed, [True])

    def test_concurrent_imports_keep_one_pdf(self):
        src = self.root / "source.pdf"
        src.write_bytes(b"%PDF-1.4 fixture")
        scanned = [{"att_key": "AAAAAAAA", "resolved": True, "pdf": str(src), "title": "Imported"}]
        barrier = threading.Barrier(2)
        def scan(cfg):
            barrier.wait(timeout=2)
            return scanned
        original_hashes = app.existing_pdf_hashes
        def hashes():
            result = original_hashes()
            time.sleep(0.05)  # Let an unprotected competing import inspect the same empty library.
            return result
        with patch.object(app, "scan_zotero", side_effect=scan), patch.object(app, "existing_pdf_hashes", side_effect=hashes), patch.object(app, "_auto_prep"):
            with ThreadPoolExecutor(max_workers=2) as pool:
                futures = [pool.submit(app.import_zotero, ["AAAAAAAA"], {}) for _ in range(2)]
                results = [f.result(timeout=3) for f in futures]
        self.assertEqual(sum(len(r["imported"]) for r in results), 1)
        self.assertEqual(len(list(self.lib.glob("*/paper.pdf"))), 1)


if __name__ == "__main__":
    unittest.main()
