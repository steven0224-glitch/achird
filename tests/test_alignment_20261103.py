"""Alignment cache guards: temporary library and fake AI, no research data."""
import asyncio
import json
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import AsyncMock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import app
from fastapi import HTTPException


class Request:
    def __init__(self, force=True):
        self.force = force

    async def json(self):
        return {"n": 1, "force": self.force}


class TestAlignmentCacheGuards(unittest.IsolatedAsyncioTestCase):
    old = {"s": "Original source", "se": "source end", "t": "기존 번역", "te": "번역 끝"}
    new = {"s": "Updated source", "se": "source end", "t": "새 번역", "te": "번역 끝"}

    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.library = Path(temporary.name)
        self.paper = self.library / "aaaaaaaa"
        self.paper.mkdir()
        mocked = patch.object(app, "LIB", self.library)
        mocked.start()
        self.addCleanup(mocked.stop)
        app.write_json(self.paper / "text.json", {"pages": [{"n": 1, "text": "Original source and source end"}]})
        app.write_json(self.paper / "translation.json", {"pages": {"1": "기존 번역과 번역 끝"}})
        self.cache([self.old])

    def cache(self, pairs):
        app.write_json(self.paper / "align.json", {"pages": {"1": pairs, "2": [self.old]}})

    def pairs(self):
        return app.read_json(self.paper / "align.json", {})["pages"]["1"]

    async def test_valid_new_pairs_replace_only_requested_page(self):
        before_translation = (self.paper / "translation.json").read_bytes()
        with patch.object(app, "ask_claude_async", AsyncMock(return_value=json.dumps([self.new]))) as ai:
            result = await app.align_page("aaaaaaaa", Request())
        ai.assert_awaited_once()
        self.assertEqual(result["pairs"], [self.new])
        self.assertEqual(self.pairs(), [self.new])
        self.assertEqual(app.read_json(self.paper / "align.json", {})["pages"]["2"], [self.old])
        self.assertEqual((self.paper / "translation.json").read_bytes(), before_translation)

    async def test_force_empty_does_not_erase_existing_pairs(self):
        before = (self.paper / "align.json").read_bytes()
        with patch.object(app, "ask_claude_async", AsyncMock(return_value="[]")):
            with self.assertRaises(HTTPException) as caught:
                await app.align_page("aaaaaaaa", Request())
        self.assertEqual(caught.exception.status_code, 502)
        self.assertEqual((self.paper / "align.json").read_bytes(), before)

    async def test_valid_empty_result_is_allowed_without_previous_pairs(self):
        for previous in (None, []):
            with self.subTest(previous=previous):
                app.write_json(self.paper / "align.json", {"pages": {} if previous is None else {"1": previous}})
                with patch.object(app, "ask_claude_async", AsyncMock(return_value="[]")):
                    result = await app.align_page("aaaaaaaa", Request())
                self.assertEqual(result["pairs"], [])
                self.assertEqual(self.pairs(), [])

    async def test_cache_hit_without_force_does_not_call_ai(self):
        for cached in ([self.old], []):
            with self.subTest(cached=cached):
                self.cache(cached)
                before = (self.paper / "align.json").read_bytes()
                with patch.object(app, "ask_claude_async", AsyncMock()) as ai:
                    result = await app.align_page("aaaaaaaa", Request(force=False))
                ai.assert_not_awaited()
                self.assertEqual(result, {"n": 1, "pairs": cached, "cached": True})
                self.assertEqual((self.paper / "align.json").read_bytes(), before)

    async def stale_response(self, changed_file, changed_data):
        started, release = asyncio.Event(), asyncio.Event()

        async def ai(*args, **kwargs):
            started.set()
            await release.wait()
            return json.dumps([self.old])

        with patch.object(app, "ask_claude_async", side_effect=ai):
            task = asyncio.create_task(app.align_page("aaaaaaaa", Request()))
            try:
                await asyncio.wait_for(started.wait(), timeout=2)
                app.write_json(self.paper / changed_file, changed_data)
                self.cache([self.new])
                expected = (self.paper / "align.json").read_bytes()
                release.set()
                with self.assertRaises(HTTPException) as caught:
                    await asyncio.wait_for(task, timeout=2)
                self.assertEqual(caught.exception.status_code, 409)
                self.assertEqual((self.paper / "align.json").read_bytes(), expected)
            finally:
                if not task.done():
                    task.cancel()
                    await asyncio.gather(task, return_exceptions=True)

    async def test_translation_change_during_ai_preserves_new_alignment(self):
        await self.stale_response("translation.json", {"pages": {"1": "새 번역과 번역 끝"}})

    async def test_source_change_during_ai_preserves_new_alignment(self):
        await self.stale_response("text.json", {"pages": [{"n": 1, "text": "Updated source and source end"}]})

    async def test_source_page_removed_during_ai_preserves_new_alignment(self):
        await self.stale_response("text.json", {"pages": []})


if __name__ == "__main__":
    unittest.main()
