"""Read the original linked paper notes; never write to the Obsidian vault."""
import hashlib
import re
from pathlib import Path


def links(text):
    # Paper note names contain brackets themselves: [[[Author-2025] full]].
    return {m.group(1).split('|', 1)[0].split('#', 1)[0].strip()
            for m in re.finditer(r'\[\[((?:\[[^\]\r\n]+\]|[^\[\]\r\n])+)\]\]', text)} - {''}


def build(papers, sources):
    aliases = {}
    documents = []
    for pid, paths in sources.items():
        for path in paths:
            path = Path(path)
            if not path.is_file():
                continue
            aliases.setdefault(path.stem.casefold(), set()).add(pid)
            documents.append((pid, path))
    nodes = {p['id']: dict(p, kind='paper', refs=0, verified=0) for p in papers}
    edges = set()
    for pid, path in documents:
        for target in links(path.read_text(encoding='utf-8-sig')):
            name = target.replace('\\', '/').rsplit('/', 1)[-1]
            if name.endswith('.md'):
                name = name[:-3]
            matches = aliases.get(name.casefold(), set())
            if len(matches) == 1:
                dest = next(iter(matches))
            else:
                dest = 'c:' + hashlib.sha256(name.casefold().encode()).hexdigest()[:16]
                nodes.setdefault(dest, {'id': dest, 'kind': 'concept', 'title': name,
                                       'refs': 0, 'verified': 0})
            if dest != pid:
                edges.add((pid, dest))
    for _, dest in edges:
        nodes[dest]['refs'] += 1
    return {'nodes': list(nodes.values()),
            'edges': [{'from': a, 'to': b, 'why': 'wikilink'} for a, b in sorted(edges)],
            'concepts': sum(n['kind'] == 'concept' for n in nodes.values()),
            'documents': len(documents)}
