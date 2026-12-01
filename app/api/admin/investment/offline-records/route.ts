import { NextResponse } from "next/server";
import { createInvestorServerClient } from "@/lib/supabase/investor-server";
import { offlineCommand, validWrite } from "@/lib/investment/offline-records";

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
    const [investments, events, requests, submissions] = await Promise.all([
      client.from("offline_investments").select("id,reference,investor_id,principal_minor,start_date,maturity_date").order("created_at",{ascending:false}),
      client.from("offline_investment_events").select("id,investment_id,kind,amount_minor,event_date").order("created_at",{ascending:false}),
      client.from("offline_investment_requests").select("id,investment_id,user_id,kind,amount_minor,status,created_at").order("created_at",{ascending:false}),
      client.from("offline_historical_submissions").select("id,user_id,transaction_reference,amount_minor,transaction_date,status,investment_id,created_at").order("created_at",{ascending:false}),
    ]);
    if (investments.error || events.error || requests.error || submissions.error) return NextResponse.json({ error: "Offline records unavailable." }, { status: 503, headers });
    return NextResponse.json({ investments: investments.data || [], events: events.data || [], requests: requests.data || [], submissions: submissions.data || [] }, { headers });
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
    const result = data.kind === "investment"
      ? await client.rpc("record_offline_investment", { p_investor: data.investorId, p_reference: data.reference, p_amount_minor: data.amountMinor, p_start_date: data.startDate, p_evidence_reference: data.evidenceReference, p_key: data.idempotencyKey })
      : data.kind === "submission_review"
        ? await client.rpc("review_completed_offline_transaction", { p_submission: data.submissionId, p_decision: data.decision, p_evidence_reference: data.evidenceReference, p_key: data.idempotencyKey })
      : data.kind === "request_review"
        ? await client.rpc("review_offline_investment_action", { p_request: data.requestId, p_decision: data.decision, p_note: data.note, p_key: data.idempotencyKey })
        : await client.rpc("record_offline_investment_event", { p_investment: data.investmentId, p_kind: data.kind, p_amount_minor: data.amountMinor, p_event_date: data.eventDate, p_evidence_reference: data.evidenceReference, p_key: data.idempotencyKey });
    if (result.error) return NextResponse.json({ error: "Could not save the record. Check the details and reference." }, { status: 409, headers });
    return NextResponse.json({ id: result.data }, { headers });
  } catch { return NextResponse.json({ error: "Offline records unavailable." }, { status: 503, headers }); }
}
