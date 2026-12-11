"""Personal learning statistics, using latest attempts and shared course mappings."""
import json
import sqlite3
from datetime import date, datetime, timedelta

from flask import current_app, g
from auth import account_key
from knowledge_map import CHAPTERS, LEARNING_CHAPTERS, POINTS, knowledge_ids_for

GROUPS = ("基础篇", "方法与抽象", "专题篇")


def _db_path():
    from quiz.db import DEFAULT_DB
    return current_app.config.get('DATABASE', DEFAULT_DB)


def _chapter_number(code):
    return str(int(code[2:])) if code.startswith('ch') and code[2:].isdigit() else '补充'


def _parse_date(value):
    try:
        return datetime.fromisoformat(str(value)[:19]).date()
    except (TypeError, ValueError):
        return None


def collect():
    if hasattr(g, 'study_stats'):
        return g.study_stats
    key = account_key()
    conn = sqlite3.connect(_db_path())
    conn.row_factory = sqlite3.Row
    try:
        questions = conn.execute("""SELECT q.id,q.ext_id,q.qtype,q.stem,c.code AS chapter_code,d.metadata_json
            FROM questions q JOIN chapters c ON c.id=q.chapter_id
            LEFT JOIN question_details d ON d.question_id=q.id
            WHERE c.code!='demo' ORDER BY c.order_no,q.order_no,q.id""").fetchall()
        submissions = conn.execute("""SELECT s.*,r.assessment FROM submissions s
            JOIN questions q ON q.id=s.question_id JOIN chapters c ON c.id=q.chapter_id
            LEFT JOIN submission_reviews r ON r.submission_id=s.id
            WHERE s.user_key=? AND c.code!='demo' ORDER BY s.id""", (key,)).fetchall() if key else []
    finally:
        conn.close()
    latest = {row['question_id']:row for row in submissions}
    by_id = {q['id']:q for q in questions}
    points_of = {q['id']:knowledge_ids_for(q['chapter_code'],q['ext_id'],json.loads(q['metadata_json'] or '{}')) for q in questions}

    def state(row):
        if row is None: return 'untouched'
        if row['correct']==1 or row['correct']==-1 and row['assessment']=='mastered': return 'mastered'
        return 'learning'

    point_stats = {pid:dict(mastered=0,learning=0,untouched=0,total=0) for pid in POINTS}
    for question in questions:
        for pid in points_of[question['id']]:
            if pid not in point_stats: continue
            point_stats[pid]['total']+=1
            point_stats[pid][state(latest.get(question['id']))]+=1

    chapters=[]
    for index,chapter in enumerate(LEARNING_CHAPTERS):
        code=chapter['id']; pids=[p['id'] for p in chapter['points']]
        scoped=[q for q in questions if q['chapter_code']==code]
        counts={name:0 for name in ['mastered','learning','untouched']}
        for q in scoped: counts[state(latest.get(q['id']))]+=1
        chapters.append({
            'id':code,'title':chapter['title'],'group':chapter.get('group','基础篇'),
            'file':chapter.get('file',''),'order':index,'point_total':len(pids),'points':pids,
            'number':_chapter_number(code),'question_total':len(scoped),**counts,
            'progress':round(counts['mastered']*100/len(scoped)) if scoped else 0,
            'touched':counts['mastered']+counts['learning'],
            'point_mastered':sum(_point_mastered(point_stats[pid]) for pid in pids),
            'point_learning':sum(_point_learning(point_stats[pid]) for pid in pids),
        })
    chapter_by_id={c['id']:c for c in chapters}
    wrong=[]
    for q in questions:
        row=latest.get(q['id'])
        if row is None or not (row['correct']==0 or row['correct']==-1 and row['assessment']=='revisit'): continue
        info=chapter_by_id.get(q['chapter_code'],{}); pids=points_of[q['id']]; pid=pids[0] if pids else None
        wrong.append({'question_id':q['id'],'ext_id':q['ext_id'],'stem':q['stem'],
            'chapter':q['chapter_code'],'chapter_title':info.get('title',''),'number':info.get('number','补充'),
            'point':pid,'point_title':POINTS[pid][1] if pid else '', 'answered_at':row['created_at']})
    recent=[]
    for row in reversed(submissions[-8:]):
        q=by_id[row['question_id']]; pids=points_of[q['id']]; pid=pids[0] if pids else None
        stem=q['stem'].strip().replace('\n',' ')
        recent.append({'question_id':q['id'],'stem':stem[:80]+('…' if len(stem)>80 else ''),
            'chapter':q['chapter_code'],'chapter_title':chapter_by_id[q['chapter_code']]['title'],
            'point':pid,'point_title':POINTS[pid][1] if pid else '',
            'correct':row['correct'],'assessment':row['assessment'],'at':row['created_at']})
    recent_points=[]
    seen_points=set()
    for row in reversed(submissions):
        for pid in points_of[row['question_id']]:
            if pid in seen_points or pid not in point_stats:
                continue
            code,title=POINTS[pid]
            bucket=point_stats[pid]
            recent_points.append({'point':pid,'point_title':title,'chapter':code,
                'chapter_title':chapter_by_id[code]['title'],'at':row['created_at'],
                'answered':bucket['mastered']+bucket['learning'],'total':bucket['total'],
                'mastered':_point_mastered(bucket)})
            seen_points.add(pid)
            if len(recent_points)==5:
                break
        if len(recent_points)==5:
            break
    graded=[row for row in submissions if row['correct'] in (0,1)]
    correct=sum(row['correct']==1 for row in graded)
    today=date.today(); daily=[]
    for offset in range(6,-1,-1):
        day=today-timedelta(days=offset)
        daily.append({'date':day.isoformat(),'label':day.strftime('%m/%d'),'weekday':'一二三四五六日'[day.weekday()],
            'count':sum(_parse_date(row['created_at'])==day for row in submissions),'today':day==today})
    active_days={_parse_date(row['created_at']) for row in submissions}; active_days.discard(None)
    streak=0; cursor=today
    if cursor not in active_days and cursor-timedelta(days=1) in active_days: cursor-=timedelta(days=1)
    while cursor in active_days: streak+=1;cursor-=timedelta(days=1)
    mastered_points=sum(_point_mastered(bucket) for bucket in point_stats.values())
    learning_points=sum(_point_learning(bucket) for bucket in point_stats.values())
    result={
        'chapters':chapters,'points':point_stats,'point_total':len(POINTS),
        'point_covered':sum(bool(b['total']) for b in point_stats.values()),'point_mastered':mastered_points,
        'point_learning':learning_points,'point_untouched':len(POINTS)-mastered_points-learning_points,
        'mastery':round(mastered_points*100/len(POINTS)) if POINTS else 0,
        'course_chapter_count':sum(c['id'].startswith('ch') for c in chapters),'supplemental_chapter_count':sum(not c['id'].startswith('ch') for c in chapters),
        'question_total':len(questions),'answered':len(latest),'graded':len(graded),'correct':correct,
        'accuracy':round(correct*100/len(graded)) if graded else 0,'daily':daily,'streak':streak,
        'wrong':wrong,'wrong_count':len(wrong),'recent':recent,'recent_points':recent_points,'today':today.isoformat(),
        'passed':sum(state(row)=='mastered' for row in latest.values()),
        'self_mastered':sum(row['correct']==-1 and row['assessment']=='mastered' for row in latest.values()),
        'pending_review':sum(row['correct']==-1 and row['assessment'] is None for row in latest.values()),
        'next_step':_recommend(chapters,point_stats),
    }
    g.study_stats=result
    return result


