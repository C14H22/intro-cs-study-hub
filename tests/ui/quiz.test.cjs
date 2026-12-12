const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');
const { execFileSync } = require('node:child_process');
const root = path.resolve(__dirname, '../..');
const source = fs.readFileSync(path.join(root, 'static/js/quiz.js'), 'utf8');
const template = execFileSync(process.env.PYTHON || 'python3', ['-c', [
  'from app import app',
  'client = app.test_client()',
  "with client.session_transaction() as session: session.update(account_name='test-student', account_csrf='test-token')",
  "print(client.get('/quiz').get_data(as_text=True))",
].join('\n')], { cwd: root, encoding: 'utf8', env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1' } });
const tick = () => new Promise((resolve) => setImmediate(resolve));

async function start(kind = 'single', search = null) {
  const dom = new JSDOM(template, {
    url: 'http://localhost/quiz?' + (search ?? ('chapter_id=ch01&type=' + kind)),
    runScripts: 'outside-only',
  });
  const { window } = dom;
  const page = window.document.querySelector('.quiz-page');
  Object.assign(page.dataset, { chaptersUrl: '/quiz/api/chapters', submitUrl: '/quiz/api/submit', reviewUrl: '/quiz/api/self-review' });
  window.confirm = () => true;
  window.HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  const calls = [];
  let failNext = false;
  const kinds = ['single', 'short_answer', 'matching', 'essay'];
  window.fetch = async (url, options = {}) => {
    const endpoint = String(url);
    const body = options.body ? JSON.parse(options.body) : null;
    calls.push({ endpoint, body, headers: options.headers });
    if (endpoint === '/quiz/api/submit' && failNext) { failNext = false; throw new TypeError('offline'); }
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
    else throw new Error('Unexpected URL: ' + endpoint);
    return { ok: true, json: async () => data };
  };
  window.eval(source);
  await tick(); await tick();
  return { dom, window, doc: window.document, calls, fail: () => { failNext = true; } };
}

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
  ui.dom.window.close();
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

test('wrong-question entry preserves its exact scope across types and clears it when leaving', async () => {
  const ui=await start('all','chapter_id=ch01&type=all&mode=wrong&question_id=3');
  const scoped=ui.calls.filter(c=>c.endpoint.includes('/chapters'));
  assert.ok(scoped.length>=2);
  for(const call of scoped){const url=new URL(call.endpoint,'http://localhost');assert.equal(url.searchParams.get('mode'),'wrong');assert.equal(url.searchParams.get('question_id'),'3');}
  ui.doc.querySelector('[data-type=single]').click();await tick();await tick();
  const last=new URL(ui.calls.at(-1).endpoint,'http://localhost');
  assert.equal(last.searchParams.get('mode'),'wrong');assert.equal(last.searchParams.get('question_id'),'3');
  ui.doc.querySelector('#quiz-clear-filter').click();await tick();await tick();
  assert.equal(ui.window.location.search,'');
  assert.equal(new URL(ui.calls.at(-1).endpoint,'http://localhost').searchParams.has('mode'),false);
  ui.window.close();
});

test('saving an answer sends the current page session token',async()=>{
  const ui=await start();ui.doc.querySelector('meta[name=csrf-token]').content='page-session-token';
  const radio=ui.doc.querySelector('input[value=A]');radio.checked=true;radio.dispatchEvent(new ui.window.Event('change',{bubbles:true}));
  ui.doc.querySelector('#quiz-check').click();await tick();await tick();
  assert.equal(ui.calls.find(c=>c.endpoint==='/quiz/api/submit').headers['X-CSRF-Token'],'page-session-token');
  ui.window.close();
});
