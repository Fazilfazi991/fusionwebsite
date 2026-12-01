import { NextResponse } from "next/server";
import { createInvestorServerClient } from "@/lib/supabase/investor-server";
import { offlineRequest, validWrite } from "@/lib/investment/offline-records";

export async function POST(request: Request) {
  const headers = { "Cache-Control": "private, no-store" };
  try {
    if (!validWrite(request)) return NextResponse.json({ error: "Invalid request." }, { status: 403, headers });
    const data = offlineRequest.safeParse(await request.json());
    if (!data.success) return NextResponse.json({ error: "Enter a valid request." }, { status: 400, headers });
    const client = await createInvestorServerClient();
    const { data: { user }, error } = await client.auth.getUser();
    if (error || !user) return NextResponse.json({ error: "Sign in required." }, { status: 401, headers });
    const { data: id, error: rpcError } = await client.rpc("request_offline_investment_action", { p_investment: data.data.investmentId, p_kind: data.data.kind, p_amount_minor: data.data.amountMinor, p_key: data.data.idempotencyKey });
    if (rpcError) return NextResponse.json({ error: "Could not record the request." }, { status: 409, headers });
    return NextResponse.json({ id }, { headers });
  } catch { return NextResponse.json({ error: "Request unavailable." }, { status: 503, headers }); }
}
