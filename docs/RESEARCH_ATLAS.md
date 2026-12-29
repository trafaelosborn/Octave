# Research Atlas

Open a saved TeX or Markdown manuscript and select **Atlas**. Choose the root manuscript and **Build Atlas**. The work is local and deterministic: building the graph does not invoke a model, download sources, or modify manuscript files.

## Explore and verify

- The searchable index lists document and section nodes, recognized theorem-like environments, assumptions, definitions, proofs, equations, candidate prose claims, bibliography records, and candidate citation passages.
- Select a node to navigate its incoming and outgoing links. Literal references and citation commands are **explicit**; containment is **structural**; adjacent proof associations are **inferred**; candidate passage matches are **lexical**. Confirming a link records a human annotation, not a proof. Dismiss incorrect links or add a directed dependency with a reason.
- Inspect exact excerpts, relative paths, one-based line ranges, UTF-16 source offsets, and source/section SHA-256 hashes. A source jump only opens the editor when its loaded source hash matches the stored source hash. The archived excerpt remains available if a file has changed.
- Local bibliography records are rebuilt from the current BibTeX files; ambiguous keys aren't resolved by guessing. Citation candidates come only from the cited key's acquired source. The Atlas checks the original's recorded SHA-256 and byte length and verifies the candidate text is an exact substring of the extracted Markdown. It records the original path/hash, chunk identifier, extraction path, locator, and exact extraction span. This establishes a traceable local chain, not independent verification that extraction faithfully represents the original. Inspect the original before relying on a quote.
- A negation-word contrast is only a possible tension cue; lexical similarity cannot establish entailment, contradiction, scientific truth, or even relevance. Empty evidence, unreadable originals, missing bibliography entries, and failed integrity checks are separate states. A node without a local citation may be a definition or proven statement and is not automatically unsupported.

## Compare revisions

Save edits in the editor, then rebuild the Atlas. Each build is an immutable snapshot under the workspace's `.octave/research-atlas/` directory. The comparison reports added, removed, and changed nodes; changed relationships; and the possible downstream scope along references, inferred proof associations, evidence references, and manually recorded dependencies. Each impact path keeps its relationship provenance. Containment alone isn't a logical dependency.

Unique LaTeX labels provide stable identities; unlabeled nodes use file, structure, title, and ordinal, so substantial rearrangements can be reported as removal/addition instead of change. The exact node content determines its fingerprint. A changed endpoint invalidates the carried relationship decision/manual dependency; unchanged endpoint corrections are carried when the relationship identity still matches. Old reviews belong to their original snapshot. Dismissed links are excluded from active impact traversal. The impact panel is a review queue, not a formal dependency proof.

The most recent 30 snapshots are listed with their timestamps (older snapshot files remain on disk). Refresh checks tracked input hashes, missing inputs that appear, and bibliography file inventory changes. External edits are checked at refresh/build/action time rather than by a continuous watcher. Rebuild stale maps before annotating or reviewing. Back up the local snapshot directory; it contains private manuscript and source excerpts and is not a substitute for manuscript backups.

## Targeted review

Choose a node and optionally enter a question, then explicitly click **Review selected node**. The selected provider receives bounded excerpts and neighboring relationship metadata for the saved snapshot. This may send private research to a remote provider; choose a local provider when appropriate. Offline demo tests the mechanics, not analytical quality. Model output is stored as a snapshot-bound review and never silently becomes a graph edge or changes a manuscript.

## Parser boundaries

This is a bounded structural parser, not a full TeX engine or theorem prover. It recognizes common literal section/environment/label/reference/citation commands, simple local theorem aliases, and literal body includes; it does not expand macros, interpret conditional TeX, propagate custom theorem aliases across files, or infer arbitrary mathematical dependencies. Markdown supports headings, prose candidates, and bracketed citation keys, with literal TeX references where present. It ignores common comments, verbatim and fenced code. Only visible workspace files are inspected. Ambiguous include paths are flagged. Large source sets, graphs, and extracts are bounded and warnings identify incomplete maps.

## Regression coverage

`tests/research-atlas.test.ts` constructs a synthetic multi-file manuscript, bibliography and acquired source. It checks precise source slices and hashes, reference direction and inferred proof association, key-bound lexical evidence, missing and tension/no-match states, snapshot persistence, manual links and conflicting annotations, transitive revision impact, tampered originals and chunks, duplicate labels, unresolved includes and explicit demo-model review via the API.
