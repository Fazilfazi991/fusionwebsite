import { NextResponse } from "next/server";
import { createInvestorServerClient } from "@/lib/supabase/investor-server";

export async function POST(request: Request) {
  try {
    const supabase = await createInvestorServerClient();
    const { data: { user }, error: authError } = await supabase.auth.getUser();
    if (authError || !user) return NextResponse.json({ error: "Sign in required." }, { status: 401 });
    const body = await request.json();
    const amount = String(body.amount ?? "");
    if (!/^\d{1,9}(\.\d{1,2})?$/.test(amount) || !/^[0-9a-f-]{36}$/i.test(String(body.idempotencyKey || ""))) return NextResponse.json({ error: "Invalid reinvestment request." }, { status: 400 });
    const [whole, fraction = ""] = amount.split(".");
    const amountMinor = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
    if (!Number.isSafeInteger(amountMinor)) return NextResponse.json({ error: "Invalid amount." }, { status: 400 });
    const { data, error } = await supabase.rpc("request_sandbox_reinvestment", { p_amount_minor: amountMinor, p_idempotency_key: body.idempotencyKey });
    if (error) return NextResponse.json({ error: "No eligible settled sandbox balance is available for reinvestment." }, { status: 409 });
    return NextResponse.json(data, { status: 201, headers: { "Cache-Control": "private, no-store" } });
  } catch { return NextResponse.json({ error: "Investor backend is not configured." }, { status: 503 }); }
}
