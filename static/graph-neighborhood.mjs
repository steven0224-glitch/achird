export function neighbors(data, id) {
  const directions = new Map();
  for (const e of data.edges || []) {
    const other = e.from === id ? e.to : e.to === id ? e.from : null;
    if (!other || other === id) continue;
    const d = directions.get(other) || new Set();
    d.add(e.from === id ? 'out' : 'in'); directions.set(other, d);
  }
  return data.nodes.filter((n) => directions.has(n.id)).map((n) => ({
    ...n, direction: directions.get(n.id).size === 2 ? 'both' : [...directions.get(n.id)][0],
  })).sort((a, b) => String(a.title).localeCompare(String(b.title), 'ko'));
}
