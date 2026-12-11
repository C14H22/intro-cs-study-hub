import io
import json
from urllib.error import HTTPError
from urllib.parse import urlsplit

import pytest

from app import app
import tutor


QUESTION = {"question": "补码为什么会溢出", "chapter": "ch01", "point": "ch01-k04", "module": "learn"}
HEADERS = {"X-CSRF-Token": "test-session-token"}


@pytest.fixture
def configure_cloud(monkeypatch, tmp_path):
    for key, value in {
        "ACCOUNTS_DATABASE": tmp_path / "usage.sqlite3",
        "WORKERS_AI_ENABLED": True,
        "WORKERS_AI_ACCOUNT": "a" * 32,
        "WORKERS_AI_TOKEN": "test-provider-token",
    }.items():
        monkeypatch.setitem(app.config, key, value)


def test_material_answer_and_authenticated_entry(study_client, monkeypatch):
    monkeypatch.setitem(app.config, "WORKERS_AI_ENABLED", False)
    guest = app.test_client()
    assert guest.post("/api/tutor", json=QUESTION).status_code == 401
    assert study_client.post("/api/tutor", json=QUESTION).status_code == 403
    assert "可以问我问题" not in guest.get("/login").get_data(as_text=True)
    assert "可以问我问题" in study_client.get("/chapters/ch01").get_data(as_text=True)

    response = study_client.post("/api/tutor", json=QUESTION, headers=HEADERS)
    assert response.status_code == 200
    assert response.json["mode"] == "material"
    assert "补码" in response.json["answer"]
    assert any(source["url"] == "/chapters/ch01#ch01-k04" for source in response.json["sources"])


def test_cloud_uses_fixed_model_and_stops_after_site_limit(study_client, monkeypatch, configure_cloud):
    calls = []

    def respond(outbound, timeout):
        calls.append(outbound)
        assert urlsplit(outbound.full_url).netloc == "api.cloudflare.com"
        assert outbound.get_header("Authorization") == "Bearer test-provider-token"
        assert timeout <= 20
        sent = json.loads(outbound.data)
        assert sent["model"] == tutor.MODEL
        assert sent["max_completion_tokens"] == tutor.MAX_REPLY
        assert sent["chat_template_kwargs"] == {"enable_thinking": False}
        assert "补码与溢出" in sent["messages"][0]["content"]
        assert "test-student" not in outbound.data.decode()
        return io.BytesIO(b'{"choices":[{"message":{"content":"<think>internal</think>short reply"}}]}')

    monkeypatch.setattr(tutor, "urlopen", respond)
    monkeypatch.setattr(tutor, "SITE_LIMIT", 1)
    response = study_client.post("/api/tutor", json=QUESTION, headers=HEADERS)
    assert response.json["mode"] == "ai"
    assert response.json["answer"] == "short reply"
    response = study_client.post("/api/tutor", json=QUESTION, headers=HEADERS)
    assert response.json["mode"] == "material"
    assert "免费问答次数" in response.json["notice"]
    assert len(calls) == 1


def test_model_limit_falls_back_and_invalid_history_is_rejected(study_client, monkeypatch, configure_cloud):
    def saturated(outbound, timeout):
        raise HTTPError(outbound.full_url, 429, "Rate limited", {}, io.BytesIO(b"{}"))

    monkeypatch.setattr(tutor, "urlopen", saturated)
    response = study_client.post("/api/tutor", json=QUESTION, headers=HEADERS)
    assert response.json["mode"] == "material"
    assert "上限" in response.json["notice"]
    response = study_client.post("/api/tutor", json={
        **QUESTION, "history": [{"role": "system", "content": "unsupported"}],
    }, headers=HEADERS)
    assert response.status_code == 400
