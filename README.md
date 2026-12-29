# Octave

Octave is a local-first research workstation for writing, interrogating, revising, and compiling technical documents. It puts a source editor, persistent project conversations, reviewable model edits, citation checks, process logs, and a live PDF beside the same ordinary files.

It began as the research environment inside [Doris](https://github.com/trafaelosborn) and is now an independent application and TypeScript toolkit.

> ## New here? Take the [five-minute tour](docs/QUICK_TOUR.md)
>
> Octave combines a local source editor, persistent AI-assisted research conversations, reviewable diff-based revisions, source/evidence checks, and PDF compilation. [See the workflow](docs/QUICK_TOUR.md) or [run the bundled example](#run-the-workstation).
>
> ![Octave workflow schematic (not an application screenshot)](docs/assets/workflow.svg)

> **Status:** Active early release. The workstation is usable today, and a Windows-first Electron developer build is available. Signed public installers remain future work.

## What it does

- Opens existing local folders without importing or converting them.
- Edits TeX, BibTeX, Markdown, structured text, Python, R, JavaScript, TypeScript, and LaTeX support files.
- Extracts read-only research context from PDF, Word, Excel, PowerPoint, OpenDocument, and RTF files with explicit limits and warnings.
- Keeps durable project and document chats, with document conversations fixed to their source file.
- Attaches up to eight supported project files to an individual message as bounded, durable extraction snapshots.
- Inventories local source folders, preserves manual primary/secondary/archive tags in `.octave/source-inventory.json`, and builds reusable evidence maps plus source-grounded briefs over those files.
- Checks active drafts against saved evidence maps and citation reports, writing claim-check reports under `.octave/claim-checks/`.
- Saves completed model responses as linked Markdown review memos that remain readable outside Octave.
- Streams responses from local Ollama models, command-line AI tools, Anthropic, OpenAI, or xAI/Grok. An offline demo provider exercises the interface without credentials.
- Produces document-wide edit proposals as selectable diff hunks. Nothing is written before review.
- Compiles LaTeX with pdfLaTeX, LuaLaTeX, or Tectonic and keeps the PDF visible beside the source.
- Audits citation keys, retrieves legitimate open full text when available, builds a source-bound evidence corpus under `citations/`, and generates citation-check reports in JSON and Markdown.
- Builds an offline, source-traceable Research Atlas with interactive argument and citation maps, immutable revision comparisons, researcher-reviewed links, and optional targeted model review. See [Research Atlas](docs/RESEARCH_ATLAS.md).
- Preflights a paper for submission and builds a bounded upload bundle with portal metadata, PDF, TeX dependencies, supplements, reports, and checksums.
- Searches the workspace, extracts a LaTeX outline, and runs Python or R files into a bounded process log.
- Constrains file targets for reads, writes, context loading, compilation, and execution to the selected workspace.

## Run the workstation

Requirements:

- Node.js 24.22.1 or newer in the Node 24 LTS line
- Optional: [Ollama](https://ollama.com/) for local inference
- Optional: an Anthropic API key
- Optional: `pdflatex`, `lualatex`, or `tectonic` for PDF compilation
- Optional: Python or R to run matching source files

```bash
git clone https://github.com/trafaelosborn/Octave.git
cd Octave
npm install
npm run dev
```

Open `http://127.0.0.1:3000` and choose any local research folder. Octave binds to loopback by default so its file APIs are not exposed to the local network. To open the included example immediately:

```powershell
$env:OCTAVE_ROOT = "$PWD\examples\demo-workspace"
npm.cmd run dev
```

On macOS or Linux:

```bash
OCTAVE_ROOT="$PWD/examples/demo-workspace" npm run dev
```

### Desktop development

Launch the same workstation in its Electron shell:

```bash
npm run desktop:dev
```

Build an unsigned Windows installer and portable ZIP under `desktop/app/out/make/`:

```bash
npm run desktop:make
```

The desktop shell starts Octave's server privately on a random loopback port and replaces the browser folder-picker fallback with a native system dialog. See [docs/DESKTOP.md](docs/DESKTOP.md) for architecture, release limitations, and packaging details.

Workspace registrations live in `~/.octave/workspaces.json`. Per-project chats, saved review memos, and pinned-context state live under the selected folder's `.octave/` directory.

To enable DOI open-access discovery, set `OCTAVE_SCHOLARLY_EMAIL` to a real contact address. Citation retrieval remains an explicit **Fetch sources** action; Octave never bypasses publisher access controls. Closed or unresolved papers are placed in a manual queue. Fetching sources also builds `citations/audit.json`, `citations/check.json`, and `citations/check.md`; the **Check** action can refresh the report later without refetching remote papers.

## Model providers

Octave discovers providers at startup:

- **Offline demo:** always available; useful for exploring the workflow without model access.
- **Ollama:** available when an Ollama server responds at `OLLAMA_BASE_URL`, defaulting to `http://127.0.0.1:11434`.
- **Command-line AI:** available when `OCTAVE_CLI_COMMAND` names an installed executable. The desktop setup starts with a platform choice, then lets you choose API key or CLI login where both are supported. CLI login opens that tool's own sign-in flow in a terminal, keeps command/path details tucked under advanced settings, and defaults to the platform's frontier model. Octave passes the assembled research prompt to stdin unless `OCTAVE_CLI_ARGS` contains `{prompt}`.
- **Anthropic:** available when `ANTHROPIC_API_KEY` is set.
- **OpenAI:** available when `OPENAI_API_KEY` is set.
- **xAI / Grok:** available when `XAI_API_KEY` is set.

The Electron app opens provider setup on first run. It can save OpenAI, xAI, and Anthropic keys with operating-system-backed encryption, configure Ollama, choose and sign into a command-line AI tool, install supported CLI tools, repair Windows user PATH entries, validate account/model access, and choose default models without exposing saved keys back to the renderer. Use the settings button beside the AI picker to change them later; Octave restarts its private server to apply changes.

Browser and CLI users can copy `.env.example` to `.env.local` to set persistent local defaults. Existing environment variables remain valid in Electron when a provider has no saved desktop key. The selected provider determines where document context is processed.

## Manuscript version history

Open a text manuscript and select **History**. Octave automatically preserves the original saved source and each distinct successful editor save, including accepted AI revisions. Use a named checkpoint before a major rewrite or submission, select any previous version to inspect its exact source or compare it against the saved manuscript, and restore it without erasing subsequent history.

Every editor write requires the SHA-256 hash of the source originally opened. If another Octave window or an outside editor changes that source, saving, checkpointing, or restoring fails rather than overwriting it. Reload the manuscript and reconcile edits manually. AI proposals are tied to their original workspace, path, and source hash; accepted revisions record the provider, requested model (when known), instruction and selected line coordinates (older entries record selected hunks). Saving a new document cannot replace an existing file.

History is local to the workspace in `.octave/versions/`, with content-addressed UTF-8 source blobs and append-only per-document events. It has no automatic retention purge. Back up this directory alongside your manuscript and keep it out of public repositories unless you intend to publish its contents. History includes saved source, not unsaved keystrokes, and is not a cross-file project snapshot or a substitute for off-device backups. See [the recovery guide](docs/MANUSCRIPT_HISTORY.md).

## Reviewable revisions

The revision path is deliberately separate from ordinary chat:

1. Describe the change in Chat and choose **Propose edit**.
2. Octave asks the selected model for a complete revised document.
3. The Review view presents diff hunks with independent insertion and deletion decisions. Check a green + row to insert the proposed line; check a red − row to remove the old line. Hunk and bulk controls operate on all their individual decisions. **Preview result** shows the combined source before writing.
4. Apply the selected changes. Octave saves them as one versioned revision with exact accepted line coordinates. Nothing is written until this step.
5. TeX manuscripts automatically compile with the selected engine. The Log view surfaces author-file diagnostics as clickable source-line links; unknown/system-file locations remain in the log without guessing their locations.
6. When a revised manuscript fails compilation, choose **Restore previous version & compile** from Log. Octave restores the recorded pre-revision source using the current content hash, adds a new history entry, and recompiles. The failed revision stays in History. The recovery target is also available when reopening the failed manuscript.

The saved manuscript stays intact if the compiler is missing or returns an error. Octave records a local compilation receipt and exposes a current PDF preview only after a successful build of the corresponding source. Old or partially written PDFs are not advertised as successful output; they can still exist on disk. Imported PDFs with no Octave receipt are accepted only when newer than the corresponding source. Octave does not track every external TeX dependency or provide a TeX sandbox; recompile after changing figures, bibliographies or included files and run only trusted source.

## Submission Desk

Choose **Submit** in the workstation to prepare an upload set without copying the entire workspace. Octave stores reusable portal metadata in `.octave/submission.json`, follows local TeX dependencies, checks the compiled PDF and bibliography, scans text sources for likely credentials and draft markers, and adds profile-specific checks for anonymous conferences or arXiv.

A successful package is written under `.octave/submissions/` with the final PDF, a source ZIP when applicable, selected supplements, the manifest, a preflight report, SHA-256 checksums, and a downloadable bundle. Authorship approval, conflicts, funding, ethics, licensing, and the final portal action remain explicit human decisions. Octave does not claim that a generic package satisfies an unconfigured venue's current rules.

## CLI and library

The UI is backed by a separately exportable core. Build it with:

```bash
npm run build:lib
node dist/cli.js files examples/demo-workspace
```

Commands can also run directly from TypeScript during development:

```bash
npx tsx src/cli.ts chat "Stress-test the central claim" --workspace examples/demo-workspace --document paper.tex
npx tsx src/cli.ts compile paper.tex --workspace examples/demo-workspace --engine pdflatex
```

Use `--provider cli` to route Octave through an installed AI command instead of a direct API:

```bash
OCTAVE_CLI_COMMAND=codex OCTAVE_CLI_ARGS="exec -" npx tsx src/cli.ts chat "Review the methods section" --workspace examples/demo-workspace --document paper.tex --provider cli
```

Library usage:

```ts
import { OllamaProvider, createChat, sendChatMessage } from '@trafaelosborn/octave';

const workspaceRoot = '/path/to/research-project';
const chat = await createChat(workspaceRoot, 'Proof review');
const provider = new OllamaProvider({ model: 'llama3.1' });

const result = await sendChatMessage({
  workspaceRoot,
  chatId: chat.id,
  userMessage: 'Where is the compactness assumption used?',
  provider,
  currentDocumentPath: 'paper.tex',
  pinnedFiles: ['notes.md'],
});

console.log(result.assistantMessage.content);
```

## Architecture

```text
app/
  api/         workspace, document, chat, compile, search, source, evidence-map, claim-check, citation, submission, and run routes
  components/  editor workstation, chat, PDF, navigation, and revision review
  lib/         workspace registry, context state, diffs, outline, source/evidence inventory, citation scan, and citation check summaries
desktop/
  app/         Electron main process, secure preload bridge, and Forge configuration
  *.cjs        desktop development and standalone-runtime preparation scripts
src/
  core/        safe paths, context assembly, chat orchestration, LaTeX compilation
  providers/   streaming Ollama, CLI, Anthropic, OpenAI, xAI/Grok, and demo adapters
  storage/     workspace-local conversation persistence
  cli.ts       command-line interface over the reusable core
```

Octave persists both project chats and document chats inside the workspace. Document chats remain bound to their source document; project chats use explicitly pinned files as bounded context. Message attachments are separate from pinned context: their extracted snapshots stay on the specific user turn that used them, capped at 25 MB of combined source data and 60,000 extracted characters.

The Sources rail scans source-like folders such as `sources/`, `primary/`, `secondary/`, `archive/`, and `data/`, infers primary/secondary/archive roles, and lets the researcher correct them. The saved `.octave/source-inventory.json` becomes a machine-readable evidence shelf for source-grounded briefs. Evidence maps are paired JSON and Markdown artifacts under `.octave/evidence-maps/` that preserve source snapshots, candidate passages, extraction warnings, and review fields for direct support, inference, and missing sources. Claim checks compare the active draft against saved evidence-map passages and the latest citation-check report, then write paired JSON/Markdown review queues under `.octave/claim-checks/`.

Fetched citation originals, extracted Markdown, JSONL text chunks, provenance, the claim-to-source audit, and citation-check reports stay in the visible workspace `citations/` directory. The **Review paper** action includes bounded evidence packets when they exist and tells the model when evidence is missing or stale. The Citations rail **Check** action writes `check.json` and `check.md`, classifying cited claims as likely supported, weak lexical match, no candidate passage, source unavailable, or bibliography missing. A lexical candidate passage is a review lead, not an automatic finding that a claim is supported.

## Privacy and safety

- Ollama requests go only to the configured server, which defaults to `127.0.0.1`.
- Anthropic requests send selected document context and conversation messages to Anthropic's API.
- Existing file targets are checked after symbolic-link resolution.
- Citation downloads require public HTTPS targets, reject local/private destinations and credentials, revalidate redirects, and enforce time and size limits.
- New files can be created only under an existing, resolved workspace directory.
- Executable source is limited to Python and R, runs without a shell, and has a timeout.
- Python and R execution is a convenience feature, not a sandbox. Run only code you trust.
- Generated chat, context, build, and dependency directories are excluded from workspace discovery.
- The Electron renderer is sandboxed, has no Node integration, and receives only a narrow native folder-picker bridge.

See [docs/FORMAT_SUPPORT.md](docs/FORMAT_SUPPORT.md) for the supported research formats, extraction behavior, and limits.

See [docs/REVIEW_MEMOS.md](docs/REVIEW_MEMOS.md) for saved-review storage and source-link behavior.

See [docs/CITATION_CORPUS.md](docs/CITATION_CORPUS.md) for source retrieval, manual imports, evidence packets, and corpus file formats.

See [docs/SOURCE_GROUNDED_RESEARCH.md](docs/SOURCE_GROUNDED_RESEARCH.md) for the broader local-source research workflow and humanities/archive use cases.

See [docs/SUBMISSION_DESK.md](docs/SUBMISSION_DESK.md) for profiles, preflight checks, package contents, and automation boundaries.

See [docs/DESKTOP.md](docs/DESKTOP.md) for the Electron runtime and installer workflow.

See [SECURITY.md](SECURITY.md) for reporting and boundary details.

## Development

```bash
npm install
npm run check
npm pack --dry-run
```

`npm run check` runs strict TypeScript validation, the complete test suite, the reusable library build, and a production Next.js build. GitHub Actions runs the same validation for every pull request.

## Roadmap

- Doris feature-convergence work is tracked in [docs/DORIS_CONVERGENCE_ROADMAP.md](docs/DORIS_CONVERGENCE_ROADMAP.md).
- Richer bibliography workflows
- Signed installers and automatic desktop updates
- Commercial validation and product naming

This project is not affiliated with GNU Octave. The name comes from its origin as a research workspace within Doris.

## License

MIT
