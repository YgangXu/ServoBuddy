"""Loopback HTTP adapter for the Web Monitor."""

import argparse
import base64
import json
import os
import re
import secrets
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from struct import pack
from urllib.parse import parse_qs, urlsplit
from uuid import uuid4

from . import outbox
from .analysis_job import JobError
from .display import MAX_MESSAGE_BYTES
from .gdb_symbols import decode_elf, read_symbols
from .probes import list_probes, read_target_name
from .errors import AppError
from .dataset import default_workspace_path
from .monitor_application import MonitorApplication
from .trace_application import TraceApplication
from .preview_access import (
    access_password,
    banner_markup,
    cookie_matches,
    deployment_info,
    login_page,
    passwords_match,
    set_cookie_header,
)
from .signal_analysis import AnalysisError


WEB = Path(__file__).resolve().parents[1] / "web"
WORKBENCH_DIST = WEB / "dist"
STATIC = {"/": ("index.html", "text/html"), "/monitor.css": ("monitor.css", "text/css"),
          "/monitor.js": ("monitor.js", "text/javascript"),
          "/waveformProjection.js": ("waveformProjection.js", "text/javascript"),
          "/waveform.js": ("waveform.js", "text/javascript"),
          "/task-center.js": ("task-center.js", "text/javascript"),
          "/task-center.css": ("task-center.css", "text/css")}
WORKBENCH_MIME = {
    ".html": "text/html",
    ".js": "text/javascript",
    ".css": "text/css",
    ".map": "application/json",
    ".svg": "image/svg+xml",
    ".png": "image/png",
    ".ico": "image/x-icon",
    ".woff2": "font/woff2",
}


def resolve_static(path):
    """Map URL paths to files under WEB. Serves the React /workbench/* bundle."""
    if path in STATIC:
        return STATIC[path]
    if path == "/workbench" or path == "/workbench/":
        index = WORKBENCH_DIST / "index.html"
        if index.is_file():
            return ("dist/index.html", "text/html")
        return None
    if path.startswith("/workbench/"):
        relative = path[len("/workbench/"):]
        if not relative or ".." in relative.split("/"):
            return None
        file = WORKBENCH_DIST / relative
        if file.is_file():
            mime = WORKBENCH_MIME.get(file.suffix.lower(), "application/octet-stream")
            return (f"dist/{relative}", mime)
    return None
DATASET_ID = r"[0-9a-f-]{36}"
TICKET_TTL_SECONDS = 30
MAX_SSE_STREAMS = 8
SSE_IDLE_SECONDS = 15
TASK_LIST_LIMIT = 50


