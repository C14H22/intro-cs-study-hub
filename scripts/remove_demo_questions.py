"""Back up the canonical database, then remove only the retired demo chapter."""
from datetime import datetime
from pathlib import Path
import argparse
import sqlite3
import sys

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
import init_db


def remove_demo(db_path):
    path = Path(db_path).resolve()
    if not path.is_file():
        raise FileNotFoundError(path)
    conn = init_db.connect(path)
    try:
        count = conn.execute("SELECT COUNT(*) FROM chapters WHERE code='demo'").fetchone()[0]
        if not count:
            return {'removed': 0, 'backup': None}
        directory = path.parent / '.backups'
        directory.mkdir(exist_ok=True)
        backup = directory / f"{path.stem}-before-demo-removal-{datetime.now():%Y%m%d-%H%M%S-%f}.sqlite3"
        with sqlite3.connect(backup) as target:
            conn.backup(target)
        with conn:
            removed = init_db.remove_demo_questions(conn)
            if conn.execute('PRAGMA foreign_key_check').fetchone():
                raise RuntimeError('数据库关联校验失败，清理已回滚')
        return {'removed': removed, 'backup': str(backup)}
    finally:
        conn.close()


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description='备份后清理旧版演示题，不重建数据库')
    parser.add_argument('--db', type=Path, default=ROOT / 'quiz.db')
    args = parser.parse_args()
    print(remove_demo(args.db))
