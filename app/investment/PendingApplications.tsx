"use client";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import styles from "./portal.module.css";
type Application = { id:string; name:string; mobile:string; email:string; address:string; identity_type:string; identity_last4:string; reference:string; amount_minor:number; transaction_date:string|null; created_at:string; screenshot_path:string|null; status:string };
export default function PendingApplications() {
  const [applications, setApplications] = useState<Application[]>([]);
  const [error,setError] = useState("");
  const [busy,setBusy] = useState(false);
  const [credentials,setCredentials] = useState<{email:string;temporaryPassword:string}|null>(null);
  const refresh = useCallback(async()=>{
    const response=await fetch("/api/admin/investment/applications",{cache:"no-store"}); const result=await response.json();
    if(!response.ok) throw new Error(result.error||"Unable to load applications.");
    setApplications((result.applications || []).filter((application: Application) => ["pending_verification", "provisioning"].includes(application.status)));
  },[]);
  useEffect(()=>{const timer=setTimeout(()=>{void refresh().catch(e=>setError(e instanceof Error?e.message:"Unable to load applications."));},0);return()=>clearTimeout(timer);},[refresh]);
  async function review(event:FormEvent<HTMLFormElement>,id:string) {
    event.preventDefault();setError("");setBusy(true);setCredentials(null);
    const form=new FormData(event.currentTarget);
    try {
      const response=await fetch("/api/admin/investment/applications",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({id,decision:form.get("decision"),evidenceReference:form.get("evidenceReference"),synthetic:form.has("synthetic"),paymentDate:form.get("paymentDate")})});
      const result=await response.json();if(!response.ok)throw new Error(result.error||"Unable to review application.");
      if(result.credentials)setCredentials(result.credentials);
      if(form.has("synthetic") && result.documentsReady===false)setError("Approval completed. Sample documents need generation retry from offline records.");
      await refresh();
    }catch(e){setError(e instanceof Error?e.message:"Unable to review application.");}finally{setBusy(false);}
  }
  return <section className={styles.panel}><h2>Pending applications</h2><p>Independently verify the applicant and existing offline transaction before approval.</p>{error&&<p role="alert">{error}</p>}{credentials&&<div role="status" className={styles.loginMessage}><h3>One-time login credentials</h3><p>Provide these directly to the verified investor through a secure channel. The temporary password is shown only now and is not stored. The investor must change it before dashboard access. Auto-confirmation does not verify email ownership.</p><p>Email: {credentials.email}</p><label className={styles.label}>Temporary password<input className={styles.loginInput} type="text" readOnly value={credentials.temporaryPassword} autoComplete="off" spellCheck={false}/></label><button className={styles.primaryButton} type="button" onClick={()=>setCredentials(null)}>Dismiss credentials</button></div>}{applications.length===0?<p>No pending applications.</p>:applications.map(a=><details key={a.id}><summary>{a.name} · {a.reference} · {a.status}</summary><p>{a.email} · {a.mobile}</p><p>{a.address}</p><p>{a.identity_type} ending {a.identity_last4}</p><p>{new Intl.NumberFormat("en-IN",{style:"currency",currency:"INR"}).format(a.amount_minor/100)} · Submitted {new Date(a.created_at).toLocaleString()}</p>{a.screenshot_path && <a href={`/api/admin/investment/applications/${a.id}/screenshot`} target="_blank" rel="noreferrer">View payment screenshot</a>}<form className={styles.loginForm} onSubmit={event=>void review(event,a.id)}><label className={styles.label}>Decision<select className={styles.loginInput} name="decision"><option value="approved">Approve verified application</option><option value="rejected">Reject application</option></select></label><label className={styles.label}>Confirmed payment date (required for approval)<input className={styles.loginInput} name="paymentDate" type="date" defaultValue={a.transaction_date || ""} max={new Date().toISOString().slice(0,10)}/></label><label className={styles.label}>Independent verification evidence / review reason<input className={styles.loginInput} name="evidenceReference" minLength={5} maxLength={300} required/></label><label><input type="checkbox" name="synthetic"/> Verified synthetic test record — generate sample documents</label><button className={styles.primaryButton} disabled={busy||credentials!==null}>{busy?"Saving…":"Save decision"}</button></form></details>)}</section>;
}
