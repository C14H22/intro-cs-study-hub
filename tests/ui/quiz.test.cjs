const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');
const root = path.resolve(__dirname, '../..');
const source = fs.readFileSync(path.join(root, 'static/js/quiz.js'), 'utf8');
const historySource = fs.readFileSync(path.join(root, 'static/js/practice-history.js'), 'utf8');
const template = fs.readFileSync(path.join(root, 'templates/quiz.html'), 'utf8');
const tick = () => new Promise((resolve) => setImmediate(resolve));

async function start(kind = 'single', search = null, { storage = {}, saved = new Map(), account = 'student' } = {}) {
  const dom = new JSDOM('<!doctype html><html><body>' + template + '</body></html>', {
    url: 'http://localhost/quiz?' + (search ?? ('chapter_id=ch01&type=' + kind)),
    runScripts: 'outside-only',
  });
  const { window } = dom;
  const page = window.document.querySelector('.quiz-page');
  Object.assign(page.dataset, { chaptersUrl: '/quiz/api/chapters', submitUrl: '/quiz/api/submit',
    reviewUrl: '/quiz/api/self-review', historyUrl: '/quiz/api/history', account, csrf: 'session-token' });
  for (const [key, value] of Object.entries(storage)) window.localStorage.setItem(key, value);
  window.HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  const calls = [];
  let failQuestion;
  const kinds = ['single', 'short_answer', 'matching', 'essay'];
  window.fetch = async (url, options = {}) => {
    const endpoint = String(url);
    const body = options.body ? JSON.parse(options.body) : null;
    calls.push({ endpoint, body });
    if (endpoint === '/quiz/api/submit' && (failQuestion === true || failQuestion === body.question_id)) {
      failQuestion = null; throw new TypeError('offline');
    }
    let data;
    if (new URL(endpoint, 'http://localhost').pathname === '/quiz/api/chapters') {
      const params=new URL(endpoint,'http://localhost').searchParams;
      let available=[
        {code:'ch01',title:'数据表示与存储',question_count:8,type_counts:Object.fromEntries(kinds.map(k=>[k,2]))},
        {code:'ch02',title:'数据操作',question_count:12,type_counts:Object.fromEntries(kinds.map(k=>[k,3]))},
      ];
      if(params.has('chapter_id')) available=available.filter(c=>c.code===params.get('chapter_id'));
      if(params.has('knowledge_id')) available=available.filter(c=>c.code==='ch01');
      data={knowledge_title:params.has('knowledge_id')?'网络与协议分层':null,chapters:available,
        types:kinds.map(k=>({code:k,title:k,question_count:available.reduce((n,c)=>n+c.type_counts[k],0)}))};
    }
    else if (endpoint.includes('/questions')) {
      const type = new URL(endpoint).searchParams.get('type');
      const questionTypes = type ? [type, type] : kinds.flatMap((k) => [k, k]);
      data = { chapter: { code: 'ch01', title: '数据表示与存储' }, knowledge_title: '网络与协议分层', questions: questionTypes.map((qtype, index) => ({
        id: index + 1, qtype, type_title: qtype, stem: 'Question ' + (index + 1), options: qtype === 'single' || qtype === 'matching' ? [{ label: 'A', text: 'AND' }, { label: 'B', text: 'OR' }] : [],
        grading_mode: ['single', 'matching'].includes(qtype) ? 'automatic' : 'self_review', prompt_images: [], context_images: [], show_original: false,
      })) };
    } else if (endpoint === '/quiz/api/submit') data = {
      question_id: body.question_id, submission_id: body.question_id + 100,
      grading_mode: ['single', 'matching'].includes(kind) ? 'automatic' : 'self_review',
      correct: ['single', 'matching'].includes(kind) ? true : null, correct_option: 'A',
      reference_answer: 'Reference answer', explanation: 'Explanation', answer_images: [], review_notes: '', source_page: 'PDF 1',
      knowledge_links: [{ title: '布尔运算', url: '/chapters/ch01#ch01-k02' }],
    };
    else if (endpoint === '/quiz/api/self-review') data = body;
    else if (endpoint === '/quiz/api/history') {
      data = { attempts: [...saved.entries()].map(([id, { snapshot }]) => ({
        id, title: snapshot.title, kind: snapshot.kind, updatedAt: snapshot.updatedAt,
        total: snapshot.questions.length, complete: snapshot.complete,
        answered: snapshot.answers.filter(answer => answer?.trim()).length,
      })) };
    } else if (endpoint.startsWith('/quiz/api/history/')) {
      const id = endpoint.split('/').at(-1);
      if (options.method === 'PUT') {
        assert.equal(options.headers['X-CSRF-Token'], 'session-token');
        saved.set(id, body);
      }
      data = saved.get(id);
      if (!data) return { ok: false, status: 404, json: async () => ({ error: { message: '未找到这次练习。' } }) };
    }
    else throw new Error('Unexpected URL: ' + endpoint);
    return { ok: true, json: async () => data };
  };
  window.eval(historySource + "\n" + source);
  await tick(); await tick();
  return { dom, window, doc: window.document, calls, fail: (question = true) => { failQuestion = question; } };
}

