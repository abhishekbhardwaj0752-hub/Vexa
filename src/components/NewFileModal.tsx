import React, { useState } from "react";
import { X } from "lucide-react";
import { createFile } from "../api";
import { useLanguage } from "../context/LanguageContext";
import type { JarvisFile } from "../types";

interface NewFileModalProps {
  open: boolean;
  onClose: () => void;
  onCreated: (file: JarvisFile) => Promise<void>;
}

export function NewFileModal({ open, onClose, onCreated }: NewFileModalProps) {
  const { t } = useLanguage();
  const [relativePath, setRelativePath] = useState("");
  const [content, setContent] = useState("");
  const [tags, setTags] = useState("");
  const [comment, setComment] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!open) return null;

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!relativePath.trim() || submitting) return;
    setSubmitting(true);
    setError(null);
    try {
      const parsedTags = tags
        .split(",")
        .map((item) => item.trim())
        .filter(Boolean);
      const created = await createFile({
        relativePath: relativePath.trim(),
        content,
        tags: parsedTags,
        comment: comment.trim() || undefined,
      });
      setRelativePath("");
      setContent("");
      setTags("");
      setComment("");
      await onCreated(created);
      onClose();
    } catch (err: unknown) {
      setError(
        err instanceof Error ? err.message : t("Failed to create file.", "फ़ाइल नहीं बन सकी।")
      );
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="new-file-modal-title"
    >
      <div className="w-full max-w-lg bg-white border border-slate-200 rounded-lg shadow-lg overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
          <h2 id="new-file-modal-title" className="text-base font-semibold text-slate-900">
            {t("Create Workspace File", "नई कार्यक्षेत्र फ़ाइल बनाएँ")}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label={t("Close modal", "बंद करें")}
            className="p-1 text-slate-400 hover:text-slate-700 rounded-md"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-4">
          {error && (
            <div className="px-3 py-2 text-xs text-red-700 bg-red-50 border border-red-200 rounded-md">
              {error}
            </div>
          )}

          <div>
            <label htmlFor="new-file-path" className="block text-xs font-medium text-slate-700 mb-1">
              {t("Relative Path", "फ़ाइल पथ")}
            </label>
            <input
              id="new-file-path"
              type="text"
              required
              value={relativePath}
              onChange={(e) => setRelativePath(e.target.value)}
              placeholder={t("e.g. notes/q1_roadmap.md", "उदाहरण: notes/yojana.md")}
              className="w-full px-3 py-2 text-sm font-mono bg-slate-50 border border-slate-200 rounded-md text-slate-900 focus:outline-none focus:bg-white focus:border-blue-600"
            />
          </div>

          <div>
            <label htmlFor="new-file-tags" className="block text-xs font-medium text-slate-700 mb-1">
              {t("Initial Tags (comma-separated)", "प्रारंभिक टैग (अल्पविराम से अलग)")}
            </label>
            <input
              id="new-file-tags"
              type="text"
              value={tags}
              onChange={(e) => setTags(e.target.value)}
              placeholder={t("planning, roadmap, 2026", "योजना, टिप्पणियाँ, 2026")}
              className="w-full px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-md text-slate-900 focus:outline-none focus:bg-white focus:border-blue-600"
            />
          </div>

          <div>
            <label
              htmlFor="new-file-content"
              className="block text-xs font-medium text-slate-700 mb-1"
            >
              {t("Content", "सामग्री")}
            </label>
            <textarea
              id="new-file-content"
              rows={5}
              value={content}
              onChange={(e) => setContent(e.target.value)}
              placeholder={t("# Document notes...", "# दस्तावेज़ टिप्पणियाँ...")}
              className="w-full px-3 py-2 text-xs font-mono bg-slate-50 border border-slate-200 rounded-md text-slate-900 focus:outline-none focus:bg-white focus:border-blue-600"
            />
          </div>

          <div>
            <label
              htmlFor="new-file-comment"
              className="block text-xs font-medium text-slate-700 mb-1"
            >
              {t("Initial Comment (optional)", "प्रारंभिक टिप्पणी (वैकल्पिक)")}
            </label>
            <input
              id="new-file-comment"
              type="text"
              value={comment}
              onChange={(e) => setComment(e.target.value)}
              placeholder={t(
                "Initial draft created for weekly review",
                "साप्ताहिक समीक्षा के लिए प्रारंभिक प्रारूप"
              )}
              className="w-full px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-md text-slate-900 focus:outline-none focus:bg-white focus:border-blue-600"
            />
          </div>

          <div className="flex items-center justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-xs font-medium text-slate-700 border border-slate-200 rounded-md hover:bg-slate-50 whitespace-nowrap"
            >
              {t("Cancel", "रद्द करें")}
            </button>
            <button
              type="submit"
              disabled={!relativePath.trim() || submitting}
              className="px-4 py-2 text-xs font-medium text-white bg-slate-900 rounded-md hover:bg-slate-800 disabled:opacity-40 whitespace-nowrap"
            >
              {submitting
                ? t("Creating...", "बनाया जा रहा है...")
                : t("Create & Assign ID", "फ़ाइल बनाएँ")}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
