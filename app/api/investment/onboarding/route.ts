import { createHash } from "node:crypto";
import { NextResponse } from "next/server";
import { createInvestorAdminClient, createInvestorServerClient } from "@/lib/supabase/investor-server";

const headers = { "Cache-Control": "private, no-store" };

async function context() {
  const session = await createInvestorServerClient();
  const { data: { user } } = await session.auth.getUser();
  if (!user || !user.email_confirmed_at || user.app_metadata?.investment_role === "admin") return null;
  const admin = createInvestorAdminClient();
  const { data: invitation, error } = await admin.from("investor_invitations")
    .select("id,recipient_email,recipient_name,expected_amount_minor,invitation_token_hash,status,expires_at,global_terms_id,self_registered")
    .eq("auth_user_id", user.id).maybeSingle();
  const { data: profile } = await admin.from("investor_profiles").select("full_name,mobile,address,onboarding_status,masked_identity,identity_type").eq("user_id", user.id).maybeSingle();
  if (error || !invitation || !profile || invitation.recipient_email.toLowerCase() !== user.email?.toLowerCase()) return null;
  const { data: offlineAccess, error: offlineError } = await admin.from("offline_pending_access").select("state").eq("user_id", user.id).maybeSingle();
  if (offlineError) throw offlineError;
  return { session, admin, user, invitation, profile, offlineAccess };
}

