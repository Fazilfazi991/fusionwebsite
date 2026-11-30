"use client";

import Image from "next/image";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { ArrowRight, Boxes, BriefcaseBusiness, Globe2, Megaphone, MessageCircle, Plane, ShoppingBag, X } from "lucide-react";
import Onboarding from "./Onboarding";
import s from "./investment-landing.module.css";

const sectors = [
  ["FMCG", Boxes], ["Travel", Plane], ["E-commerce", ShoppingBag],
  ["Digital marketing", Megaphone], ["Trading", Globe2], ["Ventures", BriefcaseBusiness]
] as const;
type PublicTerms = { minimumAmountMinor: number; periodDays: number; profitShareBasisPoints: number; whatsappNumber: string };

export default function InvestmentLanding({ invitation, invalidInvitation = false, terms }: { invitation?: string; invalidInvitation?: boolean; terms?: PublicTerms }) {
  const [open, setOpen] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const support = `https://wa.me/${(terms?.whatsappNumber || "+917012923674").replace(/\D/g, "")}?text=` + encodeURIComponent("Hello, I would like help with the Fusion Ventures investment programme.");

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
        <h1>Invest in opportunities,<br/><span>together.</span></h1>
        <p>Explore Fusion Ventures Global’s proposed approach to business funding through a private, invitation-only programme.</p>
      </div>
      <section aria-label="Business sectors" className={s.sectors}>{sectors.map(([name, Icon]) => <div className={s.sector} key={name}><Icon size={20} strokeWidth={1.6}/><span>{name}</span></div>)}</section>
      <section aria-label="Investment terms" className={s.terms}>
        <div><span>Sandbox minimum</span><strong>{new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 2 }).format((terms?.minimumAmountMinor ?? 100000) / 100)}</strong></div>
        <div><span>Investment period</span><strong>{terms?.periodDays ?? 30} days</strong></div>
        <div><span>Participation</span><strong>{terms ? `${terms.profitShareBasisPoints / 100}% of actual profit` : "Subject to approved terms"}</strong></div>
      </section>
      <p className={s.termsNote}>Applicable participation and capital settlement terms are confirmed in your invitation. Returns are not guaranteed.</p>
      {invalidInvitation && <p className={s.invalid} role="alert">This invitation is unavailable or expired. Contact support for a new link.</p>}
      <button type="button" className={s.primary} onClick={() => setModal(true)}>Yes, I&apos;m interested <ArrowRight size={18}/></button>
      <div className={s.bottom}><a href={support} target="_blank" rel="noreferrer"><MessageCircle size={16}/> WhatsApp support</a><span>Sandbox · no payment collected</span></div>
      <p className={s.risk}>Investment involves risk, including loss of capital. Any entitlement depends on actual distributable profit and approved terms.</p>
    </div>
    <dialog ref={dialog} className={s.dialog} aria-labelledby="investment-dialog-title" onCancel={event => { event.preventDefault(); setModal(false); }} onClose={() => { if (open) setModal(false); }}>
      <div className={s.dialogHeader}><h2 id="investment-dialog-title">{invitation ? "Your application" : "Private invitation"}</h2><button type="button" className={s.close} onClick={() => setModal(false)} aria-label="Close application"><X size={20}/></button></div>
      {invitation ? <Onboarding embedded invitationToken={invitation}/> : <div className={s.inviteRequired}><h3>An invitation is required</h3><p>Ask our team for a private link to continue. This sandbox does not collect payments.</p><a className={s.supportButton} href={support} target="_blank" rel="noreferrer"><MessageCircle size={17}/> Contact us on WhatsApp</a></div>}
    </dialog>
  </main>;
}
