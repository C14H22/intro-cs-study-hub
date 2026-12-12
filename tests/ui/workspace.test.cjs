const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { JSDOM } = require('jsdom');
const root = path.resolve(__dirname,'../..');
const source = fs.readFileSync(path.join(root,'static/js/site.js'),'utf8');
function start(route='/chapters/ch01',mobile=false,loggedIn=true,storage={}) {
  const command = [
    'from app import app',
    'client = app.test_client()',
    loggedIn ? "with client.session_transaction() as session: session.update(account_name='test-student', account_csrf='test-token')" : '',
    `print(client.get(${JSON.stringify(route)}).get_data(as_text=True))`,
  ].join('\n');
  const html = execFileSync(process.env.PYTHON||'python3',['-c',command],{cwd:root,encoding:'utf8',env:{...process.env,PYTHONUTF8:'1',PYTHONDONTWRITEBYTECODE:'1'}});
  const dom = new JSDOM(html,{url:'http://localhost'+route,runScripts:'outside-only'});
  dom.window.matchMedia=query=>({matches:query.includes('max-width')&&mobile});
  for(const [key,value] of Object.entries(storage)) dom.window.localStorage.setItem(key,value);
  dom.window.eval(dom.window.document.head.querySelector('script:not([src])').textContent);
  const initial={sidebar:dom.window.document.documentElement.dataset.sidebar,theme:dom.window.document.documentElement.dataset.theme};
  dom.window.eval(source);
  return {dom,window:dom.window,doc:dom.window.document,initial};
}

test('saved theme and sidebar width are restored before deferred initialization',()=>{
  const ui=start('/chapters',false,true,{'cs-sidebar-open':'false','cs-theme':'dark'});
  assert.deepEqual(ui.initial,{sidebar:'collapsed',theme:'dark'});
  assert.equal(ui.doc.body.classList.contains('sidebar-collapsed'),true);
  ui.doc.querySelector('[data-sidebar-toggle]').click();
  assert.equal(ui.doc.documentElement.dataset.sidebar,'expanded');
  assert.equal(ui.doc.body.classList.contains('sidebar-collapsed'),false);
  ui.dom.window.close();
});

test('workspace entry styles load in the head and related knowledge pages keep the campus heading',()=>{
  for(const route of ['/chapters','/slides','/quiz','/map','/knowledge','/overview']){
    const ui=start(route);
    assert.equal(ui.doc.body.querySelectorAll('link[rel=stylesheet]').length,0,route);
    assert.ok(ui.doc.head.querySelector('link[rel=stylesheet][href$="tutor.css"]'),route);
    if(route==='/quiz') assert.ok(ui.doc.head.querySelector('link[href$="quiz.css"]'));
    const banner=ui.doc.querySelector('.page-banner--compact');
    assert.ok(banner?.querySelector('.page-banner__copy > h1.page-banner__title'),route);
    if(route!=='/overview') assert.match(banner.getAttribute('style'),/band-plaza.jpg/);
    ui.dom.window.close();
  }
});