export async function GET() {
  try {
    const ctx = await context();
    if (!ctx) return NextResponse.json({ error: "Sign in required." }, { status: 401, headers });
    const { invitation, profile, user, admin } = ctx;
    const unavailable = ["revoked", "expired"].includes(invitation.status) || (invitation.status === "invited" && new Date(invitation.expires_at).getTime() <= Date.now());
    let terms = null;
    let qrConfig = null;
    const offlineApplication = !!ctx.offlineAccess;
    if (!unavailable && !offlineApplication) {
      const termsResult = await ctx.session.rpc(invitation.global_terms_id ? "get_sandbox_global_invitation_terms" : "get_sandbox_invitation_terms", { p_invitation_id: invitation.id });
      if (termsResult.error) return NextResponse.json({ error: "Project terms are unavailable." }, { status: 503, headers });
      const raw = termsResult.data;
      if (raw && invitation.global_terms_id) terms = { id: raw.terms.id, companyName: raw.terms.company_name, companyAddress: raw.terms.company_address, whatsappNumber: raw.terms.whatsapp_number, profitShareBasisPoints: raw.terms.profit_share_basis_points, capitalSettlementTerms: raw.terms.capital_settlement_terms, minimumAmountMinor: raw.terms.minimum_amount_minor, periodDays: raw.terms.period_days, reviewedAmountMinor: raw.reviewedAmountMinor, reviewed: raw.reviewedAmountMinor != null };
      else if (raw) terms = { id: raw.project.id, companyName: raw.partner.legal_name, companyAddress: raw.partner.registered_address, profitShareBasisPoints: raw.project.profit_share_basis_points, capitalSettlementTerms: raw.project.capital_settlement_terms, minimumAmountMinor: 100000, periodDays: 30, reviewedAmountMinor: raw.reviewedAmountMinor, reviewed: raw.reviewed };
      const qrResult = await ctx.session.rpc("get_invitee_sandbox_qr_configuration");
      if (qrResult.error) return NextResponse.json({ error: "Sandbox payment configuration is unavailable." }, { status: 503, headers });
      qrConfig = qrResult.data;
    }
    const { data: payment } = await admin.from("payment_submissions").select("amount_minor,synthetic_reference,status,created_at")
      .eq("invitation_id", invitation.id).order("created_at", { ascending: false }).limit(1).maybeSingle();
    return NextResponse.json({ status: profile.onboarding_status, applicationReference: `FVG-APP-${invitation.id.toUpperCase()}`, name: profile.full_name, mobile: profile.mobile,
      email: user.email, address: profile.address, identityType: profile.identity_type, maskedIdentity: profile.masked_identity,
      expectedAmountMinor: invitation.expected_amount_minor, invitationStatus: invitation.status,
      expired: invitation.status === "invited" && new Date(invitation.expires_at).getTime() <= Date.now(), terms, qrConfig, offlineApplication, offlineAccessState: ctx.offlineAccess?.state || null,
      payment: payment ? { amountMinor: payment.amount_minor, reference: payment.synthetic_reference ? `••••${payment.synthetic_reference.slice(-4)}` : "Reference not provided", status: payment.status, createdAt: payment.created_at } : null }, { headers });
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
    if (body.action === "review_terms") {
      if (profile.onboarding_status !== "details_submitted" || body.acknowledged !== true || typeof body.projectTermsId !== "string" || !Number.isSafeInteger(body.amountMinor) || body.amountMinor < 100000 || body.amountMinor > 100000000000) return NextResponse.json({ error: "Review the sandbox terms before continuing." }, { status: 400, headers });
      const { error } = invitation.global_terms_id
        ? await session.rpc("review_sandbox_global_terms", { p_invitation_id: invitation.id, p_global_terms_id: body.projectTermsId, p_amount_minor: body.amountMinor })
        : await session.rpc("review_sandbox_project_terms", { p_invitation_id: invitation.id, p_project_terms_id: body.projectTermsId, p_amount_minor: body.amountMinor });
      if (error) return NextResponse.json({ error: "Could not record the sandbox review. Please contact the administrator." }, { status: 409, headers });
      return NextResponse.json({ status: "reviewed" }, { headers });
    }
    if (body.action === "set_password") {
      if (profile.onboarding_status !== "invited" || !user.email_confirmed_at) return NextResponse.json({ error: "Password setup is unavailable." }, { status: 403, headers });
      if (body.reviewedDetails !== "on" && body.reviewedDetails !== true) return NextResponse.json({ error: "Review and confirm your details." }, { status: 400, headers });
      const password = String(body.password || "");
      if (password.length < 8 || password.length > 128 || password !== body.confirmPassword) return NextResponse.json({ error: "Choose matching passwords of at least 8 characters." }, { status: 400, headers });
      const verifiedName = String(body.name || "").trim();
      const verifiedMobile = String(body.mobile || "").trim();
      const verifiedAddress = String(body.address || "").trim();
      const verifiedIdentityType = String(body.identityType || "");
      const verifiedIdentity = String(body.identity || "").trim().toUpperCase();
      const offlineApplication = !!ctx.offlineAccess;
      if (offlineApplication && ctx.offlineAccess?.state !== "pending") return NextResponse.json({ error: "Application unavailable. Contact support." }, { status: 403, headers });
      if (verifiedName.length < 2 || verifiedName.length > 120 || !/^\+?[0-9 -]{7,20}$/.test(verifiedMobile) || (!offlineApplication && (verifiedAddress.length < 5 || verifiedAddress.length > 500 || !["PAN", "Aadhaar"].includes(verifiedIdentityType) || !/^TEST-[A-Z0-9]{4,12}$/.test(verifiedIdentity)))) return NextResponse.json({ error: "Review the requested details and try again." }, { status: 400, headers });
      const { error: passwordError } = await session.auth.updateUser({ password });
      if (passwordError) return NextResponse.json({ error: "Could not set the account password." }, { status: 400, headers });
      // Persist only the details explicitly reviewed by the verified email owner.
      const nextStatus = "details_submitted";
      const { data: updated, error: profileError } = await admin.from("investor_profiles").update({ full_name: verifiedName, mobile: verifiedMobile, ...(offlineApplication ? {} : { address: verifiedAddress, identity_type: verifiedIdentityType, masked_identity: `TEST-••••${verifiedIdentity.slice(-4)}` }), onboarding_status: nextStatus, updated_at: new Date().toISOString() }).eq("user_id", user.id).eq("onboarding_status", "invited").select("user_id").maybeSingle();
      if (profileError || !updated) return NextResponse.json({ error: "Could not complete password setup." }, { status: 409, headers });
      return NextResponse.json({ status: nextStatus }, { headers });
    }
    if (invitation.self_registered && profile.onboarding_status !== "correction_required") return NextResponse.json({ error: "Details cannot be changed at this stage." }, { status: 409, headers });
    if (!["invited", "details_submitted", "correction_required"].includes(profile.onboarding_status)) return NextResponse.json({ error: "Details cannot be changed at this stage." }, { status: 409, headers });
    if (profile.onboarding_status === "invited") {
      const token = String(body.invite || "");
      if (!/^[A-Za-z0-9_-]{43}$/.test(token) || createHash("sha256").update(token).digest("hex") !== invitation.invitation_token_hash) return NextResponse.json({ error: "This invitation is invalid or expired." }, { status: 403, headers });
    }
    const name = String(body.name || "").trim();
    const mobile = String(body.mobile || "").trim();
    const address = String(body.address || "").trim();
    const type = String(body.identityType || "");
    const identity = String(body.identity || "").trim().toUpperCase();
    if (name.length < 2 || name.length > 120 || address.length < 5 || address.length > 500 || !/^\+?[0-9 -]{7,20}$/.test(mobile) || !["PAN", "Aadhaar"].includes(type) || !/^TEST-[A-Z0-9]{4,12}$/.test(identity)) return NextResponse.json({ error: "Enter a name, sample address, mobile number and synthetic identity in the format TEST-XXXX." }, { status: 400, headers });
    if (profile.onboarding_status === "invited") {
      const password = String(body.password || "");
      if (password.length < 8 || password.length > 128 || password !== body.confirmPassword) return NextResponse.json({ error: "Choose matching passwords of at least 8 characters." }, { status: 400, headers });
      const { error: passwordError } = await session.auth.updateUser({ password });
      if (passwordError) return NextResponse.json({ error: "Could not set the account password." }, { status: 400, headers });
    }
    const { error } = await admin.from("investor_profiles").update({ full_name: name, mobile, address, identity_type: type, masked_identity: `TEST-••••${identity.slice(-4)}`, onboarding_status: "details_submitted", updated_at: new Date().toISOString() }).eq("user_id", user.id).eq("onboarding_status", profile.onboarding_status);
    if (error) return NextResponse.json({ error: "Could not save details." }, { status: 409, headers });
    return NextResponse.json({ status: "details_submitted" }, { headers });
  } catch { return NextResponse.json({ error: "Onboarding is unavailable." }, { status: 503, headers }); }
}
