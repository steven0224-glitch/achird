// Real reader functions with delayed PDF/AI replies; no network or library writes.
const fs = require('node:fs'), vm = require('node:vm'), assert = require('node:assert/strict');
const path = require('node:path');
const root = process.env.ACHIRD_TEST_ROOT || path.join(__dirname, '..');
const source = fs.readFileSync(path.join(root, 'static/app.js'), 'utf8');
const section = (a, b, text = source) => {
  const start = text.indexOf(a), end = text.indexOf(b, start);
  assert.ok(start >= 0 && end > start, `source section ${a}`);
  return text.slice(start, end);
};
const tick = () => new Promise(resolve => setImmediate(resolve));
const deferred = () => { let resolve, reject; const promise = new Promise((r, j) => { resolve = r; reject = j; }); return {promise, resolve, reject}; };
const element = () => ({innerHTML:'', textContent:'', value:'', style:{}, classList:{add(){}, remove(){}}, appendChild(){}, querySelector(){return null;}});
const paper = id => ({id, title:id, status:'reading'});
const pdf = id => ({id, numPages:1, destroyed:false, destroy(){this.destroyed=true;}});

function reader() {
  const loads = [], built = [], shown = [], jumps = [], elements = new Map(); let busy = 0;
  const c = vm.createContext({S:{current:null, pdf:null, pages:[], trans:{}}, readerEpoch:0, citeToken:0,
    flushDraftSave:async()=>{}, readingTools:null, localStorage:{setItem(){}},
    $:id => { if(!elements.has(id)) elements.set(id, element()); return elements.get(id); },
    setView(){}, setTab(){}, renderStarRails(){}, renderChatChips(){}, show:id=>shown.push(id),
    hideSelPop(){}, hideCitePop(){}, hideTermTip(){}, saveReadPos(){}, restoreReadPos(){}, loadPapers(){}, aiPanelId:null,
    busy:()=>{busy++;return ()=>busy--;}, pj:async()=>{}, pendingJump:null, JUMP_TAB:{}, gotoPage:n=>jumps.push(n),
    pdfjsLib:{getDocument:({url})=>{const task=deferred();loads.push({...task,url});return task;}},
    buildPages:async()=>built.push({current:c.S.current.id, pdf:c.S.pdf.id}), loadSidecars:async()=>{}, extractAll:async()=>{},
    toast(){}, fetch:async()=>{},
  });
  vm.runInContext(section('async function openPaper(', '/* ---------------------------------------------------------------- page scaffolding'), c);
  return {c, loads, built, shown, jumps, elements, busy:()=>busy};
}

