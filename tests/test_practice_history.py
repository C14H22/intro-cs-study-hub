"""Practice snapshots are private and can be resumed after reconnecting."""
from flask import Flask

from auth import init_auth
from quiz.history import practice_history


def test_history_stores_drafts_and_completed_results_per_account(tmp_path):
    app = Flask(__name__, instance_path=str(tmp_path))
    init_auth(app)
    app.register_blueprint(practice_history)
    client = app.test_client()
    other = app.test_client()
    url = "/quiz/api/history"
    attempt_id = "1" * 32
    attempt_url = f"{url}/{attempt_id}"
    headers = {"X-CSRF-Token": "token"}

    assert client.get(url).status_code == 401
    for browser, username in ((client, "Student"), (other, "Other")):
        with browser.session_transaction() as session:
            session.update(account_name=username, account_csrf="token")

    snapshot = {
        "chapter": {"code": "ch01", "title": "数据存储"}, "title": "数据存储", "point": "", "kind": "essay",
        "questions": [{"id": 1}, {"id": 2}], "answers": ["第一行\n第二行", None], "results": [None, None],
        "current": 1, "locked": False, "complete": False, "updatedAt": 1700000000000,
    }
    first = "2" * 32
    draft = {"snapshot": snapshot, "revision": first}
    assert client.put(attempt_url, json=draft).status_code == 403
    assert client.put(attempt_url, json=draft, headers=headers).status_code == 200
    assert client.get(attempt_url).json == draft
    assert client.get(url).json["attempts"][0]["answered"] == 1
    assert other.get(url).json == {"attempts": []}
    assert other.get(attempt_url).status_code == 404

    snapshot.update(answers=["第一行\n第二行", "答案二"], locked=True, complete=True,
                    results=[{"submission_id": 1, "assessment": "mastered"}, {"submission_id": 2}])
    completed = {"snapshot": snapshot, "revision": "3" * 32, "inFlight": first}
    assert client.put(attempt_url, json=completed, headers=headers).status_code == 200
    assert client.put(attempt_url, json=completed, headers=headers).status_code == 200
    assert client.put(attempt_url, json=draft, headers=headers).status_code == 409
    assert client.get(attempt_url).json["snapshot"] == snapshot
    assert client.get(url).json["attempts"][0]["complete"] is True
    assert client.get(url).headers["Cache-Control"] == "no-store"
