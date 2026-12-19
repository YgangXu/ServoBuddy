import json
import os
import re
import tempfile
import threading
import unittest
from http.client import HTTPConnection
from pathlib import Path
from urllib.parse import urlencode

from servobuddy.preview_access import _ci_branch, cookie_token, deployment_info, passwords_match
from servobuddy.web_server import Server


class PreviewAccessTests(unittest.TestCase):
    def setUp(self):
        directory = self.enterContext(tempfile.TemporaryDirectory())
        self.server = Server(0, directory, access_password="preview-secret")
        thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        thread.start()
        self.addCleanup(self.close, thread)

    def close(self, thread):
        self.server.shutdown()
        thread.join()
        self.server.server_close()

    def request(self, path, *, method="GET", body=None, headers=None, content_type=None):
        connection = HTTPConnection("127.0.0.1", self.server.server_port, timeout=3)
        request_headers = dict(headers or {})
        payload = None
        if isinstance(body, dict) and content_type is None:
            payload = json.dumps(body)
            request_headers["Content-Type"] = "application/json"
        elif body is not None:
            payload = body if isinstance(body, bytes) else body.encode()
            if content_type:
                request_headers["Content-Type"] = content_type
        try:
            connection.request(method, path, payload, request_headers)
            response = connection.getresponse()
            return response.status, dict(response.getheaders()), response.read()
        finally:
            connection.close()

    def test_password_gates_pages_and_keeps_health_open(self):
        status, _, page = self.request("/")
        self.assertEqual(status, 200)
        self.assertNotIn(b"servobuddy-bootstrap", page)
        status, headers, failed = self.request(
            "/api/v1/access",
            method="POST",
            body=urlencode({"password": "wrong"}),
            content_type="application/x-www-form-urlencoded",
        )
        self.assertEqual(status, 401)
        self.assertIn("口令不正确".encode(), failed)
        self.assertNotIn("Set-Cookie", headers)
        status, headers, _ = self.request(
            "/api/v1/access",
            method="POST",
            body={"password": "preview-secret"},
        )
        self.assertEqual(status, 303)
        self.assertEqual(headers["Location"], "/workbench/")
        cookie = headers["Set-Cookie"].split(";", 1)[0]
        self.assertEqual(cookie, f"sb_access={cookie_token('preview-secret')}")
        status, _, locked = self.request("/api/v1/projects")
        self.assertEqual(status, 401)
        self.assertEqual(json.loads(locked)["error"]["code"], "ACCESS_REQUIRED")
        status, _, opened = self.request("/", headers={"Cookie": cookie})
        self.assertEqual(status, 200)
        self.assertIsNotNone(re.search(rb'name="servobuddy-bootstrap" content="([^"]+)"', opened))
        health = json.loads(self.request("/api/v1/health")[2])
        self.assertEqual(health["status"], "ok")

    def test_commit_banner_uses_deploy_env(self):
        self.assertFalse(passwords_match("", "preview-secret"))
        self.assertTrue(passwords_match("preview-secret", "preview-secret"))
        previous = {name: os.environ.get(name) for name in ("SERVOBUDDY_GIT_COMMIT", "SERVOBUDDY_GIT_BRANCH")}
        os.environ["SERVOBUDDY_GIT_COMMIT"] = "a380abfb440f"
        os.environ["SERVOBUDDY_GIT_BRANCH"] = "cursor/browser-analysis-1307"
        try:
            self.assertEqual(deployment_info()["commit"], "a380abfb440f")
            status, _, page = self.request(
                "/",
                headers={"Cookie": f"sb_access={cookie_token('preview-secret')}"},
            )
            self.assertEqual(status, 200)
            self.assertIn(b"a380abfb440f", page)
            self.assertIn(b"cursor/browser-analysis-1307", page)
            health = json.loads(self.request("/api/v1/health")[2])
            self.assertEqual(health["commit"], "a380abfb440f")
        finally:
            for name, value in previous.items():
                if value is None:
                    os.environ.pop(name, None)
                else:
                    os.environ[name] = value

    def test_health_commit_falls_back_to_the_checkout(self):
        previous = {name: os.environ.get(name) for name in (
            "SERVOBUDDY_GIT_COMMIT", "SERVOBUDDY_GIT_BRANCH", "RENDER_GIT_COMMIT", "RENDER_GIT_BRANCH",
        )}
        for name in previous:
            os.environ.pop(name, None)
        try:
            head = Path(__file__).resolve().parents[1] / ".git" / "HEAD"
            if not head.exists():
                self.skipTest("checkout has no git metadata")
            info = deployment_info()
            self.assertRegex(info["commit"], r"^[0-9a-f]{40}$")
            self.assertTrue(info["branch"])
        finally:
            for name, value in previous.items():
                if value is None:
                    os.environ.pop(name, None)
                else:
                    os.environ[name] = value

    def test_ci_branch_reads_the_actions_ref(self):
        previous = {name: os.environ.get(name) for name in ("GITHUB_HEAD_REF", "GITHUB_REF", "GITHUB_REF_NAME")}
        try:
            os.environ["GITHUB_HEAD_REF"] = "cursor/remaining-viewer-align-1307"
            os.environ["GITHUB_REF"] = "refs/pull/55/merge"
            os.environ["GITHUB_REF_NAME"] = "55/merge"
            self.assertEqual(_ci_branch(), "cursor/remaining-viewer-align-1307")
            os.environ.pop("GITHUB_HEAD_REF")
            os.environ["GITHUB_REF"] = "refs/heads/cursor/remaining-viewer-align-1307"
            self.assertEqual(_ci_branch(), "cursor/remaining-viewer-align-1307")
        finally:
            for name, value in previous.items():
                if value is None:
                    os.environ.pop(name, None)
                else:
                    os.environ[name] = value
