// Preserve scientific ranges and TeX before Markdown consumes their syntax.
export function configureScientificMarkdown(marked) {
  marked.use({
    tokenizer: {
      del(src) {
        const m = /^~+/.exec(src);
        return m ? {type: 'text', raw: m[0], text: m[0]} : false;
      }
    },
    extensions: [{
      name: 'scientificMath', level: 'inline',
      start(src) { return src.search(/\$|\\[([]/); },
      tokenizer(src) {
        const m = /^(?:\$\$([\s\S]+?)\$\$|\\\[([\s\S]+?)\\\]|\\\(([\s\S]+?)\\\)|\$((?:\\.|[^$\\\n])+?)\$)/.exec(src);
        if (!m) return;
        const text = m[1] ?? m[2] ?? m[3] ?? m[4];
        // Avoid interpreting prices such as "$5 and $10" as mathematics.
        if (m[4] != null && (text !== text.trim() || /^\d+(?:[.,]\d+)?$/.test(text))) return;
        return {type: 'scientificMath', raw: m[0], text, display: m[1] != null || m[2] != null};
      },
      renderer(token) {
        const text = token.text.replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
        return `<span class="math-source${token.display ? ' math-display' : ''}">${text}</span>`;
      }
    }]
  });
}

export function mathMarkup(tex, display, katex) {
  return katex.renderToString(tex, {
    output: 'mathml', displayMode: display, trust: false,
    throwOnError: true, maxExpand: 1000, maxSize: 20, strict: 'ignore'
  });
}

// Called after the application's HTML sanitizer, so MathML attributes survive.
export function renderScientificMath(root, katex) {
  root.querySelectorAll('.math-source').forEach(el => {
    if (el.closest('pre, code')) return;
    try {
      el.innerHTML = mathMarkup(el.textContent, el.classList.contains('math-display'), katex);
      el.classList.remove('math-source');
    } catch {
      el.classList.add('math-error');
      el.title = '수식을 해석하지 못했습니다. 원문 수식을 확인하세요.';
      // Keep the exact TeX visible instead of guessing or losing the equation.
    }
  });
}
