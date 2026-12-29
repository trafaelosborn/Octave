import { parseBibTeX, type BibTeXEntry } from './bibtex.js';
import { buildCitationCorpusIndex, type CitationCorpusIndex, type CitationSourceRecord } from './citation-corpus.js';
import { ATLAS_LIMITS, atlasId, atlasSpan, atlasText, type AtlasText } from './research-atlas-inputs.js';
import type { AtlasInput, AtlasNode, AtlasEdge, AtlasEvidenceFinding, AtlasSpan } from './research-atlas-types.js';

export interface AtlasCitationRequest { nodeId: string; key: string; anchor: AtlasSpan; claim: string }
export type ReadAtlasInput = (path: string, kind: AtlasInput['kind'], limit: number) => Promise<{ relative: string; bytes: Buffer; hash: string }>;
interface VerifiedChunk { id: string; locator: string; span: AtlasSpan; tokens: Set<string> }
interface CitationMaterial { status: 'ready' | 'source_unavailable' | 'integrity_issue'; note: string; chunks: VerifiedChunk[]; record: CitationSourceRecord }

export async function buildAtlasEvidence(requests: AtlasCitationRequest[], bibliographyPaths: string[], read: ReadAtlasInput, warnings: string[]): Promise<{
  nodes: AtlasNode[]; edges: AtlasEdge[]; findings: AtlasEvidenceFinding[];
}> {
  const entries: Array<BibTeXEntry & {sourcePath:string}> = [];
  const entrySpans = new Map<string, AtlasSpan[]>();
  let bibliographyBytes = 0;
  if (bibliographyPaths.length > ATLAS_LIMITS.bibliographies) warnings.push('Bibliography discovery limit reached; missing keys may be in omitted files.');
  for (const name of bibliographyPaths.slice(0,ATLAS_LIMITS.bibliographies)) {
    if (bibliographyBytes >= ATLAS_LIMITS.bibliographyBytes) { warnings.push('Bibliography byte limit reached.'); break; }
    try {
      const raw = await read(name,'bibliography',ATLAS_LIMITS.bibliographyBytes-bibliographyBytes);
      bibliographyBytes += raw.bytes.length;
      const file = atlasText(raw);
      const parsed = parseBibTeX(file.text);
      for (const entry of parsed) entries.push({...entry,sourcePath:file.path});
      for (const match of file.text.matchAll(/@[a-z]+\s*[({]\s*([^,\s]+)\s*,/gi)) {
        const spans=entrySpans.get(match[1]!) ?? [];
        spans.push(atlasSpan(file,match.index!,match.index!+match[0].length));
        entrySpans.set(match[1]!,spans);
      }
    } catch { warnings.push(`Bibliography ${name} could not be read within Atlas limits.`); }
  }
  let existing: CitationCorpusIndex | null = null;
  try {
    const file = await read('citations/index.json','citation-index',ATLAS_LIMITS.evidenceBytes);
    const parsed = JSON.parse(atlasText(file).text) as CitationCorpusIndex;
    if (parsed.version === 1 && Array.isArray(parsed.records) && parsed.records.every((r)=>r && typeof r.key==='string' && typeof r.fingerprint==='string')) existing=parsed;
    else warnings.push('Citation index was invalid; acquired evidence was not reused.');
  } catch { if(requests.length) warnings.push('No readable local citation index; fetch/import sources explicitly using Citations.'); }
  const inventory={entries,occurrences:requests.map((request)=>({key:request.key,path:request.anchor.path,line:request.anchor.lineStart,context:request.claim}))};
  // Recompute bibliography fingerprints from actual local entries; an old
  // acquisition is reusable only for the same current entry (no network I/O).
  const index=buildCitationCorpusIndex(inventory,existing);
  const records=new Map(index.records.map((record)=>[record.key,record]));
  const nodes=new Map<string,AtlasNode>(), edges=new Map<string,AtlasEdge>();
  const findings: AtlasEvidenceFinding[]=[];
  const materials=new Map<string,CitationMaterial>();
  for(const request of requests.slice(0,ATLAS_LIMITS.citations)){
    const record=records.get(request.key);
    const citationId=atlasId('citation',request.key);
    const span=entrySpans.get(request.key)?.length===1 ? entrySpans.get(request.key)![0] : undefined;
    if(!nodes.has(citationId)) nodes.set(citationId,{
      id:citationId,kind:'citation',title:record?.metadata?.title ? String(record.metadata.title).slice(0,140) : request.key,
      citationKey:request.key,...(span ? {span}:{}),
      fingerprint:atlasId('citation',record?.fingerprint ?? 'missing',record?.status ?? 'missing'),
    });
    const citationEdge:AtlasEdge={id:atlasId('cites',request.nodeId,citationId,request.anchor.path,String(request.anchor.start),request.anchor.contentHash),from:request.nodeId,to:citationId,kind:'cites',provenance:'explicit',anchor:request.anchor,rationale:'Literal citation command in the manuscript; it does not establish support.'};
    edges.set(citationEdge.id,citationEdge);
    const finding:AtlasEvidenceFinding={
      id:atlasId('finding',request.nodeId,citationId,request.anchor.path,String(request.anchor.start)),nodeId:request.nodeId,citationId,citationKey:request.key,
      anchor:request.anchor,status:'source_unavailable',sourceStatus:record?.status ?? 'unresolved',note:'No acquired local text is available for this key.',candidates:[],
    };
    if(!record || record.entryType==='missing'){
      finding.status='missing_bibliography'; finding.note='No matching bibliography entry was found within the inspected bibliography set.';
    } else if(record.status==='ambiguous'){
      finding.status='ambiguous_bibliography'; finding.note='More than one bibliography entry defines this key. Resolve that ambiguity before using evidence.';
    } else if(record.status==='downloaded' && record.acquisition){
      let material=materials.get(record.key);
      if(!material){
        material=materials.size>=ATLAS_LIMITS.evidenceSources ? {status:'source_unavailable',note:'Atlas evidence-source limit reached.',chunks:[],record} : await verifyMaterial(record,read);
        if(materials.size<ATLAS_LIMITS.evidenceSources) materials.set(record.key,material);
      }
      if(material.status!=='ready'){
        finding.status=material.status; finding.note=material.note;
      } else {
        const claimTokens=tokens(request.claim);
        const ranked=material.chunks.map((chunk)=>{
          let matches=0;
          for(const token of claimTokens) if(chunk.tokens.has(token)) matches++;
          return {chunk,matches,score:claimTokens.size ? matches/claimTokens.size : 0};
        }).filter((candidate)=>candidate.matches>=Math.min(2,claimTokens.size) && candidate.matches>0 && candidate.score>=.2)
          .sort((a,b)=>b.score-a.score || a.chunk.id.localeCompare(b.chunk.id)).slice(0,2);
        finding.status=ranked.length ? 'candidate' : 'no_candidate';
        finding.note=ranked.length ? 'Exact lexical candidates from the acquired extraction. Read context and consult the original; no entailment is established.' : 'No lexical candidate met the bounded matching threshold; absence of a match is not evidence of contradiction.';
        for(const {chunk,score,matches} of ranked){
          const nodeId=atlasId('passage',record.key,chunk.id);
          const tensionCue=matches>=3 && score>=.35 && hasNegation(request.claim)!==hasNegation(chunk.span.text);
          if(tensionCue){ finding.status='possible_tension'; finding.note='A negation-word contrast occurs in a lexical candidate. Inspect the full context; this is not a contradiction judgment.'; }
          if(!nodes.has(nodeId)) nodes.set(nodeId,{
            id:nodeId,kind:'passage',title:`${request.key} · ${chunk.locator}`.slice(0,140),span:chunk.span,
            fingerprint:atlasId('passage',chunk.span.contentHash,record.acquisition.sha256),citationKey:request.key,
            original:{path:record.acquisition.originalPath,sha256:record.acquisition.sha256,acquisitionSource:record.acquisition.source,locator:chunk.locator,chunkId:chunk.id},
          });
          const edge: AtlasEdge={id:atlasId('candidate',request.nodeId,nodeId,request.anchor.path,String(request.anchor.start)),from:request.nodeId,to:nodeId,kind:'evidence_candidate',provenance:'lexical',anchor:request.anchor,rationale:'Lexical candidate from this exact cited key; not proof, support, or an inferred logical dependency.'};
          edges.set(edge.id,edge);
          finding.candidates.push({nodeId,score,tensionCue});
        }
      }
    }
    findings.push(finding);
  }
  return {nodes:[...nodes.values()],edges:[...edges.values()],findings};
}

async function verifyMaterial(record:CitationSourceRecord,read:ReadAtlasInput):Promise<CitationMaterial>{
  const invalid=(note:string):CitationMaterial=>({status:'integrity_issue',note,chunks:[],record});
  try {
    const a=record.acquisition!;
    // All three paths must identify this citation's own acquisition artifacts;
    // real-path confinement is independently checked by the read callback.
    const dir=record.directory;
    if(typeof dir!=='string'||!/^citations\/[^/]+$/.test(dir)||[a.originalPath,a.extractedPath,a.chunksPath].some((p)=>typeof p!=='string'||!p.startsWith(dir+'/') || p.slice(dir.length+1).includes('/'))) return invalid('Acquisition paths did not identify this citation directory.');
    const original=await read(a.originalPath,'original',ATLAS_LIMITS.originalBytes);
    if(original.hash!==a.sha256||original.bytes.length!==a.bytes) return invalid('Original file does not match its recorded SHA-256 or size. Re-import the source.');
    const extracted=atlasText(await read(a.extractedPath,'extraction',ATLAS_LIMITS.evidenceBytes));
    const chunksFile=atlasText(await read(a.chunksPath,'chunks',ATLAS_LIMITS.evidenceBytes));
    if(![original.relative,extracted.path,chunksFile.path].every((p)=>p.startsWith(dir+'/'))) return invalid('Citation artifact resolves outside its own directory.');
    const boundary=extracted.text.indexOf('\n---\n');
    const bodyStart=boundary<0 ? 0 : boundary+5;
    const chunks: VerifiedChunk[]=[];
    const seen=new Set<string>();
    for(const line of chunksFile.text.split(/\r?\n/)){
      if(!line.trim()) continue;
      if(chunks.length>=3000) return invalid('Citation chunk count exceeds Atlas limits.');
      const item=JSON.parse(line) as {id?:unknown;citationKey?:unknown;locator?:unknown;text?:unknown};
      if(typeof item.id!=='string'||seen.has(item.id)||item.citationKey!==record.key||typeof item.locator!=='string'||typeof item.text!=='string'||!item.text||item.text.length>ATLAS_LIMITS.quoteChars) return invalid('Invalid or mismatched citation chunk.');
      seen.add(item.id);
      const start=extracted.text.indexOf(item.text,bodyStart);
      if(start<0) return invalid('A stored citation passage is not an exact substring of the current extraction. Re-fetch/import the source.');
      const span=atlasSpan(extracted,start,start+item.text.length);
      chunks.push({id:item.id,locator:item.locator.slice(0,200),span,tokens:tokens(item.text)});
    }
    return chunks.length ? {status:'ready',note:'Acquired original checksum and exact extraction passage locations checked.',chunks,record} :
      {status:'source_unavailable',note:'No extracted text chunks found.',chunks:[],record};
  } catch { return invalid('The acquired original, extraction or chunks are unavailable, malformed, or beyond Atlas limits.'); }
}
const stop=new Set('the and this that with from were have into than their which when while under these those shall will using such for are was not but can may must cite citep citet textcite parencite autocite label begin end ref eqref'.split(' '));
function tokens(value:string):Set<string>{
  return new Set((value.replace(/\\(?:cite\w*|textcite|autocite|parencite|label|ref|eqref)\*?(?:\s*\[[^\]]*\])*\s*\{[^}]*\}/g,' ').toLowerCase().match(/[\p{L}\p{N}][\p{L}\p{N}-]{2,}/gu)??[]).filter((word)=>!stop.has(word)));
}
function hasNegation(value:string):boolean {return /\b(?:not|never|neither|no|fails?|cannot|without|contrary)\b/i.test(value);}
