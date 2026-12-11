"""Question bank API using the repository's canonical quiz.db."""
import json
import sqlite3

from flask import current_app, jsonify, request, url_for
from auth import account_key
from . import quiz_bp
from .db import get_db
from knowledge_map import CHAPTERS, POINTS, knowledge_ids_for

TYPES = {"single": "单项选择", "short_answer": "填空／简答", "matching": "术语配对", "essay": "综合应用"}


def error_response(code, message, status):
    return jsonify({"error": {"code": code, "message": message}}), status


def metadata(row):
    return json.loads(row["metadata_json"] or "{}")


def links_for(code, meta, question_id=None):
    links = [{"id": point, "title": POINTS[point][1], "url": f"/chapters/{code}#{point}"}
             for point in knowledge_ids_for(code, question_id, meta)]
    if not links:
        links = [{"id": code, "title": "返回本章学习" if code in CHAPTERS else "返回章节目录",
                  "url": f"/chapters/{code}" if code in CHAPTERS else "/chapters"}]
    return links


def asset_urls(paths):
    return [url_for("static", filename=p) for p in paths
            if isinstance(p, str) and p.startswith("bank/") and ".." not in p and "\\" not in p]


@quiz_bp.get("/api/health")
def health():
    return jsonify({"ok": True, "questions": get_db().execute("SELECT COUNT(*) FROM questions q JOIN chapters c ON c.id=q.chapter_id WHERE c.code!='demo'").fetchone()[0]})


def review_scope(db):
    if request.args.get('mode') != 'wrong':
        return None
    key = account_key()
    if not key:
        return set()
    rows = db.execute("""SELECT s.question_id,s.correct,r.assessment FROM submissions s
        LEFT JOIN submission_reviews r ON r.submission_id=s.id
        WHERE s.user_key=? AND s.id=(SELECT MAX(latest.id) FROM submissions latest
            WHERE latest.user_key=s.user_key AND latest.question_id=s.question_id)""", (key,))
    return {r['question_id'] for r in rows if r['correct']==0 or r['correct']==-1 and r['assessment']=='revisit'}


def scope_filter(db):
    selected = review_scope(db)
    raw = request.args.get('question_id')
    if raw:
        if not raw.isdecimal() or len(raw)>15 or int(raw)<=0:
            return selected, error_response('invalid_question','题号不存在',400)
        selected = {int(raw)} if selected is None else selected & {int(raw)}
    return selected, None


@quiz_bp.get("/api/chapters")
def list_chapters():
    db = get_db()
    selected_ids, failure = scope_filter(db)
    if failure: return failure
    point = request.args.get("knowledge_id")
    if point and point not in POINTS:
        return error_response("invalid_knowledge", "知识点不存在", 400)
    chapter_code = request.args.get('chapter_id')
    if chapter_code and chapter_code not in CHAPTERS and not db.execute('SELECT 1 FROM chapters WHERE code=?', (chapter_code,)).fetchone():
        return error_response('invalid_chapter', '章节不存在', 400)
    if chapter_code and point and POINTS[point][0] != chapter_code:
        return error_response('invalid_knowledge', '本章不存在该知识点', 400)
    chapters = []
    totals = {kind: 0 for kind in TYPES}
    for c in db.execute("SELECT id,code,title FROM chapters WHERE code!='demo' ORDER BY order_no,id").fetchall():
        if chapter_code and c['code'] != chapter_code:
            continue
        if point and POINTS[point][0] != c["code"]:
            continue
        counts = {kind: 0 for kind in TYPES}
        if point or selected_ids is not None:
            rows = db.execute(
                "SELECT q.id,q.ext_id,q.qtype,d.metadata_json FROM questions q "
                "LEFT JOIN question_details d ON d.question_id=q.id WHERE q.chapter_id=?", (c["id"],)
            ).fetchall()
            for row in rows:
                if (selected_ids is None or row['id'] in selected_ids) and (not point or point in knowledge_ids_for(c["code"], row["ext_id"], metadata(row))):
                    counts[row["qtype"]] += 1
        else:
            for row in db.execute("SELECT qtype,COUNT(*) AS n FROM questions WHERE chapter_id=? GROUP BY qtype", (c["id"],)):
                counts[row["qtype"]] = row["n"]
        for kind, count in counts.items():
            totals[kind] += count
        chapters.append({"code": c["code"], "title": c["title"], "question_count": sum(counts.values()), "type_counts": counts})
    return jsonify({"chapters": chapters, "types": [{"code": k, "title": v, "question_count": totals[k]} for k, v in TYPES.items()],
                    "knowledge_title": POINTS[point][1] if point else None})



