import assert from 'node:assert/strict';
import {ReadingHistory} from '../static/reading-history.mjs';
const h=new ReadingHistory(),a={id:'a',r:.2},b={id:'b',r:.7},c={id:'c',r:.1};
h.record(a);h.record(a);assert.equal(h.back.length,1);
assert.deepEqual(h.move(-1,b),a);assert.deepEqual(h.move(1,a),b);
h.move(-1,b);h.record(c);assert.equal(h.move(1,c),null);
console.log('PASS: exact position, cross-paper back/forward, deduplication, branch reset');
