"use client";
import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import styles from "./onboarding.module.css";
export default function FirstPasswordChange() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setError("");
    const form = new FormData(event.currentTarget);
    if (form.get("password") !== form.get("confirmPassword")) { setError("Passwords must match."); return; }
    setBusy(true);
    try {
      const response = await fetch("/api/investment/first-password", {method:"POST", headers:{"Content-Type":"application/json"}, body:JSON.stringify(Object.fromEntries(form))});
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Unable to change your password. Please try again.");
      router.replace("/investment/dashboard"); router.refresh();
    } catch (e) { setError(e instanceof Error ? e.message : "Unable to change your password."); setBusy(false); }
  }
  return <main className={styles.page}><section className={styles.card}><p className={styles.eyebrow}>FUSION VENTURES GLOBAL · INVESTOR ACCOUNT</p><h1>Choose your password</h1><p>Replace your temporary password before accessing your dashboard.</p>{error && <p role="alert" className={styles.error}>{error}</p>}<form onSubmit={submit}><label>New password<input type="password" name="password" autoComplete="new-password" minLength={8} maxLength={128} required/></label><label>Confirm new password<input type="password" name="confirmPassword" autoComplete="new-password" minLength={8} maxLength={128} required/></label><button disabled={busy}>{busy ? "Updating password…" : "Update password and continue"}</button></form></section></main>;
}
