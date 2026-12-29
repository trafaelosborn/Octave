import { atlasSpan, type AtlasText } from './research-atlas-inputs.js';
import type { AtlasNodeKind } from './research-atlas-types.js';

export interface AtlasDraft {
  kind: AtlasNodeKind;
  title: string;
  start: number;
  end: number;
  regionEnd: number;
  level?: number;
  labels: string[];
  identity: string;
}
export interface AtlasMention { key: string; start: number; end: number }
export interface ParsedAtlasSource {
  file: AtlasText;
  drafts: AtlasDraft[];
  references: AtlasMention[];
  citations: AtlasMention[];
  includes: AtlasMention[];
  warnings: string[];
}
const formal: Record<string, AtlasNodeKind> = {
  definition:'definition', defn:'definition', def:'definition', assumption:'assumption', axiom:'assumption', hypothesis:'assumption',
  lemma:'lemma', lem:'lemma', theorem:'theorem', thm:'theorem', proposition:'proposition', prop:'proposition',
  equation:'equation',align:'equation',gather:'equation',multline:'equation',displaymath:'equation',
  corollary:'corollary', cor:'corollary', proof:'proof', claim:'claim', conjecture:'claim', conject:'claim',
};
const cleanTitle = (value: string) => value.replace(/\\[a-zA-Z]+\*?/g, '').replace(/[{}$]/g, '').replace(/\s+/g, ' ').trim().slice(0, 110);
const titleCase = (kind: string) => kind.charAt(0).toUpperCase() + kind.slice(1);
function blank(value: string): string { return value.replace(/[^\r\n]/g, ' '); }