function answer(ui, value = 'A') {
  const field = ui.doc.querySelector('textarea, #quiz-term, input[value=' + value + ']');
  if (field.type === 'radio') field.checked = true;
  else field.value = value;
  field.dispatchEvent(new ui.window.Event('input', { bubbles: true }));
}

function confirmSubmit(ui) {
  ui.doc.querySelector('#quiz-form').dispatchEvent(new ui.window.Event('submit', { bubbles: true, cancelable: true }));
  const dialog = ui.doc.querySelector('#quiz-confirm');
  assert.equal(dialog.open, true);
  dialog.returnValue = 'submit';
  dialog.dispatchEvent(new ui.window.Event('close'));
}

test('an immediate exit preserves the current question and ungraded answers for the same account', async () => {
  const first = await start('essay');
  first.doc.querySelector('textarea').value = '记录一\n继续写';
  first.doc.querySelector('textarea').dispatchEvent(new first.window.Event('input', { bubbles: true }));
  first.doc.querySelector('#quiz-next').click();
  const search = first.window.location.search.slice(1);
  const storage = { ...first.window.localStorage };
  first.dom.window.close();

  const reopened = await start('essay', search, { storage });
  assert.match(reopened.doc.querySelector('#quiz-position').textContent, /第 2 \/ 2/);
  assert.match(reopened.doc.querySelector('#quiz-progress-text').textContent, /1 \/ 2/);
  reopened.doc.querySelector('#quiz-previous').click();
  assert.equal(reopened.doc.querySelector('textarea').value, '记录一\n继续写');
  reopened.doc.querySelector('#quiz-open-history').click();
  await tick();
  assert.match(reopened.doc.querySelector('#quiz-history-list').textContent, /进行中.*继续作答/);
  reopened.dom.window.close();

  const otherAccount = await start('essay', 'history=1', { storage, account: 'other-student' });
  assert.equal(otherAccount.doc.querySelector('#quiz-history-list').children.length, 0);
  otherAccount.dom.window.close();
});

