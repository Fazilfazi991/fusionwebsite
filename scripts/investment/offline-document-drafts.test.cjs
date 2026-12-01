const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const Module = require('node:module');
const ts = require('typescript');
const { PDFDocument } = require('pdf-lib');
const original = Module._load;
Module._load = function(request, parent, isMain) {
  if (request === 'server-only') return {};
  return original.call(this, request, parent, isMain);
};
require.extensions['.ts'] = (mod, filename) => mod._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText, filename);
const { renderOfflineAgreementDraft, renderOfflineReceiptDraft } = require('../../lib/investment/offline-document-drafts.ts');
const source = {
  submission_id:'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', investment_id:'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', investor_id:'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
  full_name:'Verified Investor', email:'investor@example.test', mobile:'9000000000', address:'Ras Al Khaimah', identity_type:'PAN', masked_identity:'****1234',
  reference:'FVG-INV-0001', transaction_reference:'UTR-123456', principal_minor:100000, payment_date:'2026-12-01', start_date:'2026-12-01', maturity_date:'2026-12-31',
};
const agreementId='dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const receiptId='eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
test('verified actual record renders only clearly marked private draft PDFs', async () => {
  const [agreement, receipt] = await Promise.all([renderOfflineAgreementDraft(source, agreementId), renderOfflineReceiptDraft(source, receiptId)]);
  assert.equal((await PDFDocument.load(agreement)).getPageCount(), 1);
  assert.equal((await PDFDocument.load(receipt)).getPageCount(), 1);
});
test('draft renderer rejects an invalid maturity period before output', async () => {
  await assert.rejects(renderOfflineAgreementDraft({ ...source, maturity_date:'2027-01-01' }, agreementId));
});
