import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { it, expect } from 'vitest';

const guides = ['client', 'services'].flatMap(
  (name) =>
    JSON.parse(readFileSync('electron/knowledge/packs/' + name + '.json', 'utf8')) as { id: string; body: string }[],
);
function check(name: string, assertions: string) {
  const matches = guides.filter((g) => g.id.endsWith('/' + name));
  expect(matches).toHaveLength(1);
  const code = matches[0]!.body.split('```js\n')[1]?.split('```')[0];
  expect(code).toBeTruthy();
  runInNewContext(code + '\n' + assertions, { expect }, { timeout: 3000 });
}
it('recovers lost bounds while respecting negative positions', () =>
  check(
    'restore-bounds',
    `
 const area={x:0,y:0,width:1024,height:720};
 expect(fit({x:2000,y:-500,width:1200,height:900},area)).toEqual(area);
 const left={...area,x:-1024};
 expect(fit(left,left)).toEqual(left);
 expect(fit(null,area)).toEqual({...area,width:800});
`,
  ));
it('keeps raw crash data out of the summary', () =>
  check(
    'local-triage',
    `
 expect(report({build:12,process:'main',reason:'oom',path:'private'})).toEqual({build:12,process:'main',reason:'oom'});
 expect(report({build:'private',process:'private',reason:'private'})).toEqual({build:null,process:'unknown',reason:'unknown'});
`,
  ));
it('replays changes once and exposes a stale edit', () =>
  check(
    'reconcile-edits',
    `
 const d={receipts:new Map(),rev:0,text:''};
 for(const status of ['saved','duplicate'])for(let i=0;i<50;i++)expect(apply(d,{id:i,text:String(i),base:i})).toBe(status);
 expect(apply(d,{id:0,text:'other',base:0})).toBe('id conflict');
 expect(apply(d,{id:99,text:'other',base:0})).toBe('merge');
 expect([d.text,d.rev]).toEqual(['49',50]);
`,
  ));
it('protects personal pages and revalidates HTML', () =>
  check(
    'release-assets',
    `
 const file={kind:'asset',fingerprinted:true};
 for(const personal of [true,undefined])expect(policy({...file,personal})).toBe('private, no-store');
 expect(policy({...file,personal:false})).toContain('immutable');
 expect(policy({...file,kind:'html',personal:false})).toBe('no-cache');
`,
  ));
it('uses field order and retains general errors', () =>
  check(
    'validation-summary',
    `
 expect(issues(['a','b'],{b:'Second',a:'First',other:'Extra'}).map(i=>i.href)).toEqual([null,'#a','#b']);
 expect(issues(['a'],{})).toEqual([]);
`,
  ));
it('keeps invoices apart and fails without scope', () =>
  check(
    'tenant-bound-resources',
    `
 expect(invoiceKey('a','7')).not.toBe(invoiceKey('b','7'));
 expect(invoiceKey('a:b','7')).not.toBe(invoiceKey('a','b:7'));
 for(const bad of [undefined,'','  ',null])expect(()=>invoiceKey(bad,'7')).toThrow();
`,
  ));
it('keeps the old column until every readiness check passes', () =>
  check(
    'rolling-schema',
    `
 const ready={oldWriters:0,oldReaders:0,remaining:0,mismatches:0,dualWrite:true,rollbackClosed:true};
 expect(phase(ready)).toBe('review retirement');
 for(const v of ['false','true',1])for(const k of ['dualWrite','rollbackClosed'])expect(phase({...ready,[k]:v})).not.toBe('review retirement');
 for(const k of Object.keys(ready)){
  expect(phase({...ready,[k]:undefined})).not.toBe('review retirement');
  expect(phase({...ready,[k]:ready[k]===0?1:false})).not.toBe('review retirement');
 }
`,
  ));
it('credits once, rejects changed amounts and detects overflow', () =>
  check(
    'durable-receipts',
    `
 let s={done:new Map(),total:0};
 for(let i=0;i<100;i++)s=credit(s,'abc',5);
 expect(s.total).toBe(5);
 expect(()=>credit(s,'abc',6)).toThrow();
 expect(()=>credit(s,'def',Number.MAX_SAFE_INTEGER)).toThrow();
`,
  ));
