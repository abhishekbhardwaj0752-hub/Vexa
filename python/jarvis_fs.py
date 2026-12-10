#!/usr/bin/env python3
"""
jarvis_fs.py — Jarvis File System Operations Module

Provides sandboxed file discovery, unique identifier indexing, metadata
inspection, custom comment logging, tag management, and linked daily task
tracking for the Jarvis personal assistant.

Zero third-party dependencies (Python 3.10+ standard library only).
"""

from __future__ import annotations

import argparse
import dataclasses
from dataclasses import dataclass, field
from datetime import datetime, timezone
import hashlib
import json
import mimetypes
import os
from pathlib import Path
import re
import stat
import sys
import tempfile
from typing import Any, Iterable
import uuid


DEFAULT_INDEX_FILE = ".jarvis_index.json"
DEFAULT_TASKS_FILE = ".jarvis_tasks.json"
TEXT_PREVIEW_LIMIT = 1600
MAX_COMMENT_LENGTH = 2000
MAX_TAG_LENGTH = 48


class JarvisFileError(Exception):
    """Base exception raised by Jarvis file system operations."""


class FileNotFoundInIndexError(JarvisFileError):
    """Raised when no file matches the requested ID or name."""


class UnsafePathError(JarvisFileError):
    """Raised when a path attempts to escape the configured workspace root."""


class ValidationError(JarvisFileError):
    """Raised when an input value fails validation."""


@dataclass
class CommentRecord:
    """Timestamped annotation attached to an indexed file."""

    id: str
    author: str
    text: str
    created_at: str

    def to_dict(self) -> dict[str, str]:
        return dataclasses.asdict(self)


@dataclass
class IndexEntry:
    """Persistent registry entry mapping a unique ID to a relative path."""

    file_id: str
    relative_path: str
    tags: list[str] = field(default_factory=list)
    comments: list[CommentRecord] = field(default_factory=list)
    indexed_at: str = field(default_factory=lambda: _utc_now())

    def to_dict(self) -> dict[str, Any]:
        return {
            "file_id": self.file_id,
            "relative_path": self.relative_path,
            "tags": list(self.tags),
            "comments": [c.to_dict() for c in self.comments],
            "indexed_at": self.indexed_at,
        }

    @classmethod
    def from_dict(cls, raw: dict[str, Any]) -> "IndexEntry":
        comments = [
            CommentRecord(
                id=str(c.get("id", f"cmt-{uuid.uuid4().hex[:8]}")),
                author=str(c.get("author", "User")),
                text=str(c.get("text", "")),
                created_at=str(c.get("created_at", _utc_now())),
            )
            for c in raw.get("comments", [])
            if isinstance(c, dict)
        ]
        return cls(
            file_id=str(raw["file_id"]),
            relative_path=str(raw["relative_path"]),
            tags=[str(t) for t in raw.get("tags", [])],
            comments=comments,
            indexed_at=str(raw.get("indexed_at", _utc_now())),
        )


def _utc_now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z")


def _format_size(num_bytes: int) -> str:
    value = float(num_bytes)
    for unit in ("B", "KB", "MB", "GB", "TB"):
        if value < 1024.0 or unit == "TB":
            return f"{int(value)} {unit}" if unit == "B" else f"{value:.1f} {unit}"
        value /= 1024.0
    return f"{num_bytes} B"


def _normalize_tag(tag: str) -> str:
    cleaned = re.sub(r"[^\w\u0900-\u097F._-]+", "-", tag.strip().lower()).strip("-")
    if not cleaned:
        raise ValidationError("Tag cannot be empty.")
    if len(cleaned) > MAX_TAG_LENGTH:
        raise ValidationError(f"Tag exceeds maximum length of {MAX_TAG_LENGTH} characters.")
    return cleaned


def _compute_sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(65536), b""):
            digest.update(chunk)
    return digest.hexdigest()


def _atomic_write_json(target: Path, payload: Any) -> None:
    target.parent.mkdir(parents=True, exist_ok=True)
    fd, temp_name = tempfile.mkstemp(prefix=".jarvis_tmp_", suffix=".json", dir=str(target.parent))
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as handle:
            json.dump(payload, handle, indent=2, ensure_ascii=False)
            handle.write("\n")
        os.replace(temp_name, target)
    except Exception:
        if os.path.exists(temp_name):
            os.unlink(temp_name)
        raise