async function checkReader() {
  for (const same of [false, true]) {
    const f=reader(), p=paper('aaaaaaaa');
    f.c.pendingJump={page:2}; const old=f.c.openPaper(p); await tick();
    f.c.pendingJump={page:7}; const latest=f.c.openPaper(same?p:paper('bbbbbbbb')); await tick();
    const nextPdf=pdf('latest'), oldPdf=pdf('old');
    f.loads[1].resolve(nextPdf); const opened=await latest;
    f.loads[0].resolve(oldPdf); assert.equal(await old,undefined);
    assert.equal(f.c.S.pdf,nextPdf,'late PDF must not replace the current document');
    assert.equal(opened,true);
    assert.equal(oldPdf.destroyed,true); assert.equal(f.built.length,1);
    assert.deepEqual(f.jumps,[7]); assert.equal(f.busy(),0);
  }
  const closed=reader(), loading=closed.c.openPaper(paper('aaaaaaaa')); await tick();
  const token=closed.c.citeToken; closed.c.closePaper();
  assert.ok(closed.c.citeToken>token,'closing invalidates pending AI cards');
  const late=pdf('late'); closed.loads[0].resolve(late); await loading;
  assert.equal(closed.c.S.pdf,null); assert.equal(closed.built.length,0); assert.equal(late.destroyed,true); assert.equal(closed.busy(),0);

  const failed=reader(), a=failed.c.openPaper(paper('aaaaaaaa')); await tick();
  const b=failed.c.openPaper(paper('bbbbbbbb')); await tick(); failed.loads[1].resolve(pdf('B')); await b;
  failed.loads[0].reject(Error('stale PDF failed')); await a;
  assert.ok(!failed.shown.includes('home'),'old errors must not close the current reader'); assert.equal(failed.busy(),0);

  const saves=reader(), flushes=[]; saves.c.flushDraftSave=()=>{const d=deferred();flushes.push(d);return d.promise;};
  const first=saves.c.openPaper(paper('aaaaaaaa')), second=saves.c.openPaper(paper('bbbbbbbb'));
  flushes[1].resolve(); await tick(); flushes[0].resolve(); await tick();
  assert.equal(saves.loads.length,1); assert.match(saves.loads[0].url,/bbbbbbbb/);
  saves.loads[0].resolve(pdf('B')); await Promise.all([first,second]);

  const retry=reader(), p={...paper('aaaaaaaa'),pages:2}, retrying=retry.c.openPaper(p); await tick();
  retry.loads[0].resolve(pdf('short')); await tick(); assert.equal(retry.loads.length,2);
  retry.c.closePaper(); const staleRetry=pdf('retry'); retry.loads[1].resolve(staleRetry); await retrying;
  assert.equal(retry.c.S.pdf,null); assert.equal(staleRetry.destroyed,true);

  const pageLoad=deferred(), replaced=reader();
  replaced.c.S.pdf={numPages:1,getPage:()=>pageLoad.promise}; replaced.c.S.pages=[];
  vm.runInContext(section('async function buildPages()', 'function sizeWrap('),replaced.c);
  const building=replaced.c.buildPages(); replaced.c.S.pdf=pdf('other'); replaced.c.S.pages=[];
  pageLoad.resolve({getViewport(){throw Error('stale first page must not build DOM');}}); await building;
  assert.deepEqual(replaced.c.S.pages,[]);
  console.log('PASS reader: reversed loads, reopen, close, stale errors, pending save, retry, first-page race, jump ownership');
}

function ai() {
  const image=deferred(), response=deferred(), requests=[], cards=[];
  const c=vm.createContext({S:{current:paper('aaaaaaaa'),pages:[{raw:'A body'}]},citeToken:0,
    popShell:()=>element(),starInline:()=>element(),busyState:{raf:0,count:0},busy:()=>()=>{},REDUCED:true,
    md:x=>x,esc:x=>x,icon:()=>'',FormData,Blob,
    pj:(url,body)=>{requests.push({url,body});return url==='/api/ai/selection'?response.promise:Promise.resolve({});},
    api:(url,body)=>{requests.push({url,body});return response.promise;},
    pageImageBlob:()=>image.promise,cropRegionBlob:()=>image.promise,regionAnchorRect:()=>({}),
    aiResultCard:(p,i,l,b,save)=>cards.push({save}),loadChat(){},invalidateFigs(){},invalidateFormulas(){},
  });
  vm.runInContext(section('async function aiSelection(', '/* ---------------------------------------------------------------- vision')+
    section('async function aiFigure(', '/* ---- 그림 영역')+
    section('async function captureRegion(', '/* ---- 스캔 PDF'),c);
  return {c,image,response,requests,cards};
}

