import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { createInvestorAdminClient, createInvestorServerClient } from "@/lib/supabase/investor-server";

export async function POST(request: Request) {
  try {
    const session = await createInvestorServerClient();
    const { data: { user }, error: authError } = await session.auth.getUser();
    if (authError || !user) return NextResponse.json({ error: "Sign in required." }, { status: 401 });
    if (user.app_metadata?.investment_role !== "admin") return NextResponse.json({ error: "Administrator access required." }, { status: 403 });
    const body = await request.json();
    const email = String(body.email || "").trim().toLowerCase();
    const fullName = String(body.fullName || "").trim();
    const mobile = String(body.mobile || "").trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || fullName.length < 2 || fullName.length > 120 || mobile.length > 32) return NextResponse.json({ error: "Enter a valid name and email address." }, { status: 400 });
    const origin = process.env.NEXT_PUBLIC_SITE_URL;
    if (!origin) return NextResponse.json({ error: "NEXT_PUBLIC_SITE_URL is not configured." }, { status: 503 });
    const admin = createInvestorAdminClient();
    const { data: invitation, error: inviteError } = await admin.auth.admin.inviteUserByEmail(email, { redirectTo: `${origin}/auth/callback?next=/investment/reset-password` });
    if (inviteError || !invitation.user) return NextResponse.json({ error: "Could not send the investor invitation." }, { status: 409 });
    const { error: metadataError } = await admin.auth.admin.updateUserById(invitation.user.id, { app_metadata: { investment_role: "investor" } });
    if (metadataError) return NextResponse.json({ error: "Invitation was sent, but investor role setup failed. Contact support before retrying." }, { status: 500 });
    const investorReference = `FVG-I-${randomUUID().replaceAll("-", "").slice(0, 8).toUpperCase()}`;
    const { error: profileError } = await admin.from("investor_profiles").insert({ user_id: invitation.user.id, investor_reference: investorReference, full_name: fullName, mobile: mobile || null, account_status: "active" });
    if (profileError) return NextResponse.json({ error: "Invitation was sent, but the investor profile could not be created. Reconcile this account before retrying." }, { status: 500 });
    const { error: accountError } = await admin.from("investor_accounts").insert({ user_id: invitation.user.id, environment: "sandbox" });
    if (accountError) return NextResponse.json({ error: "Investor profile was created, but the sandbox account could not be initialized." }, { status: 500 });
    await admin.from("admin_audit_logs").insert({ actor_id: user.id, actor_role: "admin", action: "invite_investor", affected_table: "investor_profiles", affected_record_id: invitation.user.id, new_state: { investor_reference: investorReference, email } });
    return NextResponse.json({ userId: invitation.user.id, investorReference }, { status: 201, headers: { "Cache-Control": "private, no-store" } });
  } catch { return NextResponse.json({ error: "Server-side Supabase admin configuration is missing." }, { status: 503 }); }
}
