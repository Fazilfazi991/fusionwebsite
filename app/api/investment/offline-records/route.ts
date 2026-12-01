import { NextResponse } from "next/server";
import { createInvestorServerClient } from "@/lib/supabase/investor-server";

export async function GET() {
  const headers = { "Cache-Control": "private, no-store" };
  try {
    const client = await createInvestorServerClient();
    const { data: { user }, error } = await client.auth.getUser();
    if (error || !user) return NextResponse.json({ error: "Sign in required." }, { status: 401, headers });
    const [profile, investments, requests, submissions, synthetic] = await Promise.all([
      client.from("investor_profiles").select("account_status,onboarding_status,full_name,investor_reference,mobile,masked_identity,created_at").eq("user_id",user.id).maybeSingle(),
      client.from("offline_investments").select("id,reference,investor_id,principal_minor,start_date,maturity_date").eq("investor_id",user.id).order("created_at",{ascending:false}),
      client.from("offline_investment_requests").select("id,investment_id,kind,amount_minor,status,created_at").eq("user_id",user.id).order("created_at",{ascending:false}),
      client.from("offline_historical_submissions").select("id,transaction_reference,amount_minor,transaction_date,status,investment_id,created_at").eq("user_id",user.id).order("created_at",{ascending:false}),
      client.rpc("own_synthetic_offline_record_ids"),
    ]);
    if (profile.error || !profile.data || profile.data.account_status !== "active" || profile.data.onboarding_status !== "active") return NextResponse.json({ error: "Active investor account required." }, { status: 403, headers });
    if (investments.error || requests.error || submissions.error || synthetic.error) return NextResponse.json({ error: "Offline records unavailable." }, { status: 503, headers });
    const ids = (investments.data || []).map(item => item.id);
    const events = ids.length ? await client.from("offline_investment_events").select("id,investment_id,kind,amount_minor,event_date").in("investment_id",ids).order("created_at",{ascending:false}) : { data: [], error: null };
    if (events.error) return NextResponse.json({ error: "Offline records unavailable." }, { status: 503, headers });
    const sampleInvestmentIds = new Set((synthetic.data || []).map((item: { investment_id: string }) => item.investment_id));
    const sampleSubmissionIds = new Set((synthetic.data || []).map((item: { submission_id: string }) => item.submission_id));
    return NextResponse.json({ email: user.email || null, profile: profile.data, investments: (investments.data || []).map(item => ({ ...item, is_synthetic: sampleInvestmentIds.has(item.id) })), events: events.data || [], requests: requests.data || [], submissions: (submissions.data || []).map(item => ({ ...item, is_synthetic: sampleSubmissionIds.has(item.id) })) }, { headers });
  } catch { return NextResponse.json({ error: "Offline records unavailable." }, { status: 503, headers }); }
}
