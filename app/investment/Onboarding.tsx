"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import Image from "next/image";
import styles from "./onboarding.module.css";

type Data = { status: string; name: string; mobile: string | null; email: string; identityType: string | null; maskedIdentity: string | null; expectedAmountMinor: number | null; invitationStatus: string; expired: boolean; payment: { amountMinor: number; reference: string; status: string; createdAt: string } | null };
const money = (minor: number) => new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR" }).format(minor / 100);
const maskEmail = (s: string) => { const [name, domain] = s.split("@"); return `${name.slice(0, 1)}•••@${domain}`; };
const maskMobile = (s: string | null) => s ? `••••${s.slice(-4)}` : "—";

export default function Onboarding({ pending = false }: { pending?: boolean }) {
  const router = useRouter();
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState("");
  const [step, setStep] = useState<"welcome" | "details">("welcome");
  const [busy, setBusy] = useState(false);
  const key = useRef<string | null>(null);
  const refresh = useCallback(async () => {
    try {
      const response = await fetch("/api/investment/onboarding", { cache: "no-store" });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error);
      setData(result);
      if (result.status === "active") router.replace("/investment/dashboard");
    } catch (e) { setError(e instanceof Error ? e.message : "Unable to load onboarding."); }
  }, [router]);
  useEffect(() => { const invite = new URLSearchParams(window.location.search).get("invite"); if (invite && /^[A-Za-z0-9_-]{43}$/.test(invite)) sessionStorage.setItem("fusion-onboarding-invite", invite); const initial = setTimeout(() => { void refresh(); }, 0); const timer = setInterval(() => { void refresh(); }, 30000); return () => { clearTimeout(initial); clearInterval(timer); }; }, [refresh]);
  const details = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault(); setBusy(true); setError("");
    try {
      const form = Object.fromEntries(new FormData(e.currentTarget));
      const invite = new URLSearchParams(window.location.search).get("invite") || sessionStorage.getItem("fusion-onboarding-invite") || "";
      if (data?.status === "invited" && !invite) throw new Error("Please reopen your original private invitation link to continue.");
      const response = await fetch("/api/investment/onboarding", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...form, invite }) });
      const result = await response.json(); if (!response.ok) throw new Error(result.error);
      sessionStorage.removeItem("fusion-onboarding-invite"); window.history.replaceState(null, "", "/investment/onboarding"); await refresh();
    } catch (err) { setError(err instanceof Error ? err.message : "Could not save details."); } finally { setBusy(false); }
  };
  const payment = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault(); setBusy(true); setError("");
    try {
      const form = new FormData(e.currentTarget); key.current ||= crypto.randomUUID(); form.set("idempotencyKey", key.current);
      const response = await fetch("/api/investment/onboarding/payment", { method: "POST", body: form });
      const result = await response.json(); if (!response.ok) throw new Error(result.error);
      router.push("/investment/verification-pending");
    } catch (err) { setError(err instanceof Error ? err.message : "Could not submit details."); } finally { setBusy(false); }
  };
  const invalid = data && (data.expired || ["revoked", "expired"].includes(data.invitationStatus));
  const waiting = pending || data?.status === "payment_verification_pending";
  const progress = waiting ? 4 : data?.status === "details_submitted" ? 3 : step === "details" || data?.status === "correction_required" ? 2 : 1;
  return <main className={styles.page}><header className={styles.header}><Image src="/fusion-ventures-logo.webp" width={640} height={176} alt="Fusion Ventures Global" className={styles.brandLogo}/></header><div className={styles.progress} role="progressbar" aria-label="Onboarding progress" aria-valuemin={1} aria-valuemax={4} aria-valuenow={progress}>{[1,2,3,4].map(n => <span key={n} className={n <= progress ? styles.progressActive : ""}/>)}</div><section className={styles.card}>
    <p className={styles.eyebrow}>PRIVATE INVESTOR ONBOARDING · SANDBOX</p>
    {error && <p className={styles.error} role="alert">{error}</p>}
    {!data && !error && <p>Loading your invitation…</p>}
    {invalid && <><h1>Invitation unavailable</h1><p>This invitation has expired or was revoked. Please contact the administrator for a new invitation.</p></>}
    {data && !invalid && waiting && <><h1>Payment verification under process</h1><p>Your payment details have been submitted successfully. Access to your dashboard will be enabled after verification.</p><dl><dt>Applicant</dt><dd>{data.name}</dd><dt>Mobile</dt><dd>{maskMobile(data.mobile)}</dd><dt>Email</dt><dd>{maskEmail(data.email)}</dd><dt>Submitted amount</dt><dd>{data.payment ? money(data.payment.amountMinor) : "—"}</dd><dt>Test reference</dt><dd>{data.payment?.reference || "—"}</dd><dt>Submitted</dt><dd>{data.payment ? new Date(data.payment.createdAt).toLocaleDateString("en-IN") : "—"}</dd><dt>Status</dt><dd>Verification pending</dd></dl><button onClick={() => void refresh()}>Refresh status</button></>}
    {data && !invalid && !waiting && data.status === "verification_rejected" && <><h1>Submission not approved</h1><p>Please contact the administrator for help. Dashboard access remains unavailable.</p></>}
    {data && !invalid && !waiting && data.status === "invited" && step === "welcome" && <><h1>Welcome to Fusion Ventures Global</h1><p>Complete your details and submit a sample payment record for manual review. This sandbox does not collect funds.</p><button onClick={() => setStep("details")}>Continue</button></>}
    {data && !invalid && !waiting && ((data.status === "invited" && step === "details") || data.status === "correction_required") && <><h1>{data.status === "correction_required" ? "Correction requested" : "Your details"}</h1><p>Use synthetic identity information only. Enter a test identifier beginning with TEST-.</p><form onSubmit={details}><label>Full name<input name="name" defaultValue={data.name === "Investor" ? "" : data.name} minLength={2} maxLength={120} required/></label><label>Mobile number<input name="mobile" defaultValue={data.mobile || ""} required/></label><label>Email address<input value={data.email} readOnly/></label><label>Identification type<select name="identityType" defaultValue={data.identityType || "PAN"}><option>PAN</option><option>Aadhaar</option></select></label><label>Synthetic identifier<input name="identity" placeholder="TEST-1234" pattern="TEST-[A-Za-z0-9]{4,12}" title="Use TEST- followed by 4 to 12 letters or numbers, for example TEST-1234." aria-describedby="synthetic-id-help" required/><small id="synthetic-id-help">Sandbox only: enter TEST- followed by 4–12 letters or numbers, such as TEST-1234. Do not enter a real ID.</small></label>{data.status === "invited" && <><label>Choose a password<input name="password" type="password" autoComplete="new-password" minLength={8} maxLength={128} required/></label><label>Confirm password<input name="confirmPassword" type="password" autoComplete="new-password" minLength={8} maxLength={128} required/></label></>}<button disabled={busy}>Save and continue</button></form></>}
    {data && !invalid && !waiting && data.status === "details_submitted" && <><h1>Submit a test payment record</h1><p>Sandbox only. No payment is requested or collected. Use a sample UTR and optional sample screenshot.</p><div className={styles.qr} aria-label="Non-payable sample QR placeholder">SAMPLE<br/>NOT PAYABLE</div><p>Beneficiary: Fusion Ventures Global (simulation)</p><form onSubmit={payment}><label>Amount (INR)<input name="amount" type="number" min="1000" max="1000000000" step="0.01" defaultValue={data.expectedAmountMinor ? data.expectedAmountMinor / 100 : ""} readOnly={data.expectedAmountMinor !== null} required/></label><label>Test UTR / transaction reference<input name="utr" minLength={6} maxLength={64} pattern="[A-Za-z0-9][A-Za-z0-9/-]{5,63}" required/></label><label>Sample screenshot (optional)<input name="screenshot" type="file" accept="image/png,image/jpeg"/></label><button disabled={busy}>Submit payment for verification</button></form></>}
  </section></main>;
}
