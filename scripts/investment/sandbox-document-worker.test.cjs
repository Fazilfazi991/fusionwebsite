// Run with: node --test scripts/investment/sandbox-document-worker.test.cjs
// Synthetic fixtures and an in-memory Supabase client; no network or database calls.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const Module = require('node:module');
const ts = require('typescript');
const { PDFDocument, PDFArray, PDFRawStream, decodePDFRawStream } = require('pdf-lib');

let activeClient;
const originalLoad = Module._load;
Module._load = function(request, parent, isMain) {
  if (request === 'server-only') return {};
  if (request === '@/lib/supabase/investor-server') return { createInvestorAdminClient: () => activeClient };
  return originalLoad.call(this, request, parent, isMain);
};
require.extensions['.ts'] = (mod, filename) => {
  const compiled = ts.transpileModule(fs.readFileSync(filename, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } });
  mod._compile(compiled.outputText, filename);
};
const { generateSandboxDocument, validateSandboxDocumentsBeforeApproval } = require('../../lib/investment/generate-sandbox-document.ts');
const hashes = { agreement: '87b8a7fdd449c9e375db91a60fae62e8c930050e8406651b4731d3374b88afde', payment_receipt: '9d52a35f33862f3609c2ba615fc4313ffda558a763ce7aab9a3a43958e66326f' };
const baseTerms = () => ({ investor: { full_name: 'Test Investor', identity_type: 'PAN', masked_identity: 'TEST-****1234', address: 'Test Address', mobile: '9000000000', email: 'test@example.invalid' }, company: { name: 'Fusion Ventures FZ LLC', address: null }, terms: { minimum_amount_minor: 100000, period_days: 30, profit_share_basis_points: 2000, capital_settlement_terms: 'Test settlement terms' }, payment: { reference: 'TEST-UTR-123', amount_minor: 1000000, received_on: '2026-11-30' }, agreement_date: '2026-11-30' });
function fixture(kind = 'agreement') {
  const terms = baseTerms();
  const id = 'test-user';
  const data = {
    payment_submissions: { id: 'submission-1', user_id: id, status: 'verified', environment: 'sandbox', amount_minor: 1000000, synthetic_reference: 'TEST-UTR-123', global_terms_id: 'global-1', project_terms_id: null },
    investor_documents: { id: 'document-1', user_id: id, investment_id: 'investment-1', document_type: kind, document_reference: kind === 'agreement' ? 'FVG-AGR-000001' : 'FVG-RCP-000001', storage_path: `${id}/documents/sample.pdf`, environment: 'sandbox' },
    sandbox_investment_snapshots: { user_id: id, snapshot: terms },
    investment_records: { user_id: id, investment_reference: 'FVG-INV-000001', principal_minor: 1000000, source_payment_submission_id: 'submission-1', started_at: '2026-11-29T18:30:00.000Z', matures_at: '2026-12-29T18:30:00.000Z' },
    payment_receipts: { user_id: id, receipt_reference: 'FVG-RCP-000001', amount_minor: 1000000, payment_reference: 'TEST-UTR-123', payment_submission_id: 'submission-1' }
  };
  const state = { data, terms, objects: new Map(), calls: [], job: { status: 'processing', investment_id: 'investment-1', lease_token: 'lease-1', template_version: kind === 'agreement' ? 'agreement-sandbox-v2' : 'receipt-sandbox-v2', template_sha256: hashes[kind] } };
  state.client = {
    from(table) { return { select() { return this; }, eq() { return this; }, async single() { return { data: state.data[table], error: null }; } }; },
    async rpc(name, args) { state.calls.push({ name, args }); if (name === 'claim_sandbox_document_job') return { data: state.job, error: null }; if (name === 'get_sandbox_preflight_snapshot') { const { agreement_date, ...snapshot } = state.terms; return { data: snapshot, error: null }; } return { data: null, error: null }; },
    storage: { from() { return { async upload(path, bytes) { if (state.objects.has(path)) return { error: { message: 'exists' } }; state.objects.set(path, Buffer.from(bytes)); return { error: null }; }, async download(path) { const bytes = state.objects.get(path); return bytes ? { data: new Blob([bytes]), error: null } : { data: null, error: { message: 'missing' } }; } }; } }
  };
  return state;
}
async function pdfText(bytes) {
  const pdf = await PDFDocument.load(bytes, { updateMetadata: false });
  const contents = pdf.getPage(0).node.Contents();
  const streams = contents instanceof PDFArray ? Array.from({ length: contents.size() }, (_, i) => contents.lookup(i)) : [contents];
  const raw = streams.filter(x => x instanceof PDFRawStream).map(x => Buffer.from(decodePDFRawStream(x).decode()).toString('latin1')).join('\n');
  return Array.from(raw.matchAll(/<([\dA-Fa-f]+)>\s*Tj/g), m => Buffer.from(m[1], 'hex').toString('latin1')).join(' ');
}

