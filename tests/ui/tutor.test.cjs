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
