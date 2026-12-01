import "server-only";

import { createHash } from "node:crypto";
import { z } from "zod";
import { createInvestorAdminClient, createInvestorServerClient } from "@/lib/supabase/investor-server";
import { renderOfflineAgreementDraft, renderOfflineReceiptDraft } from "./offline-document-drafts";

const sourceSchema = z.object({
  submission_id: z.string().uuid(), investment_id: z.string().uuid(), investor_id: z.string().uuid(), full_name: z.string().min(1),
  email: z.string().email(), mobile: z.string().min(1), address: z.string().nullable(), identity_type: z.string().nullable(), masked_identity: z.string().nullable(),
  reference: z.string().min(1), transaction_reference: z.string().min(1), principal_minor: z.number().int().positive().safe(),
  payment_date: z.string(), start_date: z.string(), maturity_date: z.string(),
});
const jobsSchema = z.object({ agreement: z.string().uuid(), receipt: z.string().uuid() });

/** Generates private, expressly non-executed drafts for independently verified actual offline records. */
export async function generateOfflineDocumentDrafts(session: Awaited<ReturnType<typeof createInvestorServerClient>>, submissionId: string): Promise<void> {
  const { data: rawSource, error: sourceError } = await session.rpc("get_actual_offline_document_source", { p_submission: submissionId });
  if (sourceError) throw new Error("Verified record unavailable for document issuance");
  const source = sourceSchema.parse(rawSource);
  if (source.submission_id !== submissionId) throw new Error("Invalid document source");
  const { data: rawJobs, error: reserveError } = await session.rpc("reserve_actual_offline_document_drafts", { p_submission: submissionId });
  if (reserveError) throw new Error("Document issuance could not be reserved");
  const jobs = jobsSchema.parse(rawJobs);
  try {
    const [agreement, receipt] = await Promise.all([
      renderOfflineAgreementDraft(source, jobs.agreement), renderOfflineReceiptDraft(source, jobs.receipt),
    ]);
    const admin = createInvestorAdminClient();
    for (const [type, bytes] of [["agreement", agreement], ["receipt", receipt]] as const) {
      const path = `${source.investor_id}/offline-documents/${jobs[type]}.pdf`;
      const sha256 = createHash("sha256").update(bytes).digest("hex");
      const bucket = admin.storage.from("investor-private");
      const { error: uploadError } = await bucket.upload(path, bytes, { contentType: "application/pdf", upsert: false });
      if (uploadError) {
        const { data: existing, error } = await bucket.download(path);
        if (error || !existing || createHash("sha256").update(Buffer.from(await existing.arrayBuffer())).digest("hex") !== sha256) throw new Error("Private draft storage unavailable");
      }
      const { error } = await session.rpc("complete_actual_offline_document_draft", { p_submission: submissionId, p_type: type, p_sha256: sha256, p_size: bytes.length });
      if (error) throw new Error("Document draft registration unavailable");
    }
  } catch (error) {
    await Promise.all(["agreement", "receipt"].map(type => session.rpc("fail_actual_offline_document_draft", {
      p_submission: submissionId, p_type: type, p_error: "Draft generation failed. An administrator can retry or upload an approved final PDF.",
    })));
    throw error;
  }
}
