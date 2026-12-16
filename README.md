# ServoBuddy

ServoBuddy is a local-first, AI-assisted servo-control engineering platform.

## Product baseline

The sole authoritative product and software-design document is intended to live at:

`docs/ServoBuddy_PRD_SDD_Master.md`

It must be copied verbatim from the latest user-approved source document. Do not create parallel PRD, SDD, DDD, ADR, or TDD documents.

**Current baseline status:** V1.9-Review / Conditional Pass. Contract prototypes and test fixtures are allowed; MVP-0 formal business implementation is not yet authorized. See the master document's release gates before starting implementation.

## Repository layout

- `AGENTS.md` — mandatory engineering instructions for AI coding agents.
- `docs/` — the single authoritative master design document and supporting non-duplicative repository notes.
- `src/` — application source code.
- `tests/` — automated tests and contract fixtures.

## Working rules

1. Read `AGENTS.md` before making changes.
2. Treat the master PRD + SDD as the sole product/design authority.
3. Implement in small, end-to-end vertical slices; do not build isolated modules without integration.
4. Never claim a requirement is complete without executable test evidence.
5. Do not silently promote PROPOSED / VALIDATE items to accepted decisions.

## TASK-000 local checks

Run these commands from the repository root using Python 3.14 in a virtual environment and Node.js:

```sh
python -m pip install -r tests/requirements.txt
node tests/fixtures/verify-manifest.mjs
python -m compileall -q -f src tests
python -m unittest discover -s tests -v
```

The workflow runs the same commands on Windows and Linux. The test requirements are scoped to the offline Dataset prototype.

- `src/servobuddy/` holds the service scaffold.
- `src/web/` reserves the web application source location.
- `contracts/` holds the complete Dataset Manifest schema prototype.
- `tests/fixtures/` holds deterministic fixtures derived from the master document.

The binary fixture checks a 48-byte header, one little-endian float32 sample
with its quality byte, and the payload CRC. The CRC standard vector runs
independently. The Dataset prototype also validates a complete uniform
Manifest, checks the canonical SHA-256 in Python and JavaScript, and
exercises the file publication boundary with an injected metadata failure.
See the master document for the full MVP-0 gate.

## TASK-001 local Simulator

Use Python 3.14 from the repository root. The slice shares the pinned
Dataset Schema and JCS dependencies with the existing checks.

```powershell
python -m pip install -r tests/requirements.txt
$env:PYTHONPATH = 'src'
python -m servobuddy --workspace .workspace/servobuddy
```

The command prints Monitor frames before, during and after recording,
then reopens the finalized Dataset and reports its replayed sample count.
Use one process per workspace while running this local entry point.
