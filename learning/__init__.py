from pathlib import Path

from flask import Blueprint, abort, g, render_template, request, send_from_directory, url_for

from knowledge_map import LEARNING_CHAPTERS as CHAPTERS, catalog_with_practice
from .mindmap import build_mindmap

ROOT = Path(__file__).parent
learning = Blueprint("learning", __name__, template_folder="templates")


def practice_catalog():
    if hasattr(g, 'practice_catalog'):
        return g.practice_catalog
    from quiz.db import get_db
    rows = get_db().execute(
        "SELECT q.ext_id,c.code AS chapter_code,d.metadata_json FROM questions q "
        "JOIN chapters c ON c.id=q.chapter_id "
        "LEFT JOIN question_details d ON d.question_id=q.id"
    ).fetchall()
    g.practice_catalog = catalog_with_practice(rows)
    return g.practice_catalog


def navigation_context():
    catalog = practice_catalog()
    for chapter in catalog:
        points = {point['id']: point for point in chapter['points']}
        chapter['navigation_groups'] = [
            {**group, 'points': [points[ident] for ident in group['point_ids']]}
            for group in build_mindmap(chapter)['groups']
        ]
    chapter_id = (request.view_args or {}).get('chapter_id') or request.args.get('chapter_id', '')
    selected = next((c for c in catalog if c['id'] == chapter_id), None)
    point_id = request.args.get('knowledge_id', '')
    if not selected or not any(p['id'] == point_id for p in selected['points']):
        point_id = ''
    module = 'quiz' if request.endpoint == 'quiz' else 'slides' if request.endpoint in ('slides', 'learning.slides', 'learning.reader', 'learning.pdf') else 'learn'

    def scope_link(target, chapter=None, point=None):
        if target == 'learn':
            return url_for('learning.chapter', chapter_id=chapter, _anchor=point) if chapter else url_for('learning.chapters')
        if target == 'slides':
            return url_for('learning.reader', chapter_id=chapter, knowledge_id=point) if chapter else url_for('learning.slides')
        values = {'chapter_id': chapter, 'knowledge_id': point, 'type': 'all' if point else request.args.get('type', 'single')}
        return url_for('quiz', **{k: v for k, v in values.items() if v})

    return {'navigation_catalog': catalog, 'workspace_module': module,
            'nav_chapter_id': selected['id'] if selected else '', 'nav_knowledge_id': point_id,
            'scope_link': scope_link, 'available_pdfs': {
                c['id'] for c in CHAPTERS if (ROOT / 'slides' / c['file']).is_file()}}


@learning.context_processor
def pdf_availability():
    return {
        "available_pdfs": {
            chapter["id"] for chapter in CHAPTERS
            if (ROOT / "slides" / chapter["file"]).is_file()
        }
    }


@learning.get("/chapters")
def chapters():
    query = request.args.get("q", "").strip()
    items = [
        chapter for chapter in practice_catalog()
        if not query or query.lower() in (
            chapter["title"] + str(chapter["points"])
        ).lower()
    ]
    return render_template(
        "learning.html", chapters=items, selected=None, q=query, slides=False
    )


@learning.get("/chapters/<chapter_id>")
def chapter(chapter_id):
    catalog = practice_catalog()
    selected = next((item for item in catalog if item["id"] == chapter_id), None)
    if selected is None:
        abort(404)
    return render_template(
        "learning.html", chapters=catalog, selected=selected, q="", slides=False,
        mindmap=build_mindmap(selected)
    )


@learning.get("/slides")
def slides():
    return render_template(
        "learning.html", chapters=CHAPTERS, selected=None, q="", slides=True
    )


@learning.get('/slides/<chapter_id>')
def reader(chapter_id):
    catalog = practice_catalog()
    selected = next((c for c in catalog if c['id'] == chapter_id), None)
    if selected is None:
        abort(404)
    point = next((p for p in selected['points'] if p['id'] == request.args.get('knowledge_id')), None)
    try:
        fallback = point['pages'][0] if point and point.get('pages') else 1
        page = max(1, min(10000, int(request.args.get('page', fallback))))
    except (TypeError, ValueError):
        page = 1
    return render_template('learning.html', chapters=catalog, selected=selected, q='',
                           slides=True, reader=True, reader_page=page)


@learning.get("/slides/<chapter_id>/pdf")
def pdf(chapter_id):
    selected = next((item for item in CHAPTERS if item["id"] == chapter_id), None)
    if selected is None:
        abort(404)
    if not (ROOT / "slides" / selected["file"]).is_file():
        return render_template(
            "learning.html", chapters=CHAPTERS, selected=selected, q="",
            slides=True, missing_pdf=True
        ), 404
    return send_from_directory(ROOT / "slides", selected["file"])
