import tempfile
import unittest
from pathlib import Path
from obsidian_graph import build, links


class TestObsidianGraph(unittest.TestCase):
    def test_links_and_paper_resolution(self):
        self.assertEqual(links('[[concept#section|label]] [[[B-2025] full]]'), {'concept', '[B-2025] full'})
        with tempfile.TemporaryDirectory() as tmp:
            a, b = Path(tmp) / '[A-2025] full.md', Path(tmp) / '[B-2025] full.md'
            a.write_text('[[[B-2025] full]] [[shared]] [[shared]]', encoding='utf-8')
            b.write_text('[[shared]]', encoding='utf-8')
            result = build([{'id': 'a', 'title': 'A'}, {'id': 'b', 'title': 'B'}], {'a': [a], 'b': [b]})
            self.assertEqual(len(result['edges']), 3)
            self.assertIn({'from': 'a', 'to': 'b', 'why': 'wikilink'}, result['edges'])
            self.assertEqual(result['concepts'], 1)
