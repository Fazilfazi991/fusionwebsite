"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import Image from "next/image";
import Link from "next/link";
import styles from "./onboarding.module.css";

type Terms = { id: string; companyName: string; companyAddress: string | null; whatsappNumber?: string; profitShareBasisPoints: number; capitalSettlementTerms: string; minimumAmountMinor: number; periodDays: number; reviewed: boolean; reviewedAmountMinor: number | null };
type QRConfig = { beneficiaryLabel: string; instructionsMode: "test_reference" | "reference_or_image"; fixedAmountMinor: number | null; status: "disabled" | "sandbox"; imageKey: string };
type Data = { qrConfig: QRConfig | null; terms: Terms | null; status: string; applicationReference: string; name: string; mobile: string | null; address: string | null; email: string; identityType: string | null; maskedIdentity: string | null; expectedAmountMinor: number | null; invitationStatus: string; expired: boolean; payment: { amountMinor: number; reference: string; status: string; createdAt: string } | null };
const money = (minor: number) => new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR" }).format(minor / 100);
const maskEmail = (s: string) => { const [name, domain] = s.split("@"); return `${name.slice(0, 1)}•••@${domain}`; };
const maskMobile = (s: string | null) => s ? `••••${s.slice(-4)}` : "—";

export default function Onboarding({ pending = false, embedded = false }: { pending?: boolean; embedded?: boolean }) {
  const router = useRouter();
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState("");
  const [paymentStep, setPaymentStep] = useState<"amount" | "payment">("amount");
  const [amount, setAmount] = useState(1000);
  const [busy, setBusy] = useState(false);
  const [needsRegistration, setNeedsRegistration] = useState(false);
  const key = useRef<string | null>(null);
  const restored = useRef(false);
  const refresh = useCallback(async (expectedEmail?: string) => {
    try {
      const response = await fetch("/api/investment/onboarding", { cache: "no-store" });
      const result = await response.json();
      if (response.status === 401) { setNeedsRegistration(true); setData(null); setError(""); return null; }
      if (!response.ok) throw new Error(result.error);
      if (expectedEmail && (typeof result.email !== "string" || result.email.trim().toLowerCase() !== expectedEmail)) {
        setNeedsRegistration(true); setData(null); return null;
      }
      setNeedsRegistration(false);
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
  useEffect(() => { const initial = setTimeout(() => { void refresh(); }, 0); const timer = setInterval(() => { void refresh(); }, 30000); return () => { clearTimeout(initial); clearInterval(timer); }; }, [refresh]);
  const register = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault(); setBusy(true); setError("");
    try {
      const form = Object.fromEntries(new FormData(e.currentTarget));
      if (form.password !== form.confirmPassword) throw new Error("Passwords must match.");
      const response = await fetch("/api/investment/register", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(form) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Could not start your application. Please try again.");
      const application = await refresh(String(form.email || "").trim().toLowerCase());
      if (!application) throw new Error("Could not continue. Check your details or sign in.");
    } catch (err) { setError(err instanceof Error ? err.message : "Could not start your application."); } finally { setBusy(false); }
  };
  const setPassword = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault(); setBusy(true); setError("");
    try {
      const form = Object.fromEntries(new FormData(e.currentTarget));
      if (form.password !== form.confirmPassword) throw new Error("Passwords must match.");
      const response = await fetch("/api/investment/onboarding", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "set_password", ...form }) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Could not set your password.");
      await refresh();
    } catch (err) { setError(err instanceof Error ? err.message : "Could not set your password."); } finally { setBusy(false); }
  };
  const details = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault(); setBusy(true); setError("");
    try {
      const form = Object.fromEntries(new FormData(e.currentTarget));
      const response = await fetch("/api/investment/onboarding", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(form) });
      const result = await response.json(); if (!response.ok) throw new Error(result.error);
      if (!embedded) window.history.replaceState(null, "", "/investment/onboarding"); await refresh();
    } catch (err) { setError(err instanceof Error ? err.message : "Could not save details."); } finally { setBusy(false); }
  };
  const reviewTerms = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault(); if (!data?.terms) return;
    const value = Number(new FormData(e.currentTarget).get("amount"));
    const minor = Math.round(value * 100);
    if (!Number.isFinite(value) || !Number.isSafeInteger(minor) || minor < data.terms.minimumAmountMinor || minor > 100000000000) { setError(`The sandbox amount must be at least ${money(data.terms.minimumAmountMinor)}.`); return; }
    if (data.qrConfig?.fixedAmountMinor != null && minor !== data.qrConfig.fixedAmountMinor) { setError(`The configured sandbox amount is ${money(data.qrConfig.fixedAmountMinor)}. Contact the administrator if you need help.`); return; }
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
    {!data && !error && !needsRegistration && <p>Loading your application…</p>}
    {needsRegistration && <><h1>Your details</h1><p>Use synthetic identity information for this sandbox. Your email is not independently verified, and an administrator must review your application before dashboard access. No funds are collected.</p><form onSubmit={register}><label>Full name<input name="name" minLength={2} maxLength={120} autoComplete="name" required/></label><label>Email address<input name="email" type="email" autoComplete="email" maxLength={254} required/></label><label>Mobile number<input name="mobile" type="tel" autoComplete="tel" required/></label><label>Sample address<input name="address" minLength={5} maxLength={500} autoComplete="off" required/><small>Use a synthetic address for testing.</small></label><label>Identification type<select name="identityType" defaultValue="PAN"><option>PAN</option><option>Aadhaar</option></select></label><label>Synthetic identifier<input name="identity" placeholder="TEST-1234" pattern="TEST-[A-Za-z0-9]{4,12}" title="Use TEST- followed by 4 to 12 letters or numbers." required/><small>Use TEST- followed by 4–12 letters or numbers. Do not enter a real ID.</small></label><label>Choose a password<input name="password" type="password" autoComplete="new-password" minLength={8} maxLength={128} required/></label><label>Confirm password<input name="confirmPassword" type="password" autoComplete="new-password" minLength={8} maxLength={128} required/></label><button disabled={busy}>{busy ? "Creating account…" : "Continue"}</button></form><Link className={styles.supportLink} href="/investment/login">Already have an account? Sign in</Link></>}
    {invalid && <><h1>Application unavailable</h1><p>Please contact the administrator for help with your application.</p></>}
    {data && !invalid && waiting && <><h1>Payment verification under process</h1><p>Your application has been submitted successfully. Our team will review your details and contact you through WhatsApp regarding account activation.</p><dl><dt>Applicant</dt><dd>{data.name}</dd><dt>Application reference</dt><dd>{data.applicationReference}</dd><dt>Mobile</dt><dd>{maskMobile(data.mobile)}</dd><dt>Email</dt><dd>{maskEmail(data.email)}</dd><dt>Submitted amount</dt><dd>{data.payment ? money(data.payment.amountMinor) : "—"}</dd><dt>Test reference</dt><dd>{data.payment?.reference || "—"}</dd><dt>Submitted</dt><dd>{data.payment ? new Date(data.payment.createdAt).toLocaleDateString("en-IN") : "—"}</dd><dt>Status</dt><dd>Verification pending</dd></dl><button onClick={() => void refresh()}>Refresh status</button><a className={styles.supportLink} href={`https://wa.me/${(data.terms?.whatsappNumber || "917012923674").replace(/\D/g, "")}?text=${encodeURIComponent(`Hello, I have submitted my Fusion Ventures application. My application reference is ${data.applicationReference}. Please help me with the verification status.`)}`} target="_blank" rel="noreferrer">Contact support on WhatsApp</a></>}
    {data && !invalid && !waiting && data.status === "verification_rejected" && <><h1>Submission not approved</h1><p>Please contact the administrator for help. Dashboard access remains unavailable.</p></>}
    {data && !invalid && !waiting && data.status === "invited" && <><h1>Review your details</h1><p>Check and correct these sandbox details before choosing a password. Your email is not independently verified.</p><form onSubmit={setPassword}><label>Full name<input name="name" defaultValue={data.name === "Investor" ? "" : data.name} minLength={2} maxLength={120} required/></label><label>Email address<input type="email" value={data.email} readOnly/></label><label>Mobile number<input name="mobile" type="tel" defaultValue={data.mobile || ""} required/></label><label>Sample address<input name="address" defaultValue={data.address || ""} minLength={5} maxLength={500} autoComplete="off" required/></label><label>Identification type<select name="identityType" defaultValue={data.identityType || "PAN"}><option>PAN</option><option>Aadhaar</option></select></label><label>Synthetic identifier<input name="identity" placeholder="TEST-1234" pattern="TEST-[A-Za-z0-9]{4,12}" title="Use TEST- followed by 4 to 12 letters or numbers." required/><small>Re-enter a synthetic identifier. Do not enter a real ID.</small></label><label className={styles.acknowledge}><input type="checkbox" name="reviewedDetails" required/> I have reviewed and confirmed these details.</label><label>Choose a password<input name="password" type="password" autoComplete="new-password" minLength={8} maxLength={128} required/></label><label>Confirm password<input name="confirmPassword" type="password" autoComplete="new-password" minLength={8} maxLength={128} required/></label><button disabled={busy}>{busy ? "Saving…" : "Save and continue"}</button></form></>}
    {data && !invalid && !waiting && data.status === "correction_required" && <><h1>Correction requested</h1><p>Use synthetic identity information only. Enter a test identifier beginning with TEST-.</p><form onSubmit={details}><label>Full name<input name="name" defaultValue={data.name === "Investor" ? "" : data.name} minLength={2} maxLength={120} required/></label><label>Mobile number<input name="mobile" defaultValue={data.mobile || ""} required/></label><label>Sample address<input name="address" defaultValue={data.address || ""} minLength={5} maxLength={500} autoComplete="off" required/></label><label>Email address<input value={data.email} readOnly/></label><label>Identification type<select name="identityType" defaultValue={data.identityType || "PAN"}><option>PAN</option><option>Aadhaar</option></select></label><label>Synthetic identifier<input name="identity" placeholder="TEST-1234" pattern="TEST-[A-Za-z0-9]{4,12}" required/></label><button disabled={busy}>Save and continue</button></form></>}
    {data && !invalid && !waiting && data.status === "details_submitted" && !data.terms && <><h1>Investment terms unavailable</h1><p>The investment terms are not configured. Please contact the administrator.</p></>}
    {data && !invalid && !waiting && data.status === "details_submitted" && data.terms && paymentStep === "amount" && <><h1>Choose an amount</h1><p>Sandbox only. No money is collected.</p><form onSubmit={reviewTerms}><label>Amount (INR)<input name="amount" type="number" inputMode="decimal" min={data.terms.minimumAmountMinor / 100} max="1000000000" step="0.01" value={data.expectedAmountMinor !== null ? data.expectedAmountMinor / 100 : amount} onChange={event => setAmount(Number(event.target.value))} readOnly={data.expectedAmountMinor !== null} required/></label>{data.expectedAmountMinor === null && <div className={styles.amountChips}>{[1000,5000,10000,25000,50000].map(n => <button type="button" key={n} onClick={() => setAmount(n)}>{money(n * 100)}</button>)}</div>}<div className={styles.terms}><b>Investment terms</b><span>{data.terms.companyName} · {data.terms.periodDays} days</span><span>{data.terms.profitShareBasisPoints / 100}% of actual distributable net profit, subject to approved allocation terms.</span><span>Capital settlement: {data.terms.capitalSettlementTerms}</span><span>No fixed or guaranteed profit. Capital can be at risk.</span></div><a className={styles.supportLink} href="/api/investment/onboarding/agreement" target="_blank" rel="noreferrer">Preview sample agreement PDF</a><label className={styles.acknowledge}><input type="checkbox" required/> I have reviewed these sandbox terms and the sample agreement. This is not a signature or real payment.</label><button disabled={busy}>{busy ? "Saving…" : "Continue to payment"}</button></form></>}
    {data && !invalid && !waiting && data.status === "details_submitted" && paymentStep === "payment" && data.terms?.reviewedAmountMinor !== Math.round(amount * 100) && <><h1>Review needed</h1><p>The reviewed amount has changed. Please choose the amount and review the investment terms again.</p><button onClick={() => setPaymentStep("amount")}>Review amount</button></>}
    {data && !invalid && !waiting && data.status === "details_submitted" && data.terms?.reviewed && data.terms.reviewedAmountMinor === Math.round(amount * 100) && paymentStep === "payment" && <><h1>Submit a test payment record</h1><p>Sandbox only. No payment is requested or collected. Provide a sample UTR, a sample screenshot, or both. A missing reference must be corrected before approval.</p><div className={styles.qr}><Image src="/sandbox-not-payable-qr.svg" alt="Non-payable sandbox demonstration QR code" width={150} height={150} unoptimized/><strong>DEMO ONLY · NOT PAYABLE</strong></div><p>Beneficiary: {data.qrConfig?.beneficiaryLabel || "Not configured"} (simulation)</p>{data.qrConfig && <p>{data.qrConfig.instructionsMode === "test_reference" ? "Enter a sample test reference, or attach a sample image." : "Attach a sample image, enter a sample test reference, or provide both."}</p>}{(!data.qrConfig || data.qrConfig.status !== "sandbox") && <p className={styles.error} role="alert">Sandbox payment submissions are currently unavailable. Contact the administrator.</p>}<form onSubmit={payment}><label>Amount (INR)<input name="amount" type="number" value={amount} readOnly required/></label><label>Test UTR / transaction reference (optional if you attach a sample image)<input name="utr" minLength={6} maxLength={64} pattern="[A-Za-z0-9][A-Za-z0-9/-]{5,63}"/></label><label>Sample screenshot (optional if you provide a test UTR)<input name="screenshot" type="file" accept="image/png,image/jpeg"/></label><button disabled={busy || !data.qrConfig || data.qrConfig.status !== "sandbox"}>Submit payment for verification</button><button type="button" className={styles.back} onClick={() => setPaymentStep("amount")}>Back to amount</button></form></>}
  </section></main>;
}
