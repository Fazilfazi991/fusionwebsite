import "server-only";
import { createHash } from "node:crypto";
import { z } from "zod";
import { createInvestorAdminClient } from "@/lib/supabase/investor-server";
import { renderSampleAgreement } from "./sample-agreement";
import { renderSampleReceipt } from "./sample-receipt";
import { renderMinimalSandboxAgreement } from "./sample-agreement-v2";
import { renderMinimalSandboxReceipt } from "./sample-receipt-v2";

const text = z.string().trim().min(1);
const snapshotSchema = z.object({
  investor: z.object({ full_name: text, identity_type: z.enum(["PAN", "Aadhaar"]), masked_identity: text, address: text, mobile: text, email: text }),
  project: z.object({ project_name: text, project_description: text, project_reference: text, project_location: text,
    profit_share_basis_points: z.number().int().min(0).max(10000), capital_settlement_terms: text }),
  partner: z.object({ legal_name: text, entity_type: text, registered_address: text, representative_name: text,
    representative_designation: text, beneficiary_name: text, beneficiary_reference: text, authorized_to_represent: z.literal(true) }),
  payment: z.object({ reference: text, amount_minor: z.number().int().positive().safe(), received_on: text }),
  agreement_date: text
});

type Terms = z.infer<typeof snapshotSchema>;
const globalSnapshotSchema = z.object({
  investor: z.object({ full_name: text, identity_type: z.enum(["PAN", "Aadhaar"]), masked_identity: text, address: text, mobile: text, email: text }),
  company: z.object({ name: text, address: z.string().nullable() }),
  terms: z.object({ minimum_amount_minor: z.number().int().positive(), period_days: z.literal(30), profit_share_basis_points: z.number().int().min(0).max(10000), capital_settlement_terms: text }),
  payment: z.object({ reference: text, amount_minor: z.number().int().positive().safe(), received_on: text }),
  agreement_date: text
});
type GlobalTerms = z.infer<typeof globalSnapshotSchema>;

async function renderGlobalSnapshot(data: GlobalTerms, kind: "agreement" | "payment_receipt", agreementReference: string, receiptReference: string, investmentReference: string, expectedTemplateSha256?: string) {
  const { investor, company, terms, payment } = data;
  if (kind === "payment_receipt") return renderMinimalSandboxReceipt({ receiptReference, investmentReference, companyName: company.name, investorName: investor.full_name, amountMinor: payment.amount_minor, paymentDate: payment.received_on, paymentReference: payment.reference }, expectedTemplateSha256);
  const maturity = new Date(`${payment.received_on}T00:00:00Z`);
  maturity.setUTCDate(maturity.getUTCDate() + 30);
  return renderMinimalSandboxAgreement({ agreementReference, companyName: company.name, companyAddress: company.address, investorName: investor.full_name, address: investor.address, mobile: investor.mobile, email: investor.email, identityType: investor.identity_type, maskedIdentity: investor.masked_identity, amountMinor: payment.amount_minor, paymentReference: payment.reference, paymentDate: payment.received_on, maturityDate: maturity.toISOString().slice(0, 10), profitSharePercent: terms.profit_share_basis_points / 100, capitalSettlementTerms: terms.capital_settlement_terms }, expectedTemplateSha256);
}

async function renderSnapshot(terms: Terms, kind: "agreement" | "payment_receipt", receiptReference: string, expectedTemplateSha256?: string) {
  const { investor, project, partner } = terms;
  if (kind === "payment_receipt") return renderSampleReceipt({ receiptReference, investorName: investor.full_name,
    projectName: project.project_name, projectReference: project.project_reference, paymentReference: terms.payment.reference,
    amountMinor: terms.payment.amount_minor, paymentDate: terms.payment.received_on }, expectedTemplateSha256);
  const maturity = new Date(`${terms.payment.received_on}T00:00:00Z`);
  maturity.setUTCDate(maturity.getUTCDate() + 30);
  return renderSampleAgreement({ agreementDate: terms.agreement_date, investorName: investor.full_name, identityType: investor.identity_type,
    maskedIdentity: investor.masked_identity, address: investor.address, mobile: investor.mobile, email: investor.email,
    partnerName: partner.legal_name, entityType: partner.entity_type, partnerAddress: partner.registered_address,
    representative: partner.representative_name, representativeDesignation: partner.representative_designation,
    representativeAuthorized: partner.authorized_to_represent, projectName: project.project_name, projectDescription: project.project_description,
    projectReference: project.project_reference, location: project.project_location, amountMinor: terms.payment.amount_minor,
    paymentDate: terms.payment.received_on, maturityDate: maturity.toISOString().slice(0, 10), profitSharePercent: project.profit_share_basis_points / 100,
    paymentReference: terms.payment.reference, beneficiaryName: partner.beneficiary_name, beneficiaryReference: partner.beneficiary_reference,
    capitalSettlementTerms: project.capital_settlement_terms }, expectedTemplateSha256);
}

