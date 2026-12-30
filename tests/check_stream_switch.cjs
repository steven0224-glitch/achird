// 2026-10-30 점검 1·2번 회귀 — 실제 api()/streamNdjson()/runTranslation()/retranslatePage()를 추출해 돌린다.
// 실행: node tests/check_stream_switch.cjs
const fs = require('node:fs'), vm = require('node:vm'), assert = require('node:assert/strict');
const src = fs.readFileSync(require('node:path').join(__dirname, '../static/app.js'), 'utf8');
const section = (start, end) => src.slice(src.indexOf(start), src.indexOf(end, src.indexOf(start)));
const tick = () => new Promise((r) => setImmediate(r));

(async () => {
  // 1. NDJSON 은 원시 응답으로 넘어와 레코드가 전부 콜백에 닿는다. 마지막 줄에 개행이 없어도 전달된다.
  const nd = '{"t":"delta","text":"hel"}\n{"t":"delta","text":"lo"}\n{"t":"done","answer":"hello"}';
  const ctx = vm.createContext({
    fetch: async () => new Response(nd, { headers: { 'content-type': 'application/x-ndjson' } }),
    TextDecoder, Uint8Array, Response,
  });
  vm.runInContext(section('async function api(', 'const pj =') + section('async function streamNdjson(', '/* 클립보드'), ctx);
  const seen = [];
  await ctx.streamNdjson('/fixture', {}, (rec) => seen.push(rec.t));
  assert.deepEqual(seen, ['delta', 'delta', 'done']);
  // 일반 JSON 은 여전히 객체로 파싱된다
  ctx.fetch = async () => new Response('{"ok":true}', { headers: { 'content-type': 'application/json; charset=utf-8' } });
  assert.deepEqual(await ctx.api('/plain'), { ok: true });
  // 서버 오류 레코드는 예외로 올라온다
  ctx.fetch = async () => new Response('{"t":"error","detail":"boom"}\n', { headers: { 'content-type': 'application/x-ndjson' } });
  await assert.rejects(ctx.streamNdjson('/err', {}, () => {}), /boom/);
  console.log('PASS stream: ndjson delivered, json parsed, error raised');

  // 2. 번역 중 논문 전환 — 늦게 온 A 응답이 B 의 정렬(S.align)에 들어가면 안 된다.
  const mk = () => {
    let respond;
    const oldT = { pages: {}, err: {}, inflight: new Set(), running: false, stop: false };
    const state = { trans: oldT, pages: [{ n: 1 }], textReady: true, current: { id: 'aaaaaaaa' }, align: { pages: {} }, view: 'pdf' };
    const c = vm.createContext({ S: state, pj: () => new Promise((r) => { respond = r; }), busy: () => () => {}, $: () => ({}),
      toast() {}, fillTransCell() {}, renderParallelBar() {} });
    vm.runInContext(section('async function runTranslation(', '/* 단일 페이지') + section('async function retranslatePage(', '/* 전체 재번역'), c);
    return { c, state, oldT, respond: (v) => respond(v) };
  };
  const switched = mk();
  const work = switched.c.runTranslation(false);
  await tick();
  switched.oldT.stop = true;
  switched.state.current = { id: 'bbbbbbbb' }; switched.state.trans = { pages: {} }; switched.state.align = { pages: {} };
  switched.respond({ markdown: 'translation A', pairs: [{ s: 'original A', t: 'translation A' }] });
  await work;
  assert.deepEqual(switched.state.align.pages, {}, 'B alignment must stay empty');

  // 같은 논문을 닫았다 다시 연 경우(S.trans 교체)에도 새 객체를 오염시키지 않는다
  const reopened = mk();
  const work2 = reopened.c.retranslatePage(1);
  await tick();
  reopened.state.trans = { pages: {}, err: {}, inflight: new Set() }; reopened.state.align = { pages: {} };
  reopened.respond({ markdown: 'late', pairs: [{ s: 'late', t: 'late' }] });
  await work2;
  assert.deepEqual(reopened.state.align.pages, {}, 'reopened paper alignment must stay empty');
  assert.equal(reopened.state.trans.pages[1], undefined);

  // 전환이 없으면 정렬이 정상 저장된다
  const stay = mk();
  const work3 = stay.c.runTranslation(false);
  await tick();
  stay.respond({ markdown: 'translation A', pairs: [{ s: 'a', t: 'b' }] });
  await work3;
  assert.deepEqual(stay.state.align.pages[1], [{ s: 'a', t: 'b' }]);
  assert.equal(stay.state.trans.pages[1], 'translation A');
  console.log('PASS switch: late response never touches the new paper state');
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
