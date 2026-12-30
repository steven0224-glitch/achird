# Achird Local

> Korean: [README.ko.md](README.ko.md)

Achird Local is a local app for reading papers and collecting evidence for writing. It
recreates the [themoonlight.io](https://www.themoonlight.io/) reading experience on your
own machine with your own subscription. It needs no API key or server-side account, and
your PDFs stay in `library/` on disk.

It has two tabs. **Read** is for understanding one paper. It has a PDF viewer, an
auto-generated summary, structure analysis, a mind map, a glossary, chat with the paper,
and citation verification. **Write** is for pulling evidence out of the whole library into
a section-by-section draft. The evidence board is on the left and the section drafts are on
the right, with numbered citations, overlap checking, AI draft scoring, and citation
integrity checks.

I'm Chaneui Jung, a chemical engineering undergraduate at Sogang University in Seoul. I
built this with Claude Code over 2026, starting in June, as a daily research tool. I used
it first for my own paper reading and later for writing a review paper. This repository is
a snapshot of the tool, published to show how it was built and how it is used.

## Screenshots

![Library shelf](docs/screenshots/01-home.png)
The library shelf, showing the read/reading/complete status of every paper.

![Reader view](docs/screenshots/02-reader.png)
The reader, with the rendered PDF on the left and the auto-generated summary panel on the right.

![Reader view, second paper](docs/screenshots/03-reader-2.png)
The same reader with a different paper open. The summary panel shows a full structural breakdown.

## How Claude Code is used in this project

Claude Code has two separate roles here.

**1. As the app's AI runtime.** Every AI call in Achird (summarization, translation,
mind-map generation, citation extraction, draft scoring, flashcard generation) goes
through the Claude Code CLI (`claude -p`) as a subprocess, not the Anthropic API. See
`ask_claude()` in `app.py`. The app therefore has no API key and no separate billing. It
reuses whatever Claude Code subscription is already logged in on the machine. The
default model is Sonnet. Paper comparison, evidence tables, draft scoring, and claim
checks use Opus. A few high-volume, low-difficulty jobs (sentence alignment,
bibliography-field extraction, keyword pulling for library search) use Haiku to keep
them fast. Calls run with `--tools ''` (no tool access, text in and text
out) and an empty MCP config unless the task needs to read an image, in which case
only `--tools Read` is enabled.

**2. As the development partner, with a test-first loop.** The app has 311 Python
regression tests under `tests/`, written with plain `unittest` from the standard library
(no pytest or fixtures framework), plus 11 Node checks for the frontend. Run the Node
checks with `for f in tests/check_*js; do node "$f"; done`; `check_sentence_link.cjs`
also needs Playwright. Three entry points run the Python suite: `run_tests.bat`,
`python run_tests.py`, and `python app.py --self-check`. My rule during development
was to run the tests after any change to `app.py` before considering the change done.
I would write a small pure function, add a test for the edge case that motivated it, and
run the suite before moving on. I built a 5,700-line backend and a ~10,000-line frontend
this way and kept them working as one person, without a formal QA pass. The tests
mostly target pure logic (draft cleaning, citation-key parsing, path rehoming across two
machines, overlap detection, JSON extraction from model output) and the save, restore and
import paths. They use synthetic papers and a fake AI, so they are fast and deterministic
and need no network.

## Features

Condensed from the full feature list in the Korean README; see [README.ko.md](README.ko.md)
for the complete table.

| Area | What it does |
|---|---|
| Auto-prep chain | On upload or Zotero import: bibliography → summary → 4-color key sentences (novelty/method/result/limitation) → glossary → suggested questions → reference verification, all in the background. "prep n/7" badge per paper. |
| Reading | Lazy-render PDF viewer, mind map whose content nodes link to a source sentence, parallel original/translation view, page translation with a shared glossary, AI explanation of figures and equations, OCR for scanned PDFs. |
| Reference verification | Each reference is resolved via in-text DOI → Crossref → arXiv. If there is no match, OpenAlex is tried. Entries that can't be resolved are marked unverified and are never made up. |
| Write tab | Evidence board (pulled from highlights/notes/key sentences across the whole library) feeds section drafts. Cursor-position citation insert, numbered-citation export (ACS/APA/BibTeX), overlap check against source text, AI draft scoring with three virtual reviewers, citation-integrity check against the library. |
| Zotero integration | Import PDF + metadata (DOI, authors, year, journal, abstract, citekey) without re-extracting via AI. Import PDF highlights as evidence. Save discovered papers to a running Zotero via the local connector (port 23119). Better BibTeX citekeys used as the canonical key. |
| Obsidian export | Notes with wikilinks, a shared `achird.bib`, incremental ("changed only") re-export, and spaced-repetition flashcards (Q/A pairs generated by Haiku) for papers with highlights or notes. |
| Discovery | OpenAlex-backed "related/citing papers" and topic-based research trends computed from the library's own topic distribution, with no manual interest selection. |
| Duplicate detection | sha256 blocks exact re-uploads; DOI/title matching flags near-duplicates (different PDF of the same paper) without blocking the upload. |
| Manuscript workspaces | Several manuscripts side by side, each with its own papers, sections, evidence, terms and citation numbering. Last 50 versions of drafts, notes and highlights can be compared and restored; deleted papers sit in a 24-hour trash. |
| Claims and questions | Link a manuscript sentence or research question to source passages; the model flags missing numbers, units, conditions and over-generalization, and a person records the verdict. |
| Supplementary files | Attach PDF/TXT/CSV/TSV/XLSX/DOCX/ZIP per paper; passages from PDF and text files go to the evidence board with their own page labels. |
| Screening and publication status | Include/hold/exclude records with reasons per manuscript; Crossref retraction and correction lookup, where "no DOI" and "lookup failed" are never shown as clean. |
| New-paper briefing | Up to five keywords, new OpenAlex papers from the last 14 days, optional short commentary. |
| Library search & comparison | Search across original text, translations, notes, highlights, and exported Obsidian notes at once; ask a question over the whole library with cited evidence; compare 2-3 papers side by side. |
| Evidence tables | Select 2-8 papers → generate a 10-column table (target, method, data, result, limitation, conditions, units, measurement, sample size, uncertainty), export or copy as Markdown/CSV, revisit saved tables later. |
| Citation graph | Circular layout of citation relationships inside the library, using verified DOIs where available; optional note-derived concept nodes group papers that don't cite each other but share a `[[concept]]`. |
| Reading queue | Papers found via discovery but not yet in the library can be queued; once the PDF is uploaded, the queue entry auto-links to it. |

