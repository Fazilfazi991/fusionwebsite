import { NextResponse } from "next/server";
import { createInvestorServerClient } from "@/lib/supabase/investor-server";
import { renderMinimalSandboxAgreement } from "@/lib/investment/sample-agreement-v2";

const headers = { "Cache-Control": "private, no-store" };
async function administrator() {
  const client = await createInvestorServerClient();
  const { data: { user }, error } = await client.auth.getUser();
  return !error && user?.app_metadata?.investment_role === "admin" ? client : null;
}

export async function GET() {
  try {
    const client = await administrator();
    if (!client) return NextResponse.json({ error: "Administrator access required." }, { status: 403, headers });
    const { data, error } = await client.from("sandbox_global_terms").select("id,version,company_name,company_address,whatsapp_number,minimum_amount_minor,period_days,profit_share_basis_points,capital_settlement_terms,created_at").order("version", { ascending: false }).limit(1).maybeSingle();
    if (error) return NextResponse.json({ error: "Global settings are unavailable." }, { status: 503, headers });
    return NextResponse.json({ settings: data }, { headers });
  } catch { return NextResponse.json({ error: "Global settings are unavailable." }, { status: 503, headers }); }
}

export async function POST(request: Request) {
  try {
    const client = await administrator();
    if (!client) return NextResponse.json({ error: "Administrator access required." }, { status: 403, headers });
    const body = await request.json();
    const company = typeof body.companyName === "string" ? body.companyName.trim() : "";
    const address = typeof body.companyAddress === "string" ? body.companyAddress.trim() : "";
    const suppliedWhatsapp = typeof body.whatsappNumber === "string" ? body.whatsappNumber.trim() : "";
    const whatsapp = suppliedWhatsapp && !suppliedWhatsapp.startsWith("+") ? `+${suppliedWhatsapp}` : suppliedWhatsapp;
    const capital = typeof body.capitalSettlementTerms === "string" ? body.capitalSettlementTerms.trim() : "";
    const minimum = typeof body.minimumAmount === "string" ? body.minimumAmount.trim() : "";
    const profit = typeof body.profitPercent === "string" ? body.profitPercent.trim() : "";
    if (company.toLowerCase() !== "fusion ventures fz llc" || address.length > 500 || !/^\+?[1-9]\d{7,14}$/.test(whatsapp) || !capital || capital.length > 500 || !/^\d{1,10}(?:\.\d{1,2})?$/.test(minimum) || !/^\d{1,3}(?:\.\d{1,2})?$/.test(profit)) return NextResponse.json({ error: "Enter Fusion Ventures FZ LLC, the support number, minimum, profit share and capital settlement terms." }, { status: 400, headers });
    const amountMinor = Math.round(Number(minimum) * 100);
    const basisPoints = Math.round(Number(profit) * 100);
    if (!Number.isSafeInteger(amountMinor) || amountMinor < 100000 || amountMinor > 100000000000 || basisPoints > 10000) return NextResponse.json({ error: "Enter a valid minimum and profit share." }, { status: 400, headers });
    try {
      await renderMinimalSandboxAgreement({ agreementReference: "FVG-AGR-00000000000000000000", companyName: company, companyAddress: address || null, investorName: "Sample Investor", address: "Sample address", mobile: "0000000000", email: "sample@example.invalid", identityType: "PAN", maskedIdentity: "TEST-****1234", amountMinor, paymentReference: "TEST-REFERENCE", paymentDate: "2026-01-01", maturityDate: "2026-01-31", profitSharePercent: basisPoints / 100, capitalSettlementTerms: capital });
    } catch { return NextResponse.json({ error: "The company address or settlement terms do not fit the sandbox agreement. Use supported characters and shorter text." }, { status: 400, headers }); }
    const { error } = await client.rpc("save_sandbox_global_terms", { p_company_name: company, p_company_address: address || null, p_whatsapp_number: whatsapp, p_minimum_amount_minor: amountMinor, p_profit_share_basis_points: basisPoints, p_capital_settlement_terms: capital });
    if (error) return NextResponse.json({ error: "Could not save the sandbox settings." }, { status: 409, headers });
    return NextResponse.json({ saved: true }, { headers });
  } catch { return NextResponse.json({ error: "Global settings are unavailable." }, { status: 503, headers }); }
}
