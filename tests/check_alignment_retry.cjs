const assert = require('node:assert/strict'), fs = require('node:fs'), vm = require('node:vm');
const source = fs.readFileSync(require('node:path').join(__dirname,'../static/app.js'),'utf8');
const functions = source.slice(source.indexOf('function retryAlignErrors()'), source.indexOf('/* A bad end'));
const tick = () => new Promise(r => setImmediate(r));
function setup() {
  const A = {on:true,pages:{1:[{s:'old',t:'old'}]},err:{},inflight:new Set(),running:false};
  const T = {pages:{1:'unchanged translation'},inflight:new Set(),running:false};
  const calls=[], pending=[];
  const c = vm.createContext({S:{current:{id:'aaaaaaaa'},pages:[{}],view:'parallel',align:A,trans:T},
    fillTransCell(){},renderParallelBar(){},toast(){},pj:(path,body)=>{calls.push({path,body});return new Promise((resolve,reject)=>pending.push({resolve,reject}));}});
  vm.runInContext(functions,c);return {c,A,T,calls,pending};
}
(async()=>{
  {
    const {c,A,T,calls,pending}=setup(); const task=c.relinkPage(1);c.relinkPage(1);
    assert.equal(calls.length,1);assert.equal(calls[0].body.force,true);assert.equal(A.pages[1][0].s,'old');
    pending[0].resolve({pairs:[{s:'new',t:'new'}]});await task;
    assert.equal(T.pages[1],'unchanged translation');assert.equal(A.pages[1][0].s,'new');assert.equal(A.running,false);
  }
  {
    const {c,A,calls,pending}=setup();const task=c.relinkPage(1);pending[0].reject(new Error('AI unavailable'));await task;
    assert.equal(A.pages[1][0].s,'old');assert.match(A.err[1],/unavailable/);
    c.retryAlignErrors();await tick();assert.equal(calls.length,2);assert.equal(calls[1].body.force,true);
    pending[1].resolve({pairs:[{s:'repaired',t:'repaired'}]});await tick();
    assert.equal(A.pages[1][0].s,'repaired');assert.equal(A.err[1],undefined);
  }
  {
    const {c,A,pending}=setup();const task=c.relinkPage(1);
    const other={on:true,pages:{},err:{},inflight:new Set(),running:false};c.S.current={id:'bbbbbbbb'};c.S.align=other;
    pending[0].resolve({pairs:[{s:'wrong-paper',t:'wrong-paper'}]});await task;
    assert.equal(Object.keys(other.pages).length,0);assert.equal(A.pages[1][0].s,'old');assert.equal(A.running,false);
  }
  {
    const {c,A,T,pending}=setup();const task=c.relinkPage(1);T.pages[1]='new translation';A.pages[1]=[{s:'fresh',t:'fresh'}];
    pending[0].resolve({pairs:[{s:'stale',t:'stale'}]});await task;assert.equal(A.pages[1][0].s,'fresh');
  }
  {
    const {c,A,T,pending}=setup();A.pages={};const task=c.runAlignment();T.pages[1]='new translation';A.pages[1]=[{s:'fresh',t:'fresh'}];
    pending[0].resolve({pairs:[{s:'stale',t:'stale'}]});await task;assert.equal(A.pages[1][0].s,'fresh');
  }
  {
    const {c,A,T,pending}=setup();const task=c.relinkPage(1);T.pages[1]='new translation';A.pages[1]=[{s:'fresh',t:'fresh'}];
    pending[0].reject(new Error('stale response'));await task;assert.equal(A.err[1],undefined);assert.equal(A.pages[1][0].s,'fresh');
  }
  console.log('PASS: relink single-flight, retained translation/cache on error, force retry, paper-switch and retranslation race guards');
})().catch(e=>{console.error(e);process.exitCode=1;});
