"""2026-10-30 점검(docs/audits/2026-10-30/report.md)에서 재현한 서버 결함 5건의 회귀 테스트.

임시 서재·가짜 AI만 쓴다 — 실제 논문·AI 호출·볼트는 건드리지 않는다.
"""
import asyncio
import json
import sys
import tempfile
import time
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
import app  # noqa: E402
from fastapi import HTTPException  # noqa: E402


class _Req:
    def __init__(self, body=None):
        self.body = body or {}

    async def json(self):
        return self.body


def _paper(root: Path, pid: str, title="fixture") -> Path:
    d = root / pid
    d.mkdir()
    app.write_json(d / "meta.json", {"title": title})
    app.write_json(d / "text.json", {"pages": [{"n": 1, "text": "source"}]})
    return d


def _patch_lib(root: Path):
    return patch.multiple(app, LIB=root, TRASH=root / "_trash", DRAFT=root / "_draft.json",
                          EXPORT_STAMP=root / "_obsidian_export.json")


class TestCorruptChatPreserved(unittest.TestCase):
    """3번 — 손상된 chat.json 은 덮어쓰지 않고 읽기 실패를 알린다."""

    def test_save_refuses_and_keeps_bytes(self):
        with tempfile.TemporaryDirectory() as tmp:
            d = _paper(Path(tmp), "bbbbbbbb")
            corrupt = b'[{"role":"user","content":"old interrupted'
            (d / "chat.json").write_bytes(corrupt)
            with self.assertRaises(HTTPException) as cm:
                app._save_chat(d, "new question", "", "new answer")
            self.assertEqual(cm.exception.status_code, 409)
            self.assertEqual((d / "chat.json").read_bytes(), corrupt)

    def test_save_keeps_history_of_previous_chat(self):
        with tempfile.TemporaryDirectory() as tmp:
            d = _paper(Path(tmp), "bbbbbbbb")
            app._save_chat(d, "q1", "", "a1")
            app._save_chat(d, "q2", "", "a2")
            self.assertEqual(len(app.read_json(d / "chat.json", [])), 4)
            self.assertTrue(list(app.storage.history_dir(d / "chat.json").glob("*.json")))


