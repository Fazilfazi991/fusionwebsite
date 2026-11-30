// Run with: node --test scripts/investment/sandbox-documents.test.cjs
// Tests only synthetic data and never contacts Supabase.
const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const Module = require("node:module");
const { spawnSync } = require("node:child_process");
const ts = require("typescript");

// Next resolves server-only itself; the standalone test has no browser bundle.
// Transpile the real TypeScript modules without copying or changing their source.
const originalLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (request === "server-only") return {};
  return originalLoad.call(this, request, parent, isMain);
};
require.extensions[".ts"] = (mod, filename) => {
  const source = fs.readFileSync(filename, "utf8");
  const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } });
  mod._compile(compiled.outputText, filename);
};

const { PDFDocument, PDFArray, PDFRawStream, decodePDFRawStream } = require("pdf-lib");
const { renderSampleAgreement } = require("../../lib/investment/sample-agreement.ts");
const { renderSampleReceipt } = require("../../lib/investment/sample-receipt.ts");

const agreement = {
  agreementDate: "2026-11-30", investorName: "Test Investor", identityType: "PAN", maskedIdentity: "TEST-****1234",
  address: "Test Address, India", mobile: "9000000000", email: "test@example.test", partnerName: "Sample Partner",
  entityType: "Test Entity", partnerAddress: "Test Address, India", representative: "Test Representative", representativeDesignation: "Director",
  representativeAuthorized: true, projectName: "Sample Project", projectDescription: "Sandbox project", projectReference: "TEST-PROJ-1",
  location: "India", amountMinor: 1000000, paymentDate: "2026-11-30", maturityDate: "2026-12-30", profitSharePercent: 20,
  paymentReference: "TEST-UTR-001", beneficiaryName: "Sample Partner", beneficiaryReference: "TEST-ACCT-001", capitalSettlementTerms: "Sample terms"
};
const receipt = {
  receiptReference: "FVG-RCP-000001", investorName: "Test Investor", projectName: "Sample Project", projectReference: "TEST-PROJ-1",
  paymentReference: "TEST-UTR-001", amountMinor: 1000000, paymentDate: "2026-11-30"
};
const sha = value => crypto.createHash("sha256").update(value).digest("hex");

async function inspect(bytes) {
  const pdf = await PDFDocument.load(bytes, { updateMetadata: false });
  const page = pdf.getPage(0);
  const contents = page.node.Contents();
  const streams = contents instanceof PDFArray ? Array.from({ length: contents.size() }, (_, index) => contents.lookup(index)) : [contents];
  const decoded = streams.filter(stream => stream instanceof PDFRawStream).map(stream => Buffer.from(decodePDFRawStream(stream).decode()).toString("latin1")).join("\n");
  const text = Array.from(decoded.matchAll(/<([\dA-Fa-f]+)>\s*Tj/g), match => Buffer.from(match[1], "hex").toString("latin1")).join(" ");
  return { count: pdf.getPageCount(), ...page.getSize(), text };
}

if (process.argv.includes("--hash-child")) {
  const make = process.argv.includes("agreement") ? renderSampleAgreement(agreement) : renderSampleReceipt(receipt);
  make.then(bytes => process.stdout.write(sha(bytes))).catch(() => { process.exitCode = 1; });
} else {
  test("agreement renders one A4 page with synthetic data, amount and sandbox watermark", async () => {
    const output = await inspect(await renderSampleAgreement(agreement));
    assert.equal(output.count, 1);
    assert.ok(Math.abs(output.width - 595.28) < 1 && Math.abs(output.height - 841.89) < 1);
    for (const value of ["Test Investor", "TEST-****1234", "TEST-PROJ-1", "10,000.00", "2026-12-30", "SAMPLE - NOT LEGALLY BINDING"]) assert.ok(output.text.includes(value), `missing ${value}`);
  });

  test("receipt renders one A5 page with reference, amount and simulation watermark", async () => {
    const output = await inspect(await renderSampleReceipt(receipt));
    assert.equal(output.count, 1);
    assert.ok(Math.abs(output.width - 419.53) < 1 && Math.abs(output.height - 595.28) < 1);
    for (const value of ["FVG-RCP-000001", "TEST-PROJ-1", "10,000.00", "SIMULATED PAYMENT - NOT PROOF OF FUNDS"]) assert.ok(output.text.includes(value), `missing ${value}`);
  });

  test("retries produce identical bytes across separate processes", async () => {
    for (const type of ["agreement", "receipt"]) {
      const child = spawnSync(process.execPath, [__filename, "--hash-child", type], { encoding: "utf8" });
      assert.equal(child.status, 0, child.stderr);
      const local = type === "agreement" ? await renderSampleAgreement(agreement) : await renderSampleReceipt(receipt);
      assert.equal(child.stdout, sha(local));
    }
  });

  test("rejects a template hash that differs from the queued version", async () => {
    await assert.rejects(renderSampleAgreement(agreement, "0".repeat(64)), /template version mismatch/i);
    await assert.rejects(renderSampleReceipt(receipt, "0".repeat(64)), /template version mismatch/i);
  });

  test("rejects missing, unmasked, unauthorized and inconsistent agreement terms", async () => {
    for (const invalid of [
      { ...agreement, projectReference: "" }, { ...agreement, maskedIdentity: "ABCPD1234X" },
      { ...agreement, representativeAuthorized: false }, { ...agreement, maturityDate: "2026-12-29" },
      { ...agreement, profitSharePercent: 101 }, { ...agreement, investorName: "A".repeat(200) }
    ]) await assert.rejects(renderSampleAgreement(invalid));
  });

  test("rejects invalid receipt amount, date and missing reference", async () => {
    for (const invalid of [
      { ...receipt, amountMinor: 0 }, { ...receipt, paymentDate: "2026-02-30" }, { ...receipt, paymentReference: "" }
    ]) await assert.rejects(renderSampleReceipt(invalid));
  });
}
