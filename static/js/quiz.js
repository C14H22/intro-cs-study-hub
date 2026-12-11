(() => {
  const page = document.querySelector(".quiz-page");
  if (!page) return;
  const find = (id) => document.getElementById("quiz-" + id);
  const params = new URLSearchParams(location.search);
  const names = { all: "全部题型", single: "单项选择", short_answer: "填空／简答", matching: "术语配对", essay: "综合应用" };
  let point = params.get("knowledge_id") || "";
  let wrongMode = params.get('mode') === 'wrong';
  let questionId = params.get('question_id') || '';
  function scopeQuery(url) {
    if (wrongMode) url.searchParams.set('mode','wrong');
    if (questionId) url.searchParams.set('question_id',questionId);
    return url;
  }
  const explicitType = Object.hasOwn(names, params.get("type"));
  const startsInPractice = explicitType || Boolean(point);
  const keepTypeAcrossChapters = explicitType && !params.has("chapter_id") && !point;
  let kind = explicitType ? params.get("type") : "all";
  let pointChapter = params.get("chapter_id") || "";
  let knowledgeTitle = "";
  let chapterSearch = "";
  let chapters = [], questions = [], answers = [], results = [];
  let current = 0, busy = false, locked = false, activeTitle = "", activeChapter = null;

  function element(tag, text = "", className = "") {
    const node = document.createElement(tag);
    node.textContent = text;
    if (className) node.className = className;
    return node;
  }
  function button(text, action, className = "") {
    const node = element("button", text, className);
    node.type = "button";
    node.addEventListener("click", action);
    return node;
  }
  async function request(url, options = {}) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15000);
    try {
      if (options.method && options.method !== 'GET') {
        options.headers = {...options.headers, 'X-CSRF-Token': document.querySelector('meta[name="csrf-token"]')?.content || ''};
      }
      const response = await fetch(url, { ...options, signal: controller.signal });
      const data = await response.json().catch(() => null);
      if (!response.ok) throw new Error(data?.error?.message || "服务暂时不可用，请稍后重试。");
      if (!data || typeof data !== "object") throw new Error("数据格式异常，请重新加载。");
      return data;
    } catch (error) {
      if (error.name === "AbortError") throw new Error("请求超时，请重试。");
      if (error instanceof TypeError) throw new Error("连接失败，请检查网站服务。");
      throw error;
    } finally { clearTimeout(timer); }
  }
  function show(panel, focus = true) {
    page.dataset.quizView = panel;
    for (const name of ["chapters", "setup", "practice", "results"]) find(name).hidden = name !== panel;
    const typeSlot = panel === "setup" ? find("setup-types") : find("practice-types");
    typeSlot.append(find("types"));
    const titles = {
      chapters: "选择要练习的章节",
      setup: activeTitle,
      practice: find("practice-title").textContent,
      results: "练习结果",
    };
    find("page-title").textContent = (wrongMode ? "错题重练 · " : "") + titles[panel];
    find("page-context").textContent = panel === "chapters" || panel === "setup" ? "题库刷题" : "题库刷题 · " + activeTitle;
    if (focus) find(panel === "chapters" ? "page-title" : panel + "-title").focus();
  }
  function renderTypeBreakdown() {
    const counts = new Map();
    for (const { qtype } of questions) counts.set(qtype, (counts.get(qtype) || 0) + 1);
    const details = find("type-breakdown");
    details.hidden = kind !== "all" || counts.size < 2;
    details.replaceChildren();
    if (details.hidden) return;
    for (const [type, name] of Object.entries(names)) {
      if (!counts.has(type)) continue;
      const row = element("div");
      row.append(element("dt", name), element("dd", counts.get(type) + " 题"));
      details.append(row);
    }
  }
  function answered(value) { return typeof value === "string" && value.trim().length > 0; }
  function updateProgress() {
    const count = answers.filter(answered).length;
    find("progress").max = questions.length;
    find("progress").value = count;
    find("progress-text").textContent = "已答 " + count + " / " + questions.length + " 题";
    [...find("numbers").children].forEach((node, index) => {
      node.dataset.answered = String(answered(answers[index]));
      node.dataset.result = results[index] ? results[index].correct === null ? 'self' : results[index].correct ? 'correct' : 'wrong' : '';
      node.setAttribute("aria-label", "第 " + (index + 1) + " 题，" + (answered(answers[index]) ? "已答" : "未答"));
      if (index === current) node.setAttribute("aria-current", "step");
      else node.removeAttribute("aria-current");
    });
  }
  function pictures(title, urls, open = false) {
    const details = element("details", "", "quiz-source-images");
    details.open = open;
    details.append(element("summary", title));
    for (const [index, url] of urls.entries()) {
      const link = element("a");
      link.href = url;
      link.target = "_blank";
      link.rel = "noopener";
      link.setAttribute("aria-label", title + "第 " + (index + 1) + " 部分，打开大图");
      const img = element("img");
      img.src = url;
      img.alt = title + "第 " + (index + 1) + " 部分，可打开大图查看";
      img.loading = "lazy";
      link.append(img);
      details.append(link);
    }
    return details;
  }
  function openQuestion(index, focus = true) {
    if (index < 0 || index >= questions.length) return;
    current = index;
    const q = questions[index];
    const readOnly = locked || Boolean(results[index]);
    find("position").textContent = "第 " + (index + 1) + " / " + questions.length + " 题";
    find("question-kind").textContent = q.type_title;
    find("stem").textContent = q.qtype === "matching" ? "请选择与下面描述对应的术语" : q.stem;
    find("original").replaceChildren();
    if (q.prompt_images.length) find("original").append(pictures("题目图表", q.prompt_images, q.show_original));
    find("context").replaceChildren();
    if (q.context_images?.length) find("context").append(pictures("本题参考：机器语言指令表", q.context_images));
    find("question-note").textContent = (q.grading_mode === "self_review" ? "自行核对" : "自动判分") + (q.has_erratum ? " · 原题勘误" : "");
    const area = find("options");
    area.replaceChildren();
    if (q.qtype === "matching") {
      area.append(element("p", q.stem, "quiz-matching-stem"));
      const label = element("label", "对应术语", "quiz-answer-label");
      label.htmlFor = "quiz-term";
      const select = element("select");
      select.id = "quiz-term";
      select.name = "answer";
      select.disabled = readOnly;
      const placeholder = element("option", "请选择一个术语");
      placeholder.value = "";
      select.append(placeholder);
      for (const option of q.options) {
        const opt = element("option", option.text);
        opt.value = option.label;
        select.append(opt);
      }
      select.value = answers[index] || "";
      area.append(label, select);
    } else if (q.qtype === "single") {
      for (const option of q.options) {
        const label = element("label", "", "quiz-option");
        const radio = element("input");
        Object.assign(radio, { type: "radio", name: "answer", value: option.label, checked: answers[index] === option.label, disabled: readOnly });
        label.append(radio, element("span", option.label, "quiz-option-letter"), element("span", option.text));
        area.append(label);
      }
    } else {
      const label = element("label", "你的答案与思路", "quiz-answer-label");
      label.htmlFor = "quiz-written-answer";
      const input = element("textarea");
      Object.assign(input, { id: "quiz-written-answer", name: "answer", rows: 7, maxLength: 20000, value: answers[index] || "", disabled: readOnly });
      input.placeholder = "写下答案与思路";
      area.append(label, input);
    }
    find("previous").disabled = busy || index === 0;
    find("next").disabled = busy || index === questions.length - 1;
    find("check").disabled = busy || readOnly;
    find("check").hidden = readOnly;
    find("next").classList.toggle("quiz-primary", readOnly);
    find("feedback").replaceChildren();
    if (results[index]) renderInlineResult(results[index]);
    updateProgress();
    if (focus) find("stem").focus();
  }
  function renderInlineResult(result) {
    const area = find("feedback");
    const status = result.correct === null ? "请对照参考答案自评" : result.correct ? "回答正确" : "再看一遍，巩固这个知识点";
    area.append(element("h3", status), element("p", "参考答案　" + result.reference_answer, "quiz-reference"));
    if (result.explanation) area.append(element("p", result.explanation, "quiz-explanation"));
    if (result.review_notes) area.append(element("p", "勘误提示：" + result.review_notes, "quiz-erratum"));
    if (result.answer_images.length) area.append(pictures("原参考答案与图表", result.answer_images, questions[current].qtype === "essay"));
    if (result.correct === null) {
      const actions = element("div", "", "quiz-self-actions");
      const message = element("span", result.assessment ? "自评已保存" : "请选择自评结果", "quiz-review-status");
      const controls = ["mastered", "revisit"].map((assessment) => button(assessment === "mastered" ? "已掌握" : "需要再练", async () => {
        controls.forEach((b) => { b.disabled = true; });
        try {
          await request(page.dataset.reviewUrl, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ submission_id: result.submission_id, assessment }) });
          result.assessment = assessment;
          controls.forEach((b, index) => b.setAttribute("aria-pressed", String(["mastered", "revisit"][index] === assessment)));
          message.textContent = "自评已保存";
        } catch (error) { message.textContent = error.message; }
        finally { controls.forEach((b) => { b.disabled = false; }); }
      }));
      controls.forEach((b, index) => b.setAttribute("aria-pressed", String(["mastered", "revisit"][index] === result.assessment)));
      actions.append(...controls, message); area.append(actions);
    }
    const links = element("div", "", "quiz-knowledge-links");
    for (const link of result.knowledge_links) {
      const a = element("a", "回顾：" + link.title);
      a.href = link.url; a.target = "_blank"; a.rel = "noopener"; links.append(a);
    }
    area.append(links);
  }
  async function checkCurrent() {
    if (busy || results[current]) return;
    if (!answered(answers[current])) { find("error").textContent = "请先填写本题答案，再核对。"; return; }
    busy = true; find("check").disabled = true;
    find("error").textContent = "正在保存并核对本题…";
    try {
      results[current] = await request(page.dataset.submitUrl, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ question_id: questions[current].id, answer: answers[current] }) });
      find("error").textContent = "";
    } catch (error) { find("error").textContent = error.message; }
    finally { busy = false; openQuestion(current, false); }
  }
  function countFor(chapter) { return kind === "all" ? chapter.question_count : chapter.type_counts[kind] || 0; }
  function renderTypes() {
    const scopeCode = activeChapter?.code || pointChapter;
    const scope = scopeCode ? chapters.filter(c => c.code === scopeCode) : chapters;
    const total = scope.reduce((n, c) => n + c.question_count, 0);
    find("bank-count").textContent = total + " 道题";
    find("types").replaceChildren(...Object.entries(names).map(([type, title]) => {
      const count = type === "all" ? total : scope.reduce((n, c) => n + (c.type_counts[type] || 0), 0);
      const node = button("", () => {
        if (busy || kind === type) return;
        if (!find("practice").hidden && answers.some(answered) && !results.every(Boolean) &&
            !window.confirm("切换题型会开始一组新练习，继续吗？")) return;
        if (!find("practice").hidden) {
          openChapter(activeChapter, type);
          return;
        }
        kind = type;
        for (const option of find("types").children) {
          option.setAttribute("aria-pressed", String(option.dataset.type === kind));
        }
      }, "quiz-type");
      node.dataset.type = type;
      node.disabled = count === 0;
      node.setAttribute("aria-pressed", String(type === kind));
      node.append(element("strong", title), element("span", count + " 题"));
      return node;
    }));
  }

  function renderChapters() {
    renderTypes();
    find("filter").hidden = !point && !pointChapter && !wrongMode && !questionId;
    find("filter-text").textContent = (wrongMode ? "错题重练 · " : "") + (point ? (knowledgeTitle || point) : chapters.find(c => c.code === pointChapter)?.title || "全部章节");
    const selected = chapters.filter(c => countFor(c) > 0 && c.title.toLowerCase().includes(chapterSearch));
    find("chapter-list").replaceChildren(...selected.map(c => {
      const card = element("article", "", "chapter-card panel");
      const content = element("div", "", "chapter-card-content");
      const action = button(keepTypeAcrossChapters ? "开始练习" : "选择题型", () => {
        if (keepTypeAcrossChapters) openChapter(c);
        else chooseType(c);
      }, "button primary");
      content.append(
        element("p", c.code === "tb12" ? "补充专题" : "第 " + c.code.slice(2) + " 章", "eyebrow"),
        element("h2", c.title),
        element("p", countFor(c) + " 道题", "chapter-meta"),
        action,
      );
      card.append(content);
      return card;
    }));
    find("empty").textContent = selected.length ? "" :
      chapterSearch ? "没有匹配的练习章节。" : "此范围暂无题目，请选择其他章节。";
  }

  function chooseType(chapter) {
    activeChapter = chapter;
    activeTitle = chapter.title;
    kind = "all";
    find("setup-status").textContent = "";
    renderTypes();
    document.dispatchEvent(new CustomEvent("study:scope", { detail: { chapter: chapter.code, point: "" } }));
    show("setup");
  }
  async function openChapter(chapter, requestedType = kind) {
    if (busy) return;
    busy = true;
    const source = !find("setup").hidden ? find("setup") : !find("practice").hidden ? find("practice") : find("chapters");
    const status = source === find("setup") ? find("setup-status") : source === find("practice") ? find("error") : find("empty");
    source.setAttribute("aria-busy", "true");
    find("start").disabled = true;
    status.textContent = "正在加载题目…";
    try {
      const url = new URL(page.dataset.chaptersUrl + "/" + encodeURIComponent(chapter.code) + "/questions", location.origin);
      if (requestedType !== "all") url.searchParams.set("type", requestedType);
      if (point) url.searchParams.set("knowledge_id", point);
      scopeQuery(url);
      const data = await request(url);
      if (!Array.isArray(data.questions)) throw new Error("题目格式异常。");
      if (!data.questions.length) { status.textContent = "该范围暂无这类题，请选择其他题型。"; return; }
      kind = requestedType;
      questions = data.questions;
      answers = questions.map(() => null);
      results = questions.map(() => null);
      locked = false;
      activeTitle = chapter.title;
      activeChapter = chapter;
      renderTypes();
      const scopeURL = scopeQuery(new URL(location.href));
      scopeURL.searchParams.set('chapter_id', chapter.code);
      scopeURL.searchParams.set('type', kind);
      if (point) scopeURL.searchParams.set('knowledge_id', point); else scopeURL.searchParams.delete('knowledge_id');
      history.replaceState(null, '', scopeURL.pathname + scopeURL.search);
      document.dispatchEvent(new CustomEvent('study:scope', { detail: { chapter: chapter.code, point } }));
      find("practice-title").textContent = data.knowledge_title || chapter.title;
      find("practice-kind").textContent = names[kind] + " · " + chapter.title;
      renderTypeBreakdown();
      find("numbers").replaceChildren(...questions.map((_, index) => button(index + 1, () => { if (!busy) openQuestion(index); })));
      find("empty").textContent = "";
      find("error").textContent = "";
      find("submit").textContent = "提交练习";
      busy = false;
      openQuestion(0, false);
      show("practice");
    } catch (error) { status.textContent = error.message; }
    finally {
      busy = false;
      find("start").disabled = false;
      source.removeAttribute("aria-busy");
    }
  }
  async function loadChapters() {
    if (busy) return;
    busy = true;
    find("reload").hidden = true;
    try {
      const url = new URL(page.dataset.chaptersUrl, location.origin);
      if (pointChapter) url.searchParams.set('chapter_id', pointChapter);
      if (point) url.searchParams.set("knowledge_id", point);
      scopeQuery(url);
      const data = await request(url);
      chapters = data.chapters;
      knowledgeTitle = data.knowledge_title || "";
      renderChapters();
    } catch (error) { find("empty").textContent = error.message; find("reload").hidden = false; }
    finally { busy = false; }
    const requested = chapters.find((c) => c.code === pointChapter);
    if (requested && countFor(requested) > 0) {
      if (startsInPractice) await openChapter(requested);
      else chooseType(requested);
    } else if (pointChapter) {
      find("empty").textContent = "这个章节尚无对应题目，请选择其他章节。";
    }
  }
  function showResults() {
    const auto = results.filter((r) => r.grading_mode === "automatic");
    const correct = auto.filter((r) => r.correct).length;
    const pending = results.length - auto.length;
    find("score").textContent = activeTitle + " · 完成 " + questions.length + " 题。" + (auto.length ? "自动判分 " + auto.length + " 题，答对 " + correct + " 题。" : "") + (pending ? "另有 " + pending + " 题请对照参考答案自评。" : "");
    find("percent").textContent = auto.length ? Math.round(correct / auto.length * 100) + "%" : "自评";
    find("percent").setAttribute("aria-label", auto.length ? "自动判分题正确率" : "本次练习自行核对");
    find("review").replaceChildren(...questions.map((q, index) => {
      const result = results[index];
      const item = element("li", "", "quiz-review-item");
      const manual = result.grading_mode === "self_review";
      item.append(element("span", manual ? "对照参考答案" : result.correct ? "回答正确" : "需要巩固", manual ? "quiz-self" : result.correct ? "quiz-correct" : "quiz-incorrect"),
        element("h3", (index + 1) + ". " + q.stem));
      const choiceText = (value) => { const option = q.options.find((o) => o.label === value); return option ? (q.qtype === "matching" ? option.text : value + " · " + option.text) : value; };
      item.append(element("p", "你的答案　" + choiceText(answers[index]), "quiz-your-answer"),
        element("p", "参考答案　" + result.reference_answer, "quiz-reference"));
      if (result.explanation) item.append(element("p", result.explanation, "quiz-explanation"));
      if (result.review_notes) item.append(element("p", "勘误提示：" + result.review_notes, "quiz-erratum"));
      if (result.answer_images.length) item.append(pictures("查看原参考答案与图表", result.answer_images, q.qtype === "essay"));
      if (manual) {
        const actions = element("div", "", "quiz-self-actions");
        const status = element("span", result.assessment ? "自评已保存" : "请选择自评结果", "quiz-review-status");
        const ratingButtons = ["mastered", "revisit"].map((assessment) => button(assessment === "mastered" ? "已掌握" : "需要再练", async () => {
          ratingButtons.forEach((b) => { b.disabled = true; });
          try {
            await request(page.dataset.reviewUrl, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ submission_id: result.submission_id, assessment }) });
            result.assessment = assessment;
            ratingButtons.forEach((b, i) => b.setAttribute("aria-pressed", String(["mastered", "revisit"][i] === assessment)));
            status.textContent = "自评已保存";
          } catch (error) { status.textContent = error.message; }
          finally { ratingButtons.forEach((b) => { b.disabled = false; }); }
        }));
        ratingButtons.forEach((b, i) => b.setAttribute("aria-pressed", String(["mastered", "revisit"][i] === result.assessment)));
        actions.append(...ratingButtons, status);
        item.append(actions);
      }
      const links = element("div", "", "quiz-knowledge-links");
      for (const link of result.knowledge_links) {
        const a = element("a", "回顾：" + link.title);
        a.href = link.url; a.target = "_blank"; a.rel = "noopener";
        a.setAttribute("aria-label", "回顾：" + link.title + "，在新标签页打开并保留本次结果");
        links.append(a);
      }
      item.append(links);
      if (result.source_page) { const source = element('details', '', 'quiz-source'); source.append(element('summary', '题目来源'), element('p', result.source_page)); item.append(source); }
      return item;
    }));
    show("results");
  }
  async function submit() {
    if (busy) return;
    busy = true; locked = true;
    find("practice").setAttribute("aria-busy", "true");
    find("submit").disabled = true;
    document.querySelectorAll(".quiz-page [data-quiz-back]").forEach((b) => { b.disabled = true; });
    openQuestion(current, false);
    try {
      for (let index = 0; index < questions.length; index++) {
        if (results[index]) continue;
        find("error").textContent = "正在保存作答 " + (index + 1) + " / " + questions.length + "…";
        const result = await request(page.dataset.submitUrl, {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ question_id: questions[index].id, answer: answers[index] }),
        });
        if (result.question_id !== questions[index].id || !["automatic", "self_review"].includes(result.grading_mode)
            || result.grading_mode === "automatic" && typeof result.correct !== "boolean") throw new Error("判分数据异常，请重试。");
        results[index] = result;
      }
      find("error").textContent = "";
      showResults();
    } catch (error) {
      find("error").textContent = error.message + " 已保留答案和成功结果，点击“重试未完成提交”继续。";
      find("submit").textContent = "重试未完成提交";
    } finally {
      busy = false; find("submit").disabled = false;
      find("practice").removeAttribute("aria-busy");
      document.querySelectorAll(".quiz-page [data-quiz-back]").forEach((b) => { b.disabled = false; });
      openQuestion(current, false);
    }
  }
  find("form").addEventListener("submit", (event) => {
    event.preventDefault();
    if (busy) return;
    if (locked) { submit(); return; }
    const missing = answers.findIndex((a) => !answered(a));
    if (missing !== -1) { openQuestion(missing); find("error").textContent = "请完成剩余 " + answers.filter((a) => !answered(a)).length + " 题后提交。"; return; }
    find("confirm").showModal();
  });
  find("confirm").addEventListener("close", () => { if (find("confirm").returnValue === "submit") submit(); });
  find("previous").addEventListener("click", () => { if (!busy) openQuestion(current - 1); });
  find("next").addEventListener("click", () => { if (!busy) openQuestion(current + 1); });
  function capture(event) {
    if (locked || busy || results[current] || event.target.name !== "answer") return;
    answers[current] = event.target.value;
    find("error").textContent = "";
    updateProgress();
  }
  find("options").addEventListener("input", capture);
  find("options").addEventListener("change", capture);
  find("check").addEventListener("click", checkCurrent);
  function returnToChapters() {
    if (busy) return;
    if (!find("practice").hidden && answers.some(answered) &&
        !window.confirm("返回将结束本次练习，确定继续吗？")) return;
    const reload = Boolean(point || pointChapter || wrongMode || questionId);
    wrongMode = false; questionId = "";
    point = "";
    pointChapter = "";
    chapterSearch = "";
    find("chapter-search").value = "";
    activeChapter = null;
    if (!keepTypeAcrossChapters) kind = "all";
    history.replaceState(null, "", keepTypeAcrossChapters ? "/quiz?type=" + kind : "/quiz");
    document.dispatchEvent(new CustomEvent("study:scope", { detail: { chapter: "", point: "" } }));
    show("chapters");
    if (reload) chapters = [];
    renderChapters();
    if (reload) {
      find("empty").textContent = "正在加载章节…";
      loadChapters();
    }
  }
  find("start").addEventListener("click", () => openChapter(activeChapter));
  document.querySelectorAll(".quiz-page [data-quiz-back]").forEach(button => {
    button.addEventListener("click", returnToChapters);
  });
  find("clear-filter").addEventListener("click", returnToChapters);
  find('sheet-toggle')?.addEventListener('click', () => {
    const collapsed = document.querySelector('.quiz-workspace').classList.toggle('quiz-sheet-hidden');
    find('sheet-toggle').setAttribute('aria-expanded', String(!collapsed));
  });
  find("search").addEventListener("submit", event => {
    event.preventDefault();
    chapterSearch = find("chapter-search").value.trim().toLowerCase();
    if (!busy) renderChapters();
  });
  find("reload").addEventListener("click", loadChapters);
  loadChapters();
})();