test('reopening a partially submitted attempt only retries ungraded questions and keeps separate attempts', async () => {
  const first = await start();
  answer(first);
  first.doc.querySelector('#quiz-next').click();
  answer(first);
  first.fail(2);
  confirmSubmit(first);
  await tick(); await tick();
  assert.match(first.doc.querySelector('#quiz-submit').textContent, /重试/);
  const storage = { ...first.window.localStorage };
  const search = first.window.location.search.slice(1);
  first.dom.window.close();

  const saved = new Map();
  const resumed = await start('single', search, { storage, saved });
  resumed.doc.querySelector('#quiz-form').dispatchEvent(new resumed.window.Event('submit', { cancelable: true }));
  await tick(); await tick();
  assert.deepEqual(resumed.calls.filter(call => call.endpoint === '/quiz/api/submit').map(call => call.body.question_id), [2]);
  assert.equal(resumed.doc.querySelector('#quiz-results').hidden, false);
  assert.equal(resumed.doc.querySelectorAll('.quiz-your-answer').length, 2);
  await new Promise(resolve => setTimeout(resolve, 450));
  assert.equal(saved.size, 1);
  resumed.dom.window.close();

  const newSession = await start('single', 'history=1', { saved });
  assert.match(newSession.doc.querySelector('#quiz-history-list').textContent, /已提交/);
  newSession.doc.querySelector('#quiz-history-list button').click();
  await tick();
  assert.equal(newSession.doc.querySelector('#quiz-results').hidden, false);
  assert.equal(newSession.doc.querySelector('#quiz-percent').textContent, '100%');
  assert.equal(newSession.calls.some(call => call.endpoint === '/quiz/api/submit'), false);
  newSession.doc.querySelector('#quiz-results [data-quiz-back]').click();
  await tick();
  newSession.doc.querySelector('#quiz-chapter-list button').click();
  newSession.doc.querySelector('#quiz-start').click();
  await tick(); await tick();
  answer(newSession);
  newSession.doc.querySelector('#quiz-open-history').click();
  await tick();
  assert.equal(newSession.doc.querySelector('#quiz-history-list').children.length, 2);
  newSession.dom.window.close();
});

test('four type blocks load; choices survive navigation and a single check locks only that question', async () => {
  const ui = await start(); const { doc, window } = ui;
  assert.equal(doc.querySelectorAll('#quiz-types button').length, 5);
  assert.equal(doc.querySelector('#quiz-practice').hidden, false);
  const radio = doc.querySelector('input[value=A]'); radio.checked = true;
  radio.dispatchEvent(new window.Event('change', { bubbles: true }));
  doc.querySelector('#quiz-next').click();
  assert.equal(doc.querySelector('input[value=A]').checked, false);
  doc.querySelector('#quiz-previous').click();
  assert.equal(doc.querySelector('input[value=A]').checked, true);
  doc.querySelector('#quiz-check').click(); await tick(); await tick();
  assert.match(doc.querySelector('#quiz-feedback').textContent, /回答正确/);
  assert.equal(doc.querySelector('input[value=A]').disabled, true);
  const review = doc.querySelector('#quiz-feedback a');
  assert.equal(review.getAttribute('href'), '/chapters/ch01#ch01-k02');
  assert.equal(review.target, '_blank');
  doc.querySelector('#quiz-next').click();
  assert.equal(doc.querySelector('input[value=A]').disabled, false);
  ui.dom.window.close();
});

test('written answers keep line breaks, are not reported as wrong, and persist self-assessment', async () => {
  const ui = await start('essay'); const { doc, window } = ui;
  let input = doc.querySelector('textarea'); input.value = 'Overflow\n截断';
  input.dispatchEvent(new window.Event('input', { bubbles: true }));
  doc.querySelector('#quiz-next').click(); doc.querySelector('#quiz-previous').click();
  assert.equal(doc.querySelector('textarea').value, 'Overflow\n截断');
  doc.querySelector('#quiz-check').click(); await tick(); await tick();
  assert.match(doc.querySelector('#quiz-feedback').textContent, /自评/);
  assert.doesNotMatch(doc.querySelector('#quiz-feedback').textContent, /回答正确/);
  [...doc.querySelectorAll('#quiz-feedback button')].find((b) => b.textContent === '已掌握').click();
  await tick(); await tick();
  assert.equal(ui.calls.at(-1).body.assessment, 'mastered');
  assert.match(doc.querySelector('#quiz-feedback').textContent, /自评已保存/);
  const search = window.location.search.slice(1);
  const storage = { ...window.localStorage };
  ui.dom.window.close();
  const restored = await start('essay', search, { storage });
  assert.equal(restored.doc.querySelector('textarea').value, 'Overflow\n截断');
  assert.equal(restored.doc.querySelector('#quiz-feedback button[aria-pressed=true]').textContent, '已掌握');
  restored.dom.window.close();
});

