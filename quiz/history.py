"""Persist each signed-in student's practice snapshots independently of the question bank."""
import json
import re
import secrets
import sqlite3
from contextlib import closing

from flask import Blueprint, current_app, jsonify, request, session

practice_history = Blueprint("practice_history", __name__, url_prefix="/quiz/api/history")
IDENTIFIER = re.compile(r"[a-f0-9]{32}")
KINDS = {"all", "single", "short_answer", "matching", "essay"}


def error(message, status):
    return jsonify(error={"message": message}), status


@practice_history.before_request
def authorize():
    if not session.get("account_name"):
        return error("请重新登录后查看或同步做题记录。", 401)
    if request.method == "PUT":
        token = session.get("account_csrf", "")
        submitted = request.headers.get("X-CSRF-Token", "")
        if not token or not secrets.compare_digest(token.encode(), submitted.encode()):
            return error("登录状态已更新，请刷新后同步做题记录。", 403)


@practice_history.after_request
def prevent_caching(response):
    response.headers["Cache-Control"] = "no-store"
    return response


def summarize(snapshot):
    if not isinstance(snapshot, dict):
        return None
    chapter = snapshot.get("chapter")
    updated_at = snapshot.get("updatedAt")
    kind = snapshot.get("kind")
    questions, answers, results = (snapshot.get(key) for key in ("questions", "answers", "results"))
    if (
        not isinstance(chapter, dict)
        or not all(isinstance(chapter.get(key), str) for key in ("code", "title"))
        or not isinstance(snapshot.get("title"), str)
        or not isinstance(snapshot.get("point"), str)
        or not isinstance(kind, str) or kind not in KINDS
        or type(updated_at) is not int or not 0 < updated_at <= 8640000000000000
        or not all(isinstance(items, list) for items in (questions, answers, results))
        or not 0 < len(questions) == len(answers) == len(results)
        or type(snapshot.get("current")) is not int or not 0 <= snapshot["current"] < len(questions)
        or type(snapshot.get("locked")) is not bool or type(snapshot.get("complete")) is not bool
        or any(answer is not None and not isinstance(answer, str) for answer in answers)
        or any(result is not None and not isinstance(result, dict) for result in results)
        or snapshot["complete"] and not all(isinstance(result, dict) for result in results)
    ):
        return None
    return {
        "title": snapshot["title"], "kind": kind, "updatedAt": updated_at,
        "answered": sum(bool(answer and answer.strip()) for answer in answers),
        "total": len(questions), "complete": snapshot["complete"],
    }


@practice_history.get("")
def list_attempts():
    with closing(sqlite3.connect(current_app.config["ACCOUNTS_DATABASE"])) as db:
        rows = db.execute(
            "SELECT id, summary FROM practice_attempts WHERE username_key = ? ORDER BY updated_at DESC",
            (session["account_name"].casefold(),),
        )
        return jsonify(attempts=[{"id": attempt_id, **json.loads(summary)} for attempt_id, summary in rows])


@practice_history.route("/<attempt_id>", methods=["GET", "PUT"])
def attempt(attempt_id):
    if not IDENTIFIER.fullmatch(attempt_id):
        return error("未找到这次练习。", 404)
    owner = session["account_name"].casefold()
    if request.method == "GET":
        with closing(sqlite3.connect(current_app.config["ACCOUNTS_DATABASE"])) as db:
            row = db.execute(
                "SELECT revision, snapshot FROM practice_attempts WHERE username_key = ? AND id = ?",
                (owner, attempt_id),
            ).fetchone()
        if row is None:
            return error("未找到这次练习。", 404)
        return jsonify(revision=row[0], snapshot=json.loads(row[1]))

    request.max_content_length = 32 * 1024 * 1024
    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        return error("做题记录格式无效。", 400)
    snapshot = data.get("snapshot")
    summary = summarize(snapshot)
    revision = data.get("revision")
    if summary is None or not isinstance(revision, str) or not IDENTIFIER.fullmatch(revision):
        return error("做题记录格式无效。", 400)

    with closing(sqlite3.connect(current_app.config["ACCOUNTS_DATABASE"])) as db, db:
        db.execute("BEGIN IMMEDIATE")
        row = db.execute(
            "SELECT revision FROM practice_attempts WHERE username_key = ? AND id = ?", (owner, attempt_id),
        ).fetchone()
        if row is not None:
            if row[0] == revision:
                return jsonify(revision=revision)
            if row[0] not in (data.get("base"), data.get("inFlight")):
                return error("这次练习有另一个已保存的版本。", 409)
        db.execute(
            """INSERT INTO practice_attempts VALUES (?, ?, ?, ?, ?, ?)
               ON CONFLICT (username_key, id) DO UPDATE SET
               revision = excluded.revision, updated_at = excluded.updated_at,
               summary = excluded.summary, snapshot = excluded.snapshot""",
            (owner, attempt_id, revision, summary["updatedAt"], json.dumps(summary), json.dumps(snapshot)),
        )
    return jsonify(revision=revision)
