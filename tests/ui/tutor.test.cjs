const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {execFileSync}=require('node:child_process');
const {JSDOM}=require('jsdom');
const root=path.resolve(__dirname,'../..');

test('featured tutor opens the shared assistant and prefills a question without sending it',()=>{
 const html=execFileSync(process.env.PYTHON||'python3',['-c',"from app import app\nclient=app.test_client()\nwith client.session_transaction() as s: s.update(account_name='test-student',account_csrf='test-token')\nprint(client.get('/study').get_data(as_text=True))"],{cwd:root,encoding:'utf8',env:{...process.env,PYTHONUTF8:'1',PYTHONDONTWRITEBYTECODE:'1'}});
 const dom=new JSDOM(html,{url:'http://localhost/study',runScripts:'outside-only'});
 const {window}=dom,doc=window.document;let sent=0;window.fetch=()=>{sent++;throw new Error('Must not send a prompt automatically')};
 window.eval(fs.readFileSync(path.join(root,'static/js/tutor.js'),'utf8'));
 assert.equal(doc.querySelector('.tutor-panel').hidden,true);
 doc.querySelector('[data-tutor-launch]').click();assert.equal(doc.querySelector('.tutor-panel').hidden,false);
 doc.querySelector('[data-tutor-close]').click();assert.equal(doc.querySelector('.tutor-panel').hidden,true);
 const example=doc.querySelector('[data-tutor-prompt]');example.click();
 assert.equal(doc.querySelector('textarea').value,example.dataset.tutorPrompt);assert.equal(sent,0);
 assert.equal(doc.querySelector('.tutor-toggle').getAttribute('aria-expanded'),'true');
 window.close();
});

test('dragging moves and remembers the assistant, stays in bounds, and does not open chat',()=>{
 const template=fs.readFileSync(path.join(root,'templates/tutor.html'),'utf8');
 const dom=new JSDOM('<div class="study-shell" data-module="learn">'+template+'</div>',{url:'http://localhost/chapters/ch01',runScripts:'outside-only'});
 const {window}=dom,doc=window.document,widget=doc.querySelector('.study-tutor'),panel=doc.querySelector('.tutor-panel'),toggle=doc.querySelector('.tutor-toggle');
 window.innerWidth=640;window.innerHeight=480;
 widget.getBoundingClientRect=()=>{const width=panel.hidden?220:Math.min(420,window.innerWidth-24),height=panel.hidden?90:300,left=parseFloat(widget.style.left)||400,top=parseFloat(widget.style.top)||370;return{width,height,left,top,right:left+width,bottom:top+height}};
 toggle.setPointerCapture=()=>{};toggle.hasPointerCapture=()=>false;
 window.eval(fs.readFileSync(path.join(root,'static/js/tutor.js'),'utf8'));
 function pointer(type,x,y){const e=new window.MouseEvent(type,{bubbles:true,cancelable:true,button:0,clientX:x,clientY:y});Object.defineProperty(e,'pointerId',{value:7});toggle.dispatchEvent(e)}
 pointer('pointerdown',550,410);pointer('pointermove',400,330);pointer('pointerup',400,330);
 toggle.click();assert.equal(panel.hidden,true);
 assert.ok(parseFloat(widget.style.left)<400);assert.ok(window.localStorage.getItem('cs-tutor-position'));
 const realNow=window.Date.now;window.Date.now=()=>realNow()+500;toggle.click();assert.equal(panel.hidden,false);
 window.innerWidth=360;window.dispatchEvent(new window.Event('resize'));
 const box=widget.getBoundingClientRect();assert.ok(box.left>=12 && box.right<=348);assert.ok(box.top>=12 && box.bottom<=468);
 window.close();
});


test('cloud replies render Markdown and math while questions and material replies stay plain', async () => {
  const rendered = execFileSync(process.env.PYTHON || 'python3', ['-c', [
    'from app import app',
    'app.config["WORKERS_AI_ENABLED"] = True',
    'client = app.test_client()',
    "with client.session_transaction() as session: session.update(account_name='test-student', account_csrf='test-token')",
    "print(client.get('/study').get_data(as_text=True))",
  ].join('\n')], {cwd: root, encoding: 'utf8', env: {...process.env, PYTHONUTF8: '1'}});
  const dom = new JSDOM(rendered, {url: 'http://localhost/study', runScripts: 'outside-only'});
  const {window} = dom;
  const doc = window.document;
  try {
    const scripts = Array.from(doc.querySelectorAll('script[src]'), script => script.getAttribute('src'));
    const renderer = '/static/vendor/tutor-format/format.min.js';
    const assistant = '/static/js/tutor.js';
    assert.ok(scripts.includes(renderer) && scripts.indexOf(renderer) < scripts.indexOf(assistant));
    assert.ok(doc.querySelector('link[href="/static/vendor/tutor-format/katex.min.css"]'));

    const fence = String.fromCharCode(96).repeat(3);
    const answer = [
      '## 补码',
      '',
      '- **最高位**与 $2^{n-1}$',
      '- 行内公式 \\(x_1\\)',
      '',
      '\\[\\frac{1}{2}\\]',
      '',
      '$$x^2+y^2=r^2$$',
      '',
      fence + 'text',
      '**保持原样** $literal$',
      fence,
      '',
      '| 位数 | 范围 |',
      '| --- | --- |',
      '| 8 | 有符号 |',
      '',
      '<b>原始标签</b>',
      '',
      '![示意图](https://example.test/diagram.png)',
    ].join('\n');
    let reply = {mode: 'ai', answer, sources: [{title: '站内知识点', url: '/chapters/ch01#bin'}]};
    window.fetch = async () => ({ok: true, json: async () => reply});
    for (const src of [renderer, assistant]) {
      window.eval(fs.readFileSync(path.join(root, src.slice(1)), 'utf8'));
    }

    const submit = async question => {
      const form = doc.querySelector('.tutor-form');
      form.querySelector('textarea').value = question;
      form.dispatchEvent(new window.Event('submit', {cancelable: true}));
      await new Promise(resolve => setImmediate(resolve));
    };
    const question = '**我输入的文字** $x$';
    await submit(question);

    const own = doc.querySelector('.tutor-message-own');
    assert.equal(own.textContent, question);
    assert.equal(own.querySelector('strong, .katex'), null);
    const rich = doc.querySelector('.tutor-rich');
    assert.equal(rich.querySelector('h2').textContent, '补码');
    assert.equal(rich.querySelector('li strong').textContent, '最高位');
    assert.equal(rich.querySelectorAll('.katex').length, 4);
    assert.equal(rich.querySelectorAll('.katex-display').length, 2);
    assert.match(rich.querySelector('pre code').textContent, /\*\*保持原样\*\* \$literal\$/);
    assert.ok(rich.querySelector('.tutor-table-scroll table'));
    assert.ok(rich.textContent.includes('<b>原始标签</b>'));
    assert.equal(rich.querySelector('b, img'), null);
    assert.equal(doc.querySelector('.tutor-sources a').getAttribute('href'), '/chapters/ch01#bin');

    reply = {mode: 'material', answer: '保留原文 **资料** $x$', sources: []};
    await submit('查资料');
    const messages = doc.querySelectorAll('.tutor-message');
    assert.equal(messages[messages.length - 1].textContent, reply.answer);
    assert.equal(doc.querySelectorAll('.tutor-rich').length, 1);
  } finally {
    window.close();
  }
});
