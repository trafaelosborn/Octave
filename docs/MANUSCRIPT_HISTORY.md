# Manuscript history and recovery

Use the History tab to create a named checkpoint of a saved UTF-8 manuscript, compare a previous version with the saved source, or restore a selected version. A restore adds a new event; it does not truncate the timeline. If the editor has unsaved changes, save them first or explicitly reload. If an external edit invalidates your hash, copy any unsaved work somewhere safe before reloading and reconciling it.

History is stored in the workspace, not the global Octave registry:

- `.octave/versions/<sha256-of-canonical-relative-path>/entries/` contains ordered JSON events (baseline, manual save, create, external capture, named checkpoint, accepted AI revision, restore).
- `objects/<sha256-of-utf8-source>.txt` contains an exact source copy, deduplicated per manuscript. Object hashes and sizes are verified when reading or restoring.
- `write.lock` serializes cooperating Octave processes. A crash may leave this lock behind. **Close all Octave instances using the workspace before removing a stale lock.** Do not remove a live lock or edit the objects or records.
- A `*.pending.json` event is a recovery candidate: its content was persisted before attempting the source replacement, but the replacement was not confirmed. It is displayed separately and can be inspected or explicitly restored. An interrupted write may have already changed the source; compare the current hash and preview first.

Source replacements stage a complete file in the same directory, check the expected content hash again, and atomically rename the staged file; creation uses an exclusive hard link. History writes likewise use exclusive hard links for completed staged files. Use a local filesystem supporting these operations (e.g. NTFS or ext4). Unlike cooperating Octave instances, an arbitrary external process does not honor the document lock; the final hash recheck narrows but cannot eliminate the race between that check and replacement. Filesystem or machine failure can also exceed the guarantees of application-level history; keep independent backups. Renaming a manuscript outside Octave changes its path-based history identity. This feature does not monitor external edits continuously, recreate deleted documents, capture unsaved keystrokes, or snapshot the entire project together.

Only valid UTF-8 text up to 2,000,000 characters is versioned. Extracted PDF, Office and image previews remain read-only. Large differences receive bounded previews; restoring uses the complete verified source, not the preview. History is not encrypted by Octave and includes revision instructions and older manuscript contents. Exclude private workspace metadata from public repositories and submission packages unless explicitly intended.
