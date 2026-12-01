"use client";

import Image from "next/image";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { ArrowRight, Boxes, Globe2, Megaphone, MessageCircle, Plane, ShoppingBag, Truck, X } from "lucide-react";
import PublicApplication from "./PublicApplication";
import onboardingStyles from "./onboarding.module.css";
import { COMPANY_NAME, COMPANY_LOCATION } from "@/lib/investment/company-profile";
import s from "./investment-landing.module.css";

const sectors = [["FMCG", Boxes], ["Travel & tourism", Plane], ["E-commerce", ShoppingBag], ["Digital marketing", Megaphone], ["Trading", Globe2], ["Distribution", Truck]] as const;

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
        <h1>Fusion Ventures.<br/><span>Growing together.</span></h1>
        <p>{COMPANY_NAME} is based in {COMPANY_LOCATION}, with business interests across everyday commerce, travel and digital services.</p>
      </div>
      <section aria-label="Business sectors" className={s.sectors}>{sectors.map(([name, Icon]) => <div className={s.sector} key={name}><Icon size={20} strokeWidth={1.6}/><span>{name}</span></div>)}</section>
      <section aria-label="Investment reference" className={s.terms}>
        <div><span>Minimum reference</span><strong>₹1,000</strong></div>
        <div><span>Investment period</span><strong>30 days</strong></div>
        <div><span>Lock-in period</span><strong>30 days</strong></div>
      </section>
      <p className={s.termsNote}>The 20% per 30 days assumption is hypothetical, subject to approved contractual terms, and is not earned or guaranteed profit. Capital and profit settlements depend on applicable agreed terms and verified outcomes.</p>
      <p className={s.termsNote}>After manual approval, access your investment dates, maturity countdowns, confirmed profits, agreements and receipts in your investor dashboard.</p>
      <button type="button" className={s.primary} onClick={() => setModal(true)}>Continue <ArrowRight size={18}/></button>
      <div className={s.bottom}><a href={support} target="_blank" rel="noreferrer"><MessageCircle size={16}/> WhatsApp support</a><span>No payments are collected here</span></div>
      <p className={s.risk}>Registration records existing offline transactions for review. New payment collection and payouts remain disabled.</p>
    </div>
    <dialog ref={dialog} className={s.dialog} aria-labelledby="investment-dialog-title" onCancel={event => { event.preventDefault(); setModal(false); }} onClose={() => { if (open) setModal(false); }}>
      <div className={s.dialogHeader}><h2 id="investment-dialog-title">Your application</h2><button type="button" className={s.close} onClick={() => setModal(false)} aria-label="Close application"><X size={20}/></button></div>
      {open && <div className={onboardingStyles.embedded}><section className={onboardingStyles.card}><PublicApplication/></section></div>}
    </dialog>
  </main>;
}
