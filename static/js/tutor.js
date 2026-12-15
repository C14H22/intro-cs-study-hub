(() => {
  const widget = document.querySelector('.study-tutor');
  const shell = document.querySelector('.study-shell') || document.querySelector('[data-study-context]');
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
  let dock = null;
  let dragging = null;
  let ignoreClickUntil = 0;
  try {
    const saved = JSON.parse(localStorage.getItem('cs-tutor-position'));
    if (saved && Number.isFinite(saved.x) && Number.isFinite(saved.y)) {
      dock = {x:Math.max(0,Math.min(1,saved.x)),y:Math.max(0,Math.min(1,saved.y))};
    }
  } catch {}

  function positionTutor() {
    const box = widget.getBoundingClientRect();
    if (!box.width || !box.height) return;
    const width = window.innerWidth, height = window.innerHeight, edge = 12;
    const right = dock ? dock.x * width : width - (width <= 600 ? 12 : 22);
    const bottom = dock ? dock.y * height : height - 18;
    const left = Math.max(edge, Math.min(width-box.width-edge, right-box.width));
    const top = Math.max(edge, Math.min(height-box.height-edge, bottom-box.height));
    widget.style.insetInlineEnd = 'auto';
    widget.style.insetBlockEnd = 'auto';
    widget.style.left = left + 'px';
    widget.style.top = top + 'px';
  }

  function startDrag(event) {
    if (event.button !== 0 || event.target.closest('.tutor-header button')) return;
    const box = widget.getBoundingClientRect();
    dragging = {id:event.pointerId,x:event.clientX,y:event.clientY,right:box.right,bottom:box.bottom,moved:false,handle:event.currentTarget};
    event.currentTarget.setPointerCapture?.(event.pointerId);
  }
  function moveDrag(event) {
    if (!dragging || event.pointerId !== dragging.id) return;
    const dx=event.clientX-dragging.x,dy=event.clientY-dragging.y;
    if (!dragging.moved && Math.hypot(dx,dy)<5) return;
    dragging.moved=true;
    widget.classList.add('is-dragging');
    dock={x:(dragging.right+dx)/window.innerWidth,y:(dragging.bottom+dy)/window.innerHeight};
    positionTutor();
    event.preventDefault();
  }
  function endDrag(event) {
    if (!dragging || event.pointerId !== dragging.id) return;
    if (dragging.moved) {
      const box=widget.getBoundingClientRect();
      dock={x:box.right/window.innerWidth,y:box.bottom/window.innerHeight};
      try { localStorage.setItem('cs-tutor-position',JSON.stringify(dock)); } catch {}
      ignoreClickUntil=Date.now()+300;
    }
    const handle=dragging.handle;
    dragging=null;
    widget.classList.remove('is-dragging');
    if (handle.hasPointerCapture?.(event.pointerId)) handle.releasePointerCapture(event.pointerId);
  }
  [toggle,widget.querySelector('.tutor-header')].forEach(handle=>{
    handle.addEventListener('pointerdown',startDrag);
    handle.addEventListener('pointermove',moveDrag);
    handle.addEventListener('pointerup',endDrag);
    handle.addEventListener('pointercancel',endDrag);
    handle.addEventListener('lostpointercapture',endDrag);
  });
  window.addEventListener('resize',positionTutor);
  if (window.ResizeObserver) new ResizeObserver(positionTutor).observe(widget);
  positionTutor();

  function setStatus(message) {
    status.textContent = message;
    status.hidden = !message;
  }

  function show(open) {
    panel.hidden = !open;
    positionTutor();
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

  function appendMessage(message, own, sources = [], rich = false) {
    const entry = document.createElement('div');
    entry.className = own ? 'tutor-message tutor-message-own' : 'tutor-message';
    const renderer = rich && window.StudyTutorFormat?.render;
    let content;
    if (renderer) {
      try {
        // The formatter disables raw HTML, remote images and trusted TeX commands.
        const formatted = document.createElement('div');
        formatted.className = 'tutor-rich';
        formatted.innerHTML = renderer(message);
        content = formatted;
      } catch {
        // A renderer failure still leaves the reply readable as text.
      }
    }
    if (!content) {
      content = document.createElement('p');
      content.textContent = message;
    }
    entry.append(content);
    if (sources.length) {
      const list = document.createElement('ul');
      list.className = 'tutor-sources';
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

  toggle.addEventListener('click', () => { if (Date.now() >= ignoreClickUntil) show(panel.hidden); });
  document.querySelectorAll('[data-tutor-launch],[data-tutor-prompt]').forEach(button => {
    button.addEventListener('click', () => {
      show(true);
      if (button.dataset.tutorPrompt) input.value = button.dataset.tutorPrompt;
      input.focus();
    });
  });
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
          module: shell.dataset.module || 'learn',
          history,
        }),
        signal: controller.signal,
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || typeof data.answer !== 'string') {
        throw new Error(data.error || '水母暂时无法回复，请稍后再试。');
      }
      setStatus(data.notice || '');
      appendMessage(data.answer, false, data.sources, data.mode === 'ai');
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
