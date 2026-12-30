"""Settings round-trip and upload validation use a disposable library."""
import asyncio
import io
import tempfile
import unittest
from types import SimpleNamespace
from pathlib import Path
from unittest.mock import patch
from fastapi import HTTPException, UploadFile
import app


class TestMacAudit(unittest.TestCase):
    def test_pinned_model_command(self):
        with patch.object(app, "CLAUDE", "claude"), patch.object(app.subprocess, "run", return_value=SimpleNamespace(returncode=0, stdout=b"OK")) as run:
            app.ask_claude("Reply OK", "Test")
            self.assertEqual(run.call_args.args[0][2:4], ["--model", "claude-sonnet-5-5"])
            self.assertEqual(run.call_args.args[0][4:6], ["--effort", "low"])
            app.ask_claude("Reply OK", "Test", model=app.HAIKU, effort="medium")
            self.assertEqual(run.call_args.args[0][2:4], ["--model", "claude-haiku-5-5"])
            self.assertEqual(run.call_args.args[0][4:6], ["--effort", "medium"])

    def test_zotero_wal_invalidates_cache(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / "zotero.sqlite").write_bytes(b"unchanged")
            cfg = {"zotero_data_dir": tmp}
            first = app._zot_sqlite_sig(cfg)
            wal = root / "zotero.sqlite-wal"
            wal.write_bytes(b"new item")
            self.assertNotEqual(first, app._zot_sqlite_sig(cfg))
            second = app._zot_sqlite_sig(cfg)
            wal.write_bytes(b"new item and annotation")
            self.assertNotEqual(second, app._zot_sqlite_sig(cfg))

    def test_flashcards_allow_one_supported_fact(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            paper = root / "aaaaaaaa"
            paper.mkdir()
            app.write_json(paper / "notes.json", [{"page": 1, "quote": "Removal was 42 percent."}])
            with patch.object(app, "LIB", root), patch.object(app, "ask_claude", return_value='[{"q":"제거율은?","a":"42%."}]') as ai:
                self.assertEqual(len(app.make_flashcards("aaaaaaaa")["cards"]), 1)
                self.assertIn("사실이 하나면 한 장", ai.call_args.args[1])

    def test_pdf_setting_and_invalid_upload(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            with patch.object(app, "CONFIG", root / "config.json"), patch.object(app, "LIB", root):
                class Request:
                    async def json(self):
                        return {"export_pdf": True}
                asyncio.run(app.put_config(Request()))
                self.assertTrue(app.load_config()["export_pdf"])
                with self.assertRaises(HTTPException) as error:
                    app.upload_paper(UploadFile(filename="fake.pdf", file=io.BytesIO(b"not a PDF")))
                self.assertEqual(error.exception.status_code, 400)
                self.assertEqual(list(root.iterdir()), [root / "config.json"])
