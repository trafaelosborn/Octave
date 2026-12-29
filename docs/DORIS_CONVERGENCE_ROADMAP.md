# Doris convergence roadmap

This roadmap tracks research-workstation capabilities that should move from Doris into standalone Octave without importing Doris-specific coupling or its monolithic UI implementation.

## Delivery principles

- Ship each capability as a focused, reviewable change with tests.
- Preserve Octave's local-first storage, bounded workspace access, and provider-neutral core.
- Introduce integration hooks for Doris-specific services instead of making them standalone dependencies.

## Capability sequence

1. **Project and document chat scopes** — implemented
   - Conversations explicitly target either the whole workspace or a document fixed at creation time.
   - Scope is persisted in chat metadata, enforced during context assembly, and visible in chat history.

2. **Durable session history** — implemented
   - Current state: workspace-local sessions are atomically stored under `.octave/chats/`, sorted by recent activity, reloadable through the API and Chats rail, and resilient to malformed neighboring files.
   - Remaining hardening: expose rename/delete controls in the UI, preserve interrupted streaming responses where useful, and add an export/import path.

3. **File attachments** — implemented
   - Supported project files can be selected and attached to an individual chat turn without permanently pinning them.
   - Extracted content is snapshotted onto the user message for durable, reproducible history.
   - Each turn is limited to eight files, 25 MB of combined source data, and 60,000 extracted characters; existing type and workspace-boundary checks still apply.
   - Images currently provide metadata and a vision-capability warning until provider capabilities are declared explicitly.

4. **Saved review memos** — implemented
   - Completed assistant responses can be saved as named Markdown artifacts under `.octave/reviews/`.
   - Reviews preserve links to their exact source chat turn, document scope, and available provider/model attribution.
   - The Reviews rail reopens memos in a dedicated reader and supports explicit deletion.

   - Manuscript version history is implemented separately from conversation history: named checkpoints, automatic pre-save and save snapshots, revision attribution, and non-destructive rollback with optimistic conflict checks.

5. **Line-level revision decisions** — implemented
   - Accept or reject individual insertion/deletion rows, whole hunks, or the complete proposal; preview the combined source and record the selected old/new line ranges in history.
   - Preserve exact line endings and EOF semantics for full acceptance/rejection; partial selections preserve retained rows and show the result without claiming arbitrary combinations are syntactically valid.

6. **Automatic recompilation after revisions** — implemented
   - Automatically compile the exact saved TeX revision with the selected engine and protect the source with the same lock as saves/restores.
   - Attach successful PDF receipts to the source hash, show structured diagnostics with safe source-line navigation, and expose a non-destructive restore-and-recompile action after a failed AI revision.
   - Compiler failures remain reviewable process state; recovery remains available when reopening the failed revision.

7. **Citation retrieval and source status** — implemented
   - Cited BibTeX entries have durable statuses, identifiers, provenance, attempts, and stable workspace-local directories.
   - Explicit source sync retrieves structured PMC full text, arXiv PDFs, or open-access DOI copies; closed and unresolved records remain visible for manual import.
   - Originals, extracted Markdown, JSONL chunks, and a machine-readable exact-source evidence audit live under `citations/`.
   - Paper review receives bounded candidate passages while preserving missing, stale, and no-match states; candidates are never labeled as proof of support.

8. **Visual document maps** — Research Atlas implemented
   - Navigate source-anchored arguments, structural and explicit references, inferred proof links, and exact local citation passages.
   - Preserve immutable snapshots, human relationship decisions and traceable downstream revision-impact paths.
   - Request optional snapshot-bound targeted AI review; building the graph requires no provider. See [Research Atlas](RESEARCH_ATLAS.md) for parser boundaries.

9. **Mobile workspace controls**
   - Provide compact project, file, chat, context, and compilation controls without reducing desktop functionality.

10. **Whiteboards**
    - Add project-scoped visual working surfaces linked to documents and conversations.

11. **Optional external integration hooks**
   - Define interfaces for broader conversation memory and text-to-speech.
   - Keep Doris memory and TTS as optional adapters rather than standalone Octave requirements.

12. **Commercial readiness and validation**
   - Resolve product naming and trademark risk before signing or selling installers.
   - Recruit a 10–20 researcher founder cohort and test willingness to pay with a real purchase rather than a survey.
   - Define the durable boundary between the MIT community core, official desktop distribution, and any paid Pro or hosted capabilities.
   - Native first-run provider setup and OS-encrypted API-key storage are implemented in the Electron app.
   - Add signed installers, automatic updates, broader onboarding, recovery, and support diagnostics before a broad paid release.

13. **Submission automation** — universal packager and preflight implemented
   - The Submission Desk persists structured portal metadata, follows local TeX dependencies, checks the exact PDF/source/supplement upload set, and builds immutable bundles with reports and SHA-256 checksums.
   - Generic journal, anonymous-conference, and arXiv profiles are available; legal, ethical, authorship, and final-submit decisions remain human confirmations.
   - Next: add an OpenReview API2 connector with an explicit preview, draft-first behavior, resumable status, and a separate user confirmation before transmission.
   - Later: explore visible browser assistants for ScholarOne and Editorial Manager. Do not store portal passwords, bypass MFA or CAPTCHA, or click the final submit control without an immediate user confirmation.
