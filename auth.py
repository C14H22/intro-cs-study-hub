"""Local course accounts with hashed passwords and Flask sessions."""
import os
import re
import secrets
import sqlite3
from contextlib import closing
from pathlib import Path
from unicodedata import normalize

from flask import Blueprint, abort, current_app, flash, get_flashed_messages, redirect, render_template, request, session, url_for
from werkzeug.security import check_password_hash, generate_password_hash

account = Blueprint("account", __name__)
USERNAME = re.compile(r"[a-zA-Z0-9_.\-\u4e00-\u9fff]{3,32}")
DUMMY_HASH = generate_password_hash(secrets.token_urlsafe(32))


def init_auth(app):
    instance = Path(app.instance_path)
    instance.mkdir(parents=True, exist_ok=True)
    app.config.setdefault("ACCOUNTS_DATABASE", instance / "accounts.sqlite3")
    with closing(sqlite3.connect(app.config["ACCOUNTS_DATABASE"])) as db, db:
        db.executescript("""
            CREATE TABLE IF NOT EXISTS accounts (
                username_key TEXT PRIMARY KEY,
                username TEXT NOT NULL,
                password_hash TEXT NOT NULL,
                nickname TEXT NOT NULL DEFAULT ''
            );
            CREATE TABLE IF NOT EXISTS auth_settings (
                key TEXT PRIMARY KEY,
                value TEXT NOT NULL
            );
        """)
        db.execute("BEGIN IMMEDIATE")
        columns = {column[1] for column in db.execute("PRAGMA table_info(accounts)")}
        if "nickname" not in columns:
            db.execute("ALTER TABLE accounts ADD COLUMN nickname TEXT NOT NULL DEFAULT ''")

        if "role" not in columns:
            db.execute("ALTER TABLE accounts ADD COLUMN role TEXT NOT NULL DEFAULT 'user'")

        secret_key = os.environ.get("CS_STUDY_SECRET_KEY")
        if not secret_key:
            db.execute(
                "INSERT OR IGNORE INTO auth_settings VALUES ('session_key', ?)",
                (secrets.token_hex(32),),
            )
            secret_key = db.execute("SELECT value FROM auth_settings WHERE key = 'session_key'").fetchone()[0]

    app.config.update(
        SECRET_KEY=secret_key,
        SESSION_COOKIE_NAME="cs_study_session",
        SESSION_COOKIE_HTTPONLY=True,
        SESSION_COOKIE_SAMESITE="Lax",
        SESSION_COOKIE_SECURE=os.environ.get("CS_STUDY_HTTPS") == "1",
    )
    app.register_blueprint(account)
    import click

    @app.cli.command("set-admin")
    @click.argument("username")
    def set_admin(username):
        """Grant an existing local account administrator access."""
        key = normalize("NFKC", username).strip().casefold()
        with closing(sqlite3.connect(app.config["ACCOUNTS_DATABASE"])) as db, db:
            result = db.execute("UPDATE accounts SET role='admin' WHERE username_key=?", (key,))
        if not result.rowcount:
            raise click.ClickException("账号不存在，请先在网站注册。")
        click.echo("已将该本地账号设为管理员。")


@account.before_request
def validate_form():
    if request.method == "POST":
        request.max_content_length = 16 * 1024
        token = session.get("account_csrf", "")
        submitted = request.form.get("csrf_token", "")
        if not token or not secrets.compare_digest(token.encode(), submitted.encode()):
            if request.endpoint in {"account.login", "account.register"}:
                if session.get("account_name"):
                    return redirect(url_for("study_index"), code=303)
                flash("表单已过期，请重新填写后提交。", "account_form")
                return redirect(url_for(request.endpoint), code=303)
            abort(400, description="页面已过期，请刷新后重试。")


@account.after_request
def prevent_form_caching(response):
    response.headers["Cache-Control"] = "no-store"
    return response


