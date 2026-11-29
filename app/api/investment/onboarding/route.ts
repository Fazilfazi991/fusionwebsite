import { createHash } from "node:crypto";
import { NextResponse } from "next/server";
import { createInvestorAdminClient, createInvestorServerClient } from "@/lib/supabase/investor-server";

const headers = { "Cache-Control": "private, no-store" };

async function context() {
  const session = await createInvestorServerClient();
  const { data: { user } } = await session.auth.getUser();
  if (!user || user.app_metadata?.investment_role === "admin") return null;
  const admin = createInvestorAdminClient();
  const { data: invitation, error } = await admin.from("investor_invitations")
    .select("id,recipient_email,recipient_name,expected_amount_minor,invitation_token_hash,status,expires_at")
    .eq("auth_user_id", user.id).maybeSingle();
  const { data: profile } = await admin.from("investor_profiles").select("full_name,mobile,onboarding_status,masked_identity,identity_type").eq("user_id", user.id).maybeSingle();
  if (error || !invitation || !profile || invitation.recipient_email.toLowerCase() !== user.email?.toLowerCase()) return null;
  return { session, admin, user, invitation, profile };
}

export async function GET() {
  try {
    const ctx = await context();
    if (!ctx) return NextResponse.json({ error: "Invitation unavailable." }, { status: 403, headers });
    const { invitation, profile, user, admin } = ctx;
    const { data: payment } = await admin.from("payment_submissions").select("amount_minor,synthetic_reference,status,created_at")
      .eq("invitation_id", invitation.id).order("created_at", { ascending: false }).limit(1).maybeSingle();
    return NextResponse.json({ status: profile.onboarding_status, name: profile.full_name, mobile: profile.mobile,
      email: user.email, identityType: profile.identity_type, maskedIdentity: profile.masked_identity,
      expectedAmountMinor: invitation.expected_amount_minor, invitationStatus: invitation.status,
      expired: invitation.status === "invited" && new Date(invitation.expires_at).getTime() <= Date.now(),
      payment: payment ? { amountMinor: payment.amount_minor, reference: `••••${payment.synthetic_reference.slice(-4)}`, status: payment.status, createdAt: payment.created_at } : null }, { headers });
  } catch { return NextResponse.json({ error: "Onboarding is unavailable." }, { status: 503, headers }); }
}

export async function POST(request: Request) {
  try {
    const ctx = await context();
    if (!ctx) return NextResponse.json({ error: "Invitation unavailable." }, { status: 403, headers });
    const body = await request.json();
    const { admin, session, user, invitation, profile } = ctx;
    if (invitation.status === "revoked" || invitation.status === "expired" || (invitation.status === "invited" && new Date(invitation.expires_at).getTime() <= Date.now())) {
      return NextResponse.json({ error: "This invitation is invalid or expired. Contact the administrator." }, { status: 403, headers });
    }
    if (!["invited", "details_submitted", "correction_required"].includes(profile.onboarding_status)) return NextResponse.json({ error: "Details cannot be changed at this stage." }, { status: 409, headers });
    if (profile.onboarding_status === "invited") {
      const token = String(body.invite || "");
      if (!/^[A-Za-z0-9_-]{43}$/.test(token) || createHash("sha256").update(token).digest("hex") !== invitation.invitation_token_hash) return NextResponse.json({ error: "This invitation is invalid or expired." }, { status: 403, headers });
    }
    const name = String(body.name || "").trim();
    const mobile = String(body.mobile || "").trim();
    const type = String(body.identityType || "");
    const identity = String(body.identity || "").trim().toUpperCase();
    if (name.length < 2 || name.length > 120 || !/^\+?[0-9 -]{7,20}$/.test(mobile) || !["PAN", "Aadhaar"].includes(type) || !/^TEST-[A-Z0-9]{4,12}$/.test(identity)) return NextResponse.json({ error: "Enter a name, mobile number and synthetic identity in the format TEST-XXXX." }, { status: 400, headers });
    if (profile.onboarding_status === "invited") {
      const password = String(body.password || "");
      if (password.length < 12 || password.length > 128 || password !== body.confirmPassword) return NextResponse.json({ error: "Choose matching passwords of at least 12 characters." }, { status: 400, headers });
      const { error: passwordError } = await session.auth.updateUser({ password });
      if (passwordError) return NextResponse.json({ error: "Could not set the account password." }, { status: 400, headers });
    }
    const { error } = await admin.from("investor_profiles").update({ full_name: name, mobile, identity_type: type, masked_identity: `TEST-••••${identity.slice(-4)}`, onboarding_status: "details_submitted", updated_at: new Date().toISOString() }).eq("user_id", user.id).eq("onboarding_status", profile.onboarding_status);
    if (error) return NextResponse.json({ error: "Could not save details." }, { status: 409, headers });
    return NextResponse.json({ status: "details_submitted" }, { headers });
  } catch { return NextResponse.json({ error: "Onboarding is unavailable." }, { status: 503, headers }); }
}
