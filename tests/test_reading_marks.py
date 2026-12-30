import tempfile
import unittest
from pathlib import Path
from fastapi import HTTPException
import storage
from reading_marks import validate


class TestReadingMarks(unittest.TestCase):
    def test_save_resolve_and_conflict(self):
        with tempfile.TemporaryDirectory() as tmp:
            path=Path(tmp)/'reading-marks.json'
            mark={'id':'one','page':3,'kind':'이해 안 됨','text':'왜 증가하는가?','resolved':False}
            rev=storage.save(path,{'items':validate([mark])},'missing')
            updated=dict(mark,resolved=True)
            storage.save(path,{'items':validate([updated])},rev)
            self.assertTrue(storage.read(path,{})['items'][0]['resolved'])
            with self.assertRaises(HTTPException):storage.save(path,{'items':[]},rev)
            with self.assertRaises(HTTPException):validate([dict(mark,page=-1)])
            with self.assertRaises(HTTPException):validate([mark,mark])
