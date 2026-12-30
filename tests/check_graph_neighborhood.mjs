import assert from 'node:assert/strict';
import { neighbors } from '../static/graph-neighborhood.mjs';
const data = { nodes: ['a','b','c','d'].map(id => ({id,title:id})), edges: [
  {from:'a',to:'b'}, {from:'a',to:'b'}, {from:'b',to:'a'}, {from:'c',to:'a'}, {from:'a',to:'a'},
] };
assert.deepEqual(neighbors(data,'a').map(n=>[n.id,n.direction]), [['b','both'],['c','in']]);
assert.deepEqual(neighbors(data,'d'), []);
console.log('PASS: direct neighbors, deduplication, direction, isolated nodes');
