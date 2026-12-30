// 서가 정렬(sortPapers) 회귀 — app.js 는 ESM+DOM 의존이라 함수 본문만 떼어 평가한다.
const assert = require('node:assert/strict');
const fs = require('node:fs'); const path = require('node:path');
const src = fs.readFileSync(path.join(__dirname, '..', 'static', 'app.js'), 'utf8');
const m = src.match(/function sortPapers\([\s\S]*?\n}\n/);
assert.ok(m, 'sortPapers not found');
const sortPapers = new Function(m[0] + '; return sortPapers;')();
const P = () => [
  { id: 'a', title: 'Zeta', year: 2019, read_at: 100, prep: { done: 7, total: 7 } },
  { id: 'b', title: 'alpha', year: 2023, prep: { done: 3, total: 7 } },
  { id: 'c', title: '가나다', prep: { done: 7, total: 7 }, ai_busy: true },
  { id: 'd', title: 'Beta 10', year: 2023, read_at: 300, prep: { done: 7, total: 7 } },
  { id: 'e', title: 'Beta 2', year: 2001, read_at: 200 },
];
const ids = (l) => l.map((p) => p.id).join('');
assert.equal(ids(sortPapers(P(), 'added')), 'abcde', 'added keeps server order');
assert.equal(ids(sortPapers(P(), 'recent')), 'deabc', 'recent: read_at desc, missing last in server order');
assert.equal(ids(sortPapers(P(), 'year')), 'bdaec', 'year: desc, tie keeps order, missing last');
assert.equal(ids(sortPapers(P(), 'title')), 'cbeda', 'title: ko locale puts Hangul first, then case-insensitive numeric-aware Latin');
assert.equal(ids(sortPapers(P(), 'prep')), 'cbade', 'prep: busy first, then fewest done, complete/unknown keep order');
console.log('PASS: shelf sort added/recent/year/title/prep');
