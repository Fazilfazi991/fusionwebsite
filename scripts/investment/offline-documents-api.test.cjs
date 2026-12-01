// Run with: node --test scripts/investment/offline-documents-api.test.cjs
// Synthetic PDFs and in-memory clients only; no external access.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const Module = require('node:module');
const ts = require('typescript');
const { createHash } = require('node:crypto');
const { PDFDocument } = require('pdf-lib');
let session, admin;
const originalLoad = Module._load;
Module._load = function(request, parent, isMain) {
  if (request === '@/lib/supabase/investor-server') return { createInvestorServerClient: async () => session, createInvestorAdminClient: () => admin };
  return originalLoad.call(this, request, parent, isMain);
};
require.extensions['.ts'] = (mod, filename) => mod._compile(ts.transpileModule(fs.readFileSync(filename,'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText, filename);
const upload = require('../../app/api/admin/investment/offline-documents/route.ts');
const download = require('../../app/api/investment/offline-documents/[id]/route.ts');
const investor = '00000000-0000-0000-0000-000000000002';
const id = '00000000-0000-0000-0000-000000000010';
function fixture(role = 'admin') {
  const state = { objects: new Map(), calls: [], role, authorized: true, corrupted: false };
  session = {
    auth: { async getUser() { return { data: { user: state.role ? { id: investor, app_metadata: { investment_role: state.role } } : null }, error: null }; } },
    async rpc(name,args) {
      state.calls.push({ name,args });
      if (name === 'authorize_offline_investor_document_access') return state.authorized ? { data: { path: 'private-test.pdf', sha256: state.hash }, error: null } : { data: null, error: { message:'denied' } };
      return { data: args.p_id, error: null };
    }
  };
  admin = { storage: { from() { return {
    async upload(path, bytes) { state.objects.set(path,Buffer.from(bytes)); return { error:null }; },
    async download() { state.calls.push({ name:'download' }); return { data:new Blob([state.corrupted ? Buffer.from('bad') : state.pdf]), error:null }; }
  }; } } };
  return state;
}
async function request(bytes, role='admin') {
  const state=fixture(role); const body=new FormData();
  body.set('investorId',investor); body.set('title','Offline agreement'); body.set('documentType','agreement'); body.set('file',new File([bytes],'agreement.pdf',{type:'application/pdf'}));
  const res=await upload.POST(new Request('https://example.test/api/admin/investment/offline-documents',{method:'POST',body}));
  return {state,res};
}
test('admin can register a synthetic PDF with private path, digest and audit RPC',async()=>{
  const pdf=await PDFDocument.create();pdf.addPage(); const bytes=await pdf.save();
  const {state,res}=await request(bytes);assert.equal(res.status,201);assert.equal(state.objects.size,1);
  const call=state.calls.find(c=>c.name==='register_offline_investor_document');
  assert.equal(call.args.p_investor_id,investor);assert.equal(call.args.p_sha256,createHash('sha256').update(bytes).digest('hex'));
  assert.match([...state.objects.keys()][0],new RegExp(`^${investor}/offline-documents/[0-9a-f-]+\\.pdf$`));
});
test('non-admin and malformed PDFs cannot be uploaded',async()=>{
  const pdf=await PDFDocument.create();pdf.addPage();assert.equal((await request(await pdf.save(),'investor')).res.status,403);
  const invalid=await request(Buffer.from('%PDF-invalid'));assert.equal(invalid.res.status,400);assert.equal(invalid.state.objects.size,0);
});
test('private downloads require an audited authorization and reject altered content',async()=>{
  const pdf=await PDFDocument.create();pdf.addPage();const state=fixture('investor');state.pdf=Buffer.from(await pdf.save());state.hash=createHash('sha256').update(state.pdf).digest('hex');
  const args={params:Promise.resolve({id})};const req=new Request(`https://example.test/api/investment/offline-documents/${id}`);
  state.authorized=false;let res=await download.GET(req,args);assert.equal(res.status,404);assert.equal(state.calls.some(c=>c.name==='download'),false);
  state.authorized=true;res=await download.GET(req,args);assert.equal(res.status,200);assert.equal(res.headers.get('content-type'),'application/pdf');assert.equal(res.headers.get('cache-control'),'private, no-store');
  state.corrupted=true;res=await download.GET(req,args);assert.equal(res.status,503);
});
