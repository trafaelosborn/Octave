'use client';

import { useEffect,useRef,useState } from 'react';
import type { AtlasDecision,AtlasEdge,AtlasNode,AtlasSpan,AtlasState } from '@trafaelosborn/octave/core';
import type { OctaveFile } from '../lib/client-types';

interface Props{
  workspaceId:string;rootPath:string;documents:OctaveFile[];onRootPath:(path:string)=>void;
  refresh:number;dirty:boolean;busy:boolean;provider:string;model:string;
  onOpenSpan:(span:AtlasSpan)=>void;
}
const human=(s:string)=>s.replace(/_/g,' ');
const argument=(n:AtlasNode)=>!['document','section','citation','passage'].includes(n.kind);
function Span({span,onOpen}:{span:AtlasSpan;onOpen:(s:AtlasSpan)=>void}){
  return <div className="atlas-source">
    <button className="text-button" onClick={()=>onOpen(span)}>{span.path}:{span.lineStart}{span.lineEnd!==span.lineStart?'–'+span.lineEnd:''} ↗</button>
    <small title={span.fileHash}>File SHA-256 {span.fileHash.slice(0,16)}…</small>
    <pre>{span.text}{span.truncated?'\n[Bounded excerpt; full span hash retained]':''}</pre>
    <small>Offsets {span.start}–{span.end} · <span title={span.contentHash}>span SHA-256 {span.contentHash.slice(0,16)}…</span></small>
  </div>;
}
export function AtlasPanel(p:Props){
  const [state,setState]=useState<AtlasState|null>(null),[selected,setSelected]=useState(''),[query,setQuery]=useState(''),[kind,setKind]=useState('all');
  const [error,setError]=useState(''),[busy,setBusy]=useState(false),[target,setTarget]=useState(''),[note,setNote]=useState(''),[question,setQuestion]=useState('');
  const request=useRef(0);
  async function run(action?:Record<string,unknown>,snapshotId?:string){
    if(!p.rootPath)return;
    const id=++request.current;setBusy(true);setError('');
    try{
      const params=new URLSearchParams({workspaceId:p.workspaceId,rootPath:p.rootPath,...(snapshotId?{snapshotId}:{})});
      const r=await fetch(action?'/api/atlas':'/api/atlas?'+params,{...(action?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({workspaceId:p.workspaceId,rootPath:p.rootPath,...action})}:{cache:'no-store'})});
      const data=await r.json();
      if(!r.ok)throw new Error(data.error??'Atlas request failed.');
      if(id!==request.current)return;
      const next=data as AtlasState;
      setState(next);setSelected(old=>next.snapshot?.nodes.some(n=>n.id===old)?old:next.snapshot?.nodes.find(n=>n.kind==='theorem')?.id??next.snapshot?.nodes[0]?.id??'');
    }catch(e){if(id===request.current)setError(e instanceof Error?e.message:String(e));}
    finally{if(id===request.current)setBusy(false);}
  }
  useEffect(()=>{void run();return()=>{request.current++;};},[p.workspaceId,p.rootPath,p.refresh]); // root and refresh identify saved source state
  const s=state?.snapshot,a=state?.annotation,nodes=s?.nodes??[],node=nodes.find(n=>n.id===selected);
  const byId=new Map(nodes.map(n=>[n.id,n])),edges=[...(s?.edges??[]),...(a?.manualEdges??[])];
  const relations=edges.filter(e=>e.from===selected||e.to===selected);
  const active=relations.filter(e=>a?.decisions[e.id]!=='dismissed');
  const historical=!!s&&state?.snapshots[0]?.id!==s.id;
  const disabled=busy||p.busy||p.dirty||!!state?.stale||historical;
  const update=(action:Record<string,unknown>)=>run({...action,snapshotId:s?.id,expectedRevision:a?.revision});
  const decide=(edge:AtlasEdge,decision:AtlasDecision)=>void update({action:'decision',edgeId:edge.id,decision});
  const item=(id:string)=>byId.get(id)?.title??id;
  const filtered=nodes.filter(n=>(kind==='all'||n.kind===kind)&&[n.title,n.label,n.span?.path,n.citationKey].filter(Boolean).join(' ').toLowerCase().includes(query.toLowerCase()));
  const evidence=s?.evidence.filter(f=>f.nodeId===selected||f.citationId===selected||f.candidates.some(c=>c.nodeId===selected))??[];
  const impacts=s?.impact;
  const select=(id:string)=>{setSelected(id);setTarget('');setNote('');setQuestion('');};
  return <div className="atlas-panel">
    <header className="pane-header"><div><p className="eyebrow">Research tools</p><h2>Research Atlas</h2></div><div className="atlas-actions">
      <select aria-label="Atlas manuscript" value={p.rootPath} disabled={busy} onChange={e=>p.onRootPath(e.target.value)}><option value="">Choose manuscript</option>{p.documents.filter(f=>['.tex','.md'].includes(f.extension)&&!f.path.toLowerCase().startsWith('citations/')).map(f=><option key={f.path} value={f.path}>{f.path}</option>)}</select>
      <button className="text-button" disabled={!p.rootPath||busy} onClick={()=>void run()}>Refresh</button>
      <button className="button button-primary" disabled={!p.rootPath||busy||p.busy||p.dirty} onClick={()=>void run({action:'build'})}>{busy?'Working…':s?'Rebuild Atlas':'Build Atlas'}</button>
    </div></header>
    {error&&<div className="atlas-alert" role="alert">{error}</div>}
    {p.dirty&&<div className="atlas-alert">Save manuscript changes before building, editing connections, or requesting review.</div>}
    {state?.stale&&<div className="atlas-alert">Saved snapshot is stale. Changed source files: {state.changedPaths.join(', ')}. Rebuild to compare revisions. Archived quotations remain visible.</div>}
    {!s?<div className="atlas-empty">{busy?'Loading Atlas…':'Choose a saved manuscript and build its map. No AI or network access is used to create the graph.'}</div>:<>
      <div className="atlas-toolbar"><label>Snapshot <select aria-label="Atlas snapshot" disabled={busy} value={s.id} onChange={e=>void run(undefined,e.target.value)}>{state?.snapshots.map(ss=><option key={ss.id} value={ss.id}>{new Date(ss.createdAt).toLocaleString()}{ss.id===state.snapshots[0]?.id?' · latest':''}</option>)}</select></label><small>{nodes.length} nodes · {edges.length} links · {s.evidence.length} citation occurrences{historical?' · archived':''}{s.truncated?' · bounded map':''}</small></div>
      <div className="atlas-columns">
        <aside className="atlas-index"><h3>Arguments &amp; sources</h3><input aria-label="Filter Atlas nodes" placeholder="Search nodes…" value={query} onChange={e=>setQuery(e.target.value)}/><select aria-label="Node type" value={kind} onChange={e=>setKind(e.target.value)}><option value="all">All types</option>{[...new Set(nodes.map(n=>n.kind))].sort().map(k=><option key={k} value={k}>{human(k)}</option>)}</select>
          <div className="atlas-node-list">{filtered.map(n=><button key={n.id} className={n.id===selected?'atlas-node active':'atlas-node'} onClick={()=>select(n.id)}><small>{human(n.kind)}{n.span?' · L'+n.span.lineStart:''}</small><strong>{n.title}</strong></button>)}</div>
        </aside>
        <main className="atlas-detail">
          {node&&<>
            <p className="eyebrow">{human(node.kind)}{node.label?' · '+node.label:''}</p><h2>{node.title}</h2>
            <section className="atlas-section"><h3>Argument map</h3><p className="atlas-muted">Arrows show the direction of the mapped relationship, not a verified logical implication. Select any neighboring node to explore it.</p>
              <div className="atlas-graph">
                <div><small>Incoming</small>{active.filter(e=>e.to===selected).slice(0,12).map(e=><button key={e.id} onClick={()=>select(e.from)}><strong>{item(e.from)}</strong><small>{human(e.kind)} →</small></button>)}</div>
                <div className="atlas-center"><small>{node.kind}</small><strong>{node.title}</strong></div>
                <div><small>Outgoing</small>{active.filter(e=>e.from===selected).slice(0,12).map(e=><button key={e.id} onClick={()=>select(e.to)}><strong>{item(e.to)}</strong><small>→ {human(e.kind)}</small></button>)}</div>
              </div>
              <p className="atlas-muted">{active.length} active connections · all connections below</p>
            </section>
            {node.span&&<section className="atlas-section"><h3>Exact source</h3><Span span={node.span} onOpen={p.onOpenSpan}/></section>}
            {node.original&&<div className="atlas-source"><strong>Acquired original</strong><p>{node.original.path} · {node.original.locator}</p><small>SHA-256 {node.original.sha256}</small><small>Acquisition: {node.original.acquisitionSource} · chunk {node.original.chunkId}</small></div>}
            <section className="atlas-section"><h3>Connections</h3>{relations.length===0&&<p className="atlas-muted">No mapped connections.</p>}
              {relations.map(e=><div className="atlas-relation" key={e.id}>
                <div><button className="text-button" onClick={()=>select(e.from===selected?e.to:e.from)}>{e.from===selected?'→':'←'} {item(e.from===selected?e.to:e.from)}</button><small>{human(e.kind)} · {e.provenance} · {a?.decisions[e.id]??'unreviewed'}</small></div>
                <p>{e.rationale}</p>{e.anchor&&<details><summary>Exact relationship anchor</summary><Span span={e.anchor} onOpen={p.onOpenSpan}/></details>}
                {['reference','proof_association','evidence_candidate','manual_dependency'].includes(e.kind)&&<div className="atlas-actions"><button className="text-button" disabled={disabled||a?.decisions[e.id]==='confirmed'} onClick={()=>decide(e,'confirmed')}>Confirm link</button><button className="text-button" disabled={disabled||a?.decisions[e.id]==='dismissed'} onClick={()=>decide(e,'dismissed')}>Dismiss</button><button className="text-button" disabled={disabled||!a?.decisions[e.id]} onClick={()=>decide(e,'unreviewed')}>Reset</button></div>}
              </div>)}
              {argument(node)&&<div className="atlas-manual"><h4>Record a dependency</h4><p className="atlas-muted">The selected argument depends on the target. This is a researcher annotation, not an automated result.</p><select aria-label="Dependency target" value={target} disabled={disabled} onChange={e=>setTarget(e.target.value)}><option value="">Choose prerequisite</option>{nodes.filter(n=>argument(n)&&n.id!==selected).map(n=><option value={n.id} key={n.id}>{n.title}</option>)}</select><input aria-label="Dependency reason" maxLength={500} placeholder="Reason for dependency" value={note} disabled={disabled} onChange={e=>setNote(e.target.value)}/><button className="text-button" disabled={disabled||!target||!note.trim()} onClick={()=>void update({action:'dependency',from:selected,to:target,note})}>Add link</button></div>}
            </section>
            <section className="atlas-section"><h3>Citation evidence</h3><p className="atlas-muted">Lexical candidates aid inspection. They do not establish support, contradiction, or proof.</p>
              {evidence.length===0&&<p>No local citation occurrences mapped to this node.</p>}
              {evidence.map(f=><div className="atlas-relation" key={f.id}><strong>{f.citationKey} · {human(f.status)}</strong><p>{f.note}</p><details><summary>Citation occurrence</summary><Span span={f.anchor} onOpen={p.onOpenSpan}/></details>{f.candidates.map(c=><div key={c.nodeId}><button className="text-button" onClick={()=>select(c.nodeId)}>{item(c.nodeId)}</button><small>Lexical score {c.score.toFixed(2)}{c.tensionCue?' · negation cue':''}</small></div>)}</div>)}
              {s.issues.filter(i=>i.nodeId===selected).map((i,k)=><div className="atlas-relation" key={k}><strong>{human(i.kind)}</strong><p>{i.message}</p>{i.anchor&&<Span span={i.anchor} onOpen={p.onOpenSpan}/>}</div>)}
            </section>
            <section className="atlas-section"><h3>Targeted review</h3><p className="atlas-muted">An explicit request sends bounded excerpts and nearby relationships to the selected provider ({p.provider}/{p.model||'default'}). It never changes the graph automatically.</p>
              <textarea aria-label="Research review question" maxLength={1000} value={question} onChange={e=>setQuestion(e.target.value)} placeholder="What should the reviewer examine?"/>
              <button className="button button-primary" disabled={disabled} onClick={()=>void update({action:'review',nodeId:selected,question,provider:p.provider,model:p.model||undefined})}>Review selected node</button>
              {a?.reviews.filter(r=>r.nodeId===selected).map(r=><div className="atlas-relation" key={r.id}><small>{r.provider} {r.model??''} · {new Date(r.createdAt).toLocaleString()} · saved snapshot</small><pre>{r.text}</pre></div>)}
            </section>
          </>}
        </main>
        <aside className="atlas-impact"><h3>Revision impact</h3>{!impacts?.previousId?<p className="atlas-muted">Build another snapshot after editing to compare with this one.</p>:<>
          <p className="atlas-muted">Compared with {new Date(Number(impacts.previousId.slice(0,13))).toLocaleString()}. Relationship paths indicate possible review scope, not proven consequences.</p>
          {(['added','changed','removed'] as const).map(k=><div key={k}><h4>{human(k)} ({impacts[k].length})</h4>{impacts[k].map(n=><button key={n.id} disabled={!byId.has(n.id)} className="atlas-node" onClick={()=>select(n.id)}>{n.title}<small>{n.kind}</small></button>)}</div>)}
          <h4>Potential downstream ({impacts.downstream.length})</h4>{impacts.downstream.map(n=><div key={n.id} className="atlas-relation"><button className="text-button" onClick={()=>select(n.id)}>{n.title}</button><small>Triggered by {n.triggerTitle}</small><p>{n.via.length?n.via.map(e=>item(e.from)+' → '+item(e.to)+' ('+human(e.kind)+', '+e.provenance+')').join(' · '):'Relationship changed'}</p></div>)}
          <p>{impacts.relationshipChanges} relationship changes</p></>}
          <details><summary>Map diagnostics ({s.issues.length+s.warnings.length})</summary>{s.warnings.map((w,i)=><p key={i}>{w}</p>)}{s.issues.map((i,k)=><div key={k} className="atlas-relation">{i.nodeId&&<button className="text-button" onClick={()=>select(i.nodeId!)}>{item(i.nodeId)}</button>}<p>{i.message}</p>{i.anchor&&<button className="text-button" onClick={()=>p.onOpenSpan(i.anchor!)}>{i.anchor.path}:{i.anchor.lineStart}</button>}</div>)}</details>
          <details><summary>Tracked inputs ({s.inputs.length})</summary>{s.inputs.map(i=><p key={i.path} title={i.hash??'unavailable'}>{i.path}<small>{i.kind} · {i.hash?.slice(0,12)??'unavailable'}</small></p>)}</details>
        </aside>
      </div>
    </>}
  </div>;
}
