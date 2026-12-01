import { NextResponse } from "next/server";
import { createInvestorServerClient } from "@/lib/supabase/investor-server";
import { historicalSubmission, validWrite } from "@/lib/investment/offline-records";

export async function GET() {
  const headers = { "Cache-Control": "private, no-store" };
  try {
    const client = await createInvestorServerClient();
    const { data: { user }, error } = await client.auth.getUser();
    if (error || !user) return NextResponse.json({ error: "Sign in required." }, { status: 401, headers });
    const { data, error: readError } = await client.from("offline_historical_submissions").select("id,transaction_reference,amount_minor,transaction_date,status,investment_id,created_at").eq("user_id",user.id).order("created_at",{ascending:false});
    if (readError) return NextResponse.json({ error: "Submission history unavailable." }, { status: 503, headers });
    return NextResponse.json({ submissions: data || [] }, { headers });
  } catch { return NextResponse.json({ error: "Submission history unavailable." }, { status: 503, headers }); }
}

export async function POST(request: Request) {
  const headers = { "Cache-Control": "private, no-store" };
  try {
    if (!validWrite(request)) return NextResponse.json({ error: "Invalid request." }, { status: 403, headers });
    const parsed = historicalSubmission.safeParse(await request.json());
    if (!parsed.success) return NextResponse.json({ error: "Enter a valid completed offline transaction." }, { status: 400, headers });
    const client = await createInvestorServerClient();
    const { data: { user }, error } = await client.auth.getUser();
    if (error || !user) return NextResponse.json({ error: "Sign in required." }, { status: 401, headers });
    const { data: id, error: rpcError } = await client.rpc("submit_completed_offline_transaction", { p_reference: parsed.data.reference, p_amount_minor: parsed.data.amountMinor, p_transaction_date: parsed.data.transactionDate, p_key: parsed.data.idempotencyKey });
    if (rpcError) return NextResponse.json({ error: "Could not submit the transaction. Check its reference and date." }, { status: 409, headers });
    return NextResponse.json({ id }, { headers });
  } catch { return NextResponse.json({ error: "Submission unavailable." }, { status: 503, headers }); }
}