test('global agreement uses the assigned reference and verified dates, amount, and terms', async () => {
  const f = fixture('agreement'); activeClient = f.client;
  assert.equal(await generateSandboxDocument('document-1'), 'complete');
  const text = await pdfText(f.objects.get(f.data.investor_documents.storage_path));
  for (const value of ['FVG-AGR-000001','Test Investor','10,000.00','TEST-UTR-123','2026-11-30','2026-12-30','SAMPLE - NOT LEGALLY BINDING']) assert.ok(text.includes(value), `missing ${value}`);
  assert.equal(f.calls.filter(x => x.name === 'finish_sandbox_document_job').length, 1);
});

test('global receipt uses the verified investment and receipt references', async () => {
  const f = fixture('payment_receipt'); activeClient = f.client;
  assert.equal(await generateSandboxDocument('document-1'), 'complete');
  const text = await pdfText(f.objects.get(f.data.investor_documents.storage_path));
  for (const value of ['FVG-RCP-000001','FVG-INV-000001','TEST-UTR-123','SIMULATED PAYMENT - NOT PROOF OF FUNDS']) assert.ok(text.includes(value), `missing ${value}`);
});

test('rejects mismatched ownership, reconciliation, dates, and template fingerprint before uploading', async () => {
  for (const mutate of [
    f => { f.data.payment_receipts.user_id = 'different-user'; },
    f => { f.data.payment_submissions.synthetic_reference = 'TEST-OTHER'; },
    f => { f.data.investment_records.matures_at = '2026-12-28T18:30:00.000Z'; },
    f => { f.job.template_sha256 = '0'.repeat(64); }
  ]) {
    const f = fixture(); mutate(f); activeClient = f.client;
    await assert.rejects(generateSandboxDocument('document-1'), /generation failed/);
    assert.equal(f.objects.size, 0);
    assert.equal(f.calls.filter(x => x.name === 'fail_sandbox_document_job').length, 1);
    assert.equal(f.calls.filter(x => x.name === 'finish_sandbox_document_job').length, 0);
  }
});

test('preflight renders both global samples before recording attestation', async () => {
  const f = fixture(); f.data.payment_submissions.status = 'submitted'; activeClient = f.client;
  await validateSandboxDocumentsBeforeApproval('submission-1', 'admin-1');
  const attest = f.calls.find(x => x.name === 'attest_sandbox_document_preflight');
  assert.ok(attest);
  assert.equal(attest.args.p_actor_id, 'admin-1');
  assert.equal(attest.args.p_snapshot.payment.reference, 'TEST-UTR-123');
});

test('preflight does not attest unsupported or missing global terms', async () => {
  for (const mutate of [f => { f.terms.company.name = 'Other Company'; }, f => { f.terms.terms.capital_settlement_terms = ''; }]) {
    const f = fixture(); f.data.payment_submissions.status = 'submitted'; mutate(f); activeClient = f.client;
    await assert.rejects(validateSandboxDocumentsBeforeApproval('submission-1', 'admin-1'));
    assert.equal(f.calls.some(x => x.name === 'attest_sandbox_document_preflight'), false);
  }
});

test('retry accepts the same stored bytes and rejects a conflicting object', async () => {
  const f = fixture(); activeClient = f.client;
  await generateSandboxDocument('document-1');
  assert.equal(await generateSandboxDocument('document-1'), 'complete');
  f.objects.set(f.data.investor_documents.storage_path, Buffer.from('different file'));
  await assert.rejects(generateSandboxDocument('document-1'), /generation failed/);
});
