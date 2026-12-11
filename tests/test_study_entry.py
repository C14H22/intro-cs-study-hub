"""Course entry through registration, existing accounts, and module links."""
import re
import sqlite3

from flask import Flask
from werkzeug.security import generate_password_hash

from app import app as website
from auth import init_auth


def token(client, path):
    html = client.get(path).get_data(as_text=True)
    return re.search(r'name="csrf_token" value="([^"]+)"', html)[1]


def test_registration_opens_study_home_and_old_accounts_can_return(tmp_path, monkeypatch):
    password = "example-password-123"
    accounts_path = tmp_path / "accounts.sqlite3"
    with sqlite3.connect(accounts_path) as db:
        db.execute("CREATE TABLE accounts (username_key TEXT PRIMARY KEY, username TEXT NOT NULL, password_hash TEXT NOT NULL)")
        db.execute("INSERT INTO accounts VALUES (?, ?, ?)", ("existing", "Existing", generate_password_hash(password)))
    isolated = Flask(__name__, instance_path=str(tmp_path))
    init_auth(isolated)
    monkeypatch.setitem(website.config, "ACCOUNTS_DATABASE", accounts_path)
    client = website.test_client()

    welcome = client.get("/")
    assert b'href="/study"' in welcome.data
    assert b'class="study-module-grid"' not in welcome.data
    assert client.get("/study").location == "/login"
    response = client.post("/register", data={
        "csrf_token": token(client, "/register"), "username": "new-student",
        "nickname": "像素同学", "password": password, "password_confirmation": password,
    })
    assert response.location == "/study"
    landing = client.get("/study").get_data(as_text=True)
    assert "你好，像素同学" in landing
    assert all(f'href="{path}"' in landing for path in ("/chapters", "/slides", "/quiz"))
    assert 'href="/quiz?history=1"' in landing
    assert client.get("/chapters/ch01").status_code == 200
    assert client.post("/logout", data={"csrf_token": token(client, "/study")}).location == "/"

    target = "/quiz?chapter_id=ch01&knowledge_id=ch01-k04&type=all"
    assert client.get(target).location == "/login"
    response = client.post("/login", data={
        "csrf_token": token(client, "/login"), "username": "existing", "password": password,
    })
    assert response.location == target
    assert "你好，Existing" in client.get("/study").get_data(as_text=True)
