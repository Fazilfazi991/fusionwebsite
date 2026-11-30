import { createHash, createHmac, randomBytes, randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { createInvestorAdminClient } from "@/lib/supabase/investor-server";

const headers = { "Cache-Control": "private, no-store" };
const generic = () => NextResponse.json({ status: "email_verification_pending" }, { status: 202, headers });

export async function POST(request: Request) {
  try {
    const siteUrl = process.env.INVESTOR_SITE_URL;
    const secret = process.env.INVESTOR_SUPABASE_SECRET_KEY;
    if (!siteUrl || !secret) return NextResponse.json({ error: "Registration is unavailable." }, { status: 503, headers });
    const origin = request.headers.get("origin");
    if (!origin || new URL(origin).origin !== new URL(siteUrl).origin) return NextResponse.json({ error: "Invalid request origin." }, { status: 403, headers });
    const declaredLength = Number(request.headers.get("content-length") || "0");
    if (declaredLength > 8192 || !(request.headers.get("content-type") || "").startsWith("application/json")) return NextResponse.json({ error: "Invalid request." }, { status: 400, headers });
    const raw = await request.text();
    if (Buffer.byteLength(raw, "utf8") > 8192) return NextResponse.json({ error: "Invalid request." }, { status: 400, headers });
    const body = JSON.parse(raw);
    const email = String(body.email || "").trim().toLowerCase();
    const name = String(body.name || "").trim();
    const mobile = String(body.mobile || "").trim();
    const address = String(body.address || "").trim();
    const identityType = String(body.identityType || "");
    const identity = String(body.identity || "").trim().toUpperCase();
    if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || name.length < 2 || name.length > 120 || address.length < 5 || address.length > 500 || !/^\+?[0-9 -]{7,20}$/.test(mobile) || !["PAN", "Aadhaar"].includes(identityType) || !/^TEST-[A-Z0-9]{4,12}$/.test(identity)) {
      return NextResponse.json({ error: "Enter a valid email, name, sample address, mobile number and synthetic identity in the format TEST-XXXX." }, { status: 400, headers });
    }
    const admin = createInvestorAdminClient();
    // Vercel supplies this forwarding header; global and email buckets still
    // enforce limits if a client IP is unavailable.
    const ip = request.headers.get("x-vercel-forwarded-for")?.split(",")[0]?.trim() || "unknown";
    const keyedHash = (value: string) => createHmac("sha256", secret).update(value).digest("hex");
    const { data: allowed, error: limitError } = await admin.rpc("consume_investor_registration_limit", { p_buckets: [`global:${keyedHash("global")}`, `ip:${keyedHash(ip)}`, `email:${keyedHash(email)}`] });
    if (limitError) return NextResponse.json({ error: "Registration is unavailable." }, { status: 503, headers });
    if (!allowed) return NextResponse.json({ error: "Too many attempts. Please try again later." }, { status: 429, headers: { ...headers, "Retry-After": "900" } });

    const { data: terms, error: termsError } = await admin.from("sandbox_global_terms").select("id").order("version", { ascending: false }).limit(1).maybeSingle();
    if (termsError || !terms) return NextResponse.json({ error: "Sandbox terms are not configured." }, { status: 503, headers });

    const { data: created, error: createError } = await admin.auth.admin.createUser({ email, email_confirm: false, app_metadata: { investment_role: "investor" } });
    if (createError || !created.user) {
      // Only resend to an existing unverified applicant created by this route.
      // Responses remain indistinguishable for existing accounts.
      const { data: previous } = await admin.from("investor_invitations").select("auth_user_id").eq("recipient_email", email).eq("self_registered", true).maybeSingle();
      if (previous) {
        const { data: prior } = await admin.auth.admin.getUserById(previous.auth_user_id);
        if (prior.user && !prior.user.email_confirmed_at) await admin.auth.admin.inviteUserByEmail(email, { redirectTo: `${new URL(siteUrl).origin}/auth/verify` });
      }
      return generic();
    }
    const tokenHash = createHash("sha256").update(randomBytes(32)).digest("hex");
    const reference = `FVG-I-${randomUUID().replaceAll("-", "").slice(0, 8).toUpperCase()}`;
    const { error: setupError } = await admin.rpc("initialize_common_investor_application", {
      p_user_id: created.user.id, p_email: email, p_name: name, p_mobile: mobile, p_address: address,
      p_identity_type: identityType, p_masked_identity: `TEST-••••${identity.slice(-4)}`, p_reference: reference, p_token_hash: tokenHash
    });
    if (setupError) {
      await admin.auth.admin.deleteUser(created.user.id);
      return NextResponse.json({ error: "Registration is unavailable." }, { status: 503, headers });
    }
    const { error: deliveryError } = await admin.auth.admin.inviteUserByEmail(email, { redirectTo: `${new URL(siteUrl).origin}/auth/verify` });
    // Keep the pending application so the applicant can safely retry delivery.
    if (deliveryError) console.error("Investor verification email delivery failed.");
    return generic();
  } catch {
    return NextResponse.json({ error: "Registration is unavailable." }, { status: 503, headers });
  }
}
