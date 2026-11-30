import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { createInvestorAdminClient, createInvestorServerClient } from "@/lib/supabase/investor-server";

export async function POST(request: Request) {
  try {
    const session = await createInvestorServerClient();
    const { data: { user } } = await session.auth.getUser();
    if (!user || !user.email_confirmed_at || user.app_metadata?.investment_role === "admin") return NextResponse.json({ error: "Sign in required." }, { status: 401 });
    const admin = createInvestorAdminClient();
    const { data: invitation } = await admin.from("investor_invitations").select("id").eq("auth_user_id", user.id).maybeSingle();
    if (!invitation) return NextResponse.json({ error: "Invitation unavailable." }, { status: 403 });
    const form = await request.formData();
    const amount = String(form.get("amount") || "");
    const reference = String(form.get("utr") || "").trim().toUpperCase();
    const idempotencyKey = String(form.get("idempotencyKey") || "");
    if (!/^\d{1,10}(\.\d{1,2})?$/.test(amount) || (reference && !/^[A-Z0-9][A-Z0-9/-]{5,63}$/.test(reference)) || !/^[0-9a-f-]{36}$/i.test(idempotencyKey)) return NextResponse.json({ error: "Enter a valid amount and, if provided, a valid test UTR." }, { status: 400 });
    const [whole, fraction = ""] = amount.split(".");
    const minor = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
    if (!Number.isSafeInteger(minor) || minor < 100000 || minor > 100000000000) return NextResponse.json({ error: "Enter an amount between ₹1,000 and ₹1,000,000,000." }, { status: 400 });
    const file = form.get("screenshot");
    if (!reference && (!(file instanceof File) || !file.size)) return NextResponse.json({ error: "Provide a test reference or a sample image." }, { status: 400 });
    const { data: existing } = await session.from("payment_submissions").select("id").eq("user_id", user.id).eq("idempotency_key", idempotencyKey).maybeSingle();
    if (existing) return NextResponse.json({ status: "payment_verification_pending" }, { status: 200, headers: { "Cache-Control": "private, no-store" } });
    let path: string | null = null;
    if (file instanceof File && file.size) {
      if (file.size > 5 * 1024 * 1024) return NextResponse.json({ error: "Sample file must be under 5 MB." }, { status: 400 });
      const bytes = new Uint8Array(await file.arrayBuffer());
      const png = file.type === "image/png" && [137,80,78,71,13,10,26,10].every((v,i) => bytes[i] === v);
      const jpg = file.type === "image/jpeg" && bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255;
      if (!png && !jpg) return NextResponse.json({ error: "Choose a sample PNG or JPEG." }, { status: 400 });
      path = `${user.id}/submissions/${randomUUID()}.${png ? "png" : "jpg"}`;
      const { error } = await admin.storage.from("investor-private").upload(path, bytes, { contentType: file.type, upsert: false });
      if (error) return NextResponse.json({ error: "Could not upload sample file." }, { status: 503 });
    }
    const { data: submissionId, error } = await session.rpc("submit_onboarding_payment", { p_invitation_id: invitation.id, p_amount_minor: minor, p_reference: reference || null, p_idempotency_key: idempotencyKey, p_screenshot_path: path });
    if (error) {
      if (path) {
        const { data: saved, error: lookupError } = await admin.from("payment_submissions").select("screenshot_path").eq("user_id", user.id).eq("idempotency_key", idempotencyKey).maybeSingle();
        // A returned PostgreSQL error means the insert rolled back. For ambiguous
        // transport failures, preserve the upload until its state can be checked.
        const rolledBack = typeof error.code === "string" && /^[0-9A-Z]{5}$/.test(error.code);
        if (!lookupError && ((saved && saved.screenshot_path !== path) || (!saved && rolledBack))) await admin.storage.from("investor-private").remove([path]);
      }
      return NextResponse.json({ error: error.code === "23505" ? "This test UTR has already been submitted." : "Submission could not be saved. Check the amount and invitation status." }, { status: 409 });
    }
    if (path && submissionId) {
      const { data: saved, error: lookupError } = await admin.from("payment_submissions").select("screenshot_path").eq("id", submissionId).eq("user_id", user.id).maybeSingle();
      if (!lookupError && saved && saved.screenshot_path !== path) await admin.storage.from("investor-private").remove([path]);
    }
    return NextResponse.json({ status: "payment_verification_pending" }, { status: 201, headers: { "Cache-Control": "private, no-store" } });
  } catch { return NextResponse.json({ error: "Submission unavailable." }, { status: 503 }); }
}
