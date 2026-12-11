from flask import Flask, redirect, render_template, request, session, url_for
from auth import init_auth
from quiz import quiz_bp
from quiz.history import practice_history
from tutor import init_tutor
from learning import learning, navigation_context

app = Flask(__name__)
init_auth(app)
init_tutor(app)

# 刷题后端
app.register_blueprint(quiz_bp)
app.register_blueprint(practice_history)

# 章节知识点与课件模块
app.register_blueprint(learning)


@app.before_request
def require_study_account():
    study_pages = {"study_index", "chapters", "slides", "quiz"}
    if (request.blueprint == "learning" or request.endpoint in study_pages) and not session.get("account_name"):
        target = request.full_path.removesuffix("?")
        if len(target) <= 1024 and target.startswith("/") and not target.startswith(("//", "/\\")):
            session["study_destination"] = target
        return redirect(url_for("account.login"))


@app.get("/study")
def study_index():
    nickname = session.get("account_nickname") or session["account_name"]
    return render_template("study.html", nickname=nickname), {"Cache-Control": "no-store"}


@app.get("/")
def home():
    return render_template("index.html")


# 保留原有端点名称，兼容首页已有链接
@app.get("/chapters-entry")
def chapters():
    return redirect(url_for("learning.chapters"))


@app.get("/slides-entry")
def slides():
    return redirect(url_for("learning.slides"))


@app.get("/quiz")
def quiz():
    return render_template("quiz.html", **navigation_context()), {"Cache-Control": "no-store"}


if __name__ == "__main__":
    app.run(port=5000)
