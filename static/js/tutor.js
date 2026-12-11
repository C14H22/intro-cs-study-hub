(() => {
  const widget = document.querySelector('.study-tutor');
  const shell = document.querySelector('.study-shell');
  if (!widget || !shell) return;

  const panel = widget.querySelector('.tutor-panel');
  const toggle = widget.querySelector('.tutor-toggle');
  const context = widget.querySelector('[data-tutor-context]');
  const log = widget.querySelector('[data-tutor-log]');
  const status = widget.querySelector('[data-tutor-status]');
  const form = widget.querySelector('form');
  const input = form.querySelector('textarea');
  const send = form.querySelector('[type=submit]');
  const clear = widget.querySelector('[data-tutor-clear]');
  const intro = log.firstElementChild;
  let history = [];
  let pending = false;

  function setStatus(message) {
    status.textContent = message;
    status.hidden = !message;
  }

  function show(open) {
    panel.hidden = !open;
    toggle.setAttribute('aria-expanded', String(open));
    if (open) {
      updateContext();
      input.focus();
      log.scrollTop = log.scrollHeight;
    } else {
      toggle.focus();
    }
  }

  function updateContext() {
    const current = shell.querySelector('.chapter-tree [aria-current=location]');
    const pageTitle = shell.querySelector('main h1');
    context.textContent = shell.dataset.chapter && (current || pageTitle)
      ? (current?.lastElementChild?.textContent || pageTitle?.textContent || current?.textContent).trim()
      : '计算机科学导论';
  }

  function appendMessage(message, own, sources = []) {
    const entry = document.createElement('div');
    entry.className = own ? 'tutor-message tutor-message-own' : 'tutor-message';
    const text = document.createElement('p');
    text.textContent = message;
    entry.append(text);
    if (sources.length) {
      const list = document.createElement('ul');
      for (const source of sources) {
        const item = document.createElement('li');
        const link = document.createElement('a');
        link.href = source.url;
        link.textContent = source.title;
        item.append(link);
        list.append(item);
      }
      entry.append(list);
    }
    log.append(entry);
    log.scrollTop = log.scrollHeight;
    return entry;
  }

  toggle.addEventListener('click', () => show(panel.hidden));
  widget.querySelector('[data-tutor-close]').addEventListener('click', () => show(false));
  panel.addEventListener('keydown', event => {
    if (event.key === 'Escape') {
      event.stopPropagation();
      show(false);
    }
  });
  document.addEventListener('study:scope', updateContext);
  addEventListener('hashchange', updateContext);
  clear.addEventListener('click', () => {
    history = [];
    log.replaceChildren(intro);
    setStatus('');
    input.focus();
  });

  form.addEventListener('submit', async event => {
    event.preventDefault();
    const question = input.value.trim();
    if (pending || !question) return;
    pending = true;
    send.disabled = clear.disabled = true;
    input.value = '';
    setStatus(widget.dataset.ai === 'true' ? '水母正在想…' : '正在查找课程资料…');
    const outgoing = appendMessage(question, true);
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 26000);

    try {
      const response = await fetch(widget.dataset.tutorUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': widget.dataset.csrf },
        body: JSON.stringify({
          question,
          chapter: shell.dataset.chapter || '',
          point: shell.dataset.knowledge || '',
          module: shell.dataset.module,
          history,
        }),
        signal: controller.signal,
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || typeof data.answer !== 'string') {
        throw new Error(data.error || '水母暂时无法回复，请稍后再试。');
      }
      setStatus(data.notice || '');
      appendMessage(data.answer, false, data.sources);
      if (data.mode === 'ai') {
        history = [
          ...history,
          { role: 'user', content: question.slice(0, 1000) },
          { role: 'assistant', content: data.answer.slice(0, 1000) },
        ].slice(-4);
      }
    } catch (error) {
      outgoing.remove();
      if (!input.value) input.value = question;
      setStatus(error.name === 'AbortError' ? '等待超时，请重新发送。' : error.message);
    } finally {
      clearTimeout(timeout);
      pending = false;
      send.disabled = clear.disabled = false;
    }
  });
})();