def show_form(register, username="", error=None, status=200, *, nickname=""):
    if "account_csrf" not in session:
        session["account_csrf"] = secrets.token_urlsafe(32)
    if request.method == "GET":
        messages = get_flashed_messages(category_filter=["account_form"])
        error = error or (messages[-1] if messages else None)
    return render_template(
        "account.html", register=register, username=username, nickname=nickname, error=error,
    ), status


def safe_destination(value):
    from urllib.parse import urlsplit
    if not isinstance(value, str) or len(value) > 1024 or "\\" in value or any(ord(c) < 32 for c in value):
        return None
    parsed = urlsplit(value)
    if parsed.scheme or parsed.netloc or not value.startswith("/") or value.startswith("//"):
        return None
    return value


def account_key():
    name = session.get("account_name", "")
    return normalize("NFKC", name).strip().casefold() if isinstance(name, str) and name else None


def sign_in(username, nickname):
    destination = safe_destination(session.get("study_destination")) or url_for("study_index")
    session.clear()
    session["account_name"] = username
    session["account_nickname"] = nickname or username
    session["account_csrf"] = secrets.token_urlsafe(32)
    return redirect(destination, code=303)


@account.route("/register", methods=["GET", "POST"])
def register():
    if session.get("account_name"):
        return redirect(url_for("study_index"))
    if request.method == "GET":
        return show_form(register=True)

    username = normalize("NFKC", request.form.get("username", "")).strip()
    nickname = request.form.get("nickname", "").strip()
    password = request.form.get("password", "")
    if not USERNAME.fullmatch(username):
        return show_form(True, username[:32], "用户名须为 3–32 个字符，可用中文、字母、数字、下划线、连字符和点。", 400, nickname=nickname[:24])
    if not 1 <= len(nickname) <= 24 or not nickname.isprintable():
        return show_form(True, username, "请输入 1–24 个字符的昵称。", 400, nickname=nickname[:24])
    if not 12 <= len(password) <= 128:
        return show_form(True, username, "请输入 12–128 个字符的密码。", 400, nickname=nickname)
    if password != request.form.get("password_confirmation"):
        return show_form(True, username, "两次输入的密码不一致。", 400, nickname=nickname)

    password_hash = generate_password_hash(password)
    with closing(sqlite3.connect(current_app.config["ACCOUNTS_DATABASE"])) as db, db:
        result = db.execute(
            "INSERT INTO accounts (username_key, username, password_hash, nickname) VALUES (?, ?, ?, ?) "
            "ON CONFLICT(username_key) DO NOTHING",
            (username.casefold(), username, password_hash, nickname),
        )
        created = result.rowcount == 1
    if not created:
        return show_form(True, username, "这个用户名已被使用，请换一个。", 409, nickname=nickname)
    return sign_in(username, nickname)


@account.route("/login", methods=["GET", "POST"])
def login():
    if session.get("account_name"):
        return redirect(url_for("study_index"))
    if request.method == "GET":
        target = safe_destination(request.args.get("next"))
        if target:
            session["study_destination"] = target
        return show_form(register=False)

    username = normalize("NFKC", request.form.get("username", "")).strip()
    password = request.form.get("password", "")
    if not USERNAME.fullmatch(username) or not 12 <= len(password) <= 128:
        return show_form(False, username[:32], "用户名或密码有误。", 401)

    with closing(sqlite3.connect(current_app.config["ACCOUNTS_DATABASE"])) as db:
        row = db.execute(
            "SELECT username, password_hash, nickname FROM accounts WHERE username_key = ?",
            (username.casefold(),),
        ).fetchone()
    if check_password_hash(row[1] if row else DUMMY_HASH, password) and row:
        return sign_in(row[0], row[2])
    return show_form(False, username, "用户名或密码有误。", 401)


@account.post("/logout")
def logout():
    session.clear()
    return redirect(url_for("home"), code=303)
