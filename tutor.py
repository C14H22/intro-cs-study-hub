"""Course assistant with optional Cloudflare Workers AI and local material lookup."""

import json
import os
import re
import secrets
import sqlite3
from contextlib import closing
from datetime import datetime, timezone
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

from flask import Blueprint, current_app, jsonify, request, session, url_for

from knowledge_map import CHAPTERS

tutor = Blueprint("tutor", __name__)
MODEL = "@cf/zai-org/glm-4.7-flash"
PAGE_TYPES = {"learn": "知识点学习", "slides": "课程课件", "quiz": "题库刷题"}
MAX_QUESTION = 800
MAX_REPLY = 520
USER_LIMIT = 20
SITE_LIMIT = 120
STOP_WORDS = {"什么", "怎么", "如何", "可以", "一下", "关于", "区别", "这个", "那个", "这里", "介绍", "解释", "为什么"}


def init_tutor(app):
    account_id = os.environ.get("CLOUDFLARE_ACCOUNT_ID", "").strip()
    token = os.environ.get("CLOUDFLARE_API_TOKEN", "").strip()
    app.config.update(
        WORKERS_AI_ACCOUNT=account_id,
        WORKERS_AI_TOKEN=token,
        WORKERS_AI_ENABLED=bool(
            re.fullmatch(r"[a-fA-F0-9]{32}", account_id)
            and token
            and os.environ.get("CS_STUDY_WORKERS_AI_FREE") == "1"
        ),
    )
    app.register_blueprint(tutor)


def terms(text):
    result = set(re.findall(r"[a-z][a-z0-9-]+", text.casefold()))
    for phrase in re.findall(r"[\u3400-\u9fff]+", text):
        result.update(phrase[index:index + 2] for index in range(len(phrase) - 1))
    return result - STOP_WORDS


def course_material(chapter_id, point_id, question):
    selected = CHAPTERS.get(chapter_id)
    query = terms(question)
    matches = []
    for chapter in CHAPTERS.values():
        for point in chapter["points"]:
            title = point["title"]
            score = 3 * len(query & terms(title))
            if title in question:
                score += 8
            score += min(4, len(query & terms(point["concept"])))
            if chapter is selected:
                score += 1 if score else 0
                if point_id == point["id"]:
                    score = max(2, score + 2)
            if score >= 2:
                matches.append((score, chapter, point))
    matches.sort(key=lambda match: match[0], reverse=True)
    return selected, matches[:3]


def reserve_call(username):
    """Reserve a slot atomically before contacting the provider."""
    today = datetime.now(timezone.utc).date().isoformat()
    with closing(sqlite3.connect(current_app.config["ACCOUNTS_DATABASE"])) as db, db:
        db.execute("""
            CREATE TABLE IF NOT EXISTS tutor_usage (
                day TEXT NOT NULL, username TEXT NOT NULL, calls INTEGER NOT NULL,
                PRIMARY KEY (day, username)
            )
        """)
        db.execute("BEGIN IMMEDIATE")
        db.execute("DELETE FROM tutor_usage WHERE day < ?", (today,))
        total, personal = db.execute(
            """SELECT COALESCE(SUM(calls), 0),
                      COALESCE(SUM(CASE WHEN username = ? THEN calls ELSE 0 END), 0)
               FROM tutor_usage WHERE day = ?""",
            (username, today),
        ).fetchone()
        if personal >= USER_LIMIT or total >= SITE_LIMIT:
            return False
        db.execute(
            """INSERT INTO tutor_usage (day, username, calls) VALUES (?, ?, 1)
               ON CONFLICT (day, username) DO UPDATE SET calls = calls + 1""",
            (today, username),
        )
    return True


