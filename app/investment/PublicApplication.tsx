"use client";
import { useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import styles from "./onboarding.module.css";

export default function PublicApplication() {
  const [pending, setPending] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    const timer = setTimeout(() => { try { setPending(sessionStorage.getItem("fvg-application-pending") === "1"); } catch { /* Storage is optional. */ } }, 0);
    return () => clearTimeout(timer);
  }, []);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setError(""); setBusy(true);
    const form = Object.fromEntries(new FormData(event.currentTarget));
    const amount = String(form.amount || "");
    const [whole, fraction = ""] = amount.split(".");
    const amountMinor = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
    try {
      if (!/^\d{1,9}(?:\.\d{1,2})?$/.test(amount) || !Number.isSafeInteger(amountMinor) || amountMinor <= 0) throw new Error("Enter a valid transaction amount.");
      const response = await fetch("/api/investment/applications", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: form.name, mobile: form.mobile, email: form.email, address: form.address, identityType: form.identityType, identityLast4: form.identityLast4, reference: form.reference, transactionDate: form.transactionDate, amountMinor }) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Unable to submit. Please try again.");
      try { sessionStorage.setItem("fvg-application-pending", "1"); } catch { /* Storage is optional. */ }
      setPending(true);
    } catch (e) { setError(e instanceof Error ? e.message : "Unable to submit. Please try again."); }
    finally { setBusy(false); }
  }
  if (pending) return <><h1>Verification pending</h1><p>Your application has been received for administrator review. After independent verification and approval, the administrator will provide your login credentials securely. You will change your temporary password at first sign-in.</p><Link className={styles.supportLink} href="/investment/login">Investor Login</Link></>;
  return <><h1>Your application</h1><p>Submit your details and an existing offline transaction. No payment is requested or collected here.</p>{error && <p role="alert" className={styles.error}>{error}</p>}<form onSubmit={submit}>
    <label>Full name<input name="name" autoComplete="name" minLength={2} maxLength={120} required/></label>
    <label>Mobile number<input name="mobile" type="tel" autoComplete="tel" maxLength={20} required/></label>
    <label>Email address<input name="email" type="email" autoComplete="email" maxLength={254} required/></label>
    <label>Address<input name="address" autoComplete="street-address" minLength={5} maxLength={500} required/></label>
    <label>Identification type<select name="identityType"><option value="PAN">PAN</option><option value="Aadhaar">Aadhaar</option><option value="Passport">Passport</option><option value="Other">Other</option></select></label>
    <label>Identification — last four characters<input name="identityLast4" minLength={4} maxLength={4} pattern="[A-Za-z0-9]{4}" autoComplete="off" required/><small>Do not enter your full identification number.</small></label>
    <label>Offline amount (INR)<input name="amount" type="number" min="0.01" max="999999999.99" step="0.01" inputMode="decimal" required/></label>
    <label>Payment date<input name="transactionDate" type="date" max={new Date().toISOString().slice(0, 10)} required/></label>
    <label>Transaction reference<input name="reference" minLength={6} maxLength={64} pattern="[A-Za-z0-9][A-Za-z0-9/-]{5,63}" required/></label>
    <label className={styles.acknowledge}><input type="checkbox" required/> This transaction was completed offline. I confirm these details are accurate.</label>
    <button disabled={busy}>{busy ? "Submitting…" : "Submit for verification"}</button>
  </form><Link className={styles.supportLink} href="/investment/login">Existing Investor Login</Link></>;
}
