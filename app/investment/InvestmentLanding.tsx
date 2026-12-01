"use client";

import Image from "next/image";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { ArrowRight, MessageCircle, X } from "lucide-react";
import Onboarding from "./Onboarding";
import { COMPANY_NAME, COMPANY_LOCATION } from "@/lib/investment/company-profile";
import s from "./investment-landing.module.css";

type PublicTerms = { minimumAmountMinor: number; periodDays: number; profitShareBasisPoints: number; whatsappNumber: string };

export default function InvestmentLanding({ terms }: { terms?: PublicTerms }) {
  const [open, setOpen] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const support = `https://wa.me/${(terms?.whatsappNumber || "+917012923674").replace(/\D/g, "")}?text=` + encodeURIComponent("Hello, I need help with my Fusion Ventures investor account.");

  useEffect(() => {
    const syncModal = () => setOpen(new URLSearchParams(window.location.search).get("onboarding") === "1");
    window.addEventListener("popstate", syncModal);
    if (new URLSearchParams(window.location.search).get("onboarding") === "1") {
      const timer = window.setTimeout(() => setOpen(true), 0);
      return () => { window.clearTimeout(timer); window.removeEventListener("popstate", syncModal); };
    }
    return () => window.removeEventListener("popstate", syncModal);
  }, []);
  useEffect(() => {
    const node = dialog.current;
    if (!node) return;
    if (open && !node.open) node.showModal();
    if (!open && node.open) node.close();
  }, [open]);
  const setModal = (value: boolean) => {
    const url = new URL(window.location.href);
    if (value) url.searchParams.set("onboarding", "1");
    else url.searchParams.delete("onboarding");
    if (value) window.history.pushState({ ...window.history.state, fusionOnboarding: true }, "", url);
    else if (window.history.state?.fusionOnboarding) { window.history.back(); setOpen(false); return; }
    else window.history.replaceState(window.history.state, "", url);
    setOpen(value);
  };

  return <main className={s.page}>
    <header className={s.header}>
      <Link href="/investment" aria-label="Fusion Ventures Global"><Image src="/fusion-ventures-logo.webp" alt="Fusion Ventures Global" width={640} height={176} priority className={s.logo}/></Link>
      <Link href="/investment/login" className={s.login}>Investor login</Link>
    </header>
    <div className={s.content}>
      <div className={s.intro}>
        <h1>Your investor records,<br/><span>in one place.</span></h1>
        <p>Access records and documents for transactions completed offline.</p>
      </div>
      <button type="button" className={s.primary} onClick={() => setModal(true)}>Apply for access <ArrowRight size={18}/></button>
      <div className={s.bottom}><a href={support} target="_blank" rel="noreferrer"><MessageCircle size={16}/> WhatsApp support</a><span>No payments are collected here</span></div>
      <p className={s.termsNote}>{COMPANY_NAME} · {COMPANY_LOCATION}</p>
    </div>
    <dialog ref={dialog} className={s.dialog} aria-labelledby="investment-dialog-title" onCancel={event => { event.preventDefault(); setModal(false); }} onClose={() => { if (open) setModal(false); }}>
      <div className={s.dialogHeader}><h2 id="investment-dialog-title">Your application</h2><button type="button" className={s.close} onClick={() => setModal(false)} aria-label="Close application"><X size={20}/></button></div>
      {open && <Onboarding embedded/>}
    </dialog>
  </main>;
}