class JarvisFileManager:
    """
    Core file system operations engine for Jarvis.

    Maintains a persistent sidecar index (.jarvis_index.json) assigning stable
    unique IDs (e.g., JRV-1001) to files inside `root_dir`, while storing tags
    and timestamped comments without mutating file contents.
    """

    def __init__(
        self,
        root_dir: str | Path,
        index_filename: str = DEFAULT_INDEX_FILE,
        tasks_filename: str = DEFAULT_TASKS_FILE,
    ) -> None:
        self.root_dir = Path(root_dir).resolve()
        self.root_dir.mkdir(parents=True, exist_ok=True)
        self.index_path = self.root_dir / index_filename
        self.tasks_path = self.root_dir / tasks_filename
        self._internal_files = {index_filename, tasks_filename}
        self._next_seq = 1001
        self._entries: dict[str, IndexEntry] = {}
        self._load_index()
        self.scan_workspace()

    # ------------------------------------------------------------------
    # Internal indexing & safety helpers
    # ------------------------------------------------------------------

    def _safe_resolve(self, relative_path: str | Path) -> Path:
        raw = str(relative_path).strip().replace("\\", "/")
        if not raw or "\x00" in raw or raw.startswith("/"):
            raise UnsafePathError(f"Path must be relative to workspace root: {relative_path!r}")
        candidate = (self.root_dir / raw).resolve()
        try:
            candidate.relative_to(self.root_dir)
        except ValueError as exc:
            raise UnsafePathError(f"Path escapes workspace root: {relative_path!r}") from exc
        if candidate.name in self._internal_files or candidate.name.startswith(".jarvis_tmp_"):
            raise UnsafePathError(f"Access to internal Jarvis metadata file is restricted: {relative_path!r}")
        return candidate

    def _rel_posix(self, abs_path: Path) -> str:
        return abs_path.resolve().relative_to(self.root_dir).as_posix()

    def _load_index(self) -> None:
        if not self.index_path.exists():
            self._entries = {}
            self._next_seq = 1001
            return
        try:
            data = json.loads(self.index_path.read_text(encoding="utf-8"))
        except json.JSONDecodeError:
            self._entries = {}
            self._next_seq = 1001
            return

        self._next_seq = int(data.get("next_seq", 1001))
        entries: dict[str, IndexEntry] = {}
        for item in data.get("files", []):
            entry = IndexEntry.from_dict(item)
            entries[entry.file_id] = entry
        self._entries = entries

    def _save_index(self) -> None:
        payload = {
            "version": 1,
            "updated_at": _utc_now(),
            "next_seq": self._next_seq,
            "files": [entry.to_dict() for entry in self._entries.values()],
        }
        _atomic_write_json(self.index_path, payload)

    def _allocate_id(self) -> str:
        while True:
            candidate = f"JRV-{self._next_seq}"
            self._next_seq += 1
            if candidate not in self._entries:
                return candidate

    def scan_workspace(self) -> dict[str, int]:
        """Synchronize the sidecar index with actual files currently on disk."""
        changed = False
        added = 0
        removed = 0

        existing_by_path: dict[str, IndexEntry] = {}
        stale_ids: list[str] = []

        for file_id, entry in self._entries.items():
            abs_path = self.root_dir / entry.relative_path
            if abs_path.is_file():
                existing_by_path[entry.relative_path] = entry
            else:
                stale_ids.append(file_id)

        for file_id in stale_ids:
            del self._entries[file_id]
            removed += 1
            changed = True

        for current_root, dir_names, file_names in os.walk(self.root_dir):
            dir_names[:] = sorted(d for d in dir_names if not d.startswith("."))
            for name in sorted(file_names):
                if name in self._internal_files or name.startswith("."):
                    continue
                abs_path = Path(current_root) / name
                rel = self._rel_posix(abs_path)
                if rel not in existing_by_path:
                    file_id = self._allocate_id()
                    entry = IndexEntry(file_id=file_id, relative_path=rel)
                    self._entries[file_id] = entry
                    existing_by_path[rel] = entry
                    added += 1
                    changed = True

        if changed or not self.index_path.exists():
            self._save_index()

        return {"total": len(self._entries), "added": added, "removed": removed}

    # ------------------------------------------------------------------
    # Metadata extraction
    # ------------------------------------------------------------------

    def _build_metadata(self, entry: IndexEntry, include_preview: bool = True) -> dict[str, Any]:
        abs_path = self.root_dir / entry.relative_path
        if not abs_path.is_file():
            raise FileNotFoundInIndexError(f"Indexed file missing on disk: {entry.relative_path}")

        st = abs_path.stat()
        mime_type, _ = mimetypes.guess_type(abs_path.name)
        if not mime_type:
            if abs_path.suffix.lower() in {".md", ".markdown"}:
                mime_type = "text/markdown"
            elif abs_path.suffix.lower() in {".ts", ".tsx", ".py", ".sh", ".json", ".yaml", ".yml", ".csv", ".txt"}:
                mime_type = "text/plain"
            else:
                mime_type = "application/octet-stream"

        is_text = mime_type.startswith("text/") or abs_path.suffix.lower() in {
            ".md", ".json", ".csv", ".py", ".sh", ".txt", ".yaml", ".yml", ".toml", ".xml", ".js", ".ts",
        }

        preview: str | None = None
        line_count: int | None = None
        if is_text:
            try:
                content = abs_path.read_text(encoding="utf-8", errors="replace")
                line_count = content.count("\n") + (1 if content else 0)
                if include_preview:
                    preview = content[:TEXT_PREVIEW_LIMIT]
            except OSError:
                preview = None

        created_ts = getattr(st, "st_birthtime", st.st_ctime)
        return {
            "file_id": entry.file_id,
            "name": abs_path.name,
            "relative_path": entry.relative_path,
            "directory": str(Path(entry.relative_path).parent).replace(".", "root"),
            "extension": abs_path.suffix.lower().lstrip(".") or "none",
            "mime_type": mime_type,
            "size_bytes": st.st_size,
            "size_human": _format_size(st.st_size),
            "sha256": _compute_sha256(abs_path),
            "permissions_octal": oct(stat.S_IMODE(st.st_mode)),
            "permissions_symbolic": stat.filemode(st.st_mode),
            "created_at": datetime.fromtimestamp(created_ts, tz=timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z"),
            "modified_at": datetime.fromtimestamp(st.st_mtime, tz=timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z"),
            "accessed_at": datetime.fromtimestamp(st.st_atime, tz=timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z"),
            "indexed_at": entry.indexed_at,
            "is_text": is_text,
            "line_count": line_count,
            "preview": preview,
            "tags": list(entry.tags),
            "comments": [c.to_dict() for c in entry.comments],
            "comment_count": len(entry.comments),
        }

    # ------------------------------------------------------------------
    # Discovery & lookup API
    # ------------------------------------------------------------------

    def _resolve_entry(self, identifier: str) -> IndexEntry:
        needle = identifier.strip()
        if not needle:
            raise ValidationError("File identifier or name cannot be empty.")

        upper_needle = needle.upper()
        for entry in self._entries.values():
            if entry.file_id.upper() == upper_needle:
                return entry

        lower_needle = needle.lower().replace("\\", "/")
        exact_path_matches = [
            e for e in self._entries.values() if e.relative_path.lower() == lower_needle
        ]
        if len(exact_path_matches) == 1:
            return exact_path_matches[0]

        exact_name_matches = [
            e for e in self._entries.values() if Path(e.relative_path).name.lower() == lower_needle
        ]
        if len(exact_name_matches) == 1:
            return exact_name_matches[0]
        if len(exact_name_matches) > 1:
            ids = ", ".join(e.file_id for e in exact_name_matches)
            raise ValidationError(
                f"Multiple files match name {identifier!r} ({ids}). Specify a unique ID or relative path."
            )

        partial_matches = [
            e
            for e in self._entries.values()
            if lower_needle in e.relative_path.lower() or upper_needle in e.file_id.upper()
        ]
        if len(partial_matches) == 1:
            return partial_matches[0]
        if len(partial_matches) > 1:
            ids = ", ".join(f"{e.file_id}:{e.relative_path}" for e in partial_matches[:5])
            raise ValidationError(f"Ambiguous identifier {identifier!r}. Matches: {ids}")

        raise FileNotFoundInIndexError(f"No file found matching ID or name {identifier!r}.")

    def locate_by_id(self, file_id: str) -> dict[str, Any] | None:
        """Locate a single file by its unique Jarvis ID (e.g., 'JRV-1001')."""
        needle = file_id.strip().upper()
        for entry in self._entries.values():
            if entry.file_id.upper() == needle:
                return self._build_metadata(entry)
        return None

    def locate_by_name(self, query: str, exact: bool = False) -> list[dict[str, Any]]:
        """Locate files matching a filename or relative path (exact or substring)."""
        needle = query.strip().lower()
        if not needle:
            return self.list_files()
        results: list[dict[str, Any]] = []
        for entry in self._entries.values():
            name = Path(entry.relative_path).name.lower()
            rel = entry.relative_path.lower()
            matched = (name == needle or rel == needle) if exact else (needle in name or needle in rel)
            if matched:
                results.append(self._build_metadata(entry, include_preview=False))
        return sorted(results, key=lambda item: item["file_id"])

    def search(self, query: str) -> list[dict[str, Any]]:
        """Search across unique IDs, file names, paths, tags, comments, and text content."""
        needle = query.strip().lower()
        if not needle:
            return self.list_files()
        raw_tokens = [t.strip() for t in re.split(r"[\s_/\\.,:;!?-]+", needle) if t.strip()]
        stop_words = {"the", "a", "an", "for", "of", "in", "on", "to", "file", "files", "doc", "docs", "document", "documents", "id"}
        filtered_tokens = [t for t in raw_tokens if t not in stop_words]
        tokens = filtered_tokens if filtered_tokens else raw_tokens

        text_exts = {".md", ".markdown", ".json", ".csv", ".py", ".sh", ".txt", ".yaml", ".yml", ".toml", ".xml", ".js", ".ts", ".tsx", ".html", ".css"}
        scored: list[tuple[int, dict[str, Any]]] = []
        for entry in self._entries.values():
            id_lower = entry.file_id.lower()
            rel_lower = entry.relative_path.lower()
            name_lower = Path(entry.relative_path).name.lower()
            tags_lower = " ".join(entry.tags).lower()
            comments_lower = " ".join(f"{c.author} {c.text}".lower() for c in entry.comments)

            content_snippet = ""
            abs_path = self.root_dir / entry.relative_path
            if abs_path.suffix.lower() in text_exts and abs_path.is_file():
                try:
                    content_snippet = abs_path.read_text(encoding="utf-8", errors="replace")[:4000].lower()
                except OSError:
                    content_snippet = ""

            meta_haystack = f"{id_lower} {rel_lower} {tags_lower} {comments_lower}"
            full_haystack = f"{meta_haystack} {content_snippet}"

            score = 0
            if id_lower == needle:
                score += 100
            elif needle in id_lower:
                score += 75
            if needle in name_lower:
                score += 60
            elif needle in rel_lower:
                score += 45
            if needle in tags_lower:
                score += 35
            if needle in comments_lower:
                score += 30
            if needle in content_snippet:
                score += 20

            if score == 0 and tokens:
                all_in_meta = all(tok in meta_haystack for tok in tokens)
                all_in_full = all_in_meta or all(tok in full_haystack for tok in tokens)
                if all_in_meta:
                    score = 40 + len(tokens) * 5
                elif all_in_full:
                    score = 18 + len(tokens) * 3

            if score > 0:
                scored.append((score, self._build_metadata(entry, include_preview=False)))

        scored.sort(key=lambda item: (-item[0], item[1]["file_id"]))
        return [item[1] for item in scored]

    def list_files(
        self,
        tag: str | None = None,
        extension: str | None = None,
    ) -> list[dict[str, Any]]:
        """List indexed files, optionally filtered by tag or file extension."""
        tag_filter = _normalize_tag(tag) if tag and tag.strip() else None
        ext_filter = extension.strip().lower().lstrip(".") if extension and extension.strip() else None

        items: list[dict[str, Any]] = []
        for entry in self._entries.values():
            if tag_filter and tag_filter not in entry.tags:
                continue
            ext = Path(entry.relative_path).suffix.lower().lstrip(".")
            if ext_filter and ext != ext_filter:
                continue
            items.append(self._build_metadata(entry, include_preview=False))
        return sorted(items, key=lambda item: item["file_id"])

    def get_metadata(self, identifier: str) -> dict[str, Any]:
        """Retrieve complete file metadata, preview, tags, and comments by ID or name."""
        entry = self._resolve_entry(identifier)
        return self._build_metadata(entry, include_preview=True)

    # ------------------------------------------------------------------
    # Comment & tag mutations
    # ------------------------------------------------------------------

    def append_comment(
        self,
        identifier: str,
        text: str,
        author: str = "User",
    ) -> dict[str, Any]:
        """Append a timestamped custom comment to a file located by ID or name."""
        cleaned_text = text.strip()
        if not cleaned_text:
            raise ValidationError("Comment text cannot be empty.")
        if len(cleaned_text) > MAX_COMMENT_LENGTH:
            raise ValidationError(f"Comment exceeds {MAX_COMMENT_LENGTH} characters.")

        cleaned_author = author.strip() or "User"
        entry = self._resolve_entry(identifier)
        comment = CommentRecord(
            id=f"cmt-{uuid.uuid4().hex[:8]}",
            author=cleaned_author[:64],
            text=cleaned_text,
            created_at=_utc_now(),
        )
        entry.comments.append(comment)
        self._save_index()
        return {
            "comment": comment.to_dict(),
            "file": self._build_metadata(entry, include_preview=True),
        }

    def delete_comment(self, identifier: str, comment_id: str) -> dict[str, Any]:
        """Remove a specific comment from an indexed file."""
        entry = self._resolve_entry(identifier)
        before = len(entry.comments)
        entry.comments = [c for c in entry.comments if c.id != comment_id]
        if len(entry.comments) == before:
            raise ValidationError(f"Comment {comment_id!r} not found on {entry.file_id}.")
        self._save_index()
        return self._build_metadata(entry, include_preview=True)

    def add_tags(self, identifier: str, tags: Iterable[str]) -> dict[str, Any]:
        """Add one or more normalized tags to a file located by ID or name."""
        entry = self._resolve_entry(identifier)
        added: list[str] = []
        for raw_tag in tags:
            normalized = _normalize_tag(raw_tag)
            if normalized not in entry.tags:
                entry.tags.append(normalized)
                added.append(normalized)
        entry.tags.sort()
        self._save_index()
        return {
            "added_tags": added,
            "file": self._build_metadata(entry, include_preview=True),
        }

    def remove_tag(self, identifier: str, tag: str) -> dict[str, Any]:
        """Remove a tag from an indexed file."""
        entry = self._resolve_entry(identifier)
        normalized = _normalize_tag(tag)
        if normalized not in entry.tags:
            raise ValidationError(f"Tag {normalized!r} is not present on {entry.file_id}.")
        entry.tags = [t for t in entry.tags if t != normalized]
        self._save_index()
        return self._build_metadata(entry, include_preview=True)

    # ------------------------------------------------------------------
    # File creation, editing, deletion
    # ------------------------------------------------------------------

    def create_file(
        self,
        relative_path: str,
        content: str = "",
        tags: Iterable[str] | None = None,
        comment: str | None = None,
        author: str = "User",
    ) -> dict[str, Any]:
        """Create a new file inside the workspace, register its unique ID, and apply tags/comment."""
        abs_path = self._safe_resolve(relative_path)
        if abs_path.exists():
            raise ValidationError(f"File already exists: {relative_path!r}")

        abs_path.parent.mkdir(parents=True, exist_ok=True)
        abs_path.write_text(content, encoding="utf-8")

        rel = self._rel_posix(abs_path)
        file_id = self._allocate_id()
        normalized_tags = sorted({_normalize_tag(t) for t in (tags or []) if t.strip()})
        comments: list[CommentRecord] = []
        if comment and comment.strip():
            comments.append(
                CommentRecord(
                    id=f"cmt-{uuid.uuid4().hex[:8]}",
                    author=author.strip() or "User",
                    text=comment.strip()[:MAX_COMMENT_LENGTH],
                    created_at=_utc_now(),
                )
            )

        entry = IndexEntry(
            file_id=file_id,
            relative_path=rel,
            tags=normalized_tags,
            comments=comments,
        )
        self._entries[file_id] = entry
        self._save_index()
        return self._build_metadata(entry, include_preview=True)

    def update_file_content(self, identifier: str, content: str) -> dict[str, Any]:
        """Overwrite the text content of an existing indexed file."""
        entry = self._resolve_entry(identifier)
        abs_path = self._safe_resolve(entry.relative_path)
        abs_path.write_text(content, encoding="utf-8")
        return self._build_metadata(entry, include_preview=True)

    def delete_file(self, identifier: str) -> dict[str, str]:
        """Delete a file from disk and remove it from the Jarvis index."""
        entry = self._resolve_entry(identifier)
        abs_path = self._safe_resolve(entry.relative_path)
        if abs_path.exists():
            abs_path.unlink()
        del self._entries[entry.file_id]
        self._save_index()
        return {"deleted_id": entry.file_id, "relative_path": entry.relative_path}

    def move_file(self, identifier: str, destination_relative_path: str) -> dict[str, Any]:
        """Move or rename an indexed file while preserving its unique file_id, tags, and comments."""
        entry = self._resolve_entry(identifier)
        dest_abs = self._safe_resolve(destination_relative_path)
        dest_rel = dest_abs.relative_to(self.root_dir).as_posix()

        for existing in self._entries.values():
            if existing.file_id != entry.file_id and existing.relative_path == dest_rel:
                raise ValidationError(f"Destination {dest_rel!r} is already occupied by {existing.file_id}.")

        src_abs = self._safe_resolve(entry.relative_path)
        if not src_abs.exists():
            raise FileNotFoundInIndexError(f"Source file missing on disk: {entry.relative_path}")

        dest_abs.parent.mkdir(parents=True, exist_ok=True)
        src_abs.replace(dest_abs)
        entry.relative_path = dest_rel
        self._save_index()
        return self._build_metadata(entry, include_preview=True)

    def copy_file(self, identifier: str, destination_relative_path: str) -> dict[str, Any]:
        """Duplicate an indexed file to a new destination path with a new unique file_id."""
        entry = self._resolve_entry(identifier)
        dest_abs = self._safe_resolve(destination_relative_path)
        dest_rel = dest_abs.relative_to(self.root_dir).as_posix()

        for existing in self._entries.values():
            if existing.relative_path == dest_rel:
                raise ValidationError(f"Destination {dest_rel!r} already exists ({existing.file_id}).")

        src_abs = self._safe_resolve(entry.relative_path)
        if not src_abs.exists():
            raise FileNotFoundInIndexError(f"Source file missing on disk: {entry.relative_path}")

        dest_abs.parent.mkdir(parents=True, exist_ok=True)
        dest_abs.write_bytes(src_abs.read_bytes())

        new_file_id = self._allocate_id()
        copied_entry = IndexEntry(
            file_id=new_file_id,
            relative_path=dest_rel,
            tags=list(entry.tags),
            comments=[],
        )
        self._entries[new_file_id] = copied_entry
        self._save_index()
        return self._build_metadata(copied_entry, include_preview=True)

    def organize_workspace(
        self,
        strategy: str = "by-type",
        tag_filter: str | None = None,
        extension_filter: str | None = None,
        target_folder: str | None = None,
    ) -> dict[str, Any]:
        """Organize indexed files into structured subdirectories by type, tag, date, or custom folder."""
        self.scan_workspace()
        norm_strategy = (strategy or "by-type").strip().lower()
        if norm_strategy not in {"by-type", "by-tag", "by-date"}:
            norm_strategy = "by-type"

        norm_tag = _normalize_tag(tag_filter) if tag_filter else None
        norm_ext = extension_filter.strip().lower().lstrip(".") if extension_filter else None
        clean_target_folder = target_folder.strip().strip("/") if target_folder else None

        type_folders = {
            "md": "docs",
            "txt": "notes",
            "json": "configs",
            "yaml": "configs",
            "yml": "configs",
            "sh": "scripts",
            "py": "scripts",
            "ts": "scripts",
            "js": "scripts",
            "csv": "data",
            "log": "logs",
        }

        moved: list[dict[str, str]] = []
        skipped: list[str] = []

        for entry in list(self._entries.values()):
            abs_path = self._safe_resolve(entry.relative_path)
            if not abs_path.exists():
                skipped.append(entry.file_id)
                continue

            ext = abs_path.suffix.lstrip(".").lower()
            if norm_tag and norm_tag not in entry.tags:
                continue
            if norm_ext and ext != norm_ext:
                continue

            if clean_target_folder:
                folder = clean_target_folder
            elif norm_strategy == "by-tag":
                folder = f"tagged/{entry.tags[0]}" if entry.tags else "untagged"
            elif norm_strategy == "by-date":
                st = abs_path.stat()
                dt = datetime.fromtimestamp(st.st_mtime, tz=timezone.utc).strftime("%Y-%m")
                folder = f"archive/{dt}"
            else:
                folder = type_folders.get(ext, "misc")

            new_rel = f"{folder}/{abs_path.name}"
            if new_rel == entry.relative_path:
                skipped.append(entry.file_id)
                continue

            dest_abs = self._safe_resolve(new_rel)
            if dest_abs.exists():
                skipped.append(entry.file_id)
                continue

            previous_path = entry.relative_path
            dest_abs.parent.mkdir(parents=True, exist_ok=True)
            abs_path.replace(dest_abs)
            entry.relative_path = dest_abs.relative_to(self.root_dir).as_posix()
            moved.append(
                {
                    "file_id": entry.file_id,
                    "from_path": previous_path,
                    "to_path": entry.relative_path,
                }
            )

        if moved:
            self._save_index()

        return {
            "strategy": norm_strategy,
            "moved_count": len(moved),
            "moved": moved,
            "skipped_count": len(skipped),
        }

    # ------------------------------------------------------------------
    # Daily Tasks linked to workspace files
    # ------------------------------------------------------------------

    def _load_tasks(self) -> list[dict[str, Any]]:
        if not self.tasks_path.exists():
            return []
        try:
            data = json.loads(self.tasks_path.read_text(encoding="utf-8"))
            return data if isinstance(data, list) else []
        except json.JSONDecodeError:
            return []

    def _save_tasks(self, tasks: list[dict[str, Any]]) -> None:
        _atomic_write_json(self.tasks_path, tasks)

    def list_tasks(self) -> list[dict[str, Any]]:
        return self._load_tasks()

    def create_task(
        self,
        title: str,
        priority: str = "medium",
        due_date: str | None = None,
        linked_file_id: str | None = None,
    ) -> dict[str, Any]:
        cleaned_title = title.strip()
        if not cleaned_title:
            raise ValidationError("Task title cannot be empty.")
        norm_priority = priority.strip().lower()
        if norm_priority not in {"low", "medium", "high"}:
            norm_priority = "medium"

        resolved_file_id: str | None = None
        if linked_file_id and linked_file_id.strip():
            entry = self._resolve_entry(linked_file_id)
            resolved_file_id = entry.file_id

        tasks = self._load_tasks()
        task = {
            "id": f"TSK-{uuid.uuid4().hex[:6].upper()}",
            "title": cleaned_title[:240],
            "priority": norm_priority,
            "due_date": due_date.strip() if due_date and due_date.strip() else None,
            "linked_file_id": resolved_file_id,
            "completed": False,
            "created_at": _utc_now(),
        }
        tasks.insert(0, task)
        self._save_tasks(tasks)
        return task

    def toggle_task(self, task_id: str) -> dict[str, Any]:
        tasks = self._load_tasks()
        target = None
        for task in tasks:
            if task["id"].upper() == task_id.strip().upper():
                task["completed"] = not bool(task.get("completed", False))
                target = task
                break
        if target is None:
            raise ValidationError(f"Task {task_id!r} not found.")
        self._save_tasks(tasks)
        return target

    def delete_task(self, task_id: str) -> dict[str, str]:
        tasks = self._load_tasks()
        remaining = [t for t in tasks if t["id"].upper() != task_id.strip().upper()]
        if len(remaining) == len(tasks):
            raise ValidationError(f"Task {task_id!r} not found.")
        self._save_tasks(remaining)
        return {"deleted_task_id": task_id.strip().upper()}


# ----------------------------------------------------------------------
# Command-Line Interface (CLI)
# ----------------------------------------------------------------------

def _build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="jarvis_fs.py",
        description="Jarvis File System Operations CLI — locate by ID/name, inspect metadata, append comments and tags.",
    )
    parser.add_argument("--root", default="workspace", help="Root directory managed by Jarvis.")
    parser.add_argument("--json", action="store_true", dest="as_json", help="Emit structured JSON output.")

    sub = parser.add_subparsers(dest="command", required=True)

    sub.add_parser("scan", help="Scan workspace and synchronize unique file IDs.")

    p_list = sub.add_parser("list", help="List indexed files.")
    p_list.add_argument("--tag", default=None)
    p_list.add_argument("--ext", default=None)
    p_list.add_argument("--query", default=None)

    p_locate = sub.add_parser("locate", help="Locate files by unique ID, name, or search term.")
    p_locate.add_argument("query")
    p_locate.add_argument("--by", choices=["auto", "id", "name"], default="auto")
    p_locate.add_argument("--exact", action="store_true")

    p_meta = sub.add_parser("metadata", help="Retrieve complete metadata for a file by ID or name.")
    p_meta.add_argument("identifier")

    p_comment = sub.add_parser("comment", help="Append a custom comment to a file.")
    p_comment.add_argument("identifier")
    p_comment.add_argument("--text", required=True)
    p_comment.add_argument("--author", default="User")

    p_del_comment = sub.add_parser("delete-comment", help="Delete a comment by ID.")
    p_del_comment.add_argument("identifier")
    p_del_comment.add_argument("--comment-id", required=True)

    p_tag_add = sub.add_parser("tag-add", help="Add one or more tags to a file.")
    p_tag_add.add_argument("identifier")
    p_tag_add.add_argument("tags", nargs="+")

    p_tag_rm = sub.add_parser("tag-remove", help="Remove a tag from a file.")
    p_tag_rm.add_argument("identifier")
    p_tag_rm.add_argument("tag")

    p_create = sub.add_parser("create", help="Create and index a new workspace file.")
    p_create.add_argument("relative_path")
    p_create.add_argument("--content", default="")
    p_create.add_argument("--tags", nargs="*", default=[])
    p_create.add_argument("--comment", default=None)
    p_create.add_argument("--author", default="User")

    p_update = sub.add_parser("update", help="Update text content of an indexed file.")
    p_update.add_argument("identifier")
    p_update.add_argument("--content", required=True)

    p_delete = sub.add_parser("delete", help="Delete an indexed file.")
    p_delete.add_argument("identifier")

    p_move = sub.add_parser("move", help="Move or rename an indexed file.")
    p_move.add_argument("identifier")
    p_move.add_argument("--dest", required=True)

    p_copy = sub.add_parser("copy", help="Duplicate an indexed file to a new destination path.")
    p_copy.add_argument("identifier")
    p_copy.add_argument("--dest", required=True)

    p_org = sub.add_parser("organize", help="Organize workspace files by type, tag, date, or into a target folder.")
    p_org.add_argument("--strategy", default="by-type")
    p_org.add_argument("--tag", default=None)
    p_org.add_argument("--ext", default=None)
    p_org.add_argument("--folder", default=None)

    sub.add_parser("tasks-list", help="List daily tasks.")

    p_task_create = sub.add_parser("task-create", help="Create a daily task.")
    p_task_create.add_argument("--title", required=True)
    p_task_create.add_argument("--priority", default="medium")
    p_task_create.add_argument("--due-date", default=None)
    p_task_create.add_argument("--file-id", default=None)

    p_task_toggle = sub.add_parser("task-toggle", help="Toggle completion status of a task.")
    p_task_toggle.add_argument("task_id")

    p_task_delete = sub.add_parser("task-delete", help="Delete a daily task.")
    p_task_delete.add_argument("task_id")

    return parser


def main(argv: list[str] | None = None) -> int:
    parser = _build_parser()
    args = parser.parse_args(argv)
    manager = JarvisFileManager(args.root)

    try:
        if args.command == "scan":
            result: Any = manager.scan_workspace()
        elif args.command == "list":
            if args.query:
                result = manager.search(args.query)
            else:
                result = manager.list_files(tag=args.tag, extension=args.ext)
        elif args.command == "locate":
            if args.by == "id":
                found = manager.locate_by_id(args.query)
                result = [found] if found else []
            elif args.by == "name":
                result = manager.locate_by_name(args.query, exact=args.exact)
            else:
                by_id = manager.locate_by_id(args.query)
                result = [by_id] if by_id else manager.search(args.query)
        elif args.command == "metadata":
            result = manager.get_metadata(args.identifier)
        elif args.command == "comment":
            result = manager.append_comment(args.identifier, args.text, author=args.author)
        elif args.command == "delete-comment":
            result = manager.delete_comment(args.identifier, args.comment_id)
        elif args.command == "tag-add":
            result = manager.add_tags(args.identifier, args.tags)
        elif args.command == "tag-remove":
            result = manager.remove_tag(args.identifier, args.tag)
        elif args.command == "create":
            result = manager.create_file(
                args.relative_path,
                content=args.content,
                tags=args.tags,
                comment=args.comment,
                author=args.author,
            )
        elif args.command == "update":
            result = manager.update_file_content(args.identifier, args.content)
        elif args.command == "delete":
            result = manager.delete_file(args.identifier)
        elif args.command == "move":
            result = manager.move_file(args.identifier, args.dest)
        elif args.command == "copy":
            result = manager.copy_file(args.identifier, args.dest)
        elif args.command == "organize":
            result = manager.organize_workspace(
                strategy=args.strategy,
                tag_filter=args.tag,
                extension_filter=args.ext,
                target_folder=args.folder,
            )
        elif args.command == "tasks-list":
            result = manager.list_tasks()
        elif args.command == "task-create":
            result = manager.create_task(
                title=args.title,
                priority=args.priority,
                due_date=args.due_date,
                linked_file_id=args.file_id,
            )
        elif args.command == "task-toggle":
            result = manager.toggle_task(args.task_id)
        elif args.command == "task-delete":
            result = manager.delete_task(args.task_id)
        else:
            raise ValidationError(f"Unsupported command: {args.command}")

        if args.as_json:
            print(json.dumps({"ok": True, "data": result}, ensure_ascii=False))
        else:
            print(json.dumps(result, indent=2, ensure_ascii=False))
        return 0
    except JarvisFileError as exc:
        if args.as_json:
            print(json.dumps({"ok": False, "error": str(exc)}, ensure_ascii=False))
        else:
            print(f"Error: {exc}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
