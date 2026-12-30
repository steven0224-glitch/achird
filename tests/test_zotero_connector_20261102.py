"""Zotero 10 connector API v3 request contract; no real library writes."""
import io
import json
from pathlib import Path
import sys
import unittest
from unittest.mock import MagicMock, patch
import urllib.error

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import app
from fastapi import HTTPException


class TestZoteroConnector(unittest.TestCase):
    def test_save_uses_current_connector_protocol_and_preserves_metadata(self):
        response = MagicMock()
        response.__enter__.return_value.read.return_value = b""
        with patch.object(app.urllib.request, "urlopen", return_value=response) as send:
            result = app.zotero_save({"title": "Fixture", "authors": ["Kim, Jane"],
                                      "year": 2026, "doi": "10.1234/fixture"})
        request = send.call_args.args[0]
        self.assertEqual(request.get_header("X-zotero-connector-api-version"), "3")
        self.assertEqual(request.full_url, app.ZOTERO_CONNECTOR + "/connector/saveItems")
        payload = json.loads(request.data)
        self.assertEqual(len(payload["items"]), 1)
        self.assertEqual(payload["items"][0]["title"], "Fixture")
        self.assertEqual(payload["items"][0]["DOI"], "10.1234/fixture")
        self.assertEqual(payload["items"][0]["creators"][0]["lastName"], "Kim")
        self.assertTrue(payload["sessionID"])
        self.assertEqual(result, {"ok": True, "title": "Fixture"})

    def test_rejection_is_not_reported_as_success_or_an_outdated_zotero(self):
        error = urllib.error.HTTPError("fixture", 400, "Bad Request", {},
                                       io.BytesIO(b'{"error":"CONNECTOR_VERSION_OUTDATED"}'))
        with patch.object(app.urllib.request, "urlopen", side_effect=error):
            with self.assertRaises(HTTPException) as failure:
                app.zotero_save({"title": "Fixture"})
        self.assertEqual(failure.exception.status_code, 502)
        self.assertIn("HTTP 400", failure.exception.detail)
        self.assertNotIn("업데이트", failure.exception.detail)


if __name__ == "__main__":
    unittest.main()
