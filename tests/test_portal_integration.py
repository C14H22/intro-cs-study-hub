"""End-to-end boundaries: existing accounts, personal records, retry and community."""
import re
import sqlite3
from contextlib import closing

import pytest
from flask import session
from app import create_app
from portal.stats import collect


@pytest.fixture
def integrated(tmp_path):
    from quiz.db import DEFAULT_DB
    database=tmp_path/'quiz.db'
    with closing(sqlite3.connect(DEFAULT_DB)) as source, closing(sqlite3.connect(database)) as target:
        source.backup(target)
    application=create_app({'TESTING':True,'DATABASE':str(database),
        'ACCOUNTS_DATABASE':tmp_path/'accounts.db','PORTAL_DATABASE':str(tmp_path/'community.db')})
    application.config['WORKERS_AI_ENABLED']=False
    return application


def csrf(client,path='/study'):
    client.get(path)
    with client.session_transaction() as state:
        return state['account_csrf']


def register(app,name):
    client=app.test_client()
    token=csrf(client,'/register')
    response=client.post('/register',data={'csrf_token':token,'username':name,'nickname':name+'同学',
        'password':'course-test-password-123','password_confirmation':'course-test-password-123'})
    assert response.status_code==303
    assert response.location=='/study'
    return client


def post(client,path,**data):
    return client.post(path,json=data,headers={'X-CSRF-Token':csrf(client)})


def summary(app,name):
    with app.test_request_context('/'):
        session['account_name']=name
        return collect()


def automatic(client):
    questions=client.get('/quiz/api/chapters/ch01/questions?type=single').json['questions']
    return next(q for q in questions if q['grading_mode']=='automatic')


def test_personal_stats_and_wrong_retry_are_isolated(integrated):
    alice=register(integrated,'alice'); bob=register(integrated,'bob')
    assert summary(integrated,'alice')['answered']==0
    assert summary(integrated,'bob')['answered']==0
    assert summary(integrated,'alice')['question_total']==832
    question=automatic(alice)
    with sqlite3.connect(integrated.config['DATABASE']) as db:
        correct=db.execute('SELECT label FROM options WHERE question_id=? AND is_correct=1',(question['id'],)).fetchone()[0]
    wrong=next(o['label'] for o in question['options'] if o['label']!=correct)
    response=post(alice,'/quiz/api/submit',question_id=question['id'],answer=wrong,user_key='bob')
    assert response.json['correct'] is False
    assert summary(integrated,'alice')['wrong_count']==1
    assert summary(integrated,'bob')['answered']==0
    scoped=alice.get(f"/quiz/api/chapters/ch01/questions?mode=wrong&question_id={question['id']}").json
    assert [q['id'] for q in scoped['questions']]==[question['id']]
    assert not bob.get('/quiz/api/chapters/ch01/questions?mode=wrong').json['questions']
    counts=alice.get('/quiz/api/chapters?chapter_id=ch01&mode=wrong').json
    assert sum(t['question_count'] for t in counts['types'])==1
    html=alice.get('/wrongbook').get_data(as_text=True)
    assert f"question_id={question['id']}" in html and 'mode=wrong' in html
    assert post(alice,'/quiz/api/submit',question_id=question['id'],answer=correct).json['correct'] is True
    assert summary(integrated,'alice')['wrong_count']==0
    assert summary(integrated,'alice')['answered']==1
    assert summary(integrated,'alice')['graded']==2
    with sqlite3.connect(integrated.config['DATABASE']) as db:
        assert db.execute('SELECT user_key FROM submissions ORDER BY id DESC LIMIT 1').fetchone()[0]=='alice'
        assert db.execute('SELECT COUNT(*) FROM submissions WHERE user_key IS NULL').fetchone()[0]>0


