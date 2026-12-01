import { NextResponse } from "next/server";
import { z } from "zod";
import { createInvestorAdminClient, createInvestorServerClient } from "@/lib/supabase/investor-server";
import { encryptSettlementValue, maskAccountNumber, maskUpi } from "@/lib/investment/settlement-encryption";

const headers = { "Cache-Control": "private, no-store" };
const ifsc = /^[A-Z]{4}0[A-Z0-9]{6}$/;
const upi = /^[a-z0-9][a-z0-9._-]{1,63}@[a-z][a-z0-9.-]{1,63}$/i;
const optional = z.string().trim().max(160).optional().default("");
const bodySchema = z.object({
  bankAccountHolder: optional, bankName: optional,
  accountNumber: z.string().trim().regex(/^\d{9,18}$/).optional().default(""),
  confirmAccountNumber: z.string().trim().optional().default(""),
  ifsc: z.string().trim().toUpperCase().regex(ifsc).optional().default(""),
  upiAccountHolder: optional,
  upiId: z.string().trim().toLowerCase().regex(upi).optional().default(""),
  preferredMethod: z.enum(["bank", "upi"]),
}).strict();

async function activeInvestor() {
  const client = await createInvestorServerClient();
  const { data: { user }, error } = await client.auth.getUser();
  if (error || !user) return null;
  const profile = await client.from("investor_profiles").select("account_status,onboarding_status").eq("user_id", user.id).maybeSingle();
  return profile.data?.account_status === "active" && profile.data?.onboarding_status === "active" ? user : null;
}

export async function GET() {
  try {
    const user = await activeInvestor();
    if (!user) return NextResponse.json({ error: "Active investor account required." }, { status: 403, headers });
    const admin = createInvestorAdminClient();
    const result = await admin.from("investor_settlement_details").select("preferred_method,verification_status,bank_account_masked,upi_masked,updated_at,verified_at").eq("investor_id", user.id).maybeSingle();
    if (result.error) throw result.error;
    return NextResponse.json({ details: result.data || null }, { headers });
  } catch { return NextResponse.json({ error: "Settlement details are unavailable." }, { status: 503, headers }); }
}

export async function POST(request: Request) {
  try {
    if (request.headers.get("origin") !== new URL(request.url).origin) return NextResponse.json({ error: "Invalid request." }, { status: 403, headers });
    const user = await activeInvestor();
    if (!user) return NextResponse.json({ error: "Active investor account required." }, { status: 403, headers });
    const parsed = bodySchema.safeParse(await request.json());
    if (!parsed.success) return NextResponse.json({ error: "Check the payment details and try again." }, { status: 400, headers });
    const value = parsed.data;
    const hasBank = Boolean(value.bankAccountHolder || value.bankName || value.accountNumber || value.confirmAccountNumber || value.ifsc);
    const hasUpi = Boolean(value.upiAccountHolder || value.upiId);
    if (!hasBank && !hasUpi) return NextResponse.json({ error: "Add either bank account or UPI details." }, { status: 400, headers });
    if (hasBank && (!value.bankAccountHolder || !value.bankName || !value.accountNumber || value.accountNumber !== value.confirmAccountNumber || !value.ifsc)) return NextResponse.json({ error: "Enter matching bank account details and a valid IFSC code." }, { status: 400, headers });
    if (hasUpi && (!value.upiAccountHolder || !value.upiId)) return NextResponse.json({ error: "Enter the UPI account holder and UPI ID." }, { status: 400, headers });
    if ((value.preferredMethod === "bank" && !hasBank) || (value.preferredMethod === "upi" && !hasUpi)) return NextResponse.json({ error: "Choose a settlement method you have added." }, { status: 400, headers });
    const admin = createInvestorAdminClient();
    const record = {
      investor_id: user.id, preferred_method: value.preferredMethod, verification_status: "pending",
      bank_account_holder_encrypted: hasBank ? encryptSettlementValue(value.bankAccountHolder) : null,
      bank_name_encrypted: hasBank ? encryptSettlementValue(value.bankName) : null,
      bank_account_encrypted: hasBank ? encryptSettlementValue(value.accountNumber) : null,
      bank_ifsc_encrypted: hasBank ? encryptSettlementValue(value.ifsc) : null,
      bank_account_masked: hasBank ? maskAccountNumber(value.accountNumber) : null,
      upi_account_holder_encrypted: hasUpi ? encryptSettlementValue(value.upiAccountHolder) : null,
      upi_id_encrypted: hasUpi ? encryptSettlementValue(value.upiId) : null,
      upi_masked: hasUpi ? maskUpi(value.upiId) : null,
      verified_at: null, verified_by: null, cleared_at: null,
    };
    const saved = await admin.from("investor_settlement_details").upsert(record, { onConflict: "investor_id" }).select("preferred_method,verification_status,bank_account_masked,upi_masked,updated_at,verified_at").single();
    if (saved.error) throw saved.error;
    const audit = await admin.from("admin_audit_logs").insert({ actor_id: user.id, actor_role: "investor", action: "update_settlement_details", affected_table: "investor_settlement_details", affected_record_id: user.id, new_state: { preferred_method: value.preferredMethod, has_bank: hasBank, has_upi: hasUpi, verification_status: "pending" } });
    if (audit.error) throw audit.error;
    return NextResponse.json({ details: saved.data }, { headers });
  } catch { return NextResponse.json({ error: "Settlement details could not be saved." }, { status: 503, headers }); }
}

export async function DELETE(request: Request) {
  try {
    if (request.headers.get("origin") !== new URL(request.url).origin) return NextResponse.json({ error: "Invalid request." }, { status: 403, headers });
    const user = await activeInvestor();
    if (!user) return NextResponse.json({ error: "Active investor account required." }, { status: 403, headers });
    const admin = createInvestorAdminClient();
    const cleared = await admin.from("investor_settlement_details").update({ bank_account_holder_encrypted: null, bank_name_encrypted: null, bank_account_encrypted: null, bank_ifsc_encrypted: null, bank_account_masked: null, upi_account_holder_encrypted: null, upi_id_encrypted: null, upi_masked: null, preferred_method: null, verification_status: "not_provided", verified_at: null, verified_by: null, cleared_at: new Date().toISOString() }).eq("investor_id", user.id);
    if (cleared.error) throw cleared.error;
    const audit = await admin.from("admin_audit_logs").insert({ actor_id: user.id, actor_role: "investor", action: "remove_settlement_details", affected_table: "investor_settlement_details", affected_record_id: user.id, new_state: { removed: true } });
    if (audit.error) throw audit.error;
    return NextResponse.json({ ok: true }, { headers });
  } catch { return NextResponse.json({ error: "Settlement details could not be removed." }, { status: 503, headers }); }
}
