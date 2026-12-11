"""数据库连接管理：每个请求一个连接，请求结束自动关闭。"""
import sqlite3
from datetime import datetime
from pathlib import Path

from flask import current_app, g

# 默认库路径：应用根目录（quiz 包的上一层）下的 quiz.db
DEFAULT_DB = str(Path(__file__).resolve().parent.parent / "quiz.db")


def get_db():
    """获取当前请求的数据库连接。

    路径优先取 current_app.config["DATABASE"]，便于测试用临时库覆盖。
    """
    if "db" not in g:
        db_path = current_app.config.get("DATABASE", DEFAULT_DB)
        conn = sqlite3.connect(db_path)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA foreign_keys = ON;")
        g.db = conn
    return g.db


def close_db(exc=None):
    db = g.pop("db", None)
    if db is not None:
        db.close()


def upgrade_submission_owners(conn):
    columns = {row[1] for row in conn.execute('PRAGMA table_info(submissions)')}
    if columns and 'user_key' not in columns:
        conn.execute('ALTER TABLE submissions ADD COLUMN user_key TEXT')
    if columns:
        conn.execute('CREATE INDEX IF NOT EXISTS idx_submissions_owner_question ON submissions(user_key,question_id,id)')
    conn.commit()


def migrate_database(app):
    """Back up once before adding ownership; old records remain unassigned."""
    path = Path(app.config.get('DATABASE', DEFAULT_DB))
    if not path.is_file():
        return
    with sqlite3.connect(path) as conn:
        columns = {row[1] for row in conn.execute('PRAGMA table_info(submissions)')}
        if columns and 'user_key' not in columns:
            destination = Path(app.root_path)/'.backups'
            destination.mkdir(exist_ok=True)
            backup = destination/('quiz-before-user-ownership-'+datetime.now().strftime('%Y%m%d-%H%M%S-%f')+'.sqlite3')
            with sqlite3.connect(backup) as target:
                conn.backup(target)
        upgrade_submission_owners(conn)
