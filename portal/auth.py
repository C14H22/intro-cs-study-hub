"""Community profiles share the existing course account and session."""
import sqlite3
from contextlib import closing
from functools import wraps

from flask import abort, current_app, g, redirect, request, url_for
from auth import account_key
from .db import ensure_ready, get_db


def current_user():
    if hasattr(g, 'portal_user'):
        return g.portal_user
    g.portal_user = None
    key = account_key()
    if not key:
        return None
    with closing(sqlite3.connect(current_app.config['ACCOUNTS_DATABASE'])) as db:
        db.row_factory = sqlite3.Row
        row = db.execute('SELECT username_key, username, nickname, role FROM accounts WHERE username_key=?', (key,)).fetchone()
    if row is None:
        return None
    ensure_ready()
    db = get_db()
    db.execute("""INSERT INTO users(account_key,username,display_name,role) VALUES(?,?,?,?)
                  ON CONFLICT(account_key) DO UPDATE SET username=excluded.username,
                  display_name=excluded.display_name, role=excluded.role""",
               (key, row['username'], row['nickname'] or row['username'], row['role']))
    db.commit()
    profile = db.execute('SELECT id, username, display_name, role FROM users WHERE account_key=?', (key,)).fetchone()
    g.portal_user = {**dict(profile), 'account_key': key}
    return g.portal_user


def is_admin():
    user = current_user()
    return bool(user and user['role'] == 'admin')


def login_required(view):
    @wraps(view)
    def wrapper(*args, **kwargs):
        if current_user() is None:
            return redirect(url_for('account.login', next=request.full_path))
        return view(*args, **kwargs)
    return wrapper


def admin_required(view):
    @wraps(view)
    def wrapper(*args, **kwargs):
        if current_user() is None:
            return redirect(url_for('account.login', next=request.full_path))
        if not is_admin():
            abort(403)
        return view(*args, **kwargs)
    return wrapper