test('workspace heading stays visible when the global entrance script runs',()=>{
  const ui=start('/chapters');
  assert.ok(ui.doc.querySelector('.study-shell [data-reveal]'));
  ui.window.eval(fs.readFileSync(path.join(root,'static/js/app.js'),'utf8'));
  assert.equal(ui.doc.documentElement.classList.contains('js-reveal'),false);
  ui.dom.window.close();
});
test('all modules keep a selected chapter and knowledge point in their destinations',()=>{
  const ui=start();
  ui.window.history.replaceState(null,'','#ch01-k04');ui.window.dispatchEvent(new ui.window.HashChangeEvent('hashchange'));
  assert.equal(ui.doc.querySelector('[data-module-link=learn]').getAttribute('href'),'/chapters/ch01#ch01-k04');
  assert.equal(new URL(ui.doc.querySelector('[data-module-link=slides]').href).searchParams.get('knowledge_id'),'ch01-k04');
  assert.equal(new URL(ui.doc.querySelector('[data-module-link=quiz]').href).searchParams.get('knowledge_id'),'ch01-k04');
  assert.equal(ui.doc.querySelector('.tree-children a[aria-current=location]').dataset.scopePoint,'ch01-k04');
  ui.doc.querySelector('[data-sidebar-toggle]').click();assert.equal(ui.doc.body.classList.contains('sidebar-collapsed'),true);
  ui.dom.window.close();
});
test('mobile directory opens and closes, and theme control changes appearance',()=>{
  const ui=start('/chapters/ch01',true);
  ui.doc.querySelector('.sidebar-open').click();assert.equal(ui.doc.body.classList.contains('sidebar-visible'),true);
  ui.doc.getElementById('main-content').click();assert.equal(ui.doc.body.classList.contains('sidebar-visible'),false);
  ui.doc.querySelector('[data-theme-toggle]').click();assert.equal(ui.doc.documentElement.dataset.theme,'dark');
  assert.equal(ui.window.localStorage.getItem('cs-theme'),'dark');ui.dom.window.close();
});
test('course page input changes the PDF destination without losing module context',()=>{
  const ui=start('/slides/ch01?knowledge_id=ch01-k04&page=52');
  const input=ui.doc.getElementById('pdf-page');assert.equal(input.value,'52');
  ui.doc.querySelector('[data-pdf-next]').click();assert.equal(input.value,'53');
  assert.match(ui.doc.getElementById('course-pdf').getAttribute('src'),/#page=53$/);
  input.value='1';ui.doc.querySelector('[data-pdf-jump]').click();assert.equal(ui.doc.querySelector('[data-pdf-previous]').disabled,true);
  assert.equal(new URL(ui.doc.querySelector('[data-module-link=quiz]').href).searchParams.get('knowledge_id'),'ch01-k04');ui.dom.window.close();
});

test('sidebar nests knowledge points under the same four groups as the chapter map',()=>{
  const ui=start();
  const branch=ui.doc.querySelector('[data-nav-chapter=ch01]');
  const groups=[...branch.querySelectorAll('[data-nav-group]')];
  assert.deepEqual(groups.map(g=>g.querySelector('summary').textContent.trim()),['位与主存','逻辑验错','数值表示','编码与压缩']);
  assert.deepEqual(groups.map(g=>[...g.querySelectorAll('[data-scope-point]')].map(p=>p.dataset.scopePoint)),[
    ['ch01-k01'],['ch01-k02','ch01-k07'],['ch01-k03','ch01-k04','ch01-k05'],['ch01-k06'],
  ]);
  ui.dom.window.close();
});

test('map selection opens the containing sidebar group and chapter',()=>{
  const ui=start();
  ui.window.HTMLElement.prototype.scrollIntoView=function(){};
  ui.window.eval(fs.readFileSync(path.join(root,'static/js/mindmap.js'),'utf8'));
  const branch=ui.doc.querySelector('[data-nav-chapter=ch01]');
  const group=ui.doc.querySelector('[data-nav-group=group-ch01-1]');
  branch.open=false;group.open=false;
  ui.doc.querySelector('.map-group[data-group-id=group-ch01-1]').click();
  assert.equal(branch.open,true);assert.equal(group.open,true);
  assert.equal(group.dataset.activeGroup,'true');
  assert.equal(group.querySelector('[aria-current=location]').dataset.scopePoint,'ch01-k02');
  ui.window.history.replaceState(null,'','#ch01-k04');
  ui.window.dispatchEvent(new ui.window.HashChangeEvent('hashchange'));
  const point=ui.doc.querySelector('[data-scope-point=ch01-k04]');
  assert.equal(point.closest('[data-nav-group]').open,true);
  assert.equal(point.closest('[data-nav-chapter]').open,true);
  assert.equal(ui.doc.getElementById('ch01-k04').hidden,false);
  ui.dom.window.close();
});

test('welcome page offers a single start action and its pixel mascot follows a mouse', () => {
  const ui = start('/', false, false);
  const { doc, window } = ui;
  assert.equal(doc.querySelector('.jelly-start').getAttribute('href'), '/study');
  assert.equal(doc.querySelector('.jelly-login').getAttribute('href'), '/login');
  assert.equal(doc.querySelector('.study-module-grid'), null);
  const hero = doc.querySelector('.jelly-hero');
  const canvas = hero.querySelector('.jelly-water');
  const campus = hero.querySelector('.jelly-campus');
  assert.equal(campus.tagName, 'IMG');
  assert.match(campus.getAttribute('src'), /band-plaza\.jpg$/);
  assert.equal(campus.getAttribute('aria-hidden'), 'true');
  hero.getBoundingClientRect = () => ({ width: 1200, height: 680, top: 0, left: 0 });
  const eyePositions = [];
  const ctx = {
    clearRect() {},
    fillRect(x) { if (this.fillStyle === '#28326c') eyePositions.push(x); },
  };
  canvas.getContext = () => ctx;
  window.matchMedia = () => ({ matches: false, addEventListener() {} });
  let frame;
  window.requestAnimationFrame = callback => { frame = callback; return 1; };
  window.eval(fs.readFileSync(path.join(root, 'static/js/home.js'), 'utf8'));
  assert.ok(eyePositions.length > 0);
  const before = eyePositions[0];
  eyePositions.length = 0;
  const move = new window.MouseEvent('pointermove', { clientX: 320, clientY: 280 });
  Object.defineProperty(move, 'pointerType', { value: 'mouse' });
  hero.dispatchEvent(move);
  frame(16);
  assert.ok(eyePositions[0] < before);
  window.close();
});


test('learning home shows three module choices and each sidebar serves its own module', () => {
  const landing = start('/study');
  assert.deepEqual([...landing.doc.querySelectorAll('.study-module-card')].map(link => link.getAttribute('href')), [
    '/chapters', '/slides', '/quiz',
  ]);
  assert.equal(landing.doc.querySelector('.study-sidebar'), null);
  landing.window.close();

  const slides = start('/slides/ch01?knowledge_id=ch01-k04');
  assert.equal(slides.doc.querySelector('[data-nav-group]'), null);
  assert.equal(slides.doc.querySelector('[data-scope-chapter=ch01]').getAttribute('aria-current'), 'location');
  assert.equal(new URL(slides.doc.querySelector('[data-module-link=quiz]').href).searchParams.get('knowledge_id'), 'ch01-k04');
  slides.window.close();

  const quiz = start('/quiz');
  assert.equal(quiz.doc.querySelector('[data-nav-group]'), null);
  assert.equal(quiz.doc.querySelector('[data-scope-chapter=ch01]').getAttribute('href'), '/quiz?chapter_id=ch01');
  assert.equal(quiz.doc.querySelector('[data-scope-chapter=ch00]'), null);
  quiz.window.close();
});
