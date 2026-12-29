import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { beforeEach,afterEach,describe,it,expect,vi } from 'vitest';
import { buildResearchAtlas,createResearchAtlas,getResearchAtlasState,mutateResearchAtlas,atlasReviewPrompt,documentContentHash } from '../src/core/index.js';
import { buildCitationCorpusIndex,inspectCitationWorkspace } from '../src/core/citation-corpus.js';
import { chunkCitationText } from '../src/core/citation-acquisition.js';
import { saveCitationIndex } from '../src/storage/citation-storage.js';
import { GET,POST } from '../app/api/atlas/route.js';

const workspace=vi.hoisted(()=>({id:'test',rootPath:''}));
vi.mock('../app/lib/workspaces',()=>({getWorkspace:async()=>workspace}));
const paper=String.raw`\documentclass{article}
\newtheorem{hyp}{Assumption}
\begin{document}
\section{A synthetic refinement manuscript}
% Fake claim \cite{fake} and \ref{fake}
\begin{hyp}[Positive density]\label{a:density}
The lattice density is positive and the sequence is bounded.
\end{hyp}
\begin{theorem}[Refinement]\label{t:refine}
By \ref{a:density}, the lattice invariant is monotone under refinement \cite{source,missing}.
\end{theorem}
\begin{proof}
The assumption \ref{a:density} bounds the sequence.
\end{proof}
\input{sections/results}
\begin{theorem}[Independent]\label{t:independent}
An unrelated arithmetic identity holds.
\end{theorem}
\end{document}
`;
const included=String.raw`\section{Consequences}
\begin{corollary}[Limit]\label{c:limit}
The limit follows from \ref{t:refine}.
\end{corollary}
The lattice invariant is not monotone under refinement \cite{source}.
A botanical zebra classification \cite{source}.
`;
const passage='The lattice invariant is monotone under refinement. Every admissible refinement preserves the ordering.';
let root:string,originalPath:string,chunksPath:string;
beforeEach(async()=>{
  root=await fs.mkdtemp(path.join(os.tmpdir(),'octave-atlas-'));workspace.rootPath=root;
  await fs.mkdir(path.join(root,'sections'));
  await fs.writeFile(path.join(root,'paper.tex'),paper);
  await fs.writeFile(path.join(root,'sections/results.tex'),included);
  await fs.writeFile(path.join(root,'references.bib'),'@article{source, title={Synthetic refinement study}}\n');
  const index=buildCitationCorpusIndex(await inspectCitationWorkspace(root));
  const record=index.records.find(r=>r.key==='source')!;
  const original='<article><p>'+passage+'</p></article>';
  record.status='downloaded';
  record.acquisition={source:'manual',acquiredAt:new Date().toISOString(),originalPath:record.directory+'/original.xml',extractedPath:record.directory+'/extracted.md',chunksPath:record.directory+'/chunks.jsonl',mediaType:'application/xml',bytes:Buffer.byteLength(original),sha256:documentContentHash(original)};
  await saveCitationIndex(root,index);
  originalPath=record.acquisition.originalPath;chunksPath=record.acquisition.chunksPath;
  await fs.writeFile(path.join(root,originalPath),original);
  await fs.writeFile(path.join(root,record.acquisition.extractedPath),'# Synthetic study\n\n---\n\n'+passage+'\n');
  await fs.writeFile(path.join(root,chunksPath),chunkCitationText('source',passage).map(c=>JSON.stringify(c)).join('\n')+'\n');
});
afterEach(async()=>fs.rm(root,{recursive:true,force:true}));
describe('Research Atlas synthetic manuscript',()=>{
  it('maps exact source ranges, formal argument references, proof association, includes and bounded citation evidence',async()=>{
    const s=await buildResearchAtlas(root,'paper.tex');
    const t=s.nodes.find(n=>n.label==='t:refine')!,a=s.nodes.find(n=>n.label==='a:density')!,c=s.nodes.find(n=>n.label==='c:limit')!;
    expect(a.kind).toBe('assumption');expect(t.kind).toBe('theorem');expect(c.span?.path).toBe('sections/results.tex');
    expect(s.edges).toEqual(expect.arrayContaining([expect.objectContaining({from:t.id,to:a.id,kind:'reference',provenance:'explicit'}),expect.objectContaining({from:c.id,to:t.id,kind:'reference'}),expect.objectContaining({to:t.id,kind:'proof_association',provenance:'inferred'}),expect.objectContaining({kind:'includes'})]));
    expect(s.evidence.find(f=>f.citationKey==='missing')?.status).toBe('missing_bibliography');
    expect(s.evidence.find(f=>f.nodeId===t.id&&f.citationKey==='source')?.status).toBe('candidate');
    expect(s.evidence.some(f=>f.status==='possible_tension')).toBe(true);
    expect(s.evidence.some(f=>f.status==='no_candidate')).toBe(true);
    expect(s.evidence.some(f=>f.citationKey==='fake')).toBe(false);
    const source=s.nodes.find(n=>n.kind==='passage')!;
    expect(source.span?.text).toBe(passage);expect(source.original?.sha256).toBe(documentContentHash(await fs.readFile(path.join(root,originalPath))));
    for(const span of [...s.nodes.map(n=>n.span),...s.edges.map(e=>e.anchor),...s.evidence.map(e=>e.anchor)].filter(x=>x!==undefined)){
      const bytes=await fs.readFile(path.join(root,span.path));const text=bytes.toString('utf8');
      expect(span.fileHash).toBe(documentContentHash(bytes));
      expect(span.contentHash).toBe(documentContentHash(text.slice(span.start,span.end)));
      expect(span.text).toBe(text.slice(span.start,span.start+span.text.length));
      expect(span.lineStart).toBe(text.slice(0,span.start).split('\n').length);
    }
    console.log('Synthetic Atlas:',s.nodes.length,'nodes,',s.edges.length,'links,',s.evidence.length,'citation occurrences');
  });
  it('persists historical snapshots, reviews link decisions and traces a changed assumption transitively',async()=>{
    const first=await createResearchAtlas(root,'paper.tex'),s=first.snapshot!;
    expect(first.stale).toBe(false);
    const t=s.nodes.find(n=>n.label==='t:refine')!,a=s.nodes.find(n=>n.label==='a:density')!,i=s.nodes.find(n=>n.label==='t:independent')!;
    const ref=s.edges.find(e=>e.from===t.id&&e.to===a.id)!;
    const reviewed=await mutateResearchAtlas(root,'paper.tex',s.id,{kind:'decision',edgeId:ref.id,decision:'confirmed',expectedRevision:0});
    expect(reviewed.annotation.decisions[ref.id]).toBe('confirmed');
    await expect(mutateResearchAtlas(root,'paper.tex',s.id,{kind:'decision',edgeId:ref.id,decision:'dismissed',expectedRevision:0})).rejects.toThrow('changed');
    const manual=await mutateResearchAtlas(root,'paper.tex',s.id,{kind:'dependency',from:t.id,to:a.id,note:'Used as a prerequisite',expectedRevision:1});
    expect(manual.annotation.manualEdges[0]?.provenance).toBe('human');
    await fs.writeFile(path.join(root,'paper.tex'),paper.replace('density is positive','density is nonnegative'));
    const stale=await getResearchAtlasState(root,'paper.tex',s.id);
    expect(stale.changedPaths).toContain('paper.tex');expect(stale.stale).toBe(true);
    const second=await createResearchAtlas(root,'paper.tex'),impact=second.snapshot!.impact;
    expect(impact.previousId).toBe(s.id);expect(impact.changed.map(n=>n.id)).toContain(a.id);
    expect(impact.downstream.map(n=>n.id)).toContain(t.id);
    expect(impact.downstream.some(n=>n.title.includes('Limit')&&n.via.length>=2)).toBe(true);
    expect(impact.downstream.map(n=>n.id)).not.toContain(i.id);
    expect(second.annotation.manualEdges).toHaveLength(0);
    expect(second.annotation.decisions[ref.id]).toBeUndefined();
    expect((await getResearchAtlasState(root,'paper.tex',s.id)).snapshot).toEqual(s);
    expect(atlasReviewPrompt(s,manual.annotation,t.id,'Examine assumptions')).toContain('paper.tex');
    console.log('Synthetic impact:',impact.changed.length,'changed,',impact.downstream.length,'downstream; theorem and corollary traced.');
  });
  it('rejects corrupted source and fabricated chunks and detects stale inputs',async()=>{
    const s=(await createResearchAtlas(root,'paper.tex')).snapshot!;
    await fs.appendFile(path.join(root,originalPath),'tamper');
    expect((await getResearchAtlasState(root,'paper.tex',s.id)).changedPaths).toContain(originalPath);
    const broken=await buildResearchAtlas(root,'paper.tex');
    expect(broken.evidence.find(f=>f.citationKey==='source')?.status).toBe('integrity_issue');
    await fs.writeFile(path.join(root,originalPath),'<article><p>'+passage+'</p></article>');
    await fs.writeFile(path.join(root,chunksPath),JSON.stringify({id:'fake',citationKey:'source',locator:'Results',text:'Fabricated sentence'}));
    expect((await buildResearchAtlas(root,'paper.tex')).evidence.find(f=>f.citationKey==='source')?.status).toBe('integrity_issue');
  });
  it('handles missing include and duplicate labels without guessing targets',async()=>{
    await fs.appendFile(path.join(root,'sections/results.tex'),String.raw`
\begin{lemma}\label{t:refine} Duplicate label.\end{lemma}
\input{absent}
`);
    const one=await createResearchAtlas(root,'paper.tex');
    expect(one.snapshot?.issues.some(i=>i.kind==='ambiguous_reference')).toBe(true);
    expect(one.snapshot?.issues.some(i=>i.kind==='unresolved_include')).toBe(true);
    await fs.writeFile(path.join(root,'absent.tex'),'Newly available manuscript.');
    expect((await getResearchAtlasState(root,'paper.tex')).stale).toBe(true);
    await expect(buildResearchAtlas(root,'../paper.tex')).rejects.toThrow();
  });
  it('serves build, snapshot and explicit demo review via API, and refuses stale review',async()=>{
    const post=(body:object)=>POST(new Request('http://localhost/api/atlas',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({workspaceId:'test',rootPath:'paper.tex',...body})}));
    const response=await post({action:'build'});expect(response.status).toBe(200);
    const first=await response.json();const snapshotId=first.snapshot.id,nodeId=first.snapshot.nodes.find((n:{label?:string})=>n.label==='t:refine').id;
    const result=await post({action:'review',snapshotId,nodeId,provider:'demo',model:'demo',question:'Test the assumption.'});
    expect(result.status).toBe(200);expect((await result.json()).annotation.reviews[0]).toMatchObject({nodeId,provider:'Offline demo',model:'demo'});
    const loaded=await GET(new Request('http://localhost/api/atlas?workspaceId=test&rootPath=paper.tex&snapshotId='+snapshotId));
    expect(loaded.status).toBe(200);expect((await loaded.json()).annotation.reviews).toHaveLength(1);
    await fs.appendFile(path.join(root,'paper.tex'),'\n% edited');
    expect((await post({action:'review',snapshotId,nodeId,provider:'demo'})).status).toBe(400);
  });
});
