const assert = require('node:assert/strict');
const marked = require('../static/vendor/marked.min.js');
const katex = require('../static/vendor/katex.min.js');
(async () => {
  const {configureScientificMarkdown, mathMarkup} = await import('../static/math-markdown.mjs');
  configureScientificMarkdown(marked);
  const ranges = marked.parse('직경 2.8~3.8 Å, 두께 ~30 μm, 값 ~~0.5~~, **결과**\n\n|조건|값|\n|---|---|\n|pH|7~8|');
  assert(!ranges.includes('<del>'));
  assert(ranges.includes('2.8~3.8') && ranges.includes('~~0.5~~'));
  assert(ranges.includes('<strong>결과</strong>') && ranges.includes('<table>'));
  for (const src of [String.raw`$$S_{ij} = \frac{P_i}{P_j}$$`, String.raw`\[J_i=\frac{P^G_i}{l}(p_{io}-p_{ii})\]`, String.raw`\(x^2\)`, '$x_i$']) {
    assert(marked.parse(src).includes('math-source'), src);
  }
  const code = marked.parse('`$x_i$ ~~range~~`\n\n```tex\n$$x^2$$\n```');
  assert(!code.includes('math-source'));
  assert(!marked.parse('Price $5 and $10').includes('math-source'));
  const fraction = mathMarkup(String.raw`S_{ij}=\frac{P_i}{P_j}`, true, katex);
  assert(fraction.includes('<mfrac>') && fraction.includes('<msub>'));
  assert(!mathMarkup(String.raw`\href{javascript:alert(1)}{x}`,false,katex).includes('href='));
  assert.throws(()=>mathMarkup(String.raw`\frac{`,true,katex));
  console.log('PASS: literal ranges, Markdown tables/code, four TeX delimiters, fractions/subscripts, unsafe-link blocking, malformed-TeX fallback.');
})().catch(e=>{console.error(e);process.exitCode=1;});
