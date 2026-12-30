const fs = require('node:fs');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const path = require('node:path');
const source = fs.readFileSync(path.join(__dirname, '../static/app.js'), 'utf8');
const body = source.slice(source.indexOf('async function renderExportPane()'), source.indexOf('async function renderCiteBox('));
const nodes = new Map();
const uri = 'obsidian://open?vault=registered-id&file=folder%20name%2Fnote.md';
const esc = s => String(s).replaceAll('&', '&amp;').replaceAll('"', '&quot;');
const context = {
  S: {current: {id: 'aaaaaaaa'}, papers: []},
  $: id => { if (!nodes.has(id)) nodes.set(id, {}); return nodes.get(id); },
  loadConfig: async () => ({obsidian_vault_path: '/vault'}),
  pj: async () => ({path: '/wrong-normalization/note.md', filename: 'note.md', obsidian_uri: uri}),
  esc, icon: () => '', busy: () => () => {}, toast: () => {}, openSettings() {}, renderCiteBox() {}, confirmDestructive() {},
};
vm.createContext(context);
(async () => {
  await vm.runInContext(body + '\nrenderExportPane()', context);
  await nodes.get('exp-one').onclick();
  assert.ok(nodes.get('exp-open').innerHTML.includes(`href="${esc(uri)}"`));
  assert.ok(!nodes.get('exp-open').innerHTML.includes('wrong-normalization'));
  console.log('Obsidian export button uses backend vault URI: PASS');
})().catch(e => { console.error(e); process.exitCode = 1; });