class TestBulkTranslateSkipsTrash(unittest.TestCase):
    """6번 — 삭제로 생긴 _trash 폴더가 '서재 전체' 선택에 섞이면 안 된다."""

    def test_pick_dirs_all_excludes_trash_and_metaless(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            _paper(root, "bbbbbbbb")
            with _patch_lib(root), patch.object(app, "_canon_terms", return_value={}):
                deleted = _paper(root, "aaaaaaaa", "deleted")
                app.delete_paper("aaaaaaaa")
                (root / "cccccccc").mkdir()                      # meta.json 없는 빈 폴더
                self.assertEqual([p.name for p in app._pick_dirs(None)], ["bbbbbbbb"])
                self.assertFalse(deleted.exists())

    def test_translate_all_starts_after_deletion(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            _paper(root, "bbbbbbbb")
            created = []
            with _patch_lib(root), patch.object(app.asyncio, "create_task", side_effect=lambda c: created.append(c) or c.close()):
                _paper(root, "aaaaaaaa", "deleted")
                app.delete_paper("aaaaaaaa")
                j = asyncio.run(app.start_translate_job(_Req({})))
            self.assertEqual(j["total"], 1)
            self.assertEqual(len(created), 1)


class TestDuplicateTranslationShared(unittest.TestCase):
    """7번 — 같은 (논문, 쪽) 동시 요청은 AI 호출 한 번을 공유한다."""

    def test_concurrent_same_page_calls_ai_once(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            _paper(root, "bbbbbbbb")
            calls = []

            async def fake_ai(*a, **k):
                calls.append(1)
                await asyncio.sleep(0.02)
                return f"번역\n{app.ALIGN_MARKER}\n[]"

            async def go():
                return await asyncio.gather(app._translate_one("bbbbbbbb", 1),
                                            app._translate_one("bbbbbbbb", 1, force=True))

            with _patch_lib(root), patch.object(app, "_canon_terms", return_value={}), \
                    patch.object(app, "ask_claude_async", side_effect=fake_ai):
                r1, r2 = asyncio.run(go())
                self.assertEqual(len(calls), 1)
                self.assertEqual(r1["markdown"], r2["markdown"])
                # 끝난 뒤 다시 부르면 캐시 — 새 호출 없음
                r3 = asyncio.run(app._translate_one("bbbbbbbb", 1))
                self.assertTrue(r3.get("cached"))
                self.assertEqual(len(calls), 1)

    def test_force_after_completion_calls_again(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            _paper(root, "bbbbbbbb")
            calls = []

            async def fake_ai(*a, **k):
                calls.append(1)
                return f"번역{len(calls)}\n{app.ALIGN_MARKER}\n[]"

            with _patch_lib(root), patch.object(app, "_canon_terms", return_value={}), \
                    patch.object(app, "ask_claude_async", side_effect=fake_ai):
                asyncio.run(app._translate_one("bbbbbbbb", 1))
                r = asyncio.run(app._translate_one("bbbbbbbb", 1, force=True))
                self.assertEqual(len(calls), 2)
                self.assertEqual(r["markdown"], "번역2")


class TestForeignOriginRejected(unittest.TestCase):
    """5번 — 허용 Host 라도 외부 Origin 의 상태 변경 요청은 403."""

    @staticmethod
    def _post(headers: list, body: dict):
        messages = []
        sent = {"first": True}

        async def receive():
            if sent["first"]:
                sent["first"] = False
                return {"type": "http.request", "body": json.dumps(body).encode(), "more_body": False}
            await asyncio.Event().wait()

        async def send(m):
            messages.append(m)

        scope = {"type": "http", "asgi": {"version": "3.0", "spec_version": "2.4"}, "http_version": "1.1",
                 "method": "POST", "scheme": "http", "path": "/api/prep", "raw_path": b"/api/prep",
                 "query_string": b"", "root_path": "", "headers": [(b"host", b"127.0.0.1:8767")] + headers,
                 "client": ("127.0.0.1", 1234), "server": ("127.0.0.1", 8767)}
        asyncio.run(app.app(scope, receive, send))
        return next(m["status"] for m in messages if m["type"] == "http.response.start")

    def test_foreign_origin_blocked_same_origin_and_native_allowed(self):
        with patch.object(app, "_start_prep_job", return_value={"id": "fixture"}) as start:
            self.assertEqual(self._post([(b"origin", b"https://external.invalid"), (b"content-type", b"text/plain")],
                                        {"ids": ["bbbbbbbb"]}), 403)
            self.assertEqual(self._post([(b"origin", b"null"), (b"content-type", b"application/json")], {}), 403)
            self.assertEqual(start.call_count, 0)
            self.assertEqual(self._post([(b"origin", b"http://127.0.0.1:8767"), (b"content-type", b"application/json")], {}), 200)
            self.assertEqual(self._post([(b"origin", b"http://localhost:8767"), (b"content-type", b"application/json")], {}), 200)
            self.assertEqual(self._post([(b"content-type", b"application/json")], {}), 200)   # Origin 없는 스크립트·네이티브
            self.assertEqual(start.call_count, 3)


class TestExportDoesNotBlockLoop(unittest.TestCase):
    """4번 — 일괄 내보내기의 카드 생성(blocking AI)이 이벤트 루프를 세우면 안 된다."""

    def test_other_task_runs_during_export(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            lib = root / "library"
            lib.mkdir()
            vault = root / "vault"
            vault.mkdir()
            d = lib / "aaaaaaaa"
            d.mkdir()
            app.write_json(d / "meta.json", {"title": "fixture"})
            app.write_json(d / "notes.json", [{"page": 1, "quote": "Removal was 42 percent."}])
            reached = []

            async def pulse():
                reached.append(time.monotonic())

            def fake_ai(*a, **k):
                time.sleep(0.15)
                return '[{"q":"제거율?","a":"42 percent."}]'

            async def go():
                task = asyncio.create_task(pulse())
                started = time.monotonic()
                result = await app.export_all(_Req())
                await task
                return result, reached[0] - started

            cfg = {"obsidian_vault_path": str(vault), "obsidian_subfolder": "Research", "export_pdf": False}
            with _patch_lib(lib), patch.object(app, "load_config", return_value=cfg), \
                    patch.object(app, "ask_claude", side_effect=fake_ai) as ai:
                result, waited = asyncio.run(go())
            self.assertEqual(result["count"], 1)
            self.assertEqual(ai.call_count, 1)
            self.assertLess(waited, 0.1)


if __name__ == "__main__":
    unittest.main()
