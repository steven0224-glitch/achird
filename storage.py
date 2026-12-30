"""Atomic JSON writes, recoverable history and optimistic concurrency for user work."""
import hashlib
import json
import os
import threading
import time
import uuid
from pathlib import Path

from fastapi import HTTPException

# ponytail: one process-wide lock; use a shared transactional service for simultaneous multi-PC editing.
LOCK = threading.RLock()
HISTORY_KEEP = 50


def revision(path: Path) -> str:
    try:
        return hashlib.sha256(path.read_bytes()).hexdigest()
    except FileNotFoundError:
        return "missing"


def read(path: Path, default):
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except FileNotFoundError:
        return default
    except (OSError, ValueError) as e:
        raise HTTPException(409, f"읽기 실패 — 원본을 보존했습니다. 이력에서 복원하세요: {path.name} ({e})")


def history_dir(path: Path) -> Path:
    return path.parent / "_history" / path.stem


def write(path: Path, data, history=False) -> None:
    raw = json.dumps(data, ensure_ascii=False, indent=1).encode("utf-8")
    with LOCK:
        before = path.read_bytes() if path.exists() else None
        if before == raw:
            return
        if history and before is not None:
            folder = history_dir(path)
            folder.mkdir(parents=True, exist_ok=True)
            (folder / f"{time.time_ns()}-{uuid.uuid4().hex}.json").write_bytes(before)
        tmp = path.with_name(path.name + "." + uuid.uuid4().hex + ".tmp")
        try:
            with tmp.open("wb") as f:
                f.write(raw)
                f.flush()
                os.fsync(f.fileno())
            tmp.replace(path)
        finally:
            tmp.unlink(missing_ok=True)
        if history:
            for old in sorted(history_dir(path).glob("*.json"), reverse=True)[HISTORY_KEEP:]:
                old.unlink(missing_ok=True)


def load(path: Path, default) -> tuple:
    with LOCK:
        return read(path, default), revision(path)


def save(path: Path, data, expected: str) -> str:
    with LOCK:
        if not expected:
            raise HTTPException(428, "저장 버전이 없습니다. 새로고침 후 복구 사본을 확인하세요.")
        if revision(path) != expected:
            raise HTTPException(409, "다른 창 또는 PC에서 변경됐습니다. 로컬 사본을 보존했으니 복구 화면에서 비교하세요.")
        write(path, data, history=True)
        return revision(path)


def versions(path: Path) -> list:
    out = []
    for p in sorted(history_dir(path).glob("*.json"), reverse=True):
        try:
            data = json.loads(p.read_text(encoding="utf-8"))
            if isinstance(data, dict) and "sections" in data:
                preview = f"{data.get('title') or '제목 없는 원고'} · {len(data['sections'])}개 절 · "
                preview += " ".join(s.get("text", "") for s in data["sections"])[:100]
            else:
                entries = data if isinstance(data, list) else data.get("items", [])
                preview = f"{len(entries)}개 항목 · " + " ".join(i.get("quote") or i.get("text", "") for i in entries)[:100]
            out.append({"id": p.stem, "ts": p.stat().st_mtime, "bytes": p.stat().st_size,
                        "preview": preview, "valid": True})
        except (OSError, ValueError):
            out.append({"id": p.stem, "ts": p.stat().st_mtime, "valid": False, "preview": "손상된 사본"})
    return out


def version(path: Path, key: str):
    import re
    if not re.fullmatch(r"\d+-[a-f0-9]{32}", key):
        raise HTTPException(400, "잘못된 이력 id")
    p = history_dir(path) / f"{key}.json"
    if not p.is_file():
        raise HTTPException(404, "이력이 없습니다")
    return read(p, None)
