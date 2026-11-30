"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import Image from "next/image";
import styles from "./onboarding.module.css";

type Terms = { id: string; companyName: string; companyAddress: string | null; whatsappNumber?: string; profitShareBasisPoints: number; capitalSettlementTerms: string; minimumAmountMinor: number; periodDays: number; reviewed: boolean; reviewedAmountMinor: number | null };
type QRConfig = { beneficiaryLabel: string; instructionsMode: "test_reference" | "reference_or_image"; fixedAmountMinor: number | null; status: "disabled" | "sandbox"; imageKey: string };
type Data = { qrConfig: QRConfig | null; terms: Terms | null; status: string; applicationReference: string; name: string; mobile: string | null; address: string | null; email: string; identityType: string | null; maskedIdentity: string | null; expectedAmountMinor: number | null; invitationStatus: string; expired: boolean; payment: { amountMinor: number; reference: string; status: string; createdAt: string } | null };
const money = (minor: number) => new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR" }).format(minor / 100);
const maskEmail = (s: string) => { const [name, domain] = s.split("@"); return `${name.slice(0, 1)}•••@${domain}`; };
const maskMobile = (s: string | null) => s ? `••••${s.slice(-4)}` : "—";

export default function Onboarding({ pending = false, embedded = false, invitationToken }: { pending?: boolean; embedded?: boolean; invitationToken?: string }) {
  const router = useRouter();
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState("");
  const [step, setStep] = useState<"welcome" | "details">(embedded ? "details" : "welcome");
  const [paymentStep, setPaymentStep] = useState<"amount" | "payment">("amount");
  const [amount, setAmount] = useState(1000);
  const [busy, setBusy] = useState(false);
  const key = useRef<string | null>(null);
  const restored = useRef(false);
  const refresh = useCallback(async () => {
    try {
      const response = await fetch("/api/investment/onboarding", { cache: "no-store" });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error);
      setData(result);
      if (!restored.current) {
        restored.current = true;
        const savedAmount = result.terms?.reviewedAmountMinor;
        if (result.status === "details_submitted" && Number.isSafeInteger(savedAmount) && savedAmount > 0) {
          setAmount(savedAmount / 100);
          setPaymentStep("payment");
        } else if (result.expectedAmountMinor != null) setAmount(result.expectedAmountMinor / 100);
      }
      if (result.status === "active") router.replace("/investment/dashboard");
      return result;
    } catch (e) { setError(e instanceof Error ? e.message : "Unable to load onboarding."); return null; }
  }, [router]);
  useEffect(() => { const invite = new URLSearchParams(window.location.search).get("invite"); if (!embedded && invite && /^[A-Za-z0-9_-]{43}$/.test(invite)) sessionStorage.setItem("fusion-onboarding-invite", invite); const initial = setTimeout(() => { void refresh(); }, 0); const timer = setInterval(() => { void refresh(); }, 30000); return () => { clearTimeout(initial); clearInterval(timer); }; }, [refresh, embedded]);
  const details = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault(); setBusy(true); setError("");
    try {
      const form = Object.fromEntries(new FormData(e.currentTarget));
      const invite = invitationToken || new URLSearchParams(window.location.search).get("invite") || sessionStorage.getItem("fusion-onboarding-invite") || "";
      if (data?.status === "invited" && !invite) throw new Error("Please reopen your original private invitation link to continue.");
      const response = await fetch("/api/investment/onboarding", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...form, invite }) });
      const result = await response.json(); if (!response.ok) throw new Error(result.error);
      sessionStorage.removeItem("fusion-onboarding-invite"); if (!embedded) window.history.replaceState(null, "", "/investment/onboarding"); await refresh();
    } catch (err) { setError(err instanceof Error ? err.message : "Could not save details."); } finally { setBusy(false); }
  };
  const reviewTerms = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault(); if (!data?.terms) return;
    const value = Number(new FormData(e.currentTarget).get("amount"));
    const minor = Math.round(value * 100);
    if (!Number.isFinite(value) || !Number.isSafeInteger(minor) || minor < data.terms.minimumAmountMinor || minor > 100000000000) { setError(`The sandbox amount must be at least ${money(data.terms.minimumAmountMinor)}.`); return; }
    if (data.qrConfig?.fixedAmountMinor != null && minor !== data.qrConfig.fixedAmountMinor) { setError(`The configured sandbox amount is ${money(data.qrConfig.fixedAmountMinor)}. If your invitation amount differs, contact the administrator.`); return; }
    setBusy(true); setError("");
    try { const response = await fetch("/api/investment/onboarding", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "review_terms", projectTermsId: data.terms.id, amountMinor: minor, acknowledged: true }) }); const result = await response.json(); if (!response.ok) throw new Error(result.error); const updated = await refresh(); if (!updated || updated.terms?.reviewedAmountMinor !== minor) throw new Error("The reviewed amount changed or could not be confirmed. Please review it again."); setAmount(value); setPaymentStep("payment"); } catch (err) { setError(err instanceof Error ? err.message : "Could not record review."); } finally { setBusy(false); }
  };
  const payment = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault(); setBusy(true); setError("");
    try {
      const form = new FormData(e.currentTarget); key.current ||= crypto.randomUUID(); form.set("idempotencyKey", key.current);
      const response = await fetch("/api/investment/onboarding/payment", { method: "POST", body: form });
      const result = await response.json(); if (!response.ok) throw new Error(result.error);
      if (embedded) await refresh(); else router.push("/investment/verification-pending");
    } catch (err) { setError(err instanceof Error ? err.message : "Could not submit details."); } finally { setBusy(false); }
  };
  const invalid = data && (data.expired || ["revoked", "expired"].includes(data.invitationStatus));
  const waiting = data ? data.status === "payment_verification_pending" : pending;
  const progress = waiting ? 4 : data?.status === "details_submitted" ? paymentStep === "payment" ? 3 : 2 : 1;
  return <main className={`${styles.page} ${embedded ? styles.embedded : ""}`}>{!embedded && <header className={styles.header}><Image src="/fusion-ventures-logo.webp" width={640} height={176} alt="Fusion Ventures Global" className={styles.brandLogo}/></header>}<div className={styles.progress} role="progressbar" aria-label="Onboarding progress" aria-valuemin={1} aria-valuemax={4} aria-valuenow={progress}>{[1,2,3,4].map(n => <span key={n} className={n <= progress ? styles.progressActive : ""}/>)}</div><section key={progress} className={styles.card}>
    <p className={styles.eyebrow}>PRIVATE INVESTOR ONBOARDING · SANDBOX</p>
    {error && <p className={styles.error} role="alert">{error}</p>}
    {!data && !error && <p>Loading your invitation…</p>}
    {invalid && <><h1>Invitation unavailable</h1><p>This invitation has expired or was revoked. Please contact the administrator for a new invitation.</p></>}
    {data && !invalid && waiting && <><h1>Payment verification under process</h1><p>Your application has been submitted successfully. Our team will review your details and contact you through WhatsApp regarding account activation.</p><dl><dt>Applicant</dt><dd>{data.name}</dd><dt>Application reference</dt><dd>{data.applicationReference}</dd><dt>Mobile</dt><dd>{maskMobile(data.mobile)}</dd><dt>Email</dt><dd>{maskEmail(data.email)}</dd><dt>Submitted amount</dt><dd>{data.payment ? money(data.payment.amountMinor) : "—"}</dd><dt>Test reference</dt><dd>{data.payment?.reference || "—"}</dd><dt>Submitted</dt><dd>{data.payment ? new Date(data.payment.createdAt).toLocaleDateString("en-IN") : "—"}</dd><dt>Status</dt><dd>Verification pending</dd></dl><button onClick={() => void refresh()}>Refresh status</button><a className={styles.supportLink} href={`https://wa.me/${(data.terms?.whatsappNumber || "917012923674").replace(/\D/g, "")}?text=${encodeURIComponent(`Hello, I have submitted my Fusion Ventures application. My application reference is ${data.applicationReference}. Please help me with the verification status.`)}`} target="_blank" rel="noreferrer">Contact support on WhatsApp</a></>}
    {data && !invalid && !waiting && data.status === "verification_rejected" && <><h1>Submission not approved</h1><p>Please contact the administrator for help. Dashboard access remains unavailable.</p></>}
    {data && !invalid && !waiting && data.status === "invited" && step === "welcome" && <><h1>Welcome to Fusion Ventures Global</h1><p>Complete your details and submit a sample payment record for manual review. This sandbox does not collect funds.</p><button onClick={() => setStep("details")}>Continue</button></>}
    {data && !invalid && !waiting && ((data.status === "invited" && step === "details") || data.status === "correction_required") && <><h1>{data.status === "correction_required" ? "Correction requested" : "Your details"}</h1><p>Use synthetic identity information only. Enter a test identifier beginning with TEST-.</p><form onSubmit={details}><label>Full name<input name="name" defaultValue={data.name === "Investor" ? "" : data.name} minLength={2} maxLength={120} required/></label><label>Mobile number<input name="mobile" defaultValue={data.mobile || ""} required/></label><label>Sample address<input name="address" defaultValue={data.address || ""} minLength={5} maxLength={500} autoComplete="off" required/><small>Sandbox only: use a synthetic address.</small></label><label>Email address<input value={data.email} readOnly/></label><label>Identification type<select name="identityType" defaultValue={data.identityType || "PAN"}><option>PAN</option><option>Aadhaar</option></select></label><label>Synthetic identifier<input name="identity" placeholder="TEST-1234" pattern="TEST-[A-Za-z0-9]{4,12}" title="Use TEST- followed by 4 to 12 letters or numbers, for example TEST-1234." aria-describedby="synthetic-id-help" required/><small id="synthetic-id-help">Sandbox only: enter TEST- followed by 4–12 letters or numbers, such as TEST-1234. Do not enter a real ID.</small></label>{data.status === "invited" && <><label>Choose a password<input name="password" type="password" autoComplete="new-password" minLength={8} maxLength={128} required/></label><label>Confirm password<input name="confirmPassword" type="password" autoComplete="new-password" minLength={8} maxLength={128} required/></label></>}<button disabled={busy}>Save and continue</button></form></>}
    {data && !invalid && !waiting && data.status === "details_submitted" && !data.terms && <><h1>Investment terms unavailable</h1><p>The investment terms are not configured. Please contact the administrator.</p></>}
    {data && !invalid && !waiting && data.status === "details_submitted" && data.terms && paymentStep === "amount" && <><h1>Choose an amount</h1><p>Sandbox only. No money is collected.</p><form onSubmit={reviewTerms}><label>Amount (INR)<input name="amount" type="number" inputMode="decimal" min={data.terms.minimumAmountMinor / 100} max="1000000000" step="0.01" value={data.expectedAmountMinor !== null ? data.expectedAmountMinor / 100 : amount} onChange={event => setAmount(Number(event.target.value))} readOnly={data.expectedAmountMinor !== null} required/></label>{data.expectedAmountMinor === null && <div className={styles.amountChips}>{[1000,5000,10000,25000,50000].map(n => <button type="button" key={n} onClick={() => setAmount(n)}>{money(n * 100)}</button>)}</div>}<div className={styles.terms}><b>Investment terms</b><span>{data.terms.companyName} · {data.terms.periodDays} days</span><span>{data.terms.profitShareBasisPoints / 100}% of actual distributable net profit, subject to approved allocation terms.</span><span>Capital settlement: {data.terms.capitalSettlementTerms}</span><span>No fixed or guaranteed profit. Capital can be at risk.</span></div><a className={styles.supportLink} href="/api/investment/onboarding/agreement" target="_blank" rel="noreferrer">Preview sample agreement PDF</a><label className={styles.acknowledge}><input type="checkbox" required/> I have reviewed these sandbox terms and the sample agreement. This is not a signature or real payment.</label><button disabled={busy}>{busy ? "Saving…" : "Continue to payment"}</button></form></>}
    {data && !invalid && !waiting && data.status === "details_submitted" && paymentStep === "payment" && data.terms?.reviewedAmountMinor !== Math.round(amount * 100) && <><h1>Review needed</h1><p>The reviewed amount has changed. Please choose the amount and review the investment terms again.</p><button onClick={() => setPaymentStep("amount")}>Review amount</button></>}
    {data && !invalid && !waiting && data.status === "details_submitted" && data.terms?.reviewed && data.terms.reviewedAmountMinor === Math.round(amount * 100) && paymentStep === "payment" && <><h1>Submit a test payment record</h1><p>Sandbox only. No payment is requested or collected. Provide a sample UTR, a sample screenshot, or both. A missing reference must be corrected before approval.</p><div className={styles.qr}><Image src="/sandbox-not-payable-qr.svg" alt="Non-payable sandbox demonstration QR code" width={150} height={150} unoptimized/><strong>DEMO ONLY · NOT PAYABLE</strong></div><p>Beneficiary: {data.qrConfig?.beneficiaryLabel || "Not configured"} (simulation)</p>{data.qrConfig && <p>{data.qrConfig.instructionsMode === "test_reference" ? "Enter a sample test reference, or attach a sample image." : "Attach a sample image, enter a sample test reference, or provide both."}</p>}{(!data.qrConfig || data.qrConfig.status !== "sandbox") && <p className={styles.error} role="alert">Sandbox payment submissions are currently unavailable. Contact the administrator.</p>}<form onSubmit={payment}><label>Amount (INR)<input name="amount" type="number" value={amount} readOnly required/></label><label>Test UTR / transaction reference (optional if you attach a sample image)<input name="utr" minLength={6} maxLength={64} pattern="[A-Za-z0-9][A-Za-z0-9/-]{5,63}"/></label><label>Sample screenshot (optional if you provide a test UTR)<input name="screenshot" type="file" accept="image/png,image/jpeg"/></label><button disabled={busy || !data.qrConfig || data.qrConfig.status !== "sandbox"}>Submit payment for verification</button><button type="button" className={styles.back} onClick={() => setPaymentStep("amount")}>Back to amount</button></form></>}
  </section></main>;
}
