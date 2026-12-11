"""站点内容库：连接管理 + 首次初始化 + 示例数据。

数据库默认落在 Flask instance 目录（instance/community.db），与题库 quiz.db 分离。
测试或部署时可用 PORTAL_DATABASE 覆盖路径。
"""
import sqlite3
from pathlib import Path

from flask import current_app, g

SCHEMA = Path(__file__).with_name("schema.sql")

# 首次初始化时写入的示例内容；管理员登录后可在后台全部修改或删除。
DEFAULT_ZONES = [
    ("课程答疑", "课程概念、作业与实验的提问区，发帖前先看看置顶说明。", 10),
    ("组队自习", "找搭子、约自习、互相讲题。", 20),
    ("资源分享", "课件笔记、复习提纲、好用的工具。", 30),
]

DEFAULT_ANNOUNCEMENTS = [
    ("期末复习资料与题库更新说明", "important",
     "题库已同步至本学期课程范围：共 13 个课程章节与一个补充专题、832 道正式练习，包含单选、填空／简答、术语配对与综合应用。"
     "知识浏览页可逐章查看知识结构，题库页可按章节与知识点筛选。"),
    ("课程知识结构", "normal",
     "课程图谱显示章节与分组，知识点索引支持跨章节检索。进入章节后可切换导图与列表，并跳转课件或练习。"),
    ("交流区使用说明", "normal",
     "公共大区用于课程公共讨论；如需更细分的话题，可自行新建「小区」。"
     "请勿发布与课程无关的广告内容，违规帖子会被管理员删除。"),
]


def _database_path() -> str:
    configured = current_app.config.get("PORTAL_DATABASE")
    if configured:
        return configured
    instance = Path(current_app.instance_path)
    instance.mkdir(parents=True, exist_ok=True)
    return str(instance / "community.db")


def get_db() -> sqlite3.Connection:
    """每个请求一个连接，请求结束自动关闭。"""
    if "portal_db" not in g:
        Path(current_app.instance_path).mkdir(parents=True, exist_ok=True)
        conn = sqlite3.connect(_database_path())
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA foreign_keys = ON;")
        g.portal_db = conn
    return g.portal_db


def close_db(exc=None):
    conn = g.pop("portal_db", None)
    if conn is not None:
        conn.close()


def init_db(conn: sqlite3.Connection) -> None:
    """建表并写入示例数据；重复执行安全。"""
    conn.executescript(SCHEMA.read_text(encoding="utf-8"))
    columns = {row[1] for row in conn.execute('PRAGMA table_info(users)')}
    if 'account_key' not in columns:
        conn.execute('ALTER TABLE users ADD COLUMN account_key TEXT')
    conn.execute('CREATE UNIQUE INDEX IF NOT EXISTS ux_portal_account_key ON users(account_key)')
    _seed(conn)
    _course_schedule(conn)
    conn.commit()


def ensure_ready() -> None:
    """首次访问时初始化内容库（导入应用不产生副作用）。"""
    if current_app.config.get("PORTAL_READY"):
        return
    conn = get_db()
    init_db(conn)
    current_app.config["PORTAL_READY"] = True


def _seed(conn: sqlite3.Connection) -> None:
    """只在空库时写入示例数据。"""
    if conn.execute("SELECT 1 FROM site_settings WHERE key='initial_content_seeded'").fetchone():
        return
    admin_id = None

    if conn.execute("SELECT COUNT(*) FROM boards").fetchone()[0] == 0:
        conn.execute(
            "INSERT INTO boards(slug, name, description, kind, sort_order) VALUES(?,?,?,?,?)",
            ("lobby", "公共大区", "课程公共讨论区：通知讨论、概念辨析、学习经验都可以发在这里。", "lobby", 0),
        )
        for name, description, order in DEFAULT_ZONES:
            conn.execute(
                "INSERT INTO boards(slug, name, description, kind, created_by, sort_order) "
                "VALUES(?,?,?,?,?,?)",
                (f"zone-{order}", name, description, "zone", admin_id, order),
            )

    if conn.execute("SELECT COUNT(*) FROM announcements").fetchone()[0] == 0:
        for title, level, body in DEFAULT_ANNOUNCEMENTS:
            conn.execute(
                "INSERT INTO announcements(title, body, level, pinned, author_id) VALUES(?,?,?,?,?)",
                (title, body, level, 1 if level == "important" else 0, admin_id),
            )

    if conn.execute("SELECT COUNT(*) FROM posts").fetchone()[0] == 0 and admin_id:
        lobby = conn.execute("SELECT id FROM boards WHERE slug='lobby'").fetchone()
        if lobby:
            conn.execute(
                "INSERT INTO posts(board_id, user_id, title, body, pinned) VALUES(?,?,?,?,1)",
                (lobby[0], admin_id, "公共大区使用说明",
                 "这里是全站公共讨论区，发帖前请先搜索是否已有同类问题。\n"
                 "提问时写清楚章节、题号和你已经尝试过的思路，会更快得到回复。"),
            )
    conn.execute("INSERT OR IGNORE INTO site_settings VALUES('initial_content_seeded','1')")


def _course_schedule(conn):
    """Install the confirmed course dates once, keeping later admin edits intact."""
    key = 'confirmed_schedule_20261211'
    if conn.execute('SELECT 1 FROM site_settings WHERE key=?',(key,)).fetchone():
        return
    conn.execute("DELETE FROM exam_events WHERE title LIKE '【示例】%' AND note LIKE '示例安排%'")
    events = [
        ('小组汇报','2026-12-17','lecture'),
        ('小组汇报','2026-12-24','lecture'),
        ('提交大作业','2026-12-26','deadline'),
        ('期末考试','2027-01-03','exam'),
    ]
    for title, day, kind in events:
        if not conn.execute('SELECT 1 FROM exam_events WHERE title=? AND event_date=?',(title,day)).fetchone():
            conn.execute("INSERT INTO exam_events(title,event_date,event_time,kind,note) VALUES(?,?,'',?,'')",(title,day,kind))
    conn.execute('INSERT INTO site_settings VALUES(?,?)',(key,'1'))
