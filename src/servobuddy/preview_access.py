"""Optional password gate and deploy identity for a public preview host.

Local runs leave SERVOBUDDY_ACCESS_PASSWORD unset. The existing session
bootstrap is unchanged. A Render preview sets the password so the HTML
bootstrap token is not handed to every visitor.
"""

from __future__ import annotations

import hashlib
import hmac
import os
import re
from pathlib import Path

COOKIE = "sb_access"
_COOKIE_MESSAGE = b"servobuddy-preview-access"


def access_password(explicit: str = "") -> str:
    return (explicit or os.environ.get("SERVOBUDDY_ACCESS_PASSWORD") or "").strip()


def cookie_token(password: str) -> str:
    return hmac.new(password.encode(), _COOKIE_MESSAGE, hashlib.sha256).hexdigest()


def passwords_match(supplied: str, expected: str) -> bool:
    if not supplied or not expected:
        return False
    return hmac.compare_digest(
        hashlib.sha256(supplied.encode()).digest(),
        hashlib.sha256(expected.encode()).digest(),
    )


def cookie_matches(cookie_header: str, password: str) -> bool:
    if not password:
        return True
    expected = cookie_token(password)
    for part in (cookie_header or "").split(";"):
        name, separator, value = part.strip().partition("=")
        if separator and name == COOKIE and hmac.compare_digest(value, expected):
            return True
    return False


def set_cookie_header(password: str, *, secure: bool) -> str:
    pieces = [
        f"{COOKIE}={cookie_token(password)}",
        "Path=/",
        "HttpOnly",
        "SameSite=Lax",
        "Max-Age=28800",
    ]
    if secure:
        pieces.append("Secure")
    return "; ".join(pieces)


def _checkout_identity() -> tuple[str, str]:
    """Read the local checkout when deploy env vars are unset. No shell."""
    git = Path(__file__).resolve().parents[2] / ".git"
    try:
        head = (git / "HEAD").read_text(encoding="utf-8").strip()
    except OSError:
        return "", ""
    branch = ""
    commit = head
    if head.startswith("ref:"):
        ref = head[4:].strip()
        if ref.startswith("refs/heads/"):
            branch = ref[len("refs/heads/"):]
        try:
            commit = (git / ref).read_text(encoding="utf-8").strip()
        except OSError:
            commit = ""
            try:
                for line in (git / "packed-refs").read_text(encoding="utf-8").splitlines():
                    parts = line.split()
                    if len(parts) == 2 and parts[1] == ref:
                        commit = parts[0]
                        break
            except OSError:
                commit = ""
    if not re.fullmatch(r"[0-9a-fA-F]{7,64}", commit):
        commit = ""
    return commit, branch


def _ci_branch() -> str:
    """GitHub Actions checks out a detached HEAD, so the branch is in the event env."""
    head = (os.environ.get("GITHUB_HEAD_REF") or "").strip()
    if head:
        return head
    ref = (os.environ.get("GITHUB_REF") or "").strip()
    if ref.startswith("refs/heads/"):
        return ref[len("refs/heads/"):]
    name = (os.environ.get("GITHUB_REF_NAME") or "").strip()
    if name and "/" not in name:
        return name
    return ""


def deployment_info() -> dict[str, str]:
    commit = os.environ.get("RENDER_GIT_COMMIT") or os.environ.get("SERVOBUDDY_GIT_COMMIT") or ""
    branch = os.environ.get("RENDER_GIT_BRANCH") or os.environ.get("SERVOBUDDY_GIT_BRANCH") or ""
    if not commit or not branch:
        checkout_commit, checkout_branch = _checkout_identity()
        commit = commit or checkout_commit
        branch = branch or checkout_branch or _ci_branch()
    if not re.fullmatch(r"[0-9a-fA-F]{7,64}", commit):
        commit = ""
    branch = re.sub(r"[^A-Za-z0-9._/-]", "", branch)[:80]
    return {"commit": commit, "branch": branch}


def banner_markup(info: dict[str, str] | None = None) -> bytes:
    shown = info if info is not None else deployment_info()
    commit = shown.get("commit") or ""
    if not commit:
        return b""
    branch = shown.get("branch") or "preview"
    text = f"预览 {branch} · {commit[:12]}"
    return (
        f'<p id="sb-deploy" style="margin:0;padding:0.35rem 0.8rem;'
        f'background:#f4f7fb;color:#243044;font:13px/1.4 sans-serif">{text}</p>'
    ).encode()


LOGIN_PAGE = """<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>ServoBuddy 预览</title>
</head>
<body style="font-family:sans-serif;max-width:28rem;margin:4rem auto;padding:0 1rem">
  <h1>ServoBuddy 预览</h1>
  <p>这个地址需要预览口令。口令只保存在服务环境变量里，不写入页面。</p>
  <!--banner-->
  <form method="post" action="/api/v1/access">
    <label>预览口令
      <input type="password" name="password" autocomplete="current-password" required>
    </label>
    <button type="submit">进入</button>
  </form>
  <p role="alert"><!--error--></p>
</body>
</html>
""".encode()


def login_page(*, failed: bool = False) -> bytes:
    page = LOGIN_PAGE.replace(b"<!--banner-->", banner_markup())
    if failed:
        page = page.replace(b"<!--error-->", "口令不正确".encode())
    return page