## Architecture

```
app.py          FastAPI backend + claude -p runner (Sonnet by default, Opus for comparisons
                and scoring, Haiku for simple jobs)
                5,742 lines.
storage.py      Atomic saves, version history
obsidian_graph.py, reading_marks.py   Vault note graph, reading marks
static/         Vanilla-JS single-page frontend, no build step.
  app.js        Main SPA logic (~7,277 lines)
  orbs.js       Background/decorative canvas layer (~548 lines)
  index.html    Shell
  styles.css    Styling (~2,101 lines)
  *.mjs         Small modules: PDF text geometry, math, reading tools and history
  vendor/       pdf.js 4.8.69, KaTeX and others, vendored for offline use
library/        Per-paper data on disk (empty in this repo — see below)
tests/          311 Python tests (stdlib unittest) and 11 Node checks
run.sh          macOS/Linux launcher
run.bat         Windows launcher: creates a venv, installs deps, opens an app-mode browser window
start-bg.bat    Same, but minimized (for automation) — never hidden, see note below
run_tests.bat   Test runner (= python run_tests.py = python app.py --self-check)
```

`library/` is empty in this repository. My own library is a personal PDF collection and is
excluded for copyright reasons. `config.example.json` stands in for
the personal `config.json`.

## Quick start

Requirements: Python 3.11+, the `claude` CLI installed and logged in
(`claude` then `/login`).

```
# Windows
copy config.example.json config.json
run.bat

# macOS / Linux
cp config.example.json config.json
bash run.sh
```

The launcher creates a local virtual environment on first run, installs the dependencies
(the same ones as in `requirements.txt`), and opens `http://127.0.0.1:8767`. On Windows it
opens as an Edge or Chrome app window, and on macOS and Linux in the default browser. Add `--no-browser` for server-only. No API key is
needed. The app calls the `claude` CLI as a subprocess, so it uses whichever Claude
Code subscription is already logged in on the machine.

The example config leaves the Obsidian vault path empty and looks for Zotero in `~/Zotero`.
Both can be changed in the app's settings.

To verify a change, run `run_tests.bat` (Windows) or `run_tests.py` with the Python from the
virtual environment that the launcher created.

## Design decisions

- **The Write tab is not a word processor.** I left out rich formatting, paragraph
  editing, and AI-generated prose to limit the scope. Achird handles evidence and
  citations, and the prose is written in Word, Hangul, or Obsidian. The Korean README
  explains this too.
- **References are never made up.** Verification looks a reference up in Crossref, arXiv,
  and OpenAlex, and shows whether the title and authors matched or only the registration was
  found. Everything else is left as unverified.
- **Background automation must not use a hidden window.** `start-bg.bat` runs the
  server in a minimized window. `Start-Process -WindowStyle Hidden` on this app
  triggers a Windows Defender `Trojan:Win32/PowhidSubExec` false positive (PowerShell
  + hidden window + child process is a common malware pattern). The same may happen if you
  automate another Python/PowerShell tool this way.
- **Config path rehoming.** `config.json` lives in the app folder and is synced
  between my two machines via OneDrive, but absolute paths (Obsidian vault,
  Zotero data dir) contain a per-machine username. On use, the app rewrites a path with
  a different username back onto the current machine's home directory if the same
  tail path exists there, without touching the stored value, so the other machine
  keeps working too.

## Status and limits

This is a personal research tool published as a snapshot. It is not maintained as a public
project and has no issue tracker workflow or release schedule. `docs/audit/` and
`docs/specs/` contain my day-to-day development notes. They are included to show how
the project was built and are not polished documentation.

## License

MIT, see [LICENSE](LICENSE).
