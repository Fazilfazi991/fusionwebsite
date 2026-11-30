"use client";

import Image from "next/image";
import Link from "next/link";
import { useState } from "react";
import { ArrowRight, Boxes, BriefcaseBusiness, Globe2, Megaphone, Plane, ShoppingBag, ShieldCheck } from "lucide-react";
import s from "./investment-landing.module.css";

const money = (value: number) => new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 2 }).format(value);
const sectors = [
  ["FMCG", "Consumer goods, product distribution and retail opportunities.", Boxes],
  ["Travel and tourism", "Travel services, tourism experiences and related opportunities.", Plane],
  ["E-commerce", "Online retail, digital commerce and product-based businesses.", ShoppingBag],
  ["Digital marketing", "Digital advertising, brand development and marketing services.", Megaphone],
  ["Trading and distribution", "Product sourcing, distribution and commercial trading opportunities.", Globe2],
  ["Emerging ventures", "Other suitable business opportunities identified by the company.", BriefcaseBusiness]
] as const;
const faq = [
  ["What is the minimum investment amount?", "The current sandbox minimum is ₹1,000. These are provisional demonstration terms."],
  ["How does the investment period work?", "The proposed term is 30 days from the verified receipt date, subject to the applicable project terms."],
  ["How is profit participation calculated?", "An investor's share depends on actual distributable net project profit and approved allocation terms. It is not a percentage return on principal."],
  ["Are returns guaranteed?", "No. Profit is not guaranteed. Capital can be at risk."],
  ["When can funds become eligible for withdrawal?", "Eligibility is subject to maturity and settlement. The sandbox records simulated requests only."],
  ["How is a payment submission verified?", "An administrator reviews each submission manually. A reference or image alone is not proof of funds."],
  ["Can I reinvest?", "The sandbox provides an optional reinvestment action for eligible simulated balances."],
  ["How do I access my agreement and receipt?", "After approval, sample documents are available in your private investor account."],
  ["How do I contact support?", "Use the support link on this page to contact Fusion Ventures on WhatsApp."]
] as const;
const support = "https://wa.me/917012923674?text=" + encodeURIComponent("Hello, I would like help with the Fusion Ventures investment programme.");

