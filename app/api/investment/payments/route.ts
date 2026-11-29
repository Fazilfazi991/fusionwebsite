import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { createInvestorServerClient } from "@/lib/supabase/investor-server";

export async function POST(request: Request) {
  try {
    const supabase = await createInvestorServerClient();
    const { data: { user }, error: authError } = await supabase.auth.getUser();
    if (authError || !user) return NextResponse.json({ error: "Sign in required." }, { status: 401 });
    const form = await request.formData();
    const amount = String(form.get("amount") ?? "");
    if (!/^\d{1,9}(\.\d{1,2})?$/.test(amount)) return NextResponse.json({ error: "Enter a valid amount." }, { status: 400 });
    const [whole, fraction = ""] = amount.split(".");
    const amountMinor = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
    if (!Number.isSafeInteger(amountMinor) || amountMinor < 100000 || amountMinor > 100000000000) return NextResponse.json({ error: "Demo submissions must be between ₹1,000 and ₹1,000,000,000." }, { status: 400 });
    const utrReference = String(form.get("utr") || "").trim().toUpperCase();
    if (!/^[A-Z0-9][A-Z0-9/-]{5,63}$/.test(utrReference)) {
      return NextResponse.json({ error: "Enter a valid test UTR or transaction reference (6–64 letters, numbers, / or -)." }, { status: 400 });
    }
    const idempotencyKey = String(form.get("idempotencyKey") || "");
    if (!/^[0-9a-f-]{36}$/i.test(idempotencyKey)) return NextResponse.json({ error: "Invalid request reference." }, { status: 400 });
    const file = form.get("screenshot");
    let screenshotPath: string | null = null;
    if (file instanceof File && file.size > 0) {
      if (file.size > 5 * 1024 * 1024) return NextResponse.json({ error: "Demo screenshot must be smaller than 5 MB." }, { status: 400 });
      const signatures: Record<string, (bytes: Uint8Array) => boolean> = {
        "application/pdf": bytes => bytes.length >= 5 && bytes[0]===37 && bytes[1]===80 && bytes[2]===68 && bytes[3]===70 && bytes[4]===45,
        "image/png": bytes => bytes.length >= 8 && [137,80,78,71,13,10,26,10].every((v,i)=>bytes[i]===v),
        "image/jpeg": bytes => bytes.length >= 3 && bytes[0]===255 && bytes[1]===216 && bytes[2]===255,
        "image/webp": bytes => bytes.length >= 12 && bytes[0]===82 && bytes[1]===73 && bytes[2]===70 && bytes[3]===70 && bytes[8]===87 && bytes[9]===69 && bytes[10]===66 && bytes[11]===80
      };
      const bytes = new Uint8Array(await file.arrayBuffer());
      if (!signatures[file.type]?.(bytes)) return NextResponse.json({ error: "Choose a valid PDF, JPEG, PNG or WEBP sample file." }, { status: 400 });
      const extension = file.type === "application/pdf" ? "pdf" : file.type === "image/jpeg" ? "jpg" : file.type === "image/png" ? "png" : "webp";
      screenshotPath = `${user.id}/submissions/${randomUUID()}.${extension}`;
      const { error: uploadError } = await supabase.storage.from("investor-private").upload(screenshotPath, bytes, { contentType: file.type, upsert: false });
      if (uploadError) return NextResponse.json({ error: "Could not securely upload the sample file." }, { status: 400 });
    }
    const { data, error } = await supabase.from("payment_submissions").insert({
      user_id: user.id, amount_minor: amountMinor, synthetic_reference: utrReference,
      idempotency_key: idempotencyKey, screenshot_path: screenshotPath, status: "submitted", environment: "sandbox"
    }).select("id,user_id,amount_minor,synthetic_reference,status,created_at").single();
    if (error?.code === "23505") {
      const { data: existing, error: existingError } = await supabase.from("payment_submissions").select("id,user_id,amount_minor,synthetic_reference,status,created_at").eq("user_id", user.id).eq("idempotency_key", idempotencyKey).maybeSingle();
      if (!existingError && existing) {
        if (screenshotPath) await supabase.storage.from("investor-private").remove([screenshotPath]);
        return NextResponse.json(existing, { status: 200 });
      }
      if (screenshotPath) await supabase.storage.from("investor-private").remove([screenshotPath]);
      return NextResponse.json({ error: "That UTR or transaction reference has already been submitted." }, { status: 409 });
    }
    if (error || !data) {
      if (screenshotPath) await supabase.storage.from("investor-private").remove([screenshotPath]);
      return NextResponse.json({ error: "Could not save the demo submission." }, { status: 400 });
    }
    return NextResponse.json(data, { status: 201, headers: { "Cache-Control": "private, no-store" } });
  } catch {
    return NextResponse.json({ error: "Investor backend is not configured." }, { status: 503 });
  }
}
