"use client";
import { useEffect, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import styles from "./onboarding.module.css";

type PersonalDetails = { name: string; mobile: string; email: string; address: string; identityType: string; identityLast4: string };
const emptyDetails: PersonalDetails = { name: "", mobile: "", email: "", address: "", identityType: "PAN", identityLast4: "" };
const screenshotLimit = 3 * 1024 * 1024;
export default function PublicApplication() {
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [details, setDetails] = useState<PersonalDetails>(emptyDetails);
  const [amount, setAmount] = useState("1000");
  const [reference, setReference] = useState("");
  const [screenshot, setScreenshot] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    const timer = setTimeout(() => { try { if (sessionStorage.getItem("fvg-application-pending") === "1") setStep(3); } catch { /* Storage is optional. */ } }, 0);
    return () => clearTimeout(timer);
  }, []);
  function advance(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setError(""); setStep(2);
    requestAnimationFrame(() => heading.current?.focus());
  }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setError(""); setBusy(true);
    try {
      const [whole, fraction = ""] = amount.split(".");
      const amountMinor = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
      if (!/^\d{1,9}(?:\.\d{1,2})?$/.test(amount) || !Number.isSafeInteger(amountMinor) || amountMinor < 100000) throw new Error("Enter an amount of at least ₹1,000.");
      if (screenshot && (!['image/png', 'image/jpeg', 'image/webp'].includes(screenshot.type) || screenshot.size > screenshotLimit || screenshot.size === 0)) throw new Error("Choose a PNG, JPEG or WebP screenshot up to 3 MB.");
      const form = new FormData();
      for (const [key, value] of Object.entries(details)) form.set(key, value);
      form.set("amountMinor", String(amountMinor)); form.set("reference", reference.trim());
      if (screenshot) form.set("screenshot", screenshot);
      const response = await fetch("/api/investment/applications", { method: "POST", body: form });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Unable to submit. Please try again.");
      try { sessionStorage.setItem("fvg-application-pending", "1"); } catch { /* Storage is optional. */ }
      setDetails(emptyDetails); setScreenshot(null); setStep(3);
      requestAnimationFrame(() => heading.current?.focus());
    } catch (e) { setError(e instanceof Error ? e.message : "Unable to submit. Please try again."); }
    finally { setBusy(false); }
  }
  return <>
    <p className={styles.eyebrow}>Step {step} of 3 · {step === 1 ? "Personal details" : step === 2 ? "Amount and payment" : "Verification pending"}</p>
    <div className={styles.progress} aria-hidden="true">{[1,2,3].map(n => <span key={n} className={n <= step ? styles.progressActive : undefined}/>)}</div>
    <h1 ref={heading} tabIndex={-1}>{step === 1 ? "Your details" : step === 2 ? "Amount and payment" : "Payment verification under process."}</h1>
    {step === 3 ? <><p>Our team will review your submission and contact you regarding your dashboard login credentials.</p><Link className={styles.supportLink} href="/investment/login">Investor Login</Link></> : <>
      {error && <p role="alert" className={styles.error}>{error}</p>}
      {step === 1 ? <form onSubmit={advance}>
        <label>Full name<input name="name" autoComplete="name" minLength={2} maxLength={120} value={details.name} onChange={e=>setDetails({...details,name:e.target.value})} required/></label>
        <label>Mobile number<input name="mobile" type="tel" autoComplete="tel" maxLength={20} pattern="\+?[0-9 \-]{7,20}" value={details.mobile} onChange={e=>setDetails({...details,mobile:e.target.value})} required/></label>
        <label>Email address<input name="email" type="email" autoComplete="email" maxLength={254} value={details.email} onChange={e=>setDetails({...details,email:e.target.value})} required/></label>
        <label>Address<input name="address" autoComplete="street-address" minLength={5} maxLength={500} value={details.address} onChange={e=>setDetails({...details,address:e.target.value})} required/></label>
        <label>Identification type<select name="identityType" value={details.identityType} onChange={e=>setDetails({...details,identityType:e.target.value})}><option value="PAN">PAN</option><option value="Aadhaar">Aadhaar</option><option value="Passport">Passport</option><option value="Other">Other</option></select></label>
        <label>Identification — last four characters<input name="identityLast4" minLength={4} maxLength={4} pattern="[A-Za-z0-9]{4}" autoComplete="off" value={details.identityLast4} onChange={e=>setDetails({...details,identityLast4:e.target.value})} required/><small>Do not enter your full identification number.</small></label>
        <button>Continue</button>
      </form> : <form onSubmit={submit}>
        <label>Investment amount (INR)<input name="amount" type="number" min="1000" max="999999999.99" step="0.01" inputMode="decimal" value={amount} onChange={e=>setAmount(e.target.value)} required/></label>
        <div className={styles.amountChips} aria-label="Quick amount options">{[1000,5000,10000,25000].map(value=><button type="button" key={value} aria-pressed={Number(amount)===value} onClick={()=>setAmount(String(value))}>₹{value.toLocaleString("en-IN")}</button>)}</div>
        <div className={styles.paymentPlaceholder}><div className={styles.qr} role="img" aria-label="Non-payable QR placeholder">QR unavailable<br/><strong>PAYMENTS DISABLED</strong></div><p><b>Beneficiary:</b> Pending authorization</p><p>When collection is authorized, payment will take place externally through Google Pay, PhonePe or another UPI app. Do not send a payment now. Submit only test evidence or an existing transaction for manual review.</p></div>
        <label>UTR / Transaction Reference Number<input name="reference" minLength={6} maxLength={64} pattern="[A-Za-z0-9][A-Za-z0-9\/\-]{5,63}" value={reference} onChange={e=>setReference(e.target.value)} required/></label>
        <label>Payment screenshot<input name="screenshot" type="file" accept="image/png,image/jpeg,image/webp" onChange={e=>setScreenshot(e.target.files?.[0] || null)}/><small>Optional PNG, JPEG or WebP, up to 3 MB.{screenshot ? ` Selected: ${screenshot.name}` : ""}</small></label>
        <button disabled={busy}>{busy ? "Submitting…" : "Submit for Verification"}</button>
        <button type="button" className={styles.back} disabled={busy} onClick={()=>{setStep(1);setError("");requestAnimationFrame(()=>heading.current?.focus());}}>Back to personal details</button>
      </form>}
      <Link className={styles.supportLink} href="/investment/login">Existing Investor Login</Link>
    </>}
  </>;
}