/** Preflight immutable project versions before approval; repeat approvals remain idempotent. */
export async function validateSandboxDocumentsBeforeApproval(submissionId: string, actorId: string): Promise<void> {
  const admin = createInvestorAdminClient();
  const { data: submission, error } = await admin.from("payment_submissions")
    .select("id,user_id,status,environment,amount_minor,synthetic_reference,project_terms_id,global_terms_id").eq("id", submissionId).single();
  if (error || !submission || submission.environment !== "sandbox") throw new Error("Sandbox application unavailable");
  if (submission.status === "verified") return;
  if (!["submitted", "under_review"].includes(submission.status) || (!submission.project_terms_id && !submission.global_terms_id)) throw new Error("Sandbox application incomplete");
  const { data: snapshot, error: snapshotError } = await admin.rpc("get_sandbox_preflight_snapshot", { p_submission_id: submissionId });
  if (snapshotError || !snapshot) throw new Error("Sandbox application incomplete");
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date());
  const part = (type: string) => parts.find(p => p.type === type)?.value || "";
  const candidate = { ...snapshot, agreement_date: `${part("year")}-${part("month")}-${part("day")}` };
  if (submission.global_terms_id) {
    const terms = globalSnapshotSchema.parse(candidate);
    await renderGlobalSnapshot(terms, "agreement", "FVG-AGR-00000000000000000000", "FVG-RCP-00000000000000000000", "FVG-INV-00000000000000000000");
    await renderGlobalSnapshot(terms, "payment_receipt", "FVG-AGR-00000000000000000000", "FVG-RCP-00000000000000000000", "FVG-INV-00000000000000000000");
  } else {
    const terms = snapshotSchema.parse(candidate);
    await renderSnapshot(terms, "agreement", "FVG-RCP-00000000000000000000");
    await renderSnapshot(terms, "payment_receipt", "FVG-RCP-00000000000000000000");
  }
  const { error: attestError } = await admin.rpc("attest_sandbox_document_preflight", { p_submission_id: submissionId, p_snapshot: snapshot, p_actor_id: actorId });
  if (attestError) throw new Error("Sandbox application changed during preflight");
}