async function checkAI() {
  const sel={page:1,text:'A quote',rect:{}}, wrap={offsetWidth:100,offsetHeight:100}, region={x:0,y:0,w:50,h:50};
  const selected=ai(), work=selected.c.aiSelection('translate',sel); selected.response.resolve({result:'A translation'}); await work;
  selected.c.S.current=paper('bbbbbbbb'); await selected.cards[0].save();
  assert.equal(selected.requests[1].url,'/api/papers/aaaaaaaa/notes');
  for(const close of [false,true]) {
    const stale=ai(), pending=stale.c.aiSelection('translate',sel);
    stale.c.S.current=close?null:paper('bbbbbbbb'); stale.c.citeToken++;
    stale.response.resolve({result:'A translation'}); await pending; assert.equal(stale.cards.length,0);
  }
  for (const action of ['aiFigure','captureRegion','captureFormula']) {
    const f=ai(), pending=action==='aiFigure'?f.c[action](sel):f.c[action](1,wrap,region);
    f.c.S.current=paper('bbbbbbbb'); f.c.citeToken++; f.image.resolve(new Blob(['A image'])); await pending;
    assert.equal(f.requests.length,0,`${action} must stop before uploading an old image`);
  }
  const figure=ai(), pending=figure.c.aiFigure(sel); figure.image.resolve(new Blob(['A image'])); await tick();
  assert.equal(figure.requests[0].url,'/api/papers/aaaaaaaa/figure');
  figure.response.resolve({markdown:'A explanation'}); await pending;
  figure.c.S.current=paper('bbbbbbbb'); await figure.cards[0].save();
  assert.equal(figure.requests[1].url,'/api/papers/aaaaaaaa/notes');
  const saving=deferred(), button={}, refreshed=[];
  const cardContext=vm.createContext({S:{current:paper('aaaaaaaa')},icon:()=>'',toast(){},loadNotes:()=>refreshed.push(true)});
  vm.runInContext(section('function aiResultCard(', 'async function aiSelection('),cardContext);
  cardContext.aiResultCard({querySelector:()=>button},'note','test','body',()=>saving.promise);
  const click=button.onclick(); cardContext.S.current=null; saving.resolve(); await click;
  assert.deepEqual(refreshed,[],'late note save cannot reload a closed reader');
  console.log('PASS AI: original note owner retained; switched/closed results ignored; stale image uploads stopped');
}

async function checkNoteUndo() {
  for (const quote of ['original quote','']) {
    const requests=[]; let undo; const note={id:'one',page:3,quote,memo:'**important**\n[[MOF]] $x^2$'};
    const card={dataset:{page:'3'},querySelector:s=>s.includes('.nq')?{textContent:quote}:null};
    const b={dataset:{del:'one'},closest:()=>card}, pane={innerHTML:'',querySelectorAll:s=>s==='[data-del]'?[b]:[]};
    const c=vm.createContext({S:{current:paper('aaaaaaaa'),notes:[note]},$:()=>pane,icon:()=>'',esc:x=>x,md:x=>x,wikiChips:x=>x,
      api:async()=>{},pj:async(url,body)=>requests.push({url,body}),loadNotes(){},toast(){},toastUndo:(s,f)=>undo=f,crypto:{randomUUID:()=> 'new-id'}});
    vm.runInContext(section('function renderNotesPane()', '/* ---------------------------------------------------------------- summary'),c);
    c.renderNotesPane(); await b.onclick({stopPropagation(){}}); assert.equal(typeof undo,'function');
    c.S.current=paper('bbbbbbbb');c.S.notes=[]; await undo();
    assert.equal(requests[0].url,'/api/papers/aaaaaaaa/notes');
    assert.equal(requests[0].body.memo,note.memo); assert.equal(requests[0].body.quote,quote); assert.equal(requests[0].body.page,3);
  }
  console.log('PASS undo: raw Markdown, quote, page and original paper preserved, including memo-only notes');
}

async function checkJumpCallers() {
  for (const opened of [true,undefined]) {
    const jumps=[],b={dataset:{id:'aaaaaaaa',page:'4'}},p=paper('aaaaaaaa');
    const c=vm.createContext({S:{papers:[p]},openPaper:async()=>opened,gotoPage:n=>jumps.push(n)});
    vm.runInContext(section('function wireOpenButtons(', '/* ---- 근거 보드:'),c);
    c.wireOpenButtons({querySelectorAll:()=>[b]}); b.onclick(); await tick();
    assert.deepEqual(jumps,opened?[4]:[]);
    const toolsSource=fs.readFileSync(path.join(root,'static/reading-tools.mjs'),'utf8');
    const scroll={scrollTop:0,scrollHeight:100},moveContext=vm.createContext({
      history:{move:()=>({id:p.id,r:.4})},position:()=>null,navigating:false,buttons(){},$:()=>scroll,
      a:{current:()=>({id:'other'}),papers:()=>[p],open:async()=>opened,toast(){}},
    });
    vm.runInContext(section('const move=async direction=>{', "$('rh-back').onclick",toolsSource)+'this.move=move;',moveContext);
    await moveContext.move(-1); assert.equal(scroll.scrollTop,opened?40:0);
  }
  console.log('PASS jump callers: cancelled opens cannot move another paper; successful opens still jump');
}

