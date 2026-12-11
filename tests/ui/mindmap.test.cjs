const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { JSDOM } = require('jsdom');
const root = path.resolve(__dirname, '../..');
const source = fs.readFileSync(path.join(root, 'static/js/mindmap.js'), 'utf8');
const html = execFileSync(process.env.PYTHON || 'python3', ['-c', "from app import app\nclient = app.test_client()\nwith client.session_transaction() as session: session.update(account_name='test-student', account_csrf='test-token')\nprint(client.get('/chapters/ch01').get_data(as_text=True))"], { cwd: root, encoding: 'utf8', env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1', PYTHONUTF8: '1' } });
function start() {
  const dom = new JSDOM(html, { url: 'http://localhost/chapters/ch01', runScripts: 'outside-only' });
  dom.window.HTMLElement.prototype.scrollIntoView = function () {};
  dom.window.eval(source);
  return { dom, window: dom.window, doc: dom.window.document };
}
test('chapter map contains only the four requested groups and retains seven content anchors', () => {
  const ui = start();
  assert.deepEqual([...ui.doc.querySelectorAll('.map-group>span:first-child')].map(n => n.textContent), ['位与主存','逻辑验错','数值表示','编码与压缩']);
  assert.equal(ui.doc.querySelectorAll('.point-card').length, 7);
  assert.equal(ui.doc.querySelectorAll('.group-row[data-side=right]').length, 4);
  assert.equal(ui.doc.querySelectorAll('.group-row[data-side=left]').length, 0);
  assert.equal(ui.doc.querySelectorAll('.group-map .point-card,.group-map .practice-link,.mind-tree').length, 0);
  assert.deepEqual([...ui.doc.querySelectorAll('.point-card:not([hidden])')].map(n=>n.id), ['ch01-k01']);
  ui.dom.window.close();
});
test('group selection reveals its concepts and map/list control changes layout', () => {
  const ui = start();
  ui.doc.querySelectorAll('.map-group')[1].click();
  assert.deepEqual([...ui.doc.querySelectorAll('.point-card:not([hidden])')].map(n=>n.id), ['ch01-k02','ch01-k07']);
  assert.equal(ui.doc.querySelectorAll('.map-group[aria-pressed=true]').length,1);
  ui.doc.querySelector('[data-map-view=list]').click();
  assert.equal(ui.doc.querySelector('.group-map').dataset.mapLayout,'list');
  assert.equal(ui.doc.querySelector('[data-map-view=list]').getAttribute('aria-pressed'),'true');
  ui.dom.window.close();
});
test('existing quiz result anchor reveals and focuses its knowledge point', () => {
  const ui = start();
  ui.window.history.replaceState(null,'','#ch01-k04');
  ui.window.dispatchEvent(new ui.window.HashChangeEvent('hashchange'));
  assert.equal(ui.doc.getElementById('ch01-k04').hidden,false);
  assert.equal(ui.doc.activeElement.id,'ch01-k04');
  assert.equal(ui.doc.querySelector('.map-group[aria-pressed=true]>span').textContent,'数值表示');
  ui.dom.window.close();
});
