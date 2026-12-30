"""Linked PDFs synced from another Windows account must remain importable."""
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import app


class TestLinkedPdfPaths(unittest.TestCase):
    def test_rehomes_missing_parent_but_preserves_existing_file(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            current = root / "current" / "pdfs"
            current.mkdir(parents=True)
            pdf = current / "[Paper] example.pdf"
            pdf.write_bytes(b"%PDF-1.4")
            old = root / "old" / "pdfs" / pdf.name
            rehome = app._rehome
            with patch.object(app, "_rehome", side_effect=lambda p: rehome(p, root / "current")):
                self.assertEqual(app.resolve_pdf(root, "KEY", 2, str(old), None), pdf)
                self.assertEqual(app.resolve_pdf(root, "KEY", 2, "attachments:" + pdf.name, str(old.parent)), pdf)
                self.assertIsNone(app.resolve_pdf(root, "KEY", 2, str(old.with_name("missing.pdf")), None))
                old.parent.mkdir(parents=True)
                old.write_bytes(b"%PDF-original")
                self.assertEqual(app.resolve_pdf(root, "KEY", 2, str(old), None), old)
