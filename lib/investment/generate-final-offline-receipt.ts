import "server-only";

import { createHash, randomUUID } from "node:crypto";
import { createInvestorAdminClient, createInvestorServerClient } from "@/lib/supabase/investor-server";
import { renderFinalOfflineReceipt, type OfflineDocumentDraftSource } from "./offline-document-drafts";
import { receiptTemplateSha256 } from "./receipt-template";

export async function generateFinalOfflineReceipt(session: Awaited<ReturnType<typeof createInvestorServerClient>>, submissionId: string) {
  const { data: rawSource, error: sourceError } = await session.rpc("get_final_offline_receipt_source", { p_submission: submissionId });
  if (sourceError || !rawSource) throw new Error("The approved receipt template or verified payment record is unavailable.");
  const source = rawSource as OfflineDocumentDraftSource;
  const id = randomUUID();
  const bytes = await renderFinalOfflineReceipt(source, id);
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  const admin = createInvestorAdminClient();
  const path = `${source.investor_id}/offline-documents/${id}.pdf`;
  const { error: uploadError } = await admin.storage.from("investor-private").upload(path, bytes, { contentType: "application/pdf", upsert: false });
  if (uploadError) throw new Error("Private receipt storage is unavailable.");
  const { error: registrationError } = await session.rpc("register_offline_investor_document", { p_id: id, p_investor_id: source.investor_id, p_title: "Payment Receipt", p_document_type: "receipt", p_sha256: sha256, p_size: bytes.length });
  if (registrationError) throw new Error("Receipt registration is unavailable.");
  const { data, error: issueError } = await session.rpc("issue_generated_final_offline_receipt", { p_submission: submissionId, p_document: id, p_template_sha256: receiptTemplateSha256 });
  if (issueError || !data) throw new Error("A final receipt has already been issued or the record is no longer eligible.");
  return { id, receiptReference: `FVG-RCP-${id.slice(0, 8).toUpperCase()}` };
}
