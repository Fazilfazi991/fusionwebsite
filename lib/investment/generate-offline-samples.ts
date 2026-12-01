import "server-only";
import { createHash } from "node:crypto";
import { z } from "zod";
import { createInvestorAdminClient, createInvestorServerClient } from "@/lib/supabase/investor-server";
import { renderMinimalSandboxAgreement } from "./sample-agreement-v2";
import { renderMinimalSandboxReceipt } from "./sample-receipt-v2";
import { COMPANY_NAME, COMPANY_LOCATION, COMPANY_SIGNATORY, LEGACY_SAMPLE_COMPANY_NAME } from "./company-profile";

const sourceSchema = z.object({
  submission_id: z.string().uuid(), investment_id: z.string().uuid(), investor_id: z.string().uuid(),
  full_name: z.string().min(1), email: z.string().email(), mobile: z.string().min(1), address: z.string().nullish(),
  identity_type: z.enum(["PAN", "Aadhaar"]).nullish(), masked_identity: z.string().nullish(),
  reference: z.string().min(1), principal_minor: z.number().int().positive().safe(),
  start_date: z.string(), maturity_date: z.string(), company_profile: z.enum(["legacy", "fvg_global"]).optional()
});
const jobsSchema = z.object({ agreement: z.string().uuid(), receipt: z.string().uuid() });
const sampleTerms = "Capital settlement is subject to actual project outcomes and applicable agreed terms. No capital or profit payment is guaranteed.";

/** The caller must authenticate an admin. Source and jobs are authorized again by database RPCs. */
export async function generateOfflineSamples(session: Awaited<ReturnType<typeof createInvestorServerClient>>, submissionId: string): Promise<void> {
  const { data: sourceData, error: sourceError } = await session.rpc("get_synthetic_offline_document_source", { p_submission: submissionId });
  if (sourceError) throw new Error("Synthetic source unavailable");
  const source = sourceSchema.parse(sourceData);
  if (source.submission_id !== submissionId) throw new Error("Invalid synthetic source");
  const { data: reserved, error: reserveError } = await session.rpc("reserve_offline_sample_documents", { p_submission: submissionId });
  if (reserveError) throw new Error("Sample jobs unavailable");
  const jobs = jobsSchema.parse(reserved);
  const currentCompany = source.company_profile === "fvg_global";
  const companyName = currentCompany ? COMPANY_NAME : LEGACY_SAMPLE_COMPANY_NAME;
  const investmentReference = source.reference;
  const common = { companyName, investorName: source.full_name, amountMinor: source.principal_minor, paymentReference: source.reference, paymentDate: source.start_date };
  // Generate both before writing either, so incomplete or unsupported details never yield a partial set.
  const [agreement, receipt] = await Promise.all([
    renderMinimalSandboxAgreement({ ...common, agreementReference: `SAMPLE-${jobs.agreement.slice(0, 8)}`, companyAddress: currentCompany ? COMPANY_LOCATION : null, authorizedSignatory: currentCompany ? COMPANY_SIGNATORY : undefined,
      address: source.address?.trim() || "Not provided", mobile: source.mobile, email: source.email, identityType: source.identity_type ?? null,
      maskedIdentity: source.masked_identity ?? null, maturityDate: source.maturity_date, profitSharePercent: 20, capitalSettlementTerms: sampleTerms }),
    renderMinimalSandboxReceipt({ ...common, receiptReference: `SAMPLE-${jobs.receipt.slice(0, 8)}`, investmentReference })
  ]);
  const admin = createInvestorAdminClient();
  for (const [kind, bytes] of [["agreement", agreement], ["receipt", receipt]] as const) {
    const path = `${source.investor_id}/offline-documents/${jobs[kind]}.pdf`;
    const sha256 = createHash("sha256").update(bytes).digest("hex");
    const bucket = admin.storage.from("investor-private");
    const { error: uploadError } = await bucket.upload(path, bytes, { contentType: "application/pdf", upsert: false });
    if (uploadError) {
      const { data: existing, error } = await bucket.download(path);
      if (error || !existing || createHash("sha256").update(Buffer.from(await existing.arrayBuffer())).digest("hex") !== sha256) throw new Error("Sample storage unavailable");
    }
    const { error } = await session.rpc("complete_offline_sample_document", { p_submission: submissionId, p_type: kind, p_sha256: sha256, p_size: bytes.length });
    if (error) throw new Error("Sample registration unavailable");
  }
}