test('matching select and failed request preserve the selected answer for retry', async () => {
  const ui = await start('matching'); const { doc, window } = ui;
  const select = doc.querySelector('select'); select.value = 'B';
  select.dispatchEvent(new window.Event('change', { bubbles: true }));
  ui.fail(); doc.querySelector('#quiz-check').click(); await tick(); await tick();
  assert.equal(doc.querySelector('select').value, 'B');
  assert.equal(doc.querySelector('#quiz-check').disabled, false);
  doc.querySelector('#quiz-check').click(); await tick(); await tick();
  assert.equal(doc.querySelector('select').disabled, true);
  assert.match(doc.querySelector('#quiz-feedback').textContent, /Reference answer/);
  ui.dom.window.close();
});

test('whole-session submit reuses already checked results without posting twice', async () => {
  const ui = await start(); const { doc, window } = ui;
  function choose() { const radio = doc.querySelector('input[value=A]'); radio.checked = true; radio.dispatchEvent(new window.Event('change', { bubbles: true })); }
  choose(); doc.querySelector('#quiz-check').click(); await tick(); await tick();
  doc.querySelector('#quiz-next').click(); choose();
  doc.querySelector('#quiz-form').dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
  const dialog = doc.querySelector('#quiz-confirm'); assert.equal(dialog.open, true);
  dialog.returnValue = 'submit'; dialog.dispatchEvent(new window.Event('close'));
  await tick(); await tick();
  assert.equal(doc.querySelector('#quiz-results').hidden, false);
  assert.equal(doc.querySelector('#quiz-percent').textContent, '100%');
  assert.equal(ui.calls.filter((c) => c.endpoint === '/quiz/api/submit').length, 2);
  ui.dom.window.close();
});


test('knowledge entry loads all eight questions across four types instead of defaulting to single choice', async () => {
  const ui = await start('all', 'chapter_id=ch01&knowledge_id=ch01-k02');
  const { doc } = ui;
  const calls = ui.calls.filter((c) => c.endpoint.includes('/questions'));
  assert.equal(calls.length, 1);
  const request = new URL(calls[0].endpoint);
  assert.equal(request.searchParams.get('knowledge_id'), 'ch01-k02');
  assert.equal(request.searchParams.has('type'), false);
  assert.equal(doc.querySelectorAll('#quiz-numbers button').length, 8);
  assert.match(doc.querySelector('#quiz-progress-text').textContent, /0 \/ 8/);
  assert.match(doc.querySelector('#quiz-practice-kind').textContent, /全部题型/);
  assert.equal(doc.querySelector('#quiz-type-breakdown').hidden, false);
  assert.deepEqual([...doc.querySelectorAll('#quiz-type-breakdown dd')].map(count => count.textContent), [
    '2 题', '2 题', '2 题', '2 题',
  ]);
  doc.querySelectorAll('#quiz-numbers button')[2].click();
  assert.ok(doc.querySelector('textarea'));
  doc.querySelectorAll('#quiz-numbers button')[4].click();
  assert.ok(doc.querySelector('select'));
  doc.querySelectorAll('#quiz-numbers button')[6].click();
  assert.ok(doc.querySelector('textarea'));
  doc.querySelector('#quiz-practice [data-quiz-back]').click();
  await tick(); await tick();
  assert.match(doc.querySelector('#quiz-bank-count').textContent, /20 道题/);
  assert.equal(doc.querySelectorAll('#quiz-chapter-list button').length, 2);
  doc.querySelector('#quiz-chapter-list button').click();
  assert.equal(doc.querySelector('#quiz-setup').hidden, false);
  doc.querySelector('#quiz-types button[data-type=essay]').click();
  doc.querySelector('#quiz-start').click();
  await tick(); await tick();
  assert.equal(new URL(ui.calls.at(-1).endpoint).searchParams.get('type'), 'essay');
  assert.equal(doc.querySelector('#quiz-type-breakdown').hidden, true);
  assert.equal(doc.querySelectorAll('#quiz-numbers button').length, 2);
  ui.dom.window.close();
});

