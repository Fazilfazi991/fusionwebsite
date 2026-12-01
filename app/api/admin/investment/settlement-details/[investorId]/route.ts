import { NextResponse } from "next/server";
import { z } from "zod";
import { createInvestorAdminClient, createInvestorServerClient } from "@/lib/supabase/investor-server";
import { decryptSettlementValue } from "@/lib/investment/settlement-encryption";

const headers = { "Cache-Control": "private, no-store" };
const paramsSchema = z.string().uuid();
async function adminUser() {
  const client = await createInvestorServerClient(); const { data: { user }, error } = await client.auth.getUser();
  return !error && user?.app_metadata?.investment_role === "admin" ? user : null;
}
export async function GET(request: Request, context: { params: Promise<{ investorId: string }> }) {
  try {
    const actor = await adminUser(); const { investorId } = await context.params;
    if (!actor || !paramsSchema.safeParse(investorId).success) return NextResponse.json({ error: "Administrator access required." }, { status: 403, headers });
    const admin = createInvestorAdminClient();
    const item = await admin.from("investor_settlement_details").select("investor_id,preferred_method,verification_status,bank_account_holder_encrypted,bank_name_encrypted,bank_account_encrypted,bank_ifsc_encrypted,bank_account_masked,upi_account_holder_encrypted,upi_id_encrypted,upi_masked,updated_at,verified_at").eq("investor_id", investorId).maybeSingle();
    if (item.error) throw item.error;
    if (!item.data) return NextResponse.json({ details: null }, { headers });
    const d = item.data;
    const details = { investorId: d.investor_id, preferredMethod: d.preferred_method, verificationStatus: d.verification_status, bank: d.bank_account_encrypted ? { accountHolder: decryptSettlementValue(d.bank_account_holder_encrypted!), bankName: decryptSettlementValue(d.bank_name_encrypted!), accountNumber: decryptSettlementValue(d.bank_account_encrypted), ifsc: decryptSettlementValue(d.bank_ifsc_encrypted!), masked: d.bank_account_masked } : null, upi: d.upi_id_encrypted ? { accountHolder: decryptSettlementValue(d.upi_account_holder_encrypted!), upiId: decryptSettlementValue(d.upi_id_encrypted), masked: d.upi_masked } : null, updatedAt: d.updated_at, verifiedAt: d.verified_at };
    await admin.from("admin_audit_logs").insert({ actor_id: actor.id, actor_role: "admin", action: "inspect_settlement_details", affected_table: "investor_settlement_details", affected_record_id: investorId, new_state: { viewed: true } });
    return NextResponse.json({ details }, { headers });
  } catch { return NextResponse.json({ error: "Settlement details are unavailable." }, { status: 503, headers }); }
}
export async function POST(request: Request, context: { params: Promise<{ investorId: string }> }) {
  try {
    if (request.headers.get("origin") !== new URL(request.url).origin) return NextResponse.json({ error: "Invalid request." }, { status: 403, headers });
    const actor = await adminUser(); const { investorId } = await context.params;
    const body = z.object({ verified: z.literal(true) }).safeParse(await request.json());
    if (!actor || !paramsSchema.safeParse(investorId).success || !body.success) return NextResponse.json({ error: "Administrator access required." }, { status: 403, headers });
    const admin = createInvestorAdminClient();
    const updated = await admin.from("investor_settlement_details").update({ verification_status: "verified", verified_at: new Date().toISOString(), verified_by: actor.id }).eq("investor_id", investorId).in("verification_status", ["pending", "verified"]).select("investor_id").maybeSingle();
    if (updated.error || !updated.data) return NextResponse.json({ error: "Settlement details are unavailable for verification." }, { status: 409, headers });
    await admin.from("admin_audit_logs").insert({ actor_id: actor.id, actor_role: "admin", action: "verify_settlement_details", affected_table: "investor_settlement_details", affected_record_id: investorId, new_state: { verification_status: "verified" } });
    return NextResponse.json({ ok: true }, { headers });
  } catch { return NextResponse.json({ error: "Settlement details could not be verified." }, { status: 503, headers }); }
}
