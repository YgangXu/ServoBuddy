# ServoBuddy

ServoBuddy is a local-first, AI-assisted servo-control engineering platform.

## Product baseline

The sole authoritative product and software-design document is intended to live at:

`docs/ServoBuddy_PRD_SDD_Master.md`

It must be copied verbatim from the latest user-approved source document. Do not create parallel PRD, SDD, DDD, ADR, or TDD documents.

**Current baseline status:** V1.9-Review / Conditional Pass. Gate 1 approved the TASK-001 local Data Engine slice. The Web Monitor builds on that runnable slice. Module and release acceptance follow the master document's Gate 2 and Gate 3.

## Repository layout

- `AGENTS.md` — mandatory engineering instructions for AI coding agents.
- `docs/` — the single authoritative master design document and supporting non-duplicative repository notes.
- `contracts/` — machine-checkable contract prototypes. These are not MVP-0 business implementation.
- `src/` — application source code.
- `tests/` — automated tests and contract fixtures.

## Working rules

1. Read `AGENTS.md` before making changes.
2. Treat the master PRD + SDD as the sole product/design authority.
3. Implement in small, end-to-end vertical slices; do not build isolated modules without integration.
4. Never claim a requirement is complete without executable test evidence.
5. Do not silently promote PROPOSED / VALIDATE items to accepted decisions.

## Local checks

Run these commands from the repository root using Python 3.14 in a virtual environment and Node.js:

```sh
python -m pip install -r tests/requirements.txt
node tests/fixtures/verify-manifest.mjs
python -m compileall -q -f src tests
python -m unittest discover -s tests -v
```

The workflow runs the same commands on Windows and Linux. The test requirements are scoped to the offline Dataset prototype.

- `src/servobuddy/` holds the service scaffold.
- `src/web/` contains the Web Monitor.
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

## Web Monitor

Use the same Python 3.14 environment and pinned requirements as the local
Simulator. From PowerShell:

```powershell
python -m pip install -r tests/requirements.txt
$env:PYTHONPATH = 'src'
python -m servobuddy.web_server --workspace .workspace/servobuddy --port 8765
```

On a POSIX shell, start with `PYTHONPATH=src python -m servobuddy.web_server --port 8765`.
Open `http://127.0.0.1:8765/`, connect Simulator, and start the Stream.
Record a Dataset, stop recording, and select Open beside the completed Dataset
to replay it. Keep one server process per workspace. Closing or refreshing a
page leaves Stream and Recording under server ownership.

The application keeps a bounded raw display window and produces min/max
envelopes for Live and Replay. The HTTP adapter returns the multi-channel
metadata described in master section 8.10.1 and resolves its short-lived
`values_ref` to per-channel summaries from section 8.6.2. These existing
structures serve different layers in this implementation. The final
DisplayFrame transport encoding remains open. Display polling is bounded;
the complete section 6.4 security suite remains separate work.

Browser end-to-end test:

```sh
npm ci --prefix tests/web
npx --prefix tests/web playwright install chromium
npm --prefix tests/web test
```

CI executes the existing Dataset suite, the HTTP and DisplayFrame tests,
and the browser flow on Windows and Ubuntu. Those checks do not constitute
the target-machine throughput benchmark.

## Dataset Inspector and Analysis Workbench

Open **分析** from the Monitor header or visit
`http://127.0.0.1:8765/workbench/` after starting the same local service.
Open a completed Dataset to verify its Manifest and Chunk integrity,
inspect time and channel metadata, and page through original sample values
and quality codes. Original samples remain read-only.