@quiz_bp.get("/api/chapters/<code>/questions")
def chapter_questions(code):
    db = get_db()
    selected_ids, failure = scope_filter(db)
    if failure: return failure
    if code == 'demo':
        return error_response('invalid_chapter', '章节不存在', 404)
    chapter = db.execute("SELECT id,code,title FROM chapters WHERE code=?", (code,)).fetchone()
    if chapter is None:
        return error_response("invalid_chapter", f"章节不存在: {code}", 404)
    kind = request.args.get("type")
    point = request.args.get("knowledge_id")
    if kind and kind not in TYPES:
        return error_response("invalid_type", "题型不存在", 400)
    if point and (point not in POINTS or POINTS[point][0] != code):
        return error_response("invalid_knowledge", "本章不存在该知识点", 400)
    sql = ("SELECT q.id,q.ext_id,q.stem,q.qtype,d.metadata_json FROM questions q "
           "LEFT JOIN question_details d ON d.question_id=q.id WHERE q.chapter_id=?")
    args = [chapter["id"]]
    if kind:
        sql += " AND q.qtype=?"
        args.append(kind)
    questions = []
    for q in db.execute(sql + " ORDER BY q.order_no,q.id", args).fetchall():
        if selected_ids is not None and q['id'] not in selected_ids:
            continue
        meta = metadata(q)
        if point and point not in knowledge_ids_for(code, q["ext_id"], meta):
            continue
        opts = db.execute("SELECT label,text FROM options WHERE question_id=? ORDER BY order_no,id", (q["id"],)).fetchall()
        questions.append({"id": q["id"], "stem": q["stem"], "qtype": q["qtype"], "type_title": TYPES[q["qtype"]],
                          "options": [dict(o) for o in opts], "grading_mode": meta.get("grading_mode", "automatic"),
                          "prompt_images": asset_urls(meta.get("prompt_images", [])), "show_original": meta.get("show_original", False),
                          "context_images": asset_urls(meta.get("context_images", [])),
                          "source_pdf_page": meta.get("source_pdf_page"), "source_question_number": meta.get("source_question_number"),
                          "has_erratum": bool(meta.get("review_notes"))})
    return jsonify({"chapter": {"code": code, "title": chapter["title"]}, "questions": questions,
                    "knowledge_title": POINTS[point][1] if point else None})


@quiz_bp.post("/api/submit")
def submit():
    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        return error_response("bad_request", "请求体必须是合法 JSON 对象", 400)
    qid = data.get("question_id")
    if "question_id" in data and (not isinstance(qid, int) or isinstance(qid, bool) or qid <= 0):
        return error_response("invalid_question", "question_id 必须是正整数", 400)
    raw = data.get("option", data.get("answer"))
    if raw is None or isinstance(raw, str) and not raw.strip():
        return error_response("empty_answer", "答案不能为空", 400)
    if not isinstance(raw, str):
        return error_response("bad_request", "答案必须是字符串", 400)
    if len(raw) > 20000:
        return error_response("bad_request", "答案请控制在 20000 字以内", 400)
    if qid is None:
        return error_response("invalid_question", "question_id 必须是正整数", 400)
    db = get_db()
    q = db.execute(
        "SELECT q.*,c.code AS chapter_code,kp.code AS kp_code,kp.title AS kp_title,d.reference_answer,d.metadata_json "
        "FROM questions q JOIN chapters c ON c.id=q.chapter_id "
        "LEFT JOIN knowledge_points kp ON kp.id=q.kp_id LEFT JOIN question_details d ON d.question_id=q.id WHERE q.id=?", (qid,)
    ).fetchone()
    if q is None:
        return error_response("invalid_question", f"题号不存在: {qid}", 404)
    meta = metadata(q)
    mode = meta.get("grading_mode", "automatic" if q["qtype"] in {"single", "matching"} else "self_review")
    choice = q["qtype"] in {"single", "matching"}
    answer = raw.strip().upper() if choice else raw.strip()
    opts = db.execute("SELECT label,text,is_correct FROM options WHERE question_id=? ORDER BY order_no,id", (qid,)).fetchall()
    if choice and answer not in {o["label"] for o in opts}:
        return error_response("invalid_option", f"选项 {answer} 不属于该题", 400)
    correct_option = next((o["label"] for o in opts if o["is_correct"]), None)
    correct = answer == correct_option if mode == "automatic" else None
    try:
        cursor = db.execute("INSERT INTO submissions(question_id,answer,correct,user_key) VALUES(?,?,?,?)", (qid, answer, -1 if correct is None else int(correct), account_key()))
        submission_id = cursor.lastrowid
        db.commit()
    except sqlite3.Error:
        db.rollback()
        return error_response("storage_error", "作答记录暂未保存，请稍后重试。", 503)
    reference = q["reference_answer"] or next((o["text"] for o in opts if o["is_correct"]), "")
    return jsonify({"question_id": qid, "submission_id": submission_id, "grading_mode": mode, "correct": correct,
                    "correct_option": correct_option, "reference_answer": reference, "explanation": q["explanation"],
                    "review_notes": meta.get("review_notes", ""), "answer_images": asset_urls(meta.get("answer_images", [])),
                    "knowledge_point": {"code": q["kp_code"], "title": q["kp_title"]} if q["kp_code"] else None,
                    "knowledge_links": links_for(q["chapter_code"], meta, q["ext_id"]), "source_page": q["source_page"]})


@quiz_bp.post("/api/self-review")
def self_review():
    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        return error_response("bad_request", "请求体必须是合法 JSON 对象", 400)
    sid, assessment = data.get("submission_id"), data.get("assessment")
    if not isinstance(sid, int) or isinstance(sid, bool) or not isinstance(assessment, str) or assessment not in {"mastered", "revisit"}:
        return error_response("bad_request", "请选择已掌握或需要再练", 400)
    db = get_db()
    row = db.execute("SELECT correct,user_key FROM submissions WHERE id=?", (sid,)).fetchone()
    if row is None or current_app.config.get("AUTH_ENABLED") and row["user_key"] != account_key():
        return error_response("invalid_submission", "作答记录不存在", 404)
    if row["correct"] != -1:
        return error_response("bad_request", "自动判分题无需自评", 400)
    try:
        db.execute("INSERT INTO submission_reviews VALUES(?,?) ON CONFLICT(submission_id) DO UPDATE SET assessment=excluded.assessment", (sid, assessment))
        db.commit()
    except sqlite3.Error:
        db.rollback()
        return error_response("storage_error", "自评暂未保存，请重试", 503)
    return jsonify({"submission_id": sid, "assessment": assessment})