/** Ignore comments and verbatim/fenced text without changing character offsets. */
export function maskAtlasSource(text: string, markdown: boolean): string {
  let fenced = false;
  const lines = text.match(/[^\n]*\n|[^\n]+$/g) ?? [];
  const masked = lines.map((line) => {
    if (markdown) {
      if (/^\s*(?:```|~~~)/.test(line)) { fenced = !fenced; return blank(line); }
      return fenced ? blank(line) : line;
    }
    let slash = 0;
    for (let i = 0; i < line.length; i++) {
      const c = line[i];
      if (c === '%' && slash % 2 === 0) return line.slice(0, i) + blank(line.slice(i));
      slash = c === '\\' ? slash + 1 : 0;
    }
    return line;
  }).join('');
  return masked.replace(/\\begin\{(verbatim\*?|lstlisting|minted|comment)\}[\s\S]*?(?:\\end\{\1\}|$)/g, blank);
}

export function parseAtlasSource(file: AtlasText): ParsedAtlasSource {
  const markdown = /\.md$/i.test(file.path);
  const masked = maskAtlasSource(file.text, markdown);
  const warnings: string[] = [];
  const firstDocument = markdown ? undefined : /\\begin\s*\{document\}/.exec(masked);
  const bodyStart = firstDocument ? firstDocument.index + firstDocument[0].length : 0;
  const bodyEnd = !markdown && firstDocument ? (masked.indexOf('\\end{document}', bodyStart) < 0 ? masked.length : masked.indexOf('\\end{document}', bodyStart)) : masked.length;
  const scoped = blank(masked.slice(0, bodyStart)) + masked.slice(bodyStart, bodyEnd) + blank(masked.slice(bodyEnd));
  const drafts: AtlasDraft[] = [{ kind:'document', title:file.path, start:0, end:file.text.length, regionEnd:file.text.length, labels:[], identity:'document' }];
  const sectionPattern = markdown ? /^(#{1,6})[ \t]+(.+)$/gm : /\\(part|chapter|section|subsection|subsubsection|paragraph)\*?(?:\[[^\]]*\])?\s*\{([^{}\n]+)\}/g;
  const levels: Record<string, number> = {part:0,chapter:1,section:2,subsection:3,subsubsection:4,paragraph:5};
  const sections: AtlasDraft[] = [];
  for (const match of scoped.matchAll(sectionPattern)) {
    if (sections.length >= 320) { warnings.push('Section mapping limit reached.'); break; }
    const start = match.index!;
    const end = Math.max(start + match[0].length, file.text.indexOf('\n',start) < 0 ? file.text.length : file.text.indexOf('\n',start));
    const title = cleanTitle(match[2] ?? '') || 'Untitled section';
    sections.push({ kind:'section', title, start, end, regionEnd:bodyEnd, labels:[], level:markdown ? match[1]!.length : levels[match[1]!]!, identity:title });
  }
  // End each section at the next section of equal or greater rank.
  for (let i = 0; i < sections.length; i++) {
    const section = sections[i]!;
    section.regionEnd = sections.slice(i+1).find((next) => next.level! <= section.level!)?.start ?? bodyEnd;
  }
  drafts.push(...sections);
  const aliases = Object.assign(Object.create(null) as Record<string, AtlasNodeKind>, formal);
  if (!markdown) for (const match of masked.matchAll(/\\newtheorem\*?\s*\{([^}]+)\}(?:\[[^\]]*\])?\s*\{([^}]+)\}/g)) {
    const kind = formal[match[2]!.trim().toLowerCase()];
    if (kind) aliases[match[1]!] = kind;
  }
  const stack: Array<{name:string; draft:AtlasDraft}> = [];
  if (!markdown) for (const match of scoped.matchAll(/\\(begin|end)\s*\{([a-zA-Z][\w*-]*)\}(?:\[([^\]\n]*)\])?/g)) {
    const name = match[2]!.replace(/\*$/, '');
    const kind = aliases[name];
    if (!kind) continue;
    if (match[1] === 'begin') {
      if (drafts.length >= 450) { warnings.push('Formal-node mapping limit reached.'); break; }
      const title = cleanTitle(match[3] ?? '');
      const draft: AtlasDraft = { kind, title: title ? titleCase(kind) + ': ' + title : titleCase(kind), start:match.index!, end:bodyEnd, regionEnd:bodyEnd, labels:[], identity:title };
      stack.push({ name, draft });
      drafts.push(draft);
    } else {
      const top = stack.at(-1);
      if (top?.name !== name) { warnings.push(`Unmatched \\end{${name}} at ${file.path}:${atlasSpan(file,match.index!,match.index!+match[0].length).lineStart}`); continue; }
      top.draft.end = match.index! + match[0].length;
      top.draft.regionEnd = top.draft.end;
      stack.pop();
    }
  }
  for (const item of stack) {
    // Do not let a malformed environment swallow the rest of the document.
    item.draft.end = Math.min(bodyEnd, file.text.indexOf('\n', item.draft.start) < 0 ? bodyEnd : file.text.indexOf('\n', item.draft.start));
    item.draft.regionEnd = item.draft.end;
    warnings.push(`Unclosed ${item.name} environment in ${file.path}; only its opening line is mapped.`);
  }

  // Candidate prose paragraphs outside formal environments and section headings.
  // They are structural candidates, not a classifier of mathematical truth.
  const occupied = drafts.filter((draft) => draft.kind !== 'document').sort((a,b) => a.start-b.start);
  let paraStart = -1, paraEnd = -1, offset = 0;
  const flush = () => {
    if (paraStart < 0) return;
    if (drafts.length >= 450) { paraStart = paraEnd = -1; return; }
    const text = scoped.slice(paraStart,paraEnd).trim();
    const explicit = text.match(/^\*{0,2}(Definition|Assumption|Axiom|Hypothesis|Lemma|Theorem|Proposition|Corollary|Proof|Claim|Conjecture)\b\s*[:.\d]*/i);
    const meaningful = text.replace(/\\[a-zA-Z]+\*?(?:\[[^\]]*\])?/g,'').replace(/[{}$\\]/g,'').trim();
    if (explicit || meaningful.length >= 22 || /\\(?:cite\w*|ref|eqref|autoref|cref)\b|\[@/.test(text)) {
      const kind = explicit ? formal[explicit[1]!.toLowerCase()] ?? 'claim' : 'claim';
      const title = cleanTitle(text.replace(/^\*{1,2}/,'')).slice(0, 86) || titleCase(kind);
      drafts.push({kind,title,start:paraStart,end:paraEnd,regionEnd:paraEnd,labels:[],identity:''});
    }
    paraStart = paraEnd = -1;
  };
  for (const raw of scoped.match(/[^\n]*\n|[^\n]+$/g) ?? []) {
    const lo = offset, hi = offset + raw.length; offset = hi;
    const trimmed = raw.trim();
    const structural = !trimmed || occupied.some((draft) => draft.start < hi && draft.end > lo)
      || (!markdown && /^\\(?:documentclass|usepackage|newtheorem|newcommand|renewcommand|bibliography|bibliographystyle|addbibresource|printbibliography|input|include|subfile|maketitle|label)\b/.test(trimmed))
      || /^\s*(?:---+|\$\$|\\\[|\\\])\s*$/.test(trimmed);
    if (structural) { flush(); continue; }
    if (paraStart < 0) paraStart = lo;
    paraEnd = hi;
  }
  flush();
  // Bind labels to the most specific structural node; section-adjacent labels
  // without prose belong to the heading's region.
  for (const match of scoped.matchAll(/\\label\s*\{([^}]+)\}/g)) {
    const label = match[1]!.trim();
    if (!label) continue;
    const draft = ownerOf(drafts, match.index!);
    if (draft.kind !== 'document') {
      draft.labels.push(label);
      // A label immediately after a section is outside the heading slice but
      // its exact location is retained by expanding that heading over whitespace.
      if (draft.kind === 'section' && match.index! >= draft.end && !scoped.slice(draft.end,match.index!).trim()) draft.end = match.index! + match[0].length;
    } else warnings.push(`Label ${label} in ${file.path} is outside a recognized section or argument.`);
  }
  const references: AtlasMention[] = [];
  const citations: AtlasMention[] = [];
  const includes: AtlasMention[] = [];
  const mentions = (target: AtlasMention[], pattern: RegExp, split: boolean, input = scoped) => {
    for (const match of input.matchAll(pattern)) {
      if (target.length >= 500) { warnings.push('Reference or citation mapping limit reached.'); break; }
      for (const key of (split ? match[1]!.split(',') : [match[1]!])) {
        const trimmed = key.trim().replace(/^@/,'');
        if (target.length >= 500) { warnings.push('Reference or citation mapping limit reached.'); break; }
        if (trimmed && !target.some(m => m.start===match.index && m.key===trimmed)) target.push({key:trimmed,start:match.index!,end:match.index!+match[0].length});
      }
    }
  };
  mentions(references,/\\(?:ref|eqref|autoref|cref|Cref|pageref)\*?\s*\{([^}]+)\}/g,true);
  mentions(citations,/\\(?:cite|citep|citet|autocite|parencite|textcite|citealp|citeauthor|citeyear|nocite)\*?(?:\s*\[[^\]]*\])*\s*\{([^}]+)\}/g,true);
  if (markdown) for (const match of scoped.matchAll(/\[([^\]\n]*@[\w:.+-]+[^\]\n]*)\]/g)) {
    for (const key of match[1]!.matchAll(/@([\w:.+-]+)/g)) {
      if(citations.length>=500){warnings.push('Citation mapping limit reached.');break;}
      if(!citations.some(c=>c.start===match.index&&c.key===key[1]))citations.push({key:key[1]!,start:match.index!,end:match.index!+match[0].length});
    }
  }
  mentions(includes,/\\(?:input|include|subfile)\s*\{([^}]+)\}/g,false);
  return { file, drafts:drafts.sort((a,b)=>a.start-b.start || b.end-a.end), references, citations, includes,warnings };
}

export function ownerOf(drafts: AtlasDraft[], offset: number): AtlasDraft {
  const own = drafts.filter((item) => item.kind !== 'document' && item.kind !== 'section' && item.start <= offset && item.end > offset)
    .sort((a,b)=>(a.end-a.start)-(b.end-b.start))[0];
  return own ?? drafts.filter((item)=>item.kind==='section' && item.start<=offset && item.regionEnd>offset)
    .sort((a,b)=>b.level!-a.level! || b.start-a.start)[0] ?? drafts.find((item)=>item.kind==='document')!;
}
