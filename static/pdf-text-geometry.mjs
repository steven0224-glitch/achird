// PDF.js measures fallback fonts on a canvas; WebKit can lay out a different width.
// Fit the selectable text itself so highlights, term underlines and links agree.
export function fitPdfTextLayer(divs, items, scale) {
  const changes = [];
  divs.forEach((div, i) => {
    const item = items[i];
    if (!div || !item?.str?.trim() || !(item.width > 0)) return;
    const matrix = new DOMMatrixReadOnly(getComputedStyle(div).transform);
    // Preserve rotated and vertical text: its bounding-box width is not the line length.
    if (matrix.a <= 0 || matrix.d <= 0 || Math.abs(matrix.b) > 0.001 || Math.abs(matrix.c) > 0.001) return;
    const measured = div.getBoundingClientRect().width;
    const expected = item.width * scale;
    if (!(measured > 0) || !Number.isFinite(expected) || Math.abs(measured - expected) <= 0.25) return;
    const transform = div.style.transform === "none" ? "" : div.style.transform;
    changes.push([div, `${transform} scaleX(${expected / measured})`.trim()]);
  });
  // Batch reads before writes; do not force a layout for every text span.
  for (const [div, transform] of changes) div.style.transform = transform;
}
