// Run with: node --test scripts/investment/sandbox-auto-documents.test.cjs
// In-memory synthetic approval; no database, storage or network access.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const Module = require('node:module');
const ts = require('typescript');
let fixture;
const originalLoad = Module._load;
Module._load = function(request, parent, isMain) {
  if (request === '@/lib/supabase/investor-server') return { createInvestorServerClient: async () => fixture.client };
  if (request === '@/lib/investment/generate-sandbox-document') return {
    validateSandboxDocumentsBeforeApproval: async (id, actor) => { fixture.calls.push(['preflight', id, actor]); if (fixture.preflightFails) throw new Error('unsupported snapshot'); },
    generateSandboxDocument: async id => { fixture.calls.push(['generate', id]); if (fixture.failedJob === id) throw new Error('failed'); return 'complete'; }
  };
  return originalLoad.call(this, request, parent, isMain);
};
require.extensions['.ts'] = (mod, filename) => mod._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText, filename);
const { POST } = require('../../app/api/admin/investment/payments/[id]/verify/route.ts');
const request = () => new Request('https://example.test/api/admin/investment/payments/test/verify', { method:'POST', headers:{'Content-Type':'application/json'}, body:'{}' });
const params = { params: Promise.resolve({ id:'synthetic-submission' }) };
function setup(role='admin') {
  fixture = { calls:[], role, preflightFails:false, failedJob:null };
  fixture.client = {
    auth: { async getUser() { return { data:{ user: { id:'synthetic-admin', app_metadata:{ investment_role:fixture.role } } }, error:null }; } },
    async rpc(name,args) { fixture.calls.push([name,args.p_submission_id]); return { data:{ investment_id:'synthetic-cycle' },error:null }; },
    from() { return { select() { return this; }, async eq() { return { data:[{document_id:'sample-agreement'}, {document_id:'sample-receipt'}],error:null }; } }; }
  };
  return fixture;
}
test('verified synthetic approval automatically renders both sample documents',async()=>{
  const f=setup(); const response=await POST(request(),params); assert.equal(response.status,200); assert.equal((await response.json()).documentsReady,true);
  assert.deepEqual(f.calls,[['preflight','synthetic-submission','synthetic-admin'],['verify_sandbox_payment','synthetic-submission'],['generate','sample-agreement'],['generate','sample-receipt']]);
});
test('invalid preflight and non-admin access never verify or generate documents',async()=>{
  let f=setup();f.preflightFails=true;assert.equal((await POST(request(),params)).status,409);assert.deepEqual(f.calls,[['preflight','synthetic-submission','synthetic-admin']]);
  f=setup('investor');assert.equal((await POST(request(),params)).status,403);assert.deepEqual(f.calls,[]);
});
test('a failed sample job reports pending without misreporting committed approval',async()=>{
  const f=setup();f.failedJob='sample-receipt';const response=await POST(request(),params);assert.equal(response.status,200);assert.equal((await response.json()).documentsReady,false);assert.equal(f.calls.filter(c=>c[0]==='verify_sandbox_payment').length,1);
});