export default function InvestmentLanding({ invitation, invalidInvitation = false }: { invitation?: string; invalidInvitation?: boolean }) {
  const [amount, setAmount] = useState(1000);
  const validAmount = Number.isFinite(amount) && amount >= 1000 && amount <= 1000000000;
  const action = invitation ? `/investment/onboarding?invite=${encodeURIComponent(invitation)}` : support;
  const label = invitation ? "Yes, I'm interested" : "Request an invitation";
  return <main className={s.page}>
    <header className={s.header}><Link href="/investment" aria-label="Fusion Ventures Global"><Image src="/fusion-ventures-logo.webp" alt="Fusion Ventures Global" width={640} height={176} priority className={s.logo}/></Link><nav aria-label="Investment navigation"><Link href="/investment/login">Investor login</Link><a href={support} target="_blank" rel="noreferrer">Support</a></nav></header>
    <section className={s.hero}><div className={s.heroInner}><p className={s.kicker}>PRIVATE INVESTMENT PROGRAMME</p><h1>Building businesses.<br/><em>Exploring opportunities together.</em></h1><p className={s.heroCopy}>Explore Fusion Ventures Global’s proposed approach to funding opportunities across consumer products, travel, e-commerce and digital services.</p><div className={s.heroActions}>{invitation ? <Link href={action} className={s.primary}>{label}<ArrowRight size={18}/></Link> : <a href={action} className={s.primary} target="_blank" rel="noreferrer">{label}<ArrowRight size={18}/></a>}<Link href="/investment/login" className={s.secondary}>Existing investor login</Link></div>{invalidInvitation && <p className={s.invalid} role="alert">This invitation is unavailable or expired. Contact support for a new private link.</p>}<p className={s.heroNote}><ShieldCheck size={16}/> Invitation-only sandbox · no payment is collected</p></div></section>
    <div className={s.content}><section className={s.intro}><div><p className={s.overline}>A PROPOSED APPROACH</p><h2>Built around real business activity, explored with care.</h2></div><div><p>The proposed programme explores business funding opportunities across several sectors. The sectors below describe areas of interest, not verified holdings or a record of capital already allocated.</p><p>This demonstration is for reviewing the experience. It does not accept funds or establish an investment agreement.</p></div></section>
    <section className={s.section}><div className={s.heading}><div><p className={s.overline}>AREAS OF INTEREST</p><h2>Opportunities across sectors</h2></div><p>Proposed areas for exploration, not a list of current holdings.</p></div><div className={s.sectors}>{sectors.map(([name,desc,Icon]) => <article key={name}><Icon size={22} strokeWidth={1.6}/><h3>{name}</h3><p>{desc}</p></article>)}</div></section>
    <section className={s.terms}><div><p className={s.overline}>SANDBOX TERMS</p><h2>A clear starting point.</h2><p>Profit participation depends on the identified project and its approved terms.</p></div><div className={s.termsGrid}><div><span>Minimum</span><strong>₹1,000</strong><small>simulated principal</small></div><div><span>Profit participation</span><strong>Project based</strong><small>no guaranteed profit</small></div><div><span>Term</span><strong>30 days</strong><small>from receipt of funds</small></div><div><span>Allocation</span><strong>Actual profit</strong><small>subject to verified accounting</small></div></div><p className={s.risk}>Investment involves risk, including the possible loss of principal. Any profit entitlement depends on actual distributable project profit and approved allocation terms. Verification is manual.</p></section>
    <section className={`${s.section} ${s.calculator}`}><div><p className={s.overline}>SANDBOX AMOUNT</p><h2>Explore an amount.</h2><p>Choose a simulated principal. Profit cannot be calculated from principal alone.</p></div><div className={s.calcCard}><label htmlFor="investment-amount">Simulated amount (INR)</label><input id="investment-amount" type="number" inputMode="decimal" min="1000" max="1000000000" step="0.01" value={amount} onChange={event => setAmount(Number(event.target.value))}/><div className={s.chips}>{[1000,5000,10000,25000,50000].map(n => <button key={n} type="button" aria-pressed={amount === n} onClick={() => setAmount(n)}>{money(n)}</button>)}</div>{!validAmount && <p className={s.error} role="alert">Enter an amount from ₹1,000 to ₹1,000,000,000.</p>}<div className={s.calcRows}><div><span>Selected principal</span><b>{validAmount ? money(amount) : "—"}</b></div><div><span>Confirmed profit entitlement</span><b>Not determined</b></div><div><span>Proposed duration</span><b>30 days</b></div></div></div></section>
    <section className={s.section}><div className={s.heading}><div><p className={s.overline}>THE JOURNEY</p><h2>Four considered steps.</h2></div></div><ol className={s.steps}>{["Complete your application", "Select your investment amount", "Submit payment information for manual verification", "Access your dashboard after approval"].map((step,index) => <li key={step}><span>{String(index+1).padStart(2,"0")}</span><p>{step}</p></li>)}</ol></section>
    <section className={s.section}><div className={s.heading}><div><p className={s.overline}>YOUR ACCOUNT</p><h2>Everything in one place.</h2></div><p>Access is enabled only after manual approval.</p></div><div className={s.benefits}>{["Personal investor account", "Transparent investment records", "Individual cycle tracking", "Transaction history", "Sample agreements", "Simulated receipts", "Optional reinvestment", "Direct support"].map(item => <span key={item}><ShieldCheck size={17}/>{item}</span>)}</div></section>
    <section className={s.section}><div className={s.heading}><div><p className={s.overline}>COMMON QUESTIONS</p><h2>Good to know.</h2></div></div><div className={s.faq}>{faq.map(([q,a]) => <details key={q}><summary>{q}<span>+</span></summary><p>{a}</p></details>)}</div></section>
    <section className={s.final}><div><p className={s.overline}>PRIVATE BY INVITATION</p><h2>Interested in learning more?</h2><p>Speak with our team or continue with your private invitation.</p></div>{invitation ? <Link href={action} className={s.primary}>{label}<ArrowRight size={18}/></Link> : <a href={action} className={s.primary} target="_blank" rel="noreferrer">{label}<ArrowRight size={18}/></a>}</section></div>
    <footer className={s.footer}><span>Fusion Ventures Global · Sandbox demonstration</span><a href={support} target="_blank" rel="noreferrer">WhatsApp support</a></footer>
  </main>;
}