def test_recent_learning_groups_five_points_and_counts_distinct_questions(integrated):
    import json
    from knowledge_map import knowledge_ids_for

    alice=register(integrated,'alice')
    with sqlite3.connect(integrated.config['DATABASE']) as db:
        candidates={}
        for qid,ext_id,code,metadata in db.execute('''SELECT q.id,q.ext_id,c.code,d.metadata_json
            FROM questions q JOIN chapters c ON c.id=q.chapter_id
            LEFT JOIN question_details d ON d.question_id=q.id ORDER BY q.id'''):
            pids=knowledge_ids_for(code,ext_id,json.loads(metadata or '{}'))
            if len(pids)==1:
                candidates.setdefault(pids[0],[]).append(qid)
        groups=[(pid,qids) for pid,qids in candidates.items() if len(qids)>1][:6]
        assert len(groups)==6
        for index,(_,qids) in enumerate(groups):
            db.execute('INSERT INTO submissions(question_id,answer,correct,user_key,created_at) VALUES(?,?,?,?,?)',
                (qids[0],'A',0,'alice',f'2026-12-11 10:00:0{index}'))
        pid,qids=groups[0]
        for qid in [qids[1],qids[0],qids[0]]:
            db.execute('INSERT INTO submissions(question_id,answer,correct,user_key,created_at) VALUES(?,?,?,?,?)',
                (qid,'A',1,'alice','2026-12-11 10:01:00'))
    recent=summary(integrated,'alice')['recent_points']
    assert [item['point'] for item in recent]==[groups[0][0]]+[pid for pid,_ in reversed(groups[1:])][:4]
    assert len(recent)==5 and recent[0]['answered']==2
    assert summary(integrated,'bob')['recent_points']==[]
    for route in ['/study','/overview']:
        html=alice.get(route).get_data(as_text=True)
        section=html.split('aria-labelledby="recent-title"',1)[1].split('</section>',1)[0]
        assert section.count('class="recent-item"')==5
        assert 'section-head__link' not in section
        assert f'knowledge_id={groups[0][0]}' in section


def test_latest_manual_review_and_ownership(integrated):
    alice=register(integrated,'alice'); bob=register(integrated,'bob')
    q=alice.get('/quiz/api/chapters/ch01/questions?type=short_answer').json['questions'][0]
    first=post(alice,'/quiz/api/submit',question_id=q['id'],answer='my explanation').json
    assert first['correct'] is None
    assert post(bob,'/quiz/api/self-review',submission_id=first['submission_id'],assessment='mastered').status_code==404
    assert post(alice,'/quiz/api/self-review',submission_id=first['submission_id'],assessment='revisit').status_code==200
    assert summary(integrated,'alice')['wrong_count']==1
    second=post(alice,'/quiz/api/submit',question_id=q['id'],answer='revised explanation').json
    assert summary(integrated,'alice')['wrong_count']==0
    assert summary(integrated,'alice')['pending_review']==1
    post(alice,'/quiz/api/self-review',submission_id=first['submission_id'],assessment='mastered')
    assert summary(integrated,'alice')['self_mastered']==0
    post(alice,'/quiz/api/self-review',submission_id=second['submission_id'],assessment='mastered')
    stats=summary(integrated,'alice')
    assert stats['self_mastered']==1 and stats['pending_review']==0 and stats['graded']==0


def test_account_community_admin_and_csrf(integrated):
    alice=register(integrated,'alice'); bob=register(integrated,'bob')
    assert integrated.test_client().get('/overview').location=='/login'
    assert integrated.test_client().post('/quiz/api/submit',json={}).status_code==401
    assert alice.post('/quiz/api/submit',json={}).status_code==403
    assert alice.get('/admin').status_code==403
    assert '管理后台' not in bob.get('/study').get_data(as_text=True)
    assert alice.post('/community/boards',data={'name':'study group'}).status_code==403
    first=alice.post('/community/boards',data={'csrf_token':csrf(alice),'name':'study group','description':'for study'})
    second=alice.post('/community/boards',data={'csrf_token':csrf(alice),'name':'study-group'})
    assert first.status_code==302 and second.status_code==302 and first.location!=second.location
    board=first.location.split('/')[-1]
    created=alice.post(f'/community/b/{board}/posts',data={'csrf_token':csrf(alice),'title':'补码问题讨论','body':'<script>alert(1)</script>\n我的思路'})
    assert created.status_code==302
    html=bob.get(created.location).get_data(as_text=True)
    assert '&lt;script&gt;' in html and '<script>alert(1)</script>' not in html
    post_id=int(created.location.rsplit('/',1)[1])
    reply=bob.post(f'/community/p/{post_id}/replies',data={'csrf_token':csrf(bob),'body':'一起讨论'})
    assert re.search(r'#reply-\d+$',reply.location)
    promoted=integrated.test_cli_runner().invoke(args=['set-admin','alice'])
    assert promoted.exit_code==0
    assert alice.get('/admin').status_code==200
    assert bob.get('/admin').status_code==403
    assert bob.post('/admin/events',data={'csrf_token':csrf(bob),'title':'unauthorized','event_date':'2027-01-10'}).status_code==403
    published=alice.post('/admin/events',data={'csrf_token':csrf(alice),'title':'课程考试','event_date':'2027-01-15','event_time':'09:00','kind':'exam'})
    assert published.status_code==302
    assert '课程考试' in bob.get('/calendar?month=2027-01').get_data(as_text=True)


