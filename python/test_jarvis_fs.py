#!/usr/bin/env python3
"""Unit tests for the Jarvis File System Operations module (jarvis_fs.py)."""

from __future__ import annotations

from pathlib import Path
import tempfile
import unittest

from jarvis_fs import (
    FileNotFoundInIndexError,
    JarvisFileManager,
    UnsafePathError,
    ValidationError,
)


class TestJarvisFileManager(unittest.TestCase):
    def setUp(self) -> None:
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name)
        self.manager = JarvisFileManager(self.root)

    def tearDown(self) -> None:
        self.tmp.cleanup()

    def test_create_and_locate_by_unique_id_and_name(self) -> None:
        created = self.manager.create_file(
            "reports/q4_summary.md",
            content="# Q4 Summary\nRevenue increased by 14%.\n",
            tags=["Finance", "Q4 Review"],
            comment="Initial draft created.",
        )
        file_id = created["file_id"]
        self.assertTrue(file_id.startswith("JRV-"))
        self.assertEqual(created["tags"], ["finance", "q4-review"])
        self.assertEqual(created["comment_count"], 1)

        by_id = self.manager.locate_by_id(file_id)
        self.assertIsNotNone(by_id)
        assert by_id is not None
        self.assertEqual(by_id["relative_path"], "reports/q4_summary.md")

        by_name = self.manager.locate_by_name("q4_summary")
        self.assertEqual(len(by_name), 1)
        self.assertEqual(by_name[0]["file_id"], file_id)

    def test_retrieve_metadata_fields(self) -> None:
        created = self.manager.create_file(
            "notes/daily.txt",
            content="Line 1\nLine 2\nLine 3\n",
        )
        meta = self.manager.get_metadata(created["file_id"])
        self.assertEqual(meta["name"], "daily.txt")
        self.assertEqual(meta["extension"], "txt")
        self.assertEqual(meta["line_count"], 4)
        self.assertEqual(len(meta["sha256"]), 64)
        self.assertGreater(meta["size_bytes"], 0)
        self.assertTrue(meta["permissions_octal"].startswith("0o"))

    def test_append_and_delete_comments(self) -> None:
        created = self.manager.create_file("docs/spec.md", content="Spec v1")
        file_id = created["file_id"]

        res = self.manager.append_comment(file_id, "Reviewed section 2.", author="Jarvis")
        self.assertEqual(res["comment"]["author"], "Jarvis")
        self.assertEqual(res["file"]["comment_count"], 1)

        comment_id = res["comment"]["id"]
        after_del = self.manager.delete_comment(file_id, comment_id)
        self.assertEqual(after_del["comment_count"], 0)

    def test_add_and_remove_tags(self) -> None:
        created = self.manager.create_file("scripts/sync.sh", content="#!/bin/bash\necho synced\n")
        file_id = created["file_id"]

        added = self.manager.add_tags(file_id, ["Automation", "Cross Device", "automation"])
        self.assertEqual(added["added_tags"], ["automation", "cross-device"])
        self.assertEqual(added["file"]["tags"], ["automation", "cross-device"])

        after_rm = self.manager.remove_tag("sync.sh", "automation")
        self.assertEqual(after_rm["tags"], ["cross-device"])

    def test_path_traversal_blocked(self) -> None:
        with self.assertRaises(UnsafePathError):
            self.manager.create_file("../outside.txt", content="nope")

        with self.assertRaises(UnsafePathError):
            self.manager.create_file("/etc/passwd", content="nope")

    def test_missing_file_raises_error(self) -> None:
        with self.assertRaises(FileNotFoundInIndexError):
            self.manager.get_metadata("JRV-9999")

    def test_empty_comment_validation(self) -> None:
        created = self.manager.create_file("notes/empty.txt", content="hello")
        with self.assertRaises(ValidationError):
            self.manager.append_comment(created["file_id"], "   ")

    def test_persistence_across_reloads(self) -> None:
        created = self.manager.create_file("persist.md", content="data", tags=["keep"])
        self.manager.append_comment(created["file_id"], "Still here after reload.")

        reloaded = JarvisFileManager(self.root)
        meta = reloaded.get_metadata(created["file_id"])
        self.assertEqual(meta["tags"], ["keep"])
        self.assertEqual(meta["comment_count"], 1)
        self.assertEqual(meta["comments"][0]["text"], "Still here after reload.")

    def test_move_copy_and_organize_workspace(self) -> None:
        created = self.manager.create_file("draft.md", content="# Draft\n", tags=["planning"])
        file_id = created["file_id"]

        moved = self.manager.move_file(file_id, "archive/draft_v2.md")
        self.assertEqual(moved["file_id"], file_id)
        self.assertEqual(moved["relative_path"], "archive/draft_v2.md")

        copied = self.manager.copy_file(file_id, "archive/draft_copy.md")
        self.assertNotEqual(copied["file_id"], file_id)
        self.assertEqual(copied["relative_path"], "archive/draft_copy.md")

        self.manager.create_file("top_level.txt", content="Unorganized text")
        org = self.manager.organize_workspace(strategy="by-type")
        self.assertGreaterEqual(org["moved_count"], 1)


if __name__ == "__main__":
    unittest.main()