/** Call only after authenticating an administrator or from a trusted retry worker. */
export async function generateSandboxDocument(documentId: string): Promise<"complete" | "already_complete"> {
  const admin = createInvestorAdminClient();
  const { data: job, error: claimError } = await admin.rpc("claim_sandbox_document_job", { p_document_id: documentId });
  if (claimError || !job) throw new Error("Could not claim sandbox document job");
  if (job.status === "complete") return "already_complete";
  const lease: string = job.lease_token;
  try {
    const { data: document, error: docError } = await admin.from("investor_documents")
      .select("id,user_id,investment_id,document_type,document_reference,storage_path,environment")
      .eq("id", documentId).single();
    if (docError || !document || document.environment !== "sandbox" || document.investment_id !== job.investment_id || !/^[a-f0-9]{64}$/.test(job.template_sha256 || "") ||
      !["agreement", "payment_receipt"].includes(document.document_type) ||
      !document.storage_path.startsWith(`${document.user_id}/documents/`) || document.storage_path.includes("..")) throw new Error("Invalid document job");
    const [{ data: snapshot, error: snapshotError }, { data: investment, error: investmentError }, { data: receipt, error: receiptError }] = await Promise.all([
      admin.from("sandbox_investment_snapshots").select("user_id,snapshot").eq("investment_id", document.investment_id).single(),
      admin.from("investment_records").select("user_id,investment_reference,principal_minor,source_payment_submission_id,started_at,matures_at").eq("id", document.investment_id).single(),
      admin.from("payment_receipts").select("user_id,receipt_reference,amount_minor,payment_reference,payment_submission_id").eq("investment_id", document.investment_id).single()
    ]);
    if (snapshotError || investmentError || receiptError || !snapshot || !investment || !receipt ||
      [snapshot.user_id, investment.user_id, receipt.user_id].some(id => id !== document.user_id)) throw new Error("Document records unavailable");
    const isGlobal = job.template_version === "agreement-sandbox-v2" || job.template_version === "receipt-sandbox-v2";
    const terms = isGlobal ? globalSnapshotSchema.parse(snapshot.snapshot) : snapshotSchema.parse(snapshot.snapshot);
    const expectedStart = Date.parse(`${terms.payment.received_on}T00:00:00+05:30`);
    if (!Number.isFinite(expectedStart) || Date.parse(investment.started_at) !== expectedStart ||
      Date.parse(investment.matures_at) !== expectedStart + 30 * 86400000) throw new Error("Investment dates do not match reconciliation");
    const { data: payment, error: paymentError } = await admin.from("payment_submissions").select("user_id,status,environment,synthetic_reference,amount_minor")
      .eq("id", investment.source_payment_submission_id).single();
    if (paymentError || !payment || payment.user_id !== document.user_id || payment.status !== "verified" || payment.environment !== "sandbox" ||
      receipt.payment_submission_id !== investment.source_payment_submission_id || payment.synthetic_reference !== terms.payment.reference ||
      receipt.payment_reference !== terms.payment.reference || Number(payment.amount_minor) !== terms.payment.amount_minor ||
      Number(investment.principal_minor) !== terms.payment.amount_minor || Number(receipt.amount_minor) !== terms.payment.amount_minor) throw new Error("Document payment is not verified");
    let bytes: Uint8Array;
    if (document.document_type === "agreement" && job.template_version === "agreement-v1") {
      bytes = await renderSnapshot(snapshotSchema.parse(terms), "agreement", receipt.receipt_reference, job.template_sha256);
    } else if (document.document_type === "payment_receipt" && job.template_version === "receipt-v1") {
      bytes = await renderSnapshot(snapshotSchema.parse(terms), "payment_receipt", receipt.receipt_reference, job.template_sha256);
    } else if (document.document_type === "agreement" && job.template_version === "agreement-sandbox-v2") {
      bytes = await renderGlobalSnapshot(globalSnapshotSchema.parse(terms), "agreement", document.document_reference, receipt.receipt_reference, investment.investment_reference, job.template_sha256);
    } else if (document.document_type === "payment_receipt" && job.template_version === "receipt-sandbox-v2") {
      bytes = await renderGlobalSnapshot(globalSnapshotSchema.parse(terms), "payment_receipt", document.document_reference, receipt.receipt_reference, investment.investment_reference, job.template_sha256);
    } else throw new Error("Unsupported document template");
    const hash = createHash("sha256").update(bytes).digest("hex");
    const bucket = admin.storage.from("investor-private");
    const { error: uploadError } = await bucket.upload(document.storage_path, bytes, { contentType: "application/pdf", upsert: false });
    if (uploadError) {
      const { data: existing, error: downloadError } = await bucket.download(document.storage_path);
      if (downloadError || !existing || createHash("sha256").update(Buffer.from(await existing.arrayBuffer())).digest("hex") !== hash) throw new Error("Document storage failed");
    }
    const { error: finishError } = await admin.rpc("finish_sandbox_document_job", { p_document_id: documentId, p_lease_token: lease, p_sha256: hash, p_size: bytes.length });
    if (finishError) throw new Error("Document completion failed");
    return "complete";
  } catch {
    await admin.rpc("fail_sandbox_document_job", { p_document_id: documentId, p_lease_token: lease });
    throw new Error("Sandbox document generation failed");
  }
}