def test_study_home_can_publish_to_public_lobby(integrated):
    client = register(integrated, 'alice')
    page = client.get('/study').get_data(as_text=True)
    assert 'id="home-post-form"' in page
    assert 'action="/community/b/lobby/posts"' in page
    assert 'name="title"' in page and 'name="body"' in page
    token = csrf(client)
    assert client.post('/community/b/lobby/posts', data={'title': '首页发帖验证'}).status_code == 403
    created = client.post('/community/b/lobby/posts', data={
        'csrf_token': token, 'title': '首页发帖验证', 'body': '这是隔离测试数据库中的帖子'
    })
    assert created.status_code == 302
    assert '首页发帖验证' in client.get(created.location).get_data(as_text=True)
    assert '首页发帖验证' in client.get('/study').get_data(as_text=True)
    with sqlite3.connect(integrated.config['PORTAL_DATABASE']) as db:
        db.execute("UPDATE boards SET is_locked=1 WHERE slug='lobby'")
    locked = client.get('/study').get_data(as_text=True)
    assert 'id="home-post-form"' not in locked and '公共大区暂时不能发帖' in locked


def test_shared_routes_keep_workspace_and_tutor(integrated):
    client=register(integrated,'alice')
    for route in ['/study','/overview','/wrongbook','/community','/calendar','/map','/knowledge?q=补码','/chapters','/chapters/ch01','/slides/ch01?knowledge_id=ch01-k04&page=52','/quiz?chapter_id=ch01&type=all']:
        response=client.get(route)
        assert response.status_code==200,route
        assert 'study-tutor' in response.get_data(as_text=True),route
    page=client.get('/slides/ch01?page=52').get_data(as_text=True)
    assert 'id="course-pdf"' in page and '#page=52' in page
    all_counts=client.get('/quiz/api/chapters?chapter_id=ch01').json
    point_counts=client.get('/quiz/api/chapters?chapter_id=ch01&knowledge_id=ch01-k04').json
    assert sum(t['question_count'] for t in all_counts['types'])==78
    assert sum(t['question_count'] for t in point_counts['types'])==16
    response=post(client,'/api/tutor',question='补码是什么',chapter='ch01',point='ch01-k04',module='learn')
    assert response.status_code==200 and response.json['mode']=='material'
    assert client.get('/knowledge/ch01-k04').location=='/chapters/ch01#ch01-k04'
    with sqlite3.connect(integrated.config['PORTAL_DATABASE']) as db:
        assert db.execute('SELECT title,event_date,event_time FROM exam_events ORDER BY event_date').fetchall()==[
            ('小组汇报','2026-12-17',''),('小组汇报','2026-12-24',''),('提交大作业','2026-12-26',''),('期末考试','2027-01-03','')]
        db.execute("UPDATE exam_events SET event_date='2027-01-04' WHERE title='期末考试'")
        from portal.db import _course_schedule
        _course_schedule(db)
        assert db.execute("SELECT event_date FROM exam_events WHERE title='期末考试'").fetchone()[0]=='2027-01-04'
    for template in integrated.jinja_env.list_templates():
        integrated.jinja_env.get_template(template)


def test_account_and_submission_migrations_are_non_destructive(tmp_path):
    from auth import init_auth
    from quiz.db import migrate_database
    from werkzeug.security import generate_password_hash
    from flask import Flask
    accounts=tmp_path/'old-accounts.db'; password=generate_password_hash('existing-password-123')
    with sqlite3.connect(accounts) as db:
        db.execute('CREATE TABLE accounts(username_key TEXT PRIMARY KEY,username TEXT,password_hash TEXT)')
        db.execute('INSERT INTO accounts VALUES(?,?,?)',('existing','Existing',password))
    app=Flask(__name__,instance_path=str(tmp_path/'instance'))
    app.config['ACCOUNTS_DATABASE']=accounts
    init_auth(app)
    with sqlite3.connect(accounts) as db:
        assert db.execute('SELECT password_hash,nickname,role FROM accounts').fetchone()==(password,'','user')
    old=tmp_path/'old-quiz.db'
    with sqlite3.connect(old) as db:
        db.execute('CREATE TABLE submissions(id INTEGER PRIMARY KEY,question_id INTEGER,answer TEXT,correct INTEGER,created_at TEXT)')
        db.execute("INSERT INTO submissions VALUES(1,2,'A',1,'2026-12-01')")
    app.config['DATABASE']=str(old)
    migrate_database(app);migrate_database(app)
    with sqlite3.connect(old) as db:
        assert db.execute('SELECT id,answer,correct,user_key FROM submissions').fetchone()==(1,'A',1,None)
