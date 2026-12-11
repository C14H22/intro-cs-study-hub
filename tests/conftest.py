"""Fixtures for the isolated quiz API and signed-in learning pages."""
import sys
from pathlib import Path

import pytest
from flask import Flask

# 仓库根目录（tests/ 的上一层），确保能 import quiz 包与 init_db 模块
REPO_ROOT = Path(__file__).resolve().parent.parent
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))

from quiz import quiz_bp  # noqa: E402


@pytest.fixture
def app(tmp_path):
    db_path = tmp_path / "test_quiz.db"

    application = Flask(__name__)
    application.config["TESTING"] = True
    application.config["DATABASE"] = str(db_path)
    application.register_blueprint(quiz_bp)

    # 用真实 schema.sql + data/*.json 填充临时库（复用 init_db 的导入逻辑）
    import init_db as idb

    conn = idb.connect(str(db_path))
    idb.init_schema(conn)
    data = idb.load_all_files()
    errors = idb.validate(data)
    assert not errors, f"题库校验失败: {errors}"
    pre_existing = set()
    kp_map = {}
    for fp, doc in data.items():
        idb.import_file(conn, fp, doc, pre_existing, kp_map)
    conn.commit()
    conn.close()

    yield application

    # 连接由蓝图注册的 teardown_appcontext 关闭，这里无需额外处理


@pytest.fixture
def client(app):
    return app.test_client()


@pytest.fixture
def study_client():
    from app import app as website

    client = website.test_client()
    with client.session_transaction() as session:
        session["account_name"] = "test-student"
        session["account_csrf"] = "test-session-token"
    return client