The time-domain tool reports population variance and standard deviation,
absolute peak, peak-to-peak, RMS, and min/max. It includes only quality code 0
with finite values. A three-standard-deviation outlier count is descriptive.
The FFT uses a contiguous valid window, optional mean removal, and a periodic
Hann, Hamming, or rectangular window. Interior one-sided bins are doubled;
DC and Nyquist are not. Amplitude corrects for coherent gain. The periodogram
uses the sampling rate and sum of squared window weights, in channel units
squared per Hz. Harmonics are nearest detected peaks above a relative
amplitude threshold; noise floor is the median remaining PSD after excluding
DC and neighborhoods of the dominant and detected harmonic peaks.
Comparison pairs samples by relative offset from the selected interval starts,
requires equal sampling periods, and reports pairwise-valid Pearson r.

Analyses are capped at 32,768 samples per selection and NFFT at 8,192.
Results and input snapshots are saved separately in the workspace, including
Dataset ID, Manifest Hash, channel, sample interval, parameters, algorithm
version, task ID and correlation ID. Open a saved run or export its JSON
with the referenced spectrum. Spectrum pages are limited to 512 bins.
The browser displays bounded envelopes using the same waveform renderer as Monitor.

## TASK-004 Task Engine + Artifact & Report

Creating an analysis returns `202` with a Task. The Task Engine owns Attempt /
Lease fencing, cancel for queued work, and a Transactional Outbox for
`task.succeeded` / `task.failed` / `artifact.created`. Workers claim through
the engine; late leases cannot overwrite a newer attempt. Analysis reads the
completed Dataset with the frozen Manifest Hash, then Artifact Service alone
stages, hashes and atomically commits the result JSON.

`POST /api/v1/projects/{id}/reports` creates an `artifact.create_report` Task.
The report renderer copies measurement inputs and computed metrics from a
complete analysis Artifact, keeps AI interpretation empty, and rejects hash
mismatches. Open Artifacts by ID.

## TASK-005 SSE + Task Center

`POST /api/v1/events/tickets` issues a one-time short-lived SSE Ticket bound to
the Session and Project. `GET /api/v1/events/stream` accepts the Ticket via
`X-Event-Ticket` (never in the URL), replays Outbox events from `Last-Event-ID`,
and returns `EVENT_CURSOR_EXPIRED` when the cursor is outside retention.
`GET /api/v1/tasks` lists Tasks with cursor pagination. The Monitor and Analysis
headers open a Task Center drawer that refreshes from Task API after SSE hints;
cancel submits a request and waits for the authoritative Task status.

The final DisplayFrame transport encoding, the full local API security suite,
the target-machine benchmark and Workspace layout restore remain at later gates.

## Render preview

The local command does not change. A Render service runs the same process from `Dockerfile`: it builds the React workbench, then starts `python -m servobuddy.web_server`. The workspace is `/var/data` on a persistent disk, so imported CSV, datasets, derived signals, and analysis results remain after a restart. Hardware adapters are not started.

Render console, done in the account that will pay for the disk:

1. Push this branch. In GitHub, the repository variable `SERVOBUDDY_PREVIEW_BRANCH` is the branch to deploy. The matching `branch` in `render.yaml` is `cursor/browser-analysis-1307`; change both together when the preview branch changes.
2. Render → New → Blueprint. Connect GitHub `YgangXu/ServoBuddy` and select this branch so Render reads `render.yaml`. Apply the blueprint. The service name is `servobuddy-preview`, region Singapore, plan Starter. A free instance cannot attach the disk, and its filesystem is wiped on every deploy.
3. Environment → `SERVOBUDDY_ACCESS_PASSWORD`: set a password. Do not commit it. Save and redeploy once.
4. Account Settings → API Keys → create a key. GitHub repository secrets: `RENDER_API_KEY` is that key, `RENDER_SERVICE_ID` is the service id on the Render service page (`srv-...`).
5. Leave Auto-Deploy off. The workflow `.github/workflows/deploy-render.yml` runs only after it is on `main`. A push to the preview branch deploys that commit only when the Ubuntu and Windows checks both succeed.
6. Open the Render URL, enter the password, then open `/workbench/`. The bar shows `预览 <branch> · <commit>`. The same line is on the monitor at `/`.

`GET /api/v1/health` stays open for Render's health check and returns only status, branch, and commit.
