"""Unified local course site: existing learning tools plus PR11 portal."""
from flask import Flask, jsonify, redirect, render_template, request, session, url_for
import secrets

from auth import init_auth, safe_destination
from learning import learning, navigation_context
from quiz import quiz_bp
from quiz.db import migrate_database
from tutor import init_tutor
from portal import init_app as init_portal
from portal.site import study_home


def create_app(config=None):
    app = Flask(__name__)
    if config:
        app.config.update(config)
    app.config.setdefault('AUTH_ENABLED', True)
    init_auth(app)
    init_tutor(app)
    app.register_blueprint(quiz_bp)
    app.register_blueprint(learning)
    migrate_database(app)

    @app.before_request
    def require_study_account():
        protected = request.blueprint in {'learning', 'site', 'community', 'admin'} or request.endpoint in {'study_index', 'chapters', 'slides', 'quiz'}
        api = request.blueprint == 'quiz' and request.endpoint != 'quiz.health'
        if app.config['AUTH_ENABLED'] and (protected or api) and not session.get('account_name'):
            if api:
                return jsonify(error={'code':'login_required', 'message':'请登录后继续练习。'}), 401
            target = safe_destination(request.full_path.removesuffix('?'))
            if target:
                session['study_destination'] = target
            return redirect(url_for('account.login'))
        if session.get('account_name') and not session.get('account_csrf'):
            session['account_csrf'] = secrets.token_urlsafe(32)
        if app.config['AUTH_ENABLED'] and request.method == 'POST' and request.blueprint in {'community', 'admin', 'quiz'}:
            request.max_content_length = 64 * 1024
            expected = session.get('account_csrf', '')
            submitted = request.headers.get('X-CSRF-Token', '') if request.is_json else request.form.get('csrf_token', '')
            if not expected or not secrets.compare_digest(expected.encode(), submitted.encode()):
                if api:
                    return jsonify(error={'code':'invalid_csrf','message':'页面已过期，请刷新后重试。'}), 403
                return render_template('403.html'), 403

    init_portal(app)

    @app.after_request
    def no_private_cache(response):
        if session.get('account_name') and request.endpoint != 'static':
            response.headers['Cache-Control'] = 'no-store'
        return response

    @app.get('/')
    def home():
        return render_template('index.html')

    @app.get('/study')
    def study_index():
        return study_home()

    @app.get('/chapters-entry')
    def chapters():
        return redirect(url_for('learning.chapters'))

    @app.get('/slides-entry')
    def slides():
        return redirect(url_for('learning.slides'))

    @app.get('/quiz')
    def quiz():
        return render_template('quiz.html', **navigation_context())

    return app


app = create_app()

if __name__ == '__main__':
    app.run(port=5000)
