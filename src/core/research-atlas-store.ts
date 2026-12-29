import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { atlasId, atlasManuscriptPath, atlasChangedPaths, ATLAS_LIMITS } from './research-atlas-inputs.js';
import { buildResearchAtlas, carryAtlasAnnotation, analyzeAtlasImpact, emptyAtlasAnnotation } from './research-atlas.js';
import type { AtlasAnnotation, AtlasDecision, AtlasReview, AtlasSnapshot, AtlasState } from './research-atlas-types.js';

const ID=/^\d{13}-[a-f0-9-]{36}$/;
const NODE=/^[a-f0-9]{32}$/;
const samePath=(a:string,b:string)=>process.platform==='win32'?a.toLowerCase()===b.toLowerCase():a===b;
async function directory(root:string, entry:string, create:boolean):Promise<string|null>{
  let dir=await fs.realpath(/* turbopackIgnore: true */ root);
  for(const part of ['.octave','research-atlas',atlasId(process.platform==='win32'?entry.toLowerCase():entry)]){
    const next=path.join(/* turbopackIgnore: true */ dir,part);
    if(create)await fs.mkdir(next).catch(e=>{if(e.code!=='EEXIST')throw e;});
    try{
      const stat=await fs.lstat(next);
      if(!stat.isDirectory()||stat.isSymbolicLink()||!samePath(await fs.realpath(/* turbopackIgnore: true */ next),next))throw new Error('Unsafe Atlas storage directory.');
    }catch(e){if((e as NodeJS.ErrnoException).code==='ENOENT'&&!create)return null;throw e;}
    dir=next;
  }
  return dir;
}
async function readJson<T>(file:string):Promise<T>{
  const stat=await fs.lstat(file);
  if(!stat.isFile()||stat.isSymbolicLink()||stat.size>ATLAS_LIMITS.snapshotBytes)throw new Error('Invalid Atlas storage file.');
  return JSON.parse(await fs.readFile(file,'utf8')) as T;
}
async function writeJson(file:string,value:unknown,immutable=false){
  const bytes=JSON.stringify(value);
  if(Buffer.byteLength(bytes)>ATLAS_LIMITS.snapshotBytes)throw new Error('Atlas exceeds snapshot storage limit.');
  const tmp=file+'.'+randomUUID()+'.tmp';
  const handle=await fs.open(tmp,'wx');
  try{await handle.writeFile(bytes);await handle.sync();}finally{await handle.close();}
  try{if(immutable)await fs.link(tmp,file);else await fs.rename(tmp,file);}finally{await fs.rm(tmp,{force:true});}
}
async function lock<T>(dir:string, op:()=>Promise<T>):Promise<T>{
  const name=path.join(dir,'write.lock');
  let handle;
  try{handle=await fs.open(name,'wx');}catch(e){if((e as NodeJS.ErrnoException).code==='EEXIST')throw new Error('Atlas is being updated. Retry when the current operation finishes.');throw e;}
  try{return await op();}finally{await handle.close();await fs.rm(name,{force:true});}
}
async function ids(dir:string):Promise<string[]>{
  return (await fs.readdir(dir)).filter(f=>f.startsWith('snapshot-')&&f.endsWith('.json')&&ID.test(f.slice(9,-5))).map(f=>f.slice(9,-5)).sort().reverse();
}
async function loadSnapshot(dir:string,entry:string,id:string):Promise<AtlasSnapshot>{
  if(!ID.test(id))throw new Error('Invalid Atlas snapshot ID.');
  const s=await readJson<AtlasSnapshot>(path.join(dir,'snapshot-'+id+'.json'));
  if(s.version!==1||s.id!==id||!samePath(s.rootPath,entry)||!Array.isArray(s.nodes)||s.nodes.length>ATLAS_LIMITS.nodes||!Array.isArray(s.edges)||s.edges.length>ATLAS_LIMITS.edges||!Array.isArray(s.inputs)||!Array.isArray(s.bibliographyPaths)||!Array.isArray(s.evidence)||!Array.isArray(s.issues)||!Array.isArray(s.warnings)||!s.impact)throw new Error('Invalid Atlas snapshot.');
  const n=new Set(s.nodes.map(n=>n.id));
  if(n.size!==s.nodes.length||s.nodes.some(n=>!NODE.test(n.id)||typeof n.title!=='string')||s.edges.some(e=>!NODE.test(e.id)||!n.has(e.from)||!n.has(e.to)))throw new Error('Invalid Atlas graph.');
  return s;
}
async function loadAnnotation(dir:string,s:AtlasSnapshot):Promise<AtlasAnnotation>{
  let a:AtlasAnnotation;
  try{a=await readJson<AtlasAnnotation>(path.join(dir,'annotation-'+s.id+'.json'));}catch(e){if((e as NodeJS.ErrnoException).code==='ENOENT')return emptyAtlasAnnotation();throw e;}
  if(!Number.isSafeInteger(a.revision)||a.revision<0||!a.decisions||!Array.isArray(a.manualEdges)||a.manualEdges.length>200||!Array.isArray(a.reviews)||a.reviews.length>100)throw new Error('Invalid Atlas annotations.');
  const nodes=new Set(s.nodes.map(n=>n.id)), edges=new Set([...s.edges,...a.manualEdges].map(e=>e.id));
  if(a.manualEdges.some(e=>!NODE.test(e.id)||e.kind!=='manual_dependency'||e.provenance!=='human'||!nodes.has(e.from)||!nodes.has(e.to))||Object.entries(a.decisions).some(([id,d])=>!edges.has(id)||!['confirmed','dismissed','unreviewed'].includes(d))||a.reviews.some(r=>!nodes.has(r.nodeId)||typeof r.text!=='string'||r.text.length>32000))throw new Error('Invalid Atlas annotations.');
  return a;
}
async function state(root:string,entry:string,dir:string|null,id?:string):Promise<AtlasState>{
  const all=dir?await ids(dir):[];
  if(id&&!all.includes(id))throw new Error('Atlas snapshot does not exist.');
  const selected=id??all[0];
  if(!dir||!selected)return {rootPath:entry,snapshot:null,annotation:emptyAtlasAnnotation(),snapshots:[],stale:false,changedPaths:[]};
  const s=await loadSnapshot(dir,entry,selected),a=await loadAnnotation(dir,s);
  const changedPaths=await atlasChangedPaths(root,s.inputs,s.bibliographyPaths);
  const snapshots=await Promise.all([...new Set([...all.slice(0,30),selected])].map(async id=>{
    if(id===selected)return {id,createdAt:s.createdAt,nodes:s.nodes.length,edges:s.edges.length};
    try{return await readJson<{id:string;createdAt:string;nodes:number;edges:number}>(path.join(dir,'summary-'+id+'.json'));}catch{return {id,createdAt:new Date(Number(id.slice(0,13))).toISOString(),nodes:0,edges:0};}
  }));
  return {rootPath:entry,snapshot:s,annotation:a,snapshots,stale:changedPaths.length>0,changedPaths};
}
export async function getResearchAtlasState(root:string,rootPath:string,id?:string):Promise<AtlasState>{
  const entry=atlasManuscriptPath(rootPath);return state(root,entry,await directory(root,entry,false),id);
}
export async function createResearchAtlas(root:string,rootPath:string):Promise<AtlasState>{
  const entry=atlasManuscriptPath(rootPath),dir=(await directory(root,entry,true))!;
  return lock(dir,async()=>{
    const previousId=(await ids(dir))[0];
    const previous=previousId?await loadSnapshot(dir,entry,previousId):null;
    const old=previous?await loadAnnotation(dir,previous):emptyAtlasAnnotation();
    const snapshot=await buildResearchAtlas(root,entry);
    if((await atlasChangedPaths(root,snapshot.inputs,snapshot.bibliographyPaths)).length)throw new Error('A source changed during Atlas build. Retry.');
    if(previous&&snapshot.id<=previous.id){
      const time=Number(previous.id.slice(0,13))+1;
      snapshot.id=String(time).padStart(13,'0')+'-'+randomUUID();snapshot.createdAt=new Date(time).toISOString();
    }
    const annotation=previous?carryAtlasAnnotation(previous,old,snapshot):emptyAtlasAnnotation();
    if(previous)snapshot.impact=analyzeAtlasImpact(previous,old,snapshot,annotation);
    await writeJson(path.join(dir,'annotation-'+snapshot.id+'.json'),annotation,true);
    await writeJson(path.join(dir,'summary-'+snapshot.id+'.json'),{id:snapshot.id,createdAt:snapshot.createdAt,nodes:snapshot.nodes.length,edges:snapshot.edges.length},true);
    await writeJson(path.join(dir,'snapshot-'+snapshot.id+'.json'),snapshot,true);
    return state(root,entry,dir,snapshot.id);
  });
}
type Mutation={kind:'decision';edgeId:string;decision:AtlasDecision;expectedRevision:number}|{kind:'dependency';from:string;to:string;note:string;expectedRevision:number}|{kind:'review';review:AtlasReview};
export async function mutateResearchAtlas(root:string,rootPath:string,id:string,mutation:Mutation):Promise<AtlasState>{
  const entry=atlasManuscriptPath(rootPath),dir=await directory(root,entry,false);
  if(!dir)throw new Error('Build an Atlas first.');
  return lock(dir,async()=>{
    const latest=(await ids(dir))[0];
    const s=await loadSnapshot(dir,entry,id),a=await loadAnnotation(dir,s);
    if(mutation.kind==='review'){
      // Reviews that began on a current snapshot belong to that exact snapshot even if the source changes during the provider call.
      if(!s.nodes.some(n=>n.id===mutation.review.nodeId)||!mutation.review.text.trim()||mutation.review.text.length>32000||a.reviews.length>=100)throw new Error('Invalid Atlas review or review limit reached.');
      a.reviews.push(mutation.review);
    }else{
      if(latest!==id||(await atlasChangedPaths(root,s.inputs,s.bibliographyPaths)).length)throw new Error('Rebuild the current Atlas before changing relationships.');
      if(mutation.expectedRevision!==a.revision)throw new Error('Atlas annotations changed. Refresh and retry.');
      if(mutation.kind==='decision'){
        if(!['unreviewed','confirmed','dismissed'].includes(mutation.decision)||![...s.edges,...a.manualEdges].some(e=>e.id===mutation.edgeId))throw new Error('Invalid Atlas edge decision.');
        if(mutation.decision==='unreviewed')delete a.decisions[mutation.edgeId];else a.decisions[mutation.edgeId]=mutation.decision;
      }else{
        const {from,to,note}=mutation;
        const valid=(id:string)=>s.nodes.some(n=>n.id===id&&!['document','section','citation','passage'].includes(n.kind));
        if(from===to||!valid(from)||!valid(to)||typeof note!=='string'||!note.trim()||note.length>500||a.manualEdges.length>=200)throw new Error('Choose two distinct argument nodes and a reason of up to 500 characters.');
        const id=atlasId('manual',from,to);
        if(a.manualEdges.some(e=>e.id===id))throw new Error('That manual dependency already exists.');
        a.manualEdges.push({id,from,to,kind:'manual_dependency',provenance:'human',rationale:note.trim()});
        a.decisions[id]='confirmed';
      }
    }
    a.revision++;
    await writeJson(path.join(dir,'annotation-'+s.id+'.json'),a);
    return state(root,entry,dir,s.id);
  });
}
