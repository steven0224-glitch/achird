// Exercise the real save/export functions with controllable network replies.
const fs = require('node:fs');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const source = fs.readFileSync(require('node:path').join(__dirname, '../static/app.js'), 'utf8');
const between = (a,b) => source.slice(source.indexOf(a), source.indexOf(b, source.indexOf(a)));
function setup() {
  const requests = [], recovery = new Map(), status = {textContent:''};
  const context = {
    draft:{title:'test',revision:'r0',sections:[{text:'first'}]}, workspace:'default',
    draftTimer:null, draftDirty:false, draftEdit:0, draftSaving:null,
    setTimeout:()=>1, clearTimeout(){}, $:()=>status, busy:()=>()=>{}, toast(){},
    keepRecovery:(k,t,d)=>recovery.set(t,JSON.stringify(d)), clearRecovery:(k,t)=>recovery.delete(t),
    downloadBlob:()=>requests.push({path:'download'}),
    pj:(path,body)=>new Promise((resolve,reject)=>requests.push({path,body,resolve,reject})),
  };
  vm.createContext(context);
  vm.runInContext(between('function queueDraftSave()', '/* ---- 내보내기:') +
    between('async function exportDraftDocx()', '/* 심화 검색 결과'), context);
  return {c:context,requests,recovery,status};
}
const tick = () => new Promise(resolve=>setImmediate(resolve));
(async()=>{
  const {c,requests,recovery} = setup();
  c.queueDraftSave();
  const exporting = c.exportDraftDocx();
  await tick();
  assert.deepEqual(requests.map(r=>r.path), ['/api/draft']);
  requests[0].resolve({revision:'r1'});
  await tick();
  assert.equal(requests[1].path, '/api/export/docx');
  assert.equal(requests[1].body.revision, 'r1');
  requests[1].resolve({blob:async()=>Buffer.from('docx')});
  await exporting;
  assert.equal(recovery.size,0);

  const failed = setup();
  failed.c.queueDraftSave();
  const stopped = failed.c.exportDraftDocx();
  failed.requests[0].reject(new Error('conflict'));
  await stopped;
  assert.equal(failed.requests.length,1);
  assert.equal(failed.recovery.size,1);
  assert.match(failed.status.textContent,/저장 실패/);

  const edits = setup();
  edits.c.queueDraftSave();
  const saving = edits.c.flushDraftSave();
  edits.c.draft.sections[0].text='second'; edits.c.queueDraftSave();
  assert.equal(edits.requests.length,1);
  edits.requests[0].resolve({revision:'r1'});
  await tick();
  assert.equal(edits.requests[1].body.sections[0].text,'second');
  assert.equal(edits.requests[1].body.revision,'r1');
  edits.requests[1].resolve({revision:'r2'});
  await saving;
  assert.equal(edits.c.draft.revision,'r2');
  assert.equal(edits.c.draftDirty,false);
  console.log('PASS: export waits for save; failed save blocks export; edits serialize with fresh revisions.');
})().catch(e=>{console.error(e);process.exitCode=1;});