def generate_reply(question, history, chapter, module, matches):
    account_id = current_app.config["WORKERS_AI_ACCOUNT"]
    policy = (
        "你是计算机科学导论课程的水母助教。用简明中文讲解，保留有用的英文术语。"
        "优先依据给出的课程摘要，遇到不确定的问题说明不确定，不编造课件页码或链接。"
        "刷题时优先讲思路和提示。用简洁的 Markdown，最多三小段。"
        "行内公式用 $...$，独立公式用 $$...$$，不要输出 HTML。"
        "确实需要显示星号或美元符号时，按 Markdown 规则转义。"
    )
    excerpts = [
        f'{item["title"]} / {point["title"]}：{point["concept"][:350]}'
        for _, item, point in matches
    ]
    if chapter:
        policy += f'\n当前章节：{chapter["title"]}'
    if module in PAGE_TYPES:
        policy += f'\n当前页面：{PAGE_TYPES[module]}'
    if excerpts:
        policy += "\n课程摘要：\n" + "\n".join(excerpts)
    body = {
        "model": MODEL,
        "messages": [
            {"role": "system", "content": policy},
            *history,
            {"role": "user", "content": question},
        ],
        "max_completion_tokens": MAX_REPLY,
        "chat_template_kwargs": {"enable_thinking": False},
        "options": {"rejectIfBusy": True},
    }
    outbound = Request(
        f"https://api.cloudflare.com/client/v4/accounts/{account_id}/ai/v1/chat/completions",
        data=json.dumps(body, ensure_ascii=False).encode("utf-8"),
        headers={
            "Authorization": "Bearer " + current_app.config["WORKERS_AI_TOKEN"],
            "Content-Type": "application/json",
        },
    )
    with urlopen(outbound, timeout=18) as response:
        result = json.loads(response.read(65536))
    answer = result["choices"][0]["message"]["content"]
    if not isinstance(answer, str):
        raise ValueError("Empty model answer")
    answer = re.sub(r"<think>.*?</think>", "", answer, flags=re.DOTALL).strip()
    if not answer or "<think>" in answer:
        raise ValueError("Empty model answer")
    return answer


@tutor.after_request
def disable_cache(response):
    response.headers["Cache-Control"] = "no-store"
    return response


@tutor.post("/api/tutor")
def ask():
    username = session.get("account_name")
    if not username:
        return jsonify(error="请重新登录后再向水母提问。"), 401
    csrf = request.headers.get("X-CSRF-Token", "")
    expected = session.get("account_csrf", "")
    if not expected or not secrets.compare_digest(expected.encode(), csrf.encode()):
        return jsonify(error="页面已过期，请刷新后再试。"), 403
    request.max_content_length = 20 * 1024
    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        return jsonify(error="请输入一道课程问题。"), 400
    question = data.get("question")
    if not isinstance(question, str) or not question.strip() or len(question) > MAX_QUESTION:
        return jsonify(error=f"请输入 1–{MAX_QUESTION} 字的课程问题。"), 400
    question = question.strip()
    chapter_id = data.get("chapter")
    point_id = data.get("point")
    module = data.get("module")
    if not all(isinstance(value, str) and len(value) <= 30 for value in (chapter_id, point_id, module)):
        return jsonify(error="当前页面信息无效，请刷新后再试。"), 400
    history = data.get("history", [])
    if not isinstance(history, list) or len(history) > 4 or any(
        not isinstance(message, dict)
        or message.get("role") not in ("user", "assistant")
        or not isinstance(message.get("content"), str)
        or len(message["content"]) > 1000
        for message in history
    ):
        return jsonify(error="对话内容太长，请清空对话后再试。"), 400
    history = [{"role": message["role"], "content": message["content"]} for message in history]

    chapter, matches = course_material(chapter_id, point_id, question)
    sources = [
        {
            "title": f'{item["title"]} · {point["title"]}',
            "url": url_for("learning.chapter", chapter_id=item["id"], _anchor=point["id"]),
        }
        for _, item, point in matches
    ]
    notice = "云端问答尚未开启，以下是站内课程资料。"
    if current_app.config["WORKERS_AI_ENABLED"]:
        try:
            if reserve_call(username):
                reply = generate_reply(question, history, chapter, module, matches)
                return jsonify(mode="ai", answer=reply, sources=sources)
            notice = "今日免费问答次数已用完，以下是站内课程资料。"
        except HTTPError as error:
            with error:
                notice = (
                    "免费模型暂时达到用量或并发上限，以下是站内课程资料。"
                    if error.code == 429 else "云端问答暂不可用，以下是站内课程资料。"
                )
        except (URLError, TimeoutError, ValueError, KeyError, IndexError, TypeError, sqlite3.Error):
            notice = "云端问答暂不可用，以下是站内课程资料。"

    answer = "\n\n".join(f'{point["title"]}\n{point["concept"]}' for _, _, point in matches)
    if not answer:
        answer = "没有找到相关知识点。试试输入具体术语，例如「补码」「操作系统」，或者先打开想复习的知识点。"
    return jsonify(mode="material", notice=notice, answer=answer, sources=sources)
