import { NextResponse } from "next/server";
import { createInvestorServerClient } from "@/lib/supabase/investor-server";
import { offlineCommand, validWrite } from "@/lib/investment/offline-records";
import { generateOfflineSamples } from "@/lib/investment/generate-offline-samples";
import { generateOfflineDocumentDrafts } from "@/lib/investment/generate-offline-document-drafts";
import { generateFinalOfflineReceipt } from "@/lib/investment/generate-final-offline-receipt";

const headers = { "Cache-Control": "private, no-store" };
async function adminClient() {
  const client = await createInvestorServerClient();
  const { data: { user }, error } = await client.auth.getUser();
  return !error && user?.app_metadata?.investment_role === "admin" ? client : null;
}
export async function GET() {
  try {
    const client = await adminClient();
    if (!client) return NextResponse.json({ error: "Administrator access required." }, { status: 403, headers });
    const [investments, events, requests, submissions, sampleStatuses, actualIssuance, receiptTemplate, finalizations] = await Promise.all([
      client.from("offline_investments").select("id,reference,investor_id,principal_minor,start_date,maturity_date").order("created_at",{ascending:false}),
      client.from("offline_investment_events").select("id,investment_id,kind,amount_minor,event_date").order("created_at",{ascending:false}),
      client.from("offline_investment_requests").select("id,investment_id,user_id,kind,amount_minor,status,created_at").order("created_at",{ascending:false}),
      client.from("offline_historical_submissions").select("id,user_id,transaction_reference,amount_minor,transaction_date,status,investment_id,created_at").order("created_at",{ascending:false}),
      client.rpc("list_offline_sample_status"),
      client.from("offline_actual_document_issuance").select("submission_id,document_type,status,document_id").order("created_at",{ascending:false}),
      client.rpc("final_receipt_template_approved"),
      client.from("offline_document_finalizations").select("submission_id,document_type,document_id"),
    ]);
    if (investments.error || events.error || requests.error || submissions.error || sampleStatuses.error || actualIssuance.error || receiptTemplate.error || finalizations.error) return NextResponse.json({ error: "Offline records unavailable." }, { status: 503, headers });
    const sampleSubmissionIds = new Set((sampleStatuses.data || []).map((item: { submission_id: string }) => item.submission_id));
    const sampleInvestmentIds = new Set((submissions.data || []).filter(item => sampleSubmissionIds.has(item.id) && item.investment_id).map(item => item.investment_id));
    const finalReceiptDocuments = (finalizations.data || []).filter(item => item.document_type === "receipt").map(item => ({ submissionId: item.submission_id, documentId: item.document_id }));
    const finalReceiptSubmissionIds = finalReceiptDocuments.map(item => item.submissionId);
    return NextResponse.json({ investments: (investments.data || []).map(item => ({ ...item, is_synthetic: sampleInvestmentIds.has(item.id) })), events: events.data || [], requests: requests.data || [], submissions: (submissions.data || []).map(item => ({ ...item, is_synthetic: sampleSubmissionIds.has(item.id) })), sampleStatuses: sampleStatuses.data || [], actualIssuance: actualIssuance.data || [], finalReceiptTemplateApproved: receiptTemplate.data === true, finalReceiptSubmissionIds, finalReceiptDocuments }, { headers });
  } catch { return NextResponse.json({ error: "Offline records unavailable." }, { status: 503, headers }); }
}
export async function POST(request: Request) {
  try {
    if (!validWrite(request)) return NextResponse.json({ error: "Invalid request." }, { status: 403, headers });
    const parsed = offlineCommand.safeParse(await request.json());
    if (!parsed.success) return NextResponse.json({ error: "Enter valid record details." }, { status: 400, headers });
    const client = await adminClient();
    if (!client) return NextResponse.json({ error: "Administrator access required." }, { status: 403, headers });
    const data = parsed.data;
    if (data.kind === "submission_review" && data.synthetic && data.decision !== "approved") return NextResponse.json({ error: "Only approved test submissions can be designated synthetic." }, { status: 400, headers });
    const result = data.kind === "investment"
      ? await client.rpc("record_offline_investment", { p_investor: data.investorId, p_reference: data.reference, p_amount_minor: data.amountMinor, p_start_date: data.startDate, p_evidence_reference: data.evidenceReference, p_key: data.idempotencyKey })
      : data.kind === "submission_review"
        ? data.synthetic
          ? await client.rpc("review_synthetic_offline_submission", { p_submission: data.submissionId, p_evidence_reference: data.evidenceReference, p_key: data.idempotencyKey })
          : await client.rpc("review_completed_offline_transaction", { p_submission: data.submissionId, p_decision: data.decision, p_evidence_reference: data.evidenceReference, p_key: data.idempotencyKey })
      : data.kind === "request_review"
        ? await client.rpc("review_offline_investment_action", { p_request: data.requestId, p_decision: data.decision, p_note: data.note, p_key: data.idempotencyKey })
        : await client.rpc("record_offline_investment_event", { p_investment: data.investmentId, p_kind: data.kind, p_amount_minor: data.amountMinor, p_event_date: data.eventDate, p_evidence_reference: data.evidenceReference, p_key: data.idempotencyKey });
    if (result.error) return NextResponse.json({ error: "Could not save the record. Check the details and reference." }, { status: 409, headers });
    if (data.kind === "submission_review" && data.synthetic) {
      try { await generateOfflineSamples(client, data.submissionId); return NextResponse.json({ id: result.data, documentsReady: true }, { headers }); }
      catch { return NextResponse.json({ id: result.data, documentsReady: false }, { headers }); }
    }
    if (data.kind === "submission_review" && data.decision === "approved") {
      try { await generateOfflineDocumentDrafts(client, data.submissionId); try { await generateFinalOfflineReceipt(client, data.submissionId); return NextResponse.json({ id: result.data, documentsReady: true, finalReceipt: true }, { headers }); } catch { return NextResponse.json({ id: result.data, documentsReady: true, draft: true }, { headers }); } }
      catch { return NextResponse.json({ id: result.data, documentsReady: false }, { headers }); }
    }
    return NextResponse.json({ id: result.data }, { headers });
  } catch { return NextResponse.json({ error: "Offline records unavailable." }, { status: 503, headers }); }
}
