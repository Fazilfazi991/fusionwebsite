const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const Module = require('node:module');
const ts = require('typescript');
const { PDFDocument } = require('pdf-lib');
let storage;
const original = Module._load;
Module._load = function(request, parent, isMain) {
  if (request === 'server-only') return {};
  if (request === '@/lib/supabase/investor-server') return { createInvestorAdminClient: () => ({ storage: { from: () => storage } }) };
  return original.call(this, request, parent, isMain);
};
require.extensions['.ts'] = (mod, filename) => mod._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText, filename);
const { generateOfflineSamples } = require('../../lib/investment/generate-offline-samples.ts');
const id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const source = { submission_id:id, investment_id:'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', investor_id:'cccccccc-cccc-4ccc-8ccc-cccccccccccc', full_name:'Test Investor', email:'test@example.test', mobile:'9000000000', address:'Test Address', identity_type:'PAN', masked_identity:'TEST-****1234', reference:'TEST-UTR-123', principal_minor:100000, start_date:'2026-11-01', maturity_date:'2026-12-01' };
const jobs = { agreement:'dddddddd-dddd-4ddd-8ddd-dddddddddddd', receipt:'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee' };
function fixture(synthetic=true) {
 const objects=new Map(), calls=[];
 storage={ async upload(path,bytes) { if(objects.has(path)) return {error:{}}; objects.set(path,Buffer.from(bytes)); return {error:null}; }, async download(path) { return objects.has(path) ? {data:new Blob([objects.get(path)]),error:null} : {data:null,error:{}}; } };
 const client={ async rpc(name,args) { calls.push(name); if(name==='get_synthetic_offline_document_source') return synthetic ? {data:source,error:null} : {data:null,error:{}}; if(name==='reserve_offline_sample_documents') return {data:jobs,error:null}; if(name==='complete_offline_sample_document') return {data:jobs[args.p_type],error:null}; throw Error(name); } };
 return {objects,calls,client};
}
test('verified synthetic source creates both actual PDFs and retry uses same private objects', async () => {
 const f=fixture(); await generateOfflineSamples(f.client,id); assert.equal(f.objects.size,2);
 for(const bytes of f.objects.values()) assert.equal((await PDFDocument.load(bytes)).getPageCount(),1);
 await generateOfflineSamples(f.client,id); assert.equal(f.objects.size,2);
 assert.equal(f.calls.filter(n=>n==='complete_offline_sample_document').length,4);
});
test('actual unmarked records cannot reserve or generate samples', async () => {
 const f=fixture(false); await assert.rejects(generateOfflineSamples(f.client,id)); assert.equal(f.objects.size,0); assert.deepEqual(f.calls,['get_synthetic_offline_document_source']);
});
test('invalid synthetic identity fails before any upload', async () => {
 const f=fixture(); const prior=source.masked_identity; source.masked_identity='ABCD1234'; try { await assert.rejects(generateOfflineSamples(f.client,id)); assert.equal(f.objects.size,0); } finally { source.masked_identity=prior; }
});
test('minimal onboarding without address or identity still generates both samples', async () => {
 const f=fixture(); const before=[source.address,source.identity_type,source.masked_identity]; Object.assign(source,{address:null,identity_type:null,masked_identity:null});
 try { await generateOfflineSamples(f.client,id); assert.equal(f.objects.size,2); for(const bytes of f.objects.values()) assert.equal((await PDFDocument.load(bytes)).getPageCount(),1); }
 finally { [source.address,source.identity_type,source.masked_identity]=before; }
});
test('current company profile produces stable samples while legacy approvals retain their previous bytes', async () => {
 const legacy=fixture(); await generateOfflineSamples(legacy.client,id);
 const previous=[...legacy.objects.values()].map(bytes=>Buffer.from(bytes));
 source.company_profile='fvg_global';
 try {
   const current=fixture(); await generateOfflineSamples(current.client,id);
   const updated=[...current.objects.values()]; assert.equal(updated.length,2);
   assert.ok(updated.every((bytes,index)=>!bytes.equals(previous[index])));
   await generateOfflineSamples(current.client,id);
   assert.ok([...current.objects.values()].every((bytes,index)=>bytes.equals(updated[index])));
 } finally { delete source.company_profile; }
 const after=fixture(); await generateOfflineSamples(after.client,id);
 assert.ok([...after.objects.values()].every((bytes,index)=>bytes.equals(previous[index])));
});