class Server(ThreadingHTTPServer):
    def __init__(self, port, workspace, access_password=""):
        self.access_password = access_password
        self.app = None
        try:
            super().__init__(("0.0.0.0", port), Handler)
        except OSError as exc:
            raise OSError(
                f"Cannot bind 0.0.0.0:{port} ({exc}). "
                "On Windows this is often an excluded/reserved port; try --port 18080."
            ) from exc
        self.app = MonitorApplication(workspace)
        self.trace = TraceApplication(workspace)
        self.host_header = f"127.0.0.1:{self.server_port}"
        self.origin = f"http://{self.host_header}"
        self.tokens_lock = threading.Lock()
        self.bootstraps = {}
        self.sessions = {}
        self.tickets = {}
        self.sse_streams = 0
        self.closing = False

    def bootstrap(self):
        with self.tokens_lock:
            now = time.monotonic()
            self.bootstraps = {key: expiry for key, expiry in self.bootstraps.items() if expiry > now}
            if len(self.bootstraps) >= 128:
                self.bootstraps.pop(next(iter(self.bootstraps)))
            token = secrets.token_urlsafe(32)
            self.bootstraps[token] = now + 120
            return token

    def exchange(self, token):
        with self.tokens_lock:
            now = time.monotonic()
            expiry = self.bootstraps.pop(token, 0) if isinstance(token, str) else 0
            if expiry <= now:
                raise PermissionError("Invalid bootstrap token")
            self.sessions = {key: value for key, value in self.sessions.items()
                             if now - value[0] < 28800 and now - value[1] < 1800}
            if len(self.sessions) >= 128:
                self.sessions.pop(next(iter(self.sessions)))
            session = secrets.token_urlsafe(32)
            self.sessions[session] = (now, now)
            return session

    def authenticate(self, authorization):
        token = authorization.removeprefix("Bearer ") if authorization.startswith("Bearer ") else ""
        with self.tokens_lock:
            created, last = self.sessions.get(token, (0, 0))
            now = time.monotonic()
            if not created or now - created >= 28800 or now - last >= 1800:
                self.sessions.pop(token, None)
                raise PermissionError("Session missing or expired")
            self.sessions[token] = (created, now)
        return token

    def issue_ticket(self, session_token, project_id):
        if project_id != self.app.project_id:
            raise LookupError("Resource unavailable")
        with self.tokens_lock:
            now = time.monotonic()
            self.tickets = {key: value for key, value in self.tickets.items() if value[2] > now}
            if len(self.tickets) >= 128:
                self.tickets.pop(next(iter(self.tickets)))
            ticket = secrets.token_urlsafe(24)
            self.tickets[ticket] = (session_token, project_id, now + TICKET_TTL_SECONDS)
            expires_at = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(time.time() + TICKET_TTL_SECONDS))
            return {"ticket": ticket, "expires_at": expires_at, "project_id": project_id}

    def consume_ticket(self, ticket, session_token, project_id):
        with self.tokens_lock:
            now = time.monotonic()
            record = self.tickets.pop(ticket, None) if isinstance(ticket, str) else None
            if record is None:
                raise AppError(401, "SSE_TICKET_INVALID", "authentication", "SSE ticket missing or reused")
            bound_session, bound_project, expiry = record
            if expiry <= now:
                raise AppError(401, "SSE_TICKET_EXPIRED", "authentication", "SSE ticket expired")
            if bound_session != session_token or bound_project != project_id:
                raise AppError(403, "SSE_TICKET_SCOPE", "authorization", "SSE ticket scope rejected")

    def acquire_sse(self):
        with self.tokens_lock:
            if self.closing or self.sse_streams >= MAX_SSE_STREAMS:
                raise AppError(503, "SSE_CAPACITY", "resource_exhausted", "Too many SSE streams")
            self.sse_streams += 1

    def release_sse(self):
        with self.tokens_lock:
            self.sse_streams = max(0, self.sse_streams - 1)

    def server_close(self):
        self.closing = True
        outbox.wake()
        super().server_close()
        if self.app is not None:
            self.app.close()
        if getattr(self, "trace", None) is not None:
            self.trace.stop()


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *_):
        # Avoid logging request URLs or credentials.
        pass

    def respond(self, status, payload, content_type="application/json", headers=None, limit=MAX_MESSAGE_BYTES):
        body = json.dumps(payload, separators=(",", ":")).encode() if not isinstance(payload, bytes) else payload
        if len(body) > limit:
            raise ValueError("Response exceeds display message limit")
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("Content-Security-Policy",
                         "default-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'")
        for name, value in (headers or {}).items():
            self.send_header(name, value)
        self.end_headers()
        self.wfile.write(body)

    def error(self, status, code, category, message):
        self.respond(status, {"error": {"code": code, "category": category, "message": message,
                                         "retryable": status in (409, 503),
                                         "correlation_id": str(uuid4()), "details": {}}})

    def body(self, *, max_bytes=4096):
        size = int(self.headers.get("Content-Length", "0"))
        if not 0 <= size <= max_bytes:
            raise ValueError("Invalid request size")
        if not size:
            return {}
        if self.headers.get_content_type() != "application/json":
            raise ValueError("Expected JSON body")
        result = json.loads(self.rfile.read(size))
        if not isinstance(result, dict):
            raise ValueError("Expected a JSON object")
        return result

    def dispatch(self):
        server = self.server
        route = urlsplit(self.path)
        path = route.path
        get = self.command == "GET"
        if get and path in ("/api/v1/health", "/api/v1/ready"):
            info = deployment_info()
            self.respond(200, {"status": "ok", "commit": info["commit"], "branch": info["branch"]})
            return
        if server.access_password:
            if not get and path == "/api/v1/access":
                self.grant_access()
                return
            if not cookie_matches(self.headers.get("Cookie", ""), server.access_password):
                if get and not path.startswith("/api/"):
                    self.respond(200, login_page(), "text/html; charset=utf-8")
                    return
                self.error(401, "ACCESS_REQUIRED", "authentication", "需要预览口令")
                return
        if get and path in ("/analysis", "/analysis/"):
            self.send_response(302)
            self.send_header("Location", "/workbench/")
            self.send_header("Content-Length", "0")
            self.end_headers()
            return
        static = resolve_static(path)
        if get and static:
            name, mime = static
            payload = (WEB / name).read_bytes()
            if path in ("/", "/workbench", "/workbench/") or (
                path.startswith("/workbench/") and name.endswith("index.html")
            ):
                payload = payload.replace(b"BOOTSTRAP_TOKEN", server.bootstrap().encode())
                banner = banner_markup() if path == "/" else b""
                if banner and b"<body>" in payload:
                    payload = payload.replace(b"<body>", b"<body>" + banner, 1)
            charset = "" if mime.startswith(("image/", "font/", "application/octet-stream")) else "; charset=utf-8"
            # Static assets (especially the React workbench bundle) exceed DisplayFrame limits.
            self.respond(200, payload, f"{mime}{charset}", limit=16 * 1024 * 1024)
            return
        if not get and path == "/api/v1/session/exchange":
            self.respond(200, {"token": server.exchange(self.body().get("bootstrap_token"))})
            return
        session = server.authenticate(self.headers.get("Authorization", ""))
        app = server.app
        project = f"/api/v1/projects/{app.project_id}"
        source = f"/api/v1/datasources/{app.source.id}"
        if self.command == "DELETE":
            if match := re.fullmatch(rf"/api/v1/analysis-runs/({DATASET_ID})", path):
                result = app.jobs.discard_run(match[1])
                self.respond(200, result)
                return
            if match := re.fullmatch(rf"/api/v1/datasets/({DATASET_ID})", path):
                result = app.store.discard(match[1])
                self.respond(200, result)
                return
            self.error(404, "NOT_FOUND", "not_found", "Resource unavailable")
            return
        if get:
            if path == "/api/v1/events/stream":
                self.stream_events(session)
                return
            if path == "/api/v1/projects":
                result = [{"id": app.project_id, "name": "伺服实验项目"}]
            elif path == f"{project}/datasources":
                result = [{"id": app.source.id, "name": "Servo Simulator", "connected": app.connected}]
            elif path == f"{source}/variables":
                result = app.variables()
            elif path == "/api/v1/monitor/status":
                result = app.status()
            elif path == "/api/v1/probes":
                result = list_probes(parse_qs(route.query).get("kind", ["STLINK"])[0])
            elif path == "/api/v1/probes/target":
                query = parse_qs(route.query)
                result = read_target_name(query.get("kind", ["JLINK"])[0], query.get("serial", [""])[0])
            elif path == "/api/v1/trace/status":
                self.respond(200, server.trace.status(), limit=8 * 1024 * 1024)
                return
            elif app.stream and path == f"/api/v1/streams/{app.stream.id}":
                result = app.status()
            elif path == "/api/v1/monitor/frame":
                result = app.live_frame()
            elif path.startswith("/api/v1/monitor/buffers/"):
                result = app.frames.get(path.rsplit("/", 1)[-1])
                if result is None:
                    raise LookupError("Display buffer expired")
            elif path == f"{project}/datasets":
                result = app.datasets()
            elif path == "/api/v1/tasks":
                result = self.list_tasks(route.query)
            elif path == "/api/v1/workbench/runs":
                result = app.analysis.list_runs()
            elif match := re.fullmatch(rf"/api/v1/projects/({DATASET_ID})/analysis-runs", path):
                if match[1] != app.project_id:
                    raise LookupError("Resource unavailable")
                result = app.jobs.list_runs()
            elif match := re.fullmatch(rf"/api/v1/tasks/({DATASET_ID})", path):
                result = app.jobs.get_task(match[1])
            elif match := re.fullmatch(rf"/api/v1/analysis-runs/({DATASET_ID})", path):
                result = app.jobs.get_run(match[1])
            elif match := re.fullmatch(rf"/api/v1/artifacts/({DATASET_ID})(/content)?", path):
                if match[2]:
                    payload, media = app.jobs.read_content(match[1])
                    self.respond(200, payload, media, limit=100 * 1024 * 1024)
                    return
                result = app.jobs.get_artifact(match[1])
            elif match := re.fullmatch(rf"/api/v1/datasets/({DATASET_ID})/inspection", path):
                result = app.analysis.inspect(match[1])
            elif match := re.fullmatch(rf"/api/v1/workbench/runs/({DATASET_ID})(/series)?", path):
                if match[2]:
                    query = parse_qs(route.query)
                    result = app.analysis.get_series(match[1], int(query.get("offset", ["0"])[0]),
                                                     int(query.get("count", ["512"])[0]))
                else:
                    result = app.analysis.get_result(match[1])
            else:
                query = parse_qs(route.query)
                match = re.fullmatch(rf"/api/v1/datasets/({DATASET_ID})(/display|/cursor|/samples)?", path)
                if match:
                    dataset_id, action = match.groups()
                    if action == "/display":
                        result = app.replay_frame(dataset_id, int(query.get("first", ["-1"])[0]),
                                                  int(query.get("count", ["0"])[0]))
                    elif action == "/cursor":
                        result = app.exact_replay(dataset_id, int(query.get("index", ["-1"])[0]))
                    elif action == "/samples":
                        first = int(query.get("from_sample_index", ["-1"])[0])
                        count = int(query.get("sample_count", ["0"])[0])
                        channels, time_base, rows = app.replay_samples(
                            dataset_id, first, count, query.get("channel_ids", [""])[0],
                        )
                        payload = b"".join(pack("<fB", value, quality)
                                           for _, _, row in rows for value, quality in row)
                        self.respond(200, payload, "application/vnd.servobuddy.samples-v0", {
                            "X-First-Sample-Index": str(first),
                            "X-Sample-Count": str(len(rows)),
                            "X-Channel-Ids": ",".join(channels),
                            "X-Time-Base": json.dumps(time_base, separators=(",", ":")),
                        })
                        return
                    else:
                        result = app.replay_metadata(dataset_id)
                elif path == "/api/v1/monitor/times":
                    first = int(query.get("from_sample_index", ["-1"])[0])
                    count = int(query.get("sample_count", ["0"])[0])
                    self.respond(200, {"times_ns": app.live_times(first, count)}, limit=8 * 1024 * 1024)
                    return
                elif path == "/api/v1/monitor/samples":
                    first = int(query.get("from_sample_index", ["-1"])[0])
                    count = int(query.get("sample_count", ["0"])[0])
                    channels, time_base, rows = app.live_samples(
                        first, count, query.get("channel_ids", [""])[0],
                    )
                    payload = b"".join(pack("<fB", value, quality)
                                       for row in rows for value, quality in row)
                    self.respond(200, payload, "application/vnd.servobuddy.samples-v0", {
                        "X-First-Sample-Index": str(first),
                        "X-Sample-Count": str(len(rows)),
                        "X-Channel-Ids": ",".join(channels),
                        "X-Time-Base": json.dumps(time_base, separators=(",", ":")),
                    })
                    return
                elif path == "/api/v1/monitor/cursor":
                    if query.get("stream_id", [""])[0] != app.status()["stream_id"]:
                        raise LookupError("Stream changed")
                    result = app.exact_live(int(query.get("index", ["-1"])[0]))
                else:
                    raise LookupError("Resource unavailable")
        else:
            import_source_path = f"{project}/imports/sources"
            # Import registers raw bytes as base64 JSON; allow up to ~64 MiB decoded
            # (~89 MiB base64) plus a small JSON wrapper.
            large = path in (import_source_path, "/api/v1/elf/symbols", "/api/v1/probe/download")
            stream_start = path == f"{source}/streams"
            body = self.body(max_bytes=96 * 1024 * 1024 if large else 512 * 1024 if stream_start else 16384)
            if path == "/api/v1/elf/symbols":
                names = body.get("names")
                if names is not None and not isinstance(names, list):
                    raise ValueError("符号列表无效")
                self.respond(200, read_symbols(body.get("gdb_command"), decode_elf(body.get("elf_base64")), names))
                return
            if path == "/api/v1/events/tickets":
                project_id = body.get("project_id") or app.project_id
                self.respond(200, server.issue_ticket(session, project_id))
                return
            if path == f"{project}/analysis-runs":
                accepted = app.jobs.submit(body, self.headers.get("Idempotency-Key", ""))
                self.respond(202, accepted, headers={"Location": f"/api/v1/tasks/{accepted['task_id']}"})
                return
            if path == f"{project}/analysis-workflows":
                accepted = app.jobs.submit_workflow(body, self.headers.get("Idempotency-Key", ""))
                self.respond(202, accepted, headers={"Location": f"/api/v1/tasks/{accepted['task_id']}"})
                return
            if match := re.fullmatch(rf"/api/v1/analysis-runs/({DATASET_ID})/rerun", path):
                accepted = app.jobs.rerun(match[1], self.headers.get("Idempotency-Key", ""))
                self.respond(202, accepted, headers={"Location": f"/api/v1/tasks/{accepted['task_id']}"})
                return
            if path == f"{project}/reports":
                accepted = app.jobs.submit_report(body, self.headers.get("Idempotency-Key", ""))
                self.respond(202, accepted, headers={"Location": f"/api/v1/tasks/{accepted['task_id']}"})
                return
            if path == import_source_path:
                import base64
                filename = body.get("filename")
                encoded = body.get("content_base64")
                if not isinstance(filename, str) or not isinstance(encoded, str):
                    raise ValueError("filename and content_base64 are required")
                try:
                    content = base64.b64decode(encoded, validate=True)
                except Exception as exc:
                    raise ValueError("content_base64 is invalid") from exc
                self.respond(201, app.jobs.imports.register_source(filename=filename, content=content))
                return
            if match := re.fullmatch(
                rf"/api/v1/projects/({DATASET_ID})/imports/sources/({DATASET_ID})/probe", path,
            ):
                if match[1] != app.project_id:
                    raise LookupError("Resource unavailable")
                self.respond(200, app.jobs.imports.probe(match[2]))
                return
            if match := re.fullmatch(
                rf"/api/v1/projects/({DATASET_ID})/imports/sources/({DATASET_ID})/preview", path,
            ):
                if match[1] != app.project_id:
                    raise LookupError("Resource unavailable")
                self.respond(200, app.jobs.imports.preview(match[2], body.get("mapping")))
                return
            if match := re.fullmatch(
                rf"/api/v1/projects/({DATASET_ID})/imports/sources/({DATASET_ID})/map", path,
            ):
                if match[1] != app.project_id:
                    raise LookupError("Resource unavailable")
                self.respond(200, app.jobs.imports.map(match[2], body.get("mapping") or body))
                return
            if match := re.fullmatch(
                rf"/api/v1/projects/({DATASET_ID})/imports/sources/({DATASET_ID})/validate", path,
            ):
                if match[1] != app.project_id:
                    raise LookupError("Resource unavailable")
                self.respond(200, app.jobs.imports.validate(match[2], body.get("mapping") or body))
                return
            if match := re.fullmatch(
                rf"/api/v1/projects/({DATASET_ID})/imports/sources/({DATASET_ID})/commit", path,
            ):
                if match[1] != app.project_id:
                    raise LookupError("Resource unavailable")
                accepted = app.jobs.submit_import(
                    {"source_id": match[2], "mapping": body.get("mapping") or body},
                    self.headers.get("Idempotency-Key", ""),
                )
                self.respond(202, accepted, headers={"Location": f"/api/v1/tasks/{accepted['task_id']}"})
                return
            if match := re.fullmatch(rf"/api/v1/datasets/({DATASET_ID})/exports", path):
                accepted = app.jobs.submit_export(
                    {"dataset_id": match[1]},
                    self.headers.get("Idempotency-Key", ""),
                )
                self.respond(202, accepted, headers={"Location": f"/api/v1/tasks/{accepted['task_id']}"})
                return
            if match := re.fullmatch(rf"/api/v1/tasks/({DATASET_ID})/cancel", path):
                self.respond(202, app.jobs.cancel_task(match[1]))
                return
            if path == f"{project}/workbench/runs":
                self.respond(201, app.analysis.run(body))
                return
            if path == f"{source}/connect":
                app.connect()
            elif path == f"{source}/disconnect":
                app.disconnect()
            elif path == "/api/v1/trace/start":
                self.respond(200, server.trace.start(body), limit=8 * 1024 * 1024)
                return
            elif path == "/api/v1/trace/stop":
                self.respond(200, server.trace.stop(), limit=8 * 1024 * 1024)
                return
            elif path == "/api/v1/probe/write":
                self.respond(200, app.write_series(body))
                return
            elif path == "/api/v1/probe/erase":
                self.respond(200, app.erase_flash(body))
                return
            elif path == "/api/v1/probe/download":
                self.respond(200, app.download_flash(body))
                return
            elif path == f"{source}/streams":
                app.start_stream(body)
            elif match := re.fullmatch(rf"/api/v1/streams/({DATASET_ID})/stop", path):
                app.stop_stream(match[1])
            elif path == f"{project}/datasets":
                app.start_recording()
            elif match := re.fullmatch(rf"/api/v1/datasets/({DATASET_ID})/stop", path):
                app.stop_recording(match[1])
            else:
                raise LookupError("Resource unavailable")
            result = app.status()
        self.respond(200, result)

    def list_tasks(self, query):
        params = parse_qs(query)
        try:
            limit = int(params.get("limit", [str(TASK_LIST_LIMIT)])[0])
        except ValueError as exc:
            raise AppError(422, "REQUEST_REJECTED", "validation", "limit must be an integer") from exc
        if limit < 1 or limit > TASK_LIST_LIMIT:
            raise AppError(422, "REQUEST_REJECTED", "validation",
                           f"limit must be between 1 and {TASK_LIST_LIMIT}")
        cursor = params.get("cursor", [None])[0]
        before_created = None
        before_id = None
        if cursor:
            try:
                decoded = json.loads(base64.urlsafe_b64decode(cursor.encode()).decode())
                before_created, before_id = decoded["created_at"], decoded["task_id"]
            except Exception as exc:
                raise AppError(422, "INVALID_CURSOR", "validation", "Task list cursor is invalid") from exc
        rows = self.server.app.jobs.tasks.list_tasks(
            limit=limit + 1, before_created_at=before_created, before_task_id=before_id,
        )
        page = rows[:limit]
        next_cursor = None
        if len(rows) > limit:
            last = page[-1]
            next_cursor = base64.urlsafe_b64encode(json.dumps({
                "created_at": last["created_at"], "task_id": last["task_id"],
            }, separators=(",", ":")).encode()).decode()
        return {"items": page, "next_cursor": next_cursor}

    def stream_events(self, session):
        server = self.server
        app = server.app
        query = parse_qs(urlsplit(self.path).query)
        project_id = query.get("project_id", [app.project_id])[0]
        if project_id != app.project_id:
            raise LookupError("Resource unavailable")
        ticket = self.headers.get("X-Event-Ticket", "")
        server.consume_ticket(ticket, session, project_id)
        last_event = self.headers.get("Last-Event-ID") or query.get("last_event_id", [None])[0]
        try:
            after_seq = int(last_event) if last_event not in (None, "") else 0
        except ValueError as exc:
            raise AppError(422, "REQUEST_REJECTED", "validation", "Last-Event-ID must be an integer") from exc
        if after_seq < 0:
            raise AppError(422, "REQUEST_REJECTED", "validation", "Last-Event-ID must be non-negative")
        oldest = app.jobs.tasks.oldest_event_seq()
        if after_seq > 0 and oldest is not None and after_seq < oldest:
            raise AppError(409, "EVENT_CURSOR_EXPIRED", "conflict",
                           "SSE cursor is outside the retention window")
        server.acquire_sse()
        self.connection.settimeout(None)
        try:
            self.send_response(200)
            self.send_header("Content-Type", "text/event-stream; charset=utf-8")
            self.send_header("Cache-Control", "no-store")
            self.send_header("X-Content-Type-Options", "nosniff")
            self.send_header("Referrer-Policy", "no-referrer")
            self.send_header("Content-Security-Policy",
                             "default-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'")
            self.send_header("Connection", "close")
            self.end_headers()
            self.wfile.write(b": connected\n\n")
            self.wfile.flush()
            cursor = after_seq
            last_ping = time.monotonic()
            while not server.closing:
                try:
                    server.authenticate(self.headers.get("Authorization", ""))
                except PermissionError:
                    break
                events = app.jobs.tasks.read_events(after_seq=cursor, limit=50)
                for event in events:
                    frame = (
                        f"id: {event['seq']}\n"
                        f"event: {event['event_type']}\n"
                        f"data: {json.dumps(event, separators=(',', ':'), ensure_ascii=False)}\n\n"
                    ).encode()
                    self.wfile.write(frame)
                    self.wfile.flush()
                    cursor = event["seq"]
                    last_ping = time.monotonic()
                if time.monotonic() - last_ping >= SSE_IDLE_SECONDS:
                    self.wfile.write(b": keepalive\n\n")
                    self.wfile.flush()
                    last_ping = time.monotonic()
                if not outbox.wait(0.25):
                    continue
        finally:
            server.release_sse()

    def grant_access(self):
        supplied = self.form_password()
        password = self.server.access_password
        if not passwords_match(supplied, password):
            self.respond(401, login_page(failed=True), "text/html; charset=utf-8")
            return
        secure = self.headers.get("X-Forwarded-Proto", "").split(",")[0].strip() == "https"
        self.send_response(303)
        self.send_header("Location", "/workbench/")
        self.send_header("Set-Cookie", set_cookie_header(password, secure=secure))
        self.send_header("Content-Length", "0")
        self.send_header("Cache-Control", "no-store")
        self.end_headers()

    def form_password(self):
        size = int(self.headers.get("Content-Length", "0"))
        if not 0 <= size <= 4096:
            raise ValueError("Invalid request size")
        raw = self.rfile.read(size) if size else b""
        content_type = self.headers.get("Content-Type", "")
        if "application/json" in content_type:
            data = json.loads(raw or b"{}")
            if not isinstance(data, dict):
                raise ValueError("Expected a JSON object")
            return str(data.get("password", ""))
        return parse_qs(raw.decode(), keep_blank_values=True).get("password", [""])[0]

    def handle_api(self):
        path = urlsplit(self.path).path
        streaming = path == "/api/v1/events/stream" and self.command == "GET"
        if streaming:
            pass
        elif path == "/api/v1/elf/symbols" and self.command == "POST":
            self.connection.settimeout(120)
        elif path in ("/api/v1/probe/erase", "/api/v1/probe/download") and self.command == "POST":
            self.connection.settimeout(180)
        else:
            self.connection.settimeout(5)
        try:
            self.dispatch()
        except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError, TimeoutError):
            # Windows often raises ConnectionAbortedError (WinError 10053) when the
            # browser cancels a fetch; do not try to write another error response.
            pass
        except PermissionError:
            self.error(401, "INVALID_SESSION", "authentication", "Session missing or expired")
        except LookupError:
            self.error(404, "NOT_FOUND", "not_found", "Resource unavailable or expired")
        except (JobError, AppError) as exc:
            self.error(exc.status, exc.code, exc.category, str(exc))
        except AnalysisError as exc:
            self.error(409 if exc.code == "ANALYSIS_BUSY" else 422, exc.code,
                       "conflict" if exc.code == "ANALYSIS_BUSY" else "validation", str(exc))
        except ValueError as exc:
            self.error(422, "REQUEST_REJECTED", "validation", str(exc))
        except OSError as exc:
            if isinstance(exc, ConnectionError):
                return
            self.error(503, "STORAGE_UNAVAILABLE", "internal", "Storage operation failed")

    do_GET = handle_api
    do_POST = handle_api
    do_DELETE = handle_api


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--workspace",
        default=os.environ.get("SERVOBUDDY_WORKSPACE", str(default_workspace_path())),
        help="Workspace directory (Windows default: %%LOCALAPPDATA%%\\ServoBuddy\\workspace)",
    )
    parser.add_argument("--port", type=int, default=int(os.environ.get("PORT", "8765")))
    args = parser.parse_args()
    workspace = Path(args.workspace).expanduser().resolve()
    password = access_password()
    with Server(args.port, workspace, password) as server:
        print(f"ServoBuddy Monitor: {server.origin}", flush=True)
        print(f"Workspace: {workspace}", flush=True)
        if password:
            print("Preview access password: enabled", flush=True)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass


if __name__ == "__main__":
    main()
