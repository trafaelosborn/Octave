import { randomUUID } from 'node:crypto';
import { atlasReviewPrompt, createResearchAtlas, getResearchAtlasState, mutateResearchAtlas, type AtlasDecision } from '@trafaelosborn/octave/core';
import { getWorkspace } from '../../lib/workspaces';
import { jsonError, readJsonBody } from '../../lib/http';
import { createProvider } from '../../lib/providers';

export const runtime='nodejs';
export const dynamic='force-dynamic';
export async function GET(request:Request):Promise<Response>{
  try{
    const p=new URL(request.url).searchParams,w=await getWorkspace(p.get('workspaceId'));
    return Response.json(await getResearchAtlasState(w.rootPath,p.get('rootPath')??'',p.get('snapshotId')??undefined));
  }catch(e){return jsonError(e);}
}
export async function POST(request:Request):Promise<Response>{
  try{
    const b=await readJsonBody<{workspaceId?:string;rootPath:string;action:string;snapshotId?:string;edgeId?:string;decision?:AtlasDecision;expectedRevision?:number;from?:string;to?:string;note?:string;nodeId?:string;question?:string;provider?:string;model?:string}>(request);
    const w=await getWorkspace(b.workspaceId);
    if(b.action==='build')return Response.json(await createResearchAtlas(w.rootPath,b.rootPath));
    if(typeof b.snapshotId!=='string')throw new Error('An Atlas snapshot ID is required.');
    if(b.action==='decision')return Response.json(await mutateResearchAtlas(w.rootPath,b.rootPath,b.snapshotId,{kind:'decision',edgeId:b.edgeId??'',decision:b.decision??'unreviewed',expectedRevision:b.expectedRevision??-1}));
    if(b.action==='dependency')return Response.json(await mutateResearchAtlas(w.rootPath,b.rootPath,b.snapshotId,{kind:'dependency',from:b.from??'',to:b.to??'',note:b.note??'',expectedRevision:b.expectedRevision??-1}));
    if(b.action==='review'){
      const state=await getResearchAtlasState(w.rootPath,b.rootPath,b.snapshotId);
      if(!state.snapshot||state.stale||state.snapshots[0]?.id!==b.snapshotId)throw new Error('Review requires the current, fresh Atlas.');
      if(typeof b.nodeId!=='string'||(b.question!==undefined&&typeof b.question!=='string'))throw new Error('Invalid review selection.');
      const prompt=atlasReviewPrompt(state.snapshot,state.annotation,b.nodeId,b.question??'');
      const provider=createProvider(b.provider??'demo',b.model);
      if(provider.isAvailable&&!(await provider.isAvailable()))return jsonError(new Error('Selected provider is unavailable.'),503);
      let text='';
      for await(const delta of provider.streamChat([{role:'user',content:prompt}],b.model?{model:b.model}:{})){
        text+=delta;if(text.length>32000){text=text.slice(0,31980)+'\n[Review capped]';break;}
      }
      return Response.json(await mutateResearchAtlas(w.rootPath,b.rootPath,b.snapshotId,{kind:'review',review:{id:randomUUID(),nodeId:b.nodeId,createdAt:new Date().toISOString(),provider:provider.name,...(b.model?{model:b.model}:{}),text}}));
    }
    throw new Error('Unknown Atlas action.');
  }catch(e){return jsonError(e);}
}
