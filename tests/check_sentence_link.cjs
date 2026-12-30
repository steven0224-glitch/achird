// Browser DOM regressions for real sentence-link functions; no server or AI calls.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');
const sourcePath = process.env.ACHIRD_APP_JS || path.join(__dirname, '../static/app.js');
const source = fs.readFileSync(sourcePath, 'utf8');
const baseline = process.env.ACHIRD_EXPECT_BASELINE === '1';
const names = ['normChar', 'buildIndex', 'normQuery', 'anchorRange', 'buildDomIndex',
  'wrapMappedRange', 'wrapSentences', 'markTransRanges', 'clearLinkHighlights',
  'highlightSourceByAnchor', 'initSentenceLink', 'renderParallelBar'];
const functions = names.map(name => {
  const start = source.indexOf(`function ${name}(`);
  if (start < 0 && ['normChar','wrapMappedRange'].includes(name)) return '';
  assert(start >= 0, `missing ${name}`);
  const end = source.indexOf('\n}', start);
  assert(end > start, `unterminated ${name}`);
  return source.slice(start, end + 2);
}).join('\n');
(async () => {
  const options = { headless: true };
  if (process.env.CHROME_PATH) options.executablePath = process.env.CHROME_PATH;
  const browser = await chromium.launch(options);
  try {
    const page = await browser.newPage();
    await page.setContent('<main></main>');
    await page.addScriptTag({ content: `
      window.S = {align:{pages:{}},pages:[],linkPinned:null};
      window.$ = id => document.getElementById(id);
      window.REDUCED = true;
      window.rectsForSpan = (st,a,b) => { window.sourceCalls++; return [{left:0,top:0,width:12,height:10}]; };
      window.styleHlRect = (el,r) => Object.assign(el.style,{left:r.left+'px',width:r.width+'px'});
      window.sourceCalls = 0;
      window.icon = () => '';
      window.starInline = text => Object.assign(document.createElement('span'), {textContent:text});
      window.toggleSentenceLink = () => {};
      window.printTranslation = () => {};
      ${functions}
    ` });
    const result = await page.evaluate(({ baseline }) => {
      const checks = [];
      function check(value, label) { if (!value) throw new Error(label); checks.push(label); }
      const equal = (a,b,label) => check(JSON.stringify(a) === JSON.stringify(b), label);
      const root = document.querySelector('main');
      const fixture = html => {
        root.innerHTML = `<div id="pages"><div class="page-row" data-n="1"><div class="source"></div><div class="trans-cell"><div class="trans-body">${html}</div></div></div></div>`;
        return root.querySelector('.trans-body');
      };
      const html = '<p><strong>Alpha start</strong> moves <em>through emphasis</em> and <a href="#kept">link</a> to final ending.</p>';
      const pair = {s:'Alpha start',se:'final ending',t:'Alpha start',te:'final ending'};
      let body = fixture(html), original = body.textContent;
      wrapSentences(body,[pair]);
      const fragments = body.querySelectorAll('.tc-sent').length;
      check(baseline ? fragments === 0 : fragments >= 5, 'format-boundary sentence ' + (baseline ? 'failure reproduced' : 'wrapped'));
      equal(body.textContent,original,'sentence text preserved');
      equal(body.querySelector('strong').textContent,'Alpha start','strong preserved');
      equal(body.querySelector('em').textContent,'through emphasis','emphasis preserved');
      equal(body.querySelector('a').getAttribute('href'),'#kept','link destination preserved');

      const pairs = [
        {t:'Alpha begins here',te:'Final third ending'},
        {t:'Beta begins here',te:'second ending'},
        {t:'Gamma begins here',te:'Final third ending'},
      ];
      const norm = normQuery('Alpha begins here first ending. Beta begins here second ending. Gamma begins here Final third ending.');
      const ranges = anchorRange(pairs,norm,'t','te');
      check(baseline ? ranges[1] === null && ranges[2] === null : ranges.every(Boolean),
        'bad first end ' + (baseline ? 'hides later starts reproduced' : 'preserves later starts'));
      if (!baseline) check(ranges[0].b < ranges[1].a && ranges[1].b < ranges[2].a, 'end anchors never consume next start');
      const reordered = anchorRange([pairs[2],pairs[0],pairs[1]],norm,'t','te');
      check(baseline ? reordered.filter(Boolean).length === 1 : reordered.every(Boolean),
        'out-of-order unique starts ' + (baseline ? 'failure reproduced' : 'recovered'));
      const ambiguous = anchorRange([{t:'Tail unique marker'}, {t:'Repeated words'}],
        normQuery('Repeated words one. Repeated words two. Tail unique marker.'),'t','te');
      check(ambiguous[1] === null,'ambiguous backward lookup stays unlinked');

      const forms = [['SO₄²⁻','SO42'], ['ﬁ ﬃ','fi ffi'], ['가나다','가나다'], ['“quoted” – value','"quoted" - value']];
      for (const [raw,plain] of forms) {
        body=fixture(''); body.textContent=raw;
        const dom=buildDomIndex(body),pdf=buildIndex([{str:raw}]);
        equal(dom.norm,pdf.norm,'DOM/PDF normalization agrees: '+raw);
        equal(pdf.norm,normQuery(raw),'query/PDF normalization agrees: '+raw);
        equal(dom.map.length,dom.norm.length,'DOM index length: '+raw);
        equal(pdf.map.length,pdf.norm.length,'PDF index length: '+raw);
        if (!baseline) equal(dom.norm,normQuery(plain),'Unicode equivalent forms: '+raw);
      }
      if (!baseline) {
        body=fixture('<p>Alpha starts at <strong>middle overlap</strong> then reaches ending.</p>');
        original=body.textContent;
        wrapSentences(body,[{t:'Alpha starts at middle',te:'reaches ending'},
          {t:'middle overlap',te:'reaches ending'}, {t:'middle overlap',te:'reaches ending'}]);
        equal(body.textContent,original,'overlapping/duplicate anchors preserve text');
        check(body.querySelectorAll('.tc-sent').length > 0,'overlapping/duplicate anchors wrap without exception');
        check(!body.querySelector('.tc-sent .tc-sent'),'overlapping anchors do not nest sentence links');

        body=fixture('<p>Formula starts <math><semantics><mrow><mi>x</mi><mo>+</mo><mn>1</mn></mrow><annotation encoding="application/x-tex">HIDDEN_ANNOTATION</annotation></semantics></math> and formula ends.</p>');
        const math=body.querySelector('math').outerHTML;
        check(!buildDomIndex(body).norm.includes('hidden_annotation'),'MathML annotation excluded');
        wrapSentences(body,[{t:'Formula starts',te:'formula ends'}]);
        equal(body.querySelector('math').outerHTML,math,'MathML structure unchanged');
        check(body.querySelectorAll('.tc-sent').length === 2,'text on both sides of math linked');
      }

      body=fixture(html); original=body.textContent;
      S.align.pages[1]=[pair];
      const st={n:1,transCell:body.parentElement,index:buildIndex([{str:original}]),rendered:true,hlLayer:root.querySelector('.source'),wrap:root.querySelector('.page-row')};
      S.pages=[st];
      const matched=markTransRanges(st,[{range:{a:0,b:st.index.norm.length-1},hid:'h1',cls:'hl-tmark'}],'all');
      equal(matched.get('h1'),baseline ? 0 : 1,'highlight match reflects formatting boundary');
      equal(body.textContent,original,'highlight text preserved');
      if (!baseline) {
        check(body.querySelectorAll('.hl-tmark').length>=5,'highlight spans all text fragments');
        wrapSentences(body,[pair]);
        const spans=[...body.querySelectorAll('.tc-sent')];
        S.linkPinned=null; initSentenceLink();
        const mouse=(node,type,related=null)=>node.dispatchEvent(new MouseEvent(type,{bubbles:true,relatedTarget:related,cancelable:true}));
        const first=spans[0],last=spans[spans.length-1];
        mouse(first,'mouseover');
        check(spans.every(s=>s.classList.contains('hover')),'hover covers all sentence fragments');
        const calls=sourceCalls;
        mouse(first,'mouseout',last); mouse(last,'mouseover',first);
        equal(sourceCalls,calls,'moving within fragments avoids duplicate source work');
        check(spans.every(s=>s.classList.contains('hover')),'moving within same sentence keeps hover');
        mouse(last,'mouseout');
        check(spans.every(s=>!s.classList.contains('hover')),'mouseleave clears all fragments');
        mouse(first,'click');
        check(spans.every(s=>s.classList.contains('pinned')),'pin covers all sentence fragments');
        mouse(last,'click');
        check(S.linkPinned===null && spans.every(s=>!s.classList.contains('pinned')),'another fragment unpins same sentence');
        const linked=body.querySelector('a .tc-sent');
        check(linked,'link retains nested sentence fragment');
        const linkEvent=new MouseEvent('click',{bubbles:true,cancelable:true}); linked.dispatchEvent(linkEvent);
        check(!linkEvent.defaultPrevented && S.linkPinned===null,'link click keeps default action and does not pin');
        const selection=getSelection(),range=document.createRange(); range.selectNodeContents(first); selection.addRange(range);
        mouse(last,'click'); check(S.linkPinned===null,'selected text click does not pin'); selection.removeAllRanges();

        root.innerHTML = '<div id="parallel-bar"></div><button data-relink="1">One</button><button data-relink="2">Two</button>';
        S.view='parallel'; S.pages=[{n:1},{n:2}];
        S.align={on:true,running:true,pages:{},err:{},inflight:new Set()};
        S.trans={running:false,pages:{1:'First',2:'Second'},inflight:new Set()};
        const disabled = () => [...root.querySelectorAll('[data-relink]')].map(button=>button.disabled);
        renderParallelBar(); equal(disabled(),[true,true],'alignment disables existing relink buttons');
        S.align.running=false;
        renderParallelBar(); equal(disabled(),[false,false],'alignment completion re-enables existing buttons');
        S.trans.running=true;
        renderParallelBar(); equal(disabled(),[true,true],'translation disables existing relink buttons');
        S.trans.running=false;
        renderParallelBar(); equal(disabled(),[false,false],'translation completion re-enables existing buttons');
        S.trans.inflight.add(2);
        renderParallelBar(); equal(disabled(),[false,true],'page translation disables only its own relink button');
        S.trans.inflight.delete(2);
        renderParallelBar(); equal(disabled(),[false,false],'page translation completion re-enables its button');
      }
      return {mode:baseline?'baseline':'candidate',result:'PASS',checks:checks.length,formatFragments:fragments,labels:checks};
    }, { baseline });
    console.log(JSON.stringify(result,null,2));
  } finally { await browser.close(); }
})().catch(error=>{console.error(error);process.exitCode=1});
