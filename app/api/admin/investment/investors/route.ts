import { createHash, randomBytes, randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { createInvestorAdminClient, createInvestorServerClient } from "@/lib/supabase/investor-server";

function minorUnits(value: unknown): number | null | undefined {
  const raw = String(value ?? "").trim();
  if (!raw) return null;
  if (!/^\d{1,10}(\.\d{1,2})?$/.test(raw)) return undefined;
  const [whole, fraction = ""] = raw.split(".");
  const amount = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
  return Number.isSafeInteger(amount) && amount >= 100000 && amount <= 100000000000 ? amount : undefined;
}

function invitationLink(origin: string, token: string, type: "invite" | "magiclink") {
  const next = `/investment/invite/${encodeURIComponent(token)}`;
  return `${origin}/auth/callback?next=${encodeURIComponent(next)}&type=${type}`;
}

export async function POST(request: Request) {
  try {
    const session = await createInvestorServerClient();
    const { data: { user }, error: authError } = await session.auth.getUser();
    if (authError || !user) return NextResponse.json({ error: "Sign in required." }, { status: 401 });
    if (user.app_metadata?.investment_role !== "admin") return NextResponse.json({ error: "Administrator access required." }, { status: 403 });

    const body = await request.json();
    const email = String(body.email || "").trim().toLowerCase();
    const fullName = String(body.fullName || "").trim();
    const internalNotes = String(body.internalNotes || "").trim();
    const projectTermsId = String(body.projectTermsId || "").trim();
    const expectedAmountMinor = minorUnits(body.expectedAmount);
    const expiresAt = new Date(String(body.expiresAt || ""));
    const now = Date.now();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254 || (fullName && (fullName.length < 2 || fullName.length > 120)) || internalNotes.length > 1000) {
      return NextResponse.json({ error: "Enter a valid recipient email, optional name and short internal note." }, { status: 400 });
    }
    if (expectedAmountMinor === undefined) return NextResponse.json({ error: "The predefined amount must be between ₹1,000 and ₹1,000,000,000." }, { status: 400 });
    if (!/^[a-f\d]{8}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{12}$/i.test(projectTermsId)) return NextResponse.json({ error: "Select the applicable sandbox project terms before creating an invitation." }, { status: 400 });
    const { data: project, error: projectError } = await session.from("sandbox_project_terms").select("id").eq("id", projectTermsId).maybeSingle();
    if (projectError || !project) return NextResponse.json({ error: "The selected sandbox project terms are unavailable." }, { status: 409 });
    if (!Number.isFinite(expiresAt.getTime()) || expiresAt.getTime() <= now + 60 * 60 * 1000 || expiresAt.getTime() > now + 30 * 86400000) {
      return NextResponse.json({ error: "Choose an expiry at least one hour from now and within 30 days." }, { status: 400 });
    }
    const origin = process.env.INVESTOR_SITE_URL;
    if (!origin) return NextResponse.json({ error: "INVESTOR_SITE_URL is not configured." }, { status: 503 });

    const admin = createInvestorAdminClient();
    const { data: existingUser, error: listError } = await admin.auth.admin.listUsers({ page: 1, perPage: 1000 });
    if (listError) return NextResponse.json({ error: "Could not check existing accounts." }, { status: 503 });
    const existing = existingUser.users.find(candidate => candidate.email?.toLowerCase() === email);
    if (existing) {
      const { data: profile } = await admin.from("investor_profiles").select("onboarding_status").eq("user_id", existing.id).maybeSingle();
      if (profile) return NextResponse.json({ error: "This email already has an investor account. Use its existing invitation or account recovery." }, { status: 409 });
      return NextResponse.json({ error: "This email already has an authentication account. Contact the administrator before inviting it." }, { status: 409 });
    }

    const rawToken = randomBytes(32).toString("base64url");
    const tokenHash = createHash("sha256").update(rawToken).digest("hex");
    const investorReference = `FVG-I-${randomUUID().replaceAll("-", "").slice(0, 8).toUpperCase()}`;
    const redirectTo = invitationLink(origin, rawToken, "invite");
    const { data: generated, error: linkError } = await admin.auth.admin.generateLink({ type: "invite", email, options: { redirectTo, data: { full_name: fullName || "" } } });
    if (linkError || !generated.user) return NextResponse.json({ error: "Could not create a private invitation link." }, { status: 409 });

    const { error: roleError } = await admin.auth.admin.updateUserById(generated.user.id, { app_metadata: { ...generated.user.app_metadata, investment_role: "investor" } });
    if (roleError) return NextResponse.json({ error: "The invitation was created but its account role could not be initialized." }, { status: 500 });

    const invitationId = randomUUID();
    const { error: invitationError } = await admin.from("investor_invitations").insert({
      id: invitationId, auth_user_id: generated.user.id, recipient_email: email,
      recipient_name: fullName || null, expected_amount_minor: expectedAmountMinor,
      invitation_token_hash: tokenHash, expires_at: expiresAt.toISOString(), status: "invited",
      internal_notes: internalNotes || null, created_by: user.id, project_terms_id: projectTermsId
    });
    if (invitationError) return NextResponse.json({ error: "Could not save the invitation record." }, { status: 409 });

    const { error: profileError } = await admin.from("investor_profiles").insert({
      user_id: generated.user.id, investor_reference: investorReference, full_name: fullName || "Investor",
      account_status: "suspended", onboarding_status: "invited"
    });
    if (profileError) return NextResponse.json({ error: "The invitation is recorded but the onboarding profile could not be initialized." }, { status: 500 });

    await admin.from("admin_audit_logs").insert({
      actor_id: user.id, actor_role: "admin", action: "create_investor_invitation", affected_table: "investor_invitations",
      affected_record_id: generated.user.id,
      new_state: { investor_reference: investorReference, expected_amount_minor: expectedAmountMinor, expires_at: expiresAt.toISOString(), project_terms_id: projectTermsId }
    });
    const callback = new URL("/auth/callback", origin);
    callback.searchParams.set("token_hash", generated.properties.hashed_token);
    callback.searchParams.set("type", "invite");
    callback.searchParams.set("next", `/investment/invite/${encodeURIComponent(rawToken)}`);
    return NextResponse.json({ userId: generated.user.id, investorReference, invitationId, invitationLink: callback.toString(), expiresAt: expiresAt.toISOString() }, { status: 201, headers: { "Cache-Control": "private, no-store" } });
  } catch {
    return NextResponse.json({ error: "Investor backend is not configured." }, { status: 503 });
  }
}
