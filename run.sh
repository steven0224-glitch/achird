#!/usr/bin/env bash
# run.sh — macOS/Linux 런처 (run.bat 대응, 2026-09-25). venv 는 OneDrive 밖에 둔다(동기화 churn 회피, run.bat 의 LOCALAPPDATA 규칙과 동일).
# 사용: bash run.sh [--no-browser]   (첫 실행 시 venv 생성 + 의존성 설치)
set -euo pipefail
cd "$(dirname "$0")"
VENV="$PWD/.venv"
[ -x "$VENV/bin/python" ] || VENV="$HOME/Library/Application Support/achird-local/venv"
PY="$(command -v python3.13 || command -v python3.12 || command -v python3)"
if [ ! -x "$VENV/bin/python" ]; then
  echo "[Achird] First run: creating venv at $VENV ..."
  "$PY" -m venv "$VENV" || { echo "[ERROR] python3 not found. brew install python@3.13"; exit 1; }
fi
# python-docx is optional (docx export only) — same rule as run.bat: a missing dep must not become a wall.
"$VENV/bin/python" -c "import fastapi, uvicorn, multipart, docx, pypdf" 2>/dev/null || {
  echo "[Achird] Installing dependencies..."
  "$VENV/bin/python" -m pip install --quiet fastapi uvicorn python-multipart python-docx pypdf || { echo "[ERROR] dependency install failed"; exit 1; }
}
exec "$VENV/bin/python" app.py "$@"