async function checkSidecars() {
  for (const mode of ['stay','reopen','save-failed']) {
    const reopened=mode==='reopen';
    const requests=[], summaries=[], notes=[], chats=[];
    const c=vm.createContext({S:{current:paper('aaaaaaaa'),pages:[],hl:{items:['current']},kp:{},gloss:{},q:{},trans:{pages:{}},align:{pages:{}}},
      readerEpoch:1,pendingJump:null,flushDraftSave:async()=>{throw Error('save failed');},hlRevisions:new Map(),hlEpochs:new Map(),$:()=>element(),
      api:url=>{const d=deferred();requests.push({...d,url});return d.promise;},
      renderSummaryPane:md=>summaries.push(md),renderNotesPane:()=>notes.push('render'),chatBubble:(r,text)=>chats.push(text),
      renderTocPane(){},renderChatQuote(){},renderHlPane(){},renderGlossaryPane(){},placeGlossary(){},renderChatChips(){},renderSumQuestions(){},
      buildRefLinks(){},renderRefsPane(){},renderExportPane(){},reapplyAllHighlights(){},refreshZotAnnBadge(){},checkDupes(){},esc:x=>x,md:x=>x,
    });
    vm.runInContext(section('async function openPaper(', 'function closePaper()')+section('async function loadNotes()', '/* 메모의')+
      section('async function loadChat()', 'function renderChatQuote()')+
      section('async function loadSidecars()', '/* ---------------------------------------------------------------- init'),c);
    const pending=c.loadSidecars();
    if(reopened){c.readerEpoch++;c.S.current=paper('aaaaaaaa');c.S.pages=[];}
    if(mode==='save-failed')await c.openPaper(paper('bbbbbbbb'));
    for(const req of requests) {
      const name=req.url.split('/').slice(-1)[0];
      req.resolve(name==='summary'?{markdown:'old summary'}:name==='notes'?[{memo:'old note'}]:name==='chat'?[{role:'assistant',content:'old answer'}]:name==='highlights'?{items:['old highlight'],revision:'old'}:{});
    }
    await pending; await tick();
    assert.equal(summaries.includes('old summary'),!reopened);
    assert.equal(notes.length,reopened?0:1);assert.equal(chats.length,reopened?0:1);
    assert.equal(c.S.hl.items[0],reopened?'current':'old highlight');
  }
  console.log('PASS sidecars: reopened loads are ignored; current loads survive a navigation cancelled by failed saving');
}

async function checkExtraction() {
  for(const switched of [false,true]) {
    const saved=deferred(), updates=[], title={textContent:'A'},bar={classList:{add(){},remove(){updates.push('bar');}}};
    const original={...paper('aaaaaaaa'),has_text:false,meta_ai:true},doc={numPages:1,getMetadata:async()=>({info:{Title:'Extracted A title'}})};
    const c=vm.createContext({S:{current:original,pdf:doc,pages:[{n:1,raw:'A body'}],mm:{}},
      $:id=>id==='thin-bar'?bar:title,getPageState:async()=>{},refreshTransCells(){},parseRefsClient(){},renderRefsPane(){},
      pj:()=>saved.promise,buildOutline:()=>updates.push('outline'),checkScanned:()=>updates.push('scan'),placeGlossary:()=>updates.push('glossary'),toast:()=>updates.push('toast'),
    });
    vm.runInContext(section('async function extractAll()', 'async function maybeThumb('),c);
    const pending=c.extractAll(); await tick();
    if(switched){c.S.current=paper('bbbbbbbb');c.S.pdf={};title.textContent='B';}
    saved.resolve({}); await pending;
    assert.equal(title.textContent,switched?'B':'Extracted A title');
    assert.deepEqual(updates,switched?[]:['outline','scan','glossary','bar']);
    assert.equal(original.has_text,true,'completed save still updates the original paper metadata');
  }
  console.log('PASS extraction: a late text save cannot update another paper title, overlays or progress');
}

(async()=>{
  let failures=0;
  for (const check of [checkReader,checkAI,checkNoteUndo,checkJumpCallers,checkSidecars,checkExtraction]) {
    try {await check();} catch(e) {failures++;console.error('FAIL',check.name,e.message);}
  }
  if(failures) process.exitCode=1;
})();
