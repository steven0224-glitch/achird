import json
from pathlib import Path
import sys
import tempfile
import unicodedata
import unittest
from unittest.mock import patch
from urllib.parse import parse_qs, urlparse

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import app


class ObsidianURI(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.home = Path(tmp.name)
        self.registry = self.home / 'Library/Application Support/obsidian/obsidian.json'
        self.registry.parent.mkdir(parents=True)
        self.vault = self.home / '보관함'
        self.vault.mkdir()
        self.note = self.vault / '시험 폴더' / '한글 & # ? 문서.md'
        self.cfg = {'obsidian_vault_path': str(self.vault)}
        for p in (patch.object(Path, 'home', return_value=self.home), patch.object(app.sys, 'platform', 'darwin')):
            p.start(); self.addCleanup(p.stop)

    def test_unicode_vault_identity_skips_stale_entries_and_encodes_file(self):
        registered = unicodedata.normalize('NFD', str(self.vault))
        if not Path(registered).exists():
            self.skipTest('Filesystem does not treat NFC and NFD names as the same path')
        self.assertTrue(self.vault.samefile(registered))
        self.registry.write_text(json.dumps({'vaults': {'old': {'path': str(self.home/'missing')}, 'target-id': {'path': registered}}}))
        uri = app.obsidian_open_uri(self.note, self.cfg)
        self.assertEqual(parse_qs(urlparse(uri).query), {'vault': ['target-id'], 'file': ['시험 폴더/한글 & # ? 문서.md']})
        self.assertNotIn('+', uri)
        self.assertNotIn('path=', uri)

    def test_missing_registry_preserves_absolute_path_fallback(self):
        uri = app.obsidian_open_uri(self.note, self.cfg)
        self.assertEqual(parse_qs(urlparse(uri).query), {'path': [str(self.note)]})

    def test_malformed_registry_preserves_export(self):
        for data in ([], {'vaults': []}, {'vaults': {'broken': None}}):
            self.registry.write_text(json.dumps(data))
            self.assertIn('path=', app.obsidian_open_uri(self.note, self.cfg))

    def test_export_response_includes_uri_without_changing_path_contract(self):
        with patch.object(app, 'load_config', return_value=self.cfg), patch.object(app, 'export_obsidian_one', return_value=self.note), patch.object(app, 'write_vault_bib'):
            r = app.export_one('aaaaaaaa')
        self.assertEqual(r['path'], str(self.note))
        self.assertEqual(r['filename'], self.note.name)
        self.assertEqual(r['obsidian_uri'], app.obsidian_open_uri(self.note, self.cfg))


if __name__ == '__main__': unittest.main()
