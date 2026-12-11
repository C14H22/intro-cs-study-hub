import sqlite3

import init_db
from scripts.remove_demo_questions import remove_demo


def test_demo_cleanup_backups_and_preserves_formal_history(tmp_path):
    path = tmp_path / 'quiz.db'
    with init_db.connect(path) as conn:
        init_db.init_schema(conn)
        formal = next(iter(init_db.load_all_files().values()))
        init_db.import_file(conn, 'formal', formal, set(), {})
        formal_id = conn.execute('SELECT id FROM questions LIMIT 1').fetchone()[0]
        conn.execute("INSERT INTO submissions(id,question_id,answer,correct) VALUES(900,?,'A',1)", (formal_id,))
        conn.execute("INSERT INTO chapters(code,title) VALUES('demo','旧版演示')")
        chapter_id = conn.execute("SELECT id FROM chapters WHERE code='demo'").fetchone()[0]
        conn.execute("INSERT INTO questions(ext_id,chapter_id,stem) VALUES('legacy-demo',?,'sample')", (chapter_id,))
        demo_id = conn.execute("SELECT id FROM questions WHERE ext_id='legacy-demo'").fetchone()[0]
        conn.execute("INSERT INTO submissions(id,question_id,answer,correct) VALUES(901,?,'A',1)", (demo_id,))
        original = conn.execute('SELECT * FROM submissions WHERE id=900').fetchone()
    result = remove_demo(path)
    assert result['removed'] == 1
    with sqlite3.connect(result['backup']) as backup:
        assert backup.execute('SELECT COUNT(*) FROM submissions').fetchone()[0] == 2
    with sqlite3.connect(path) as conn:
        assert conn.execute("SELECT COUNT(*) FROM chapters WHERE code='demo'").fetchone()[0] == 0
        assert conn.execute('SELECT * FROM submissions WHERE id=900').fetchone() == original
        assert conn.execute('PRAGMA foreign_key_check').fetchall() == []
    assert remove_demo(path) == {'removed': 0, 'backup': None}


def test_default_sources_only_contain_formal_bank(client):
    assert sum(len(d['questions']) for d in init_db.load_all_files().values()) == 832
    assert all(d['chapter']['code'] != 'demo' for d in init_db.load_all_files().values())
    assert client.get('/quiz/api/health').json['questions'] == 832
    assert 'demo' not in {c['code'] for c in client.get('/quiz/api/chapters').json['chapters']}
