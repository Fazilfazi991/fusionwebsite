import { NextResponse } from "next/server";
import { createInvestorServerClient } from "@/lib/supabase/investor-server";

const headers = { "Cache-Control": "private, no-store" };

async function administrator() {
  const supabase = await createInvestorServerClient();
  const { data: { user }, error } = await supabase.auth.getUser();
  if (error || !user || user.app_metadata?.investment_role !== "admin") return null;
  return supabase;
}

export async function GET() {
  try {
    const supabase = await administrator();
    if (!supabase) return NextResponse.json({ error: "Administrator access required." }, { status: 403, headers });
    const { data, error } = await supabase.from("sandbox_qr_configuration").select("beneficiary_label,instructions_mode,fixed_amount_minor,status,image_key,updated_at").eq("id", true).maybeSingle();
    if (error) return NextResponse.json({ error: "Sandbox QR settings are unavailable." }, { status: 503, headers });
    return NextResponse.json({ configuration: data }, { headers });
  } catch { return NextResponse.json({ error: "Sandbox QR settings are unavailable." }, { status: 503, headers }); }
}

export async function POST(request: Request) {
  try {
    const supabase = await administrator();
    if (!supabase) return NextResponse.json({ error: "Administrator access required." }, { status: 403, headers });
    const body = await request.json().catch(() => null);
    const label = typeof body?.beneficiaryLabel === "string" ? body.beneficiaryLabel.trim() : "";
    const amount = typeof body?.fixedAmount === "string" ? body.fixedAmount.trim() : "";
    if (label.length < 1 || label.length > 120 || !["test_reference", "reference_or_image"].includes(body?.instructionsMode) || !["disabled", "sandbox"].includes(body?.status) || (amount && !/^\d{1,10}(\.\d{1,2})?$/.test(amount))) {
      return NextResponse.json({ error: "Enter valid sandbox settings." }, { status: 400, headers });
    }
    let minor: number | null = null;
    if (amount) {
      const [whole, fraction = ""] = amount.split(".");
      minor = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
      if (!Number.isSafeInteger(minor) || minor < 100000 || minor > 100000000000) return NextResponse.json({ error: "Enter an amount from INR 1,000 to INR 1,000,000,000." }, { status: 400, headers });
    }
    const { error } = await supabase.rpc("save_sandbox_qr_configuration", { p_beneficiary_label: label, p_instructions_mode: body.instructionsMode, p_fixed_amount_minor: minor, p_status: body.status });
    if (error) return NextResponse.json({ error: "Could not save sandbox QR settings." }, { status: 409, headers });
    return NextResponse.json({ saved: true }, { headers });
  } catch { return NextResponse.json({ error: "Sandbox QR settings are unavailable." }, { status: 503, headers }); }
}
