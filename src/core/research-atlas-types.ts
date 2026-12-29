export type AtlasNodeKind = 'document' | 'section' | 'definition' | 'assumption' | 'lemma' | 'theorem' | 'proposition' | 'corollary' | 'proof' | 'equation' | 'claim' | 'citation' | 'passage';
export type AtlasRelation = 'contains' | 'includes' | 'reference' | 'proof_association' | 'cites' | 'evidence_candidate' | 'manual_dependency';
export type AtlasDecision = 'unreviewed' | 'confirmed' | 'dismissed';

/** Exact UTF-8 source slice, using JS UTF-16 offsets and 1-based lines. */
export interface AtlasSpan {
  path: string;
  fileHash: string;
  start: number;
  end: number;
  lineStart: number;
  lineEnd: number;
  text: string;
  truncated: boolean;
  contentHash: string;
}
export interface AtlasInput {
  path: string;
  hash: string | null;
  bytes: number;
  canonicalPath?: string;
  maxBytes?: number;
  kind: 'manuscript' | 'bibliography' | 'citation-index' | 'original' | 'extraction' | 'chunks';
}
export interface AtlasNode {
  id: string;
  kind: AtlasNodeKind;
  title: string;
  span?: AtlasSpan;
  label?: string;
  fingerprint: string;
  citationKey?: string;
  original?: { path: string; sha256: string; acquisitionSource: string; locator: string; chunkId: string };
}
export interface AtlasEdge {
  id: string;
  from: string;
  to: string;
  kind: AtlasRelation;
  provenance: 'explicit' | 'structural' | 'inferred' | 'lexical' | 'human';
  anchor?: AtlasSpan;
  rationale: string;
}
export type AtlasEvidenceStatus = 'candidate' | 'possible_tension' | 'no_candidate' | 'source_unavailable' | 'missing_bibliography' | 'ambiguous_bibliography' | 'integrity_issue';
export interface AtlasEvidenceFinding {
  id: string;
  nodeId: string;
  citationId: string;
  citationKey: string;
  anchor: AtlasSpan;
  status: AtlasEvidenceStatus;
  sourceStatus: string;
  note: string;
  candidates: Array<{ nodeId: string; score: number; tensionCue: boolean }>;
}
export interface AtlasIssue {
  nodeId?: string;
  kind: 'unresolved_reference' | 'ambiguous_reference' | 'no_local_citation' | 'unresolved_include' | 'limit' | 'structure';
  message: string;
  anchor?: AtlasSpan;
}
export interface AtlasImpact {
  previousId: string | null;
  added: Array<{ id: string; title: string; kind: AtlasNodeKind }>;
  removed: Array<{ id: string; title: string; kind: AtlasNodeKind }>;
  changed: Array<{ id: string; title: string; kind: AtlasNodeKind }>;
  downstream: Array<{ id: string; title: string; triggerId: string; triggerTitle: string; via: Array<{ from: string; to: string; kind: AtlasRelation; provenance: AtlasEdge['provenance'] }> }>;
  relationshipChanges: number;
}
export interface AtlasSnapshot {
  version: 1;
  id: string;
  rootPath: string;
  createdAt: string;
  inputs: AtlasInput[];
  bibliographyPaths: string[];
  nodes: AtlasNode[];
  edges: AtlasEdge[];
  evidence: AtlasEvidenceFinding[];
  issues: AtlasIssue[];
  warnings: string[];
  truncated: boolean;
  impact: AtlasImpact;
}
export interface AtlasReview {
  id: string;
  nodeId: string;
  createdAt: string;
  provider: string;
  model?: string;
  text: string;
}
export interface AtlasAnnotation {
  revision: number;
  decisions: Record<string, AtlasDecision>;
  manualEdges: AtlasEdge[];
  reviews: AtlasReview[];
}
export interface AtlasSummary {
  id: string;
  createdAt: string;
  nodes: number;
  edges: number;
}
export interface AtlasState {
  rootPath: string;
  snapshot: AtlasSnapshot | null;
  annotation: AtlasAnnotation;
  snapshots: AtlasSummary[];
  stale: boolean;
  changedPaths: string[];
}