def _point_mastered(bucket: dict) -> bool:
    return bucket["total"] > 0 and bucket["mastered"] == bucket["total"]


def _point_learning(bucket: dict) -> bool:
    return bucket["total"] > 0 and bucket["mastered"] < bucket["total"] and (
        bucket["learning"] > 0 or bucket["mastered"] > 0
    )


def _recommend(chapters: list[dict], point_stats: dict) -> dict | None:
    """优先推荐「正在学但没掌握」的章节，其次推荐第一个还没开始的章节。"""
    in_progress = next((c for c in chapters if c["touched"] and c["progress"] < 100
                        and c["question_total"]), None)
    untouched = next((c for c in chapters if not c["touched"] and c["question_total"]), None)
    chosen = in_progress or untouched or (chapters[0] if chapters else None)
    if chosen is None:
        return None
    point = next((pid for pid in chosen["points"]
                  if not _point_mastered(point_stats[pid])), None)
    return {
        "chapter": chosen["id"],
        "title": chosen["title"],
        "number": chosen["number"],
        "point": point,
        "point_title": POINTS[point][1] if point else "",
        "state": "学习中" if chosen["touched"] else "未开始",
    }


def calendar_month(year: int, month: int, events: list[dict]) -> dict:
    """生成当月日历（周一起始），并挂上考试节点。"""
    first = date(year, month, 1)
    if month == 12:
        nxt = date(year + 1, 1, 1)
    else:
        nxt = date(year, month + 1, 1)
    last = nxt - timedelta(days=1)
    by_day: dict[str, list[dict]] = {}
    for event in events:
        by_day.setdefault(event["event_date"], []).append(event)
    weeks, week = [], []
    for _ in range(first.weekday()):
        week.append(None)
    day = first
    while day <= last:
        week.append({"date": day.isoformat(), "day": day.day,
                     "today": day == date.today(),
                     "events": by_day.get(day.isoformat(), [])})
        if len(week) == 7:
            weeks.append(week)
            week = []
        day += timedelta(days=1)
    if week:
        week += [None] * (7 - len(week))
        weeks.append(week)
    return {
        "year": year,
        "month": month,
        "label": f"{year} 年 {month} 月",
        "weeks": weeks,
        "prev": _shift(year, month, -1),
        "next": _shift(year, month, 1),
    }


def _shift(year: int, month: int, delta: int) -> str:
    index = year * 12 + (month - 1) + delta
    return f"{index // 12:04d}-{index % 12 + 1:02d}"


def upcoming(events: list[dict], limit: int = 4) -> list[dict]:
    """即将到来的节点（含今天），附带剩余天数。"""
    today = date.today()
    result = []
    for event in events:
        try:
            day = date.fromisoformat(event["event_date"])
        except (TypeError, ValueError):
            continue
        delta = (day - today).days
        if delta < 0:
            continue
        result.append({**event, "days_left": delta, "weekday": "一二三四五六日"[day.weekday()]})
    result.sort(key=lambda item: (item["event_date"], item["event_time"]))
    return result[:limit]