test('explicit type remains honored for a knowledge entry; clearing the filter reloads full counts', async () => {
  const ui = await start('essay', 'chapter_id=ch01&knowledge_id=ch01-k02&type=essay');
  assert.equal(ui.doc.querySelectorAll('#quiz-numbers button').length, 2);
  assert.equal(new URL(ui.calls.at(-1).endpoint).searchParams.get('type'), 'essay');
  ui.doc.querySelector('#quiz-practice [data-quiz-back]').click();
  await tick(); await tick();
  const reload = ui.calls.filter((c) => new URL(c.endpoint, 'http://localhost').pathname === '/quiz/api/chapters').at(-1);
  assert.equal(new URL(reload.endpoint).searchParams.has('knowledge_id'), false);
  assert.equal(ui.doc.querySelector('#quiz-filter').hidden, true);
  ui.dom.window.close();
});

test('chapter entry shows that chapter counts instead of whole-bank totals',async()=>{
  const ui=await start('all');const {doc}=ui;
  const summary=ui.calls.find(c=>new URL(c.endpoint,'http://localhost').pathname==='/quiz/api/chapters');
  assert.equal(new URL(summary.endpoint).searchParams.get('chapter_id'),'ch01');
  assert.equal(doc.querySelector('[data-type=all] span').textContent,'8 题');
  for(const type of ['single','short_answer','matching','essay']) assert.equal(doc.querySelector(`[data-type=${type}] span`).textContent,'2 题');
  doc.querySelector('[data-type=essay]').click();await tick();await tick();
  assert.equal(doc.querySelector('[data-type=all] span').textContent,'8 题');
  assert.equal(doc.querySelectorAll('#quiz-numbers button').length,2);
  ui.dom.window.close();
});

test('choosing a chapter from the full bank narrows counts and returning restores them',async()=>{
  const ui=await start('single','type=single');const {doc}=ui;
  assert.equal(doc.querySelector('[data-type=all] span').textContent,'20 题');
  assert.equal(doc.querySelectorAll('#quiz-chapter-list button').length,2);
  doc.querySelector('#quiz-chapter-list button').click();await tick();await tick();
  assert.equal(doc.querySelector('[data-type=all] span').textContent,'8 题');
  assert.equal(doc.querySelector('[data-type=single] span').textContent,'2 题');
  doc.querySelector('#quiz-practice [data-quiz-back]').click();
  assert.equal(doc.querySelector('[data-type=all] span').textContent,'20 题');
  ui.dom.window.close();
});


test('default entry asks for chapter then question type; the sidebar skips chapter selection', async () => {
  const bank = await start('all', '');
  const { doc } = bank;
  assert.equal(doc.querySelector('#quiz-chapters').hidden, false);
  assert.equal(doc.querySelector('#quiz-setup').hidden, true);
  assert.equal(bank.calls.some(call => call.endpoint.includes('/questions')), false);
  doc.querySelector('#quiz-chapter-search').value = '数据表示';
  doc.querySelector('#quiz-search').dispatchEvent(new bank.window.Event('submit', { cancelable: true }));
  assert.equal(doc.querySelectorAll('#quiz-chapter-list .chapter-card').length, 1);
  assert.equal(doc.querySelector('.chapter-card h2').textContent, '数据表示与存储');
  doc.querySelector('#quiz-chapter-list button').click();
  assert.equal(doc.querySelector('#quiz-setup').hidden, false);
  assert.equal(doc.querySelector('[data-type=all]').getAttribute('aria-pressed'), 'true');
  assert.equal(bank.calls.some(call => call.endpoint.includes('/questions')), false);
  doc.querySelector('#quiz-start').click();
  await tick(); await tick();
  assert.equal(doc.querySelector('#quiz-practice').hidden, false);
  assert.equal(doc.querySelectorAll('#quiz-numbers button').length, 8);
  bank.window.close();

  const sidebar = await start('all', 'chapter_id=ch02');
  assert.equal(sidebar.doc.querySelector('#quiz-setup').hidden, false);
  assert.equal(sidebar.doc.querySelector('#quiz-page-title').textContent, '数据操作');
  assert.equal(sidebar.doc.querySelector('[data-type=all] span').textContent, '12 题');
  assert.equal(sidebar.calls.some(call => call.endpoint.includes('/questions')), false);
  sidebar.window.close();
});
