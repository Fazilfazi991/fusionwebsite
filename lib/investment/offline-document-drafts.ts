import "server-only";

import { degrees, PDFDocument, rgb, StandardFonts } from "pdf-lib";
import { readVerifiedTemplate } from "./template-assets";
import { moveWatermarkBehindContent } from "./watermark";
import { COMPANY_LOCATION, COMPANY_NAME, COMPANY_SIGNATORY } from "./company-profile";

export type OfflineDocumentDraftSource = {
  submission_id: string;
  investment_id: string;
  investor_id: string;
  full_name: string;
  email: string;
  mobile: string;
  address: string | null;
  identity_type: string | null;
  masked_identity: string | null;
  reference: string;
  transaction_reference: string;
  principal_minor: number;
  payment_date: string;
  start_date: string;
  maturity_date: string;
};

const dateIsValid = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value || "")
  && Number.isFinite(Date.parse(`${value}T00:00:00Z`))
  && new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value;

function assertSource(source: OfflineDocumentDraftSource) {
  const text = [source.full_name, source.email, source.mobile, source.reference, source.transaction_reference];
  if (text.some(value => !value?.trim() || /[^\x20-\x7e]/.test(value))
    || (source.address !== null && /[^\x20-\x7e]/.test(source.address))
    || (source.identity_type !== null && /[^\x20-\x7e]/.test(source.identity_type))
    || (source.masked_identity !== null && /[^\x20-\x7e*]/.test(source.masked_identity))
    || !Number.isSafeInteger(source.principal_minor) || source.principal_minor <= 0
    || !dateIsValid(source.payment_date) || !dateIsValid(source.start_date) || !dateIsValid(source.maturity_date)
    || Date.parse(`${source.maturity_date}T00:00:00Z`) - Date.parse(`${source.start_date}T00:00:00Z`) !== 30 * 86400000) {
    throw new Error("Verified offline record is incomplete for draft generation");
  }
}

function amount(value: number) {
  return `INR ${new Intl.NumberFormat("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(value / 100)}`;
}

function addDraftWatermark(page: ReturnType<PDFDocument["getPage"]>, bold: Awaited<ReturnType<PDFDocument["embedFont"]>>) {
  page.drawText("DRAFT - NOT EXECUTED", {
    x: 90, y: 300, size: 27, font: bold, color: rgb(0.7, 0.1, 0.1), opacity: 0.11, rotate: degrees(32),
  });
  moveWatermarkBehindContent(page);
}

/**
 * The supplied templates are reference/sample artwork, not signed contractual
 * instruments. These private documents deliberately remain drafts until an
 * administrator uploads an externally approved final version.
 */
export async function renderOfflineAgreementDraft(source: OfflineDocumentDraftSource, documentId: string): Promise<Uint8Array> {
  assertSource(source);
  const pdf = await PDFDocument.load(await readVerifiedTemplate("agreement-sandbox-v2"), { updateMetadata: false });
  if (pdf.getPageCount() !== 1) throw new Error("Invalid agreement draft template");
  const page = pdf.getPage(0);
  const regular = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  addDraftWatermark(page, bold);
  const write = (value: string, y: number, width = 360) => {
    if (regular.widthOfTextAtSize(value, 8.8) > width) throw new Error("Draft agreement field exceeds template space");
    page.drawText(value, { x: 181, y, size: 8.8, font: regular, color: rgb(0.08, 0.15, 0.27) });
  };
  page.drawRectangle({ x: 47, y: 794, width: 415, height: 21, color: rgb(1, 1, 1) });
  page.drawText("DRAFT INVESTMENT RECORD - NOT EXECUTED", { x: 48, y: 798, size: 12, font: bold, color: rgb(0.08, 0.15, 0.27) });
  write(`DRAFT-${documentId.slice(0, 8).toUpperCase()}`, 726);
  write(COMPANY_NAME, 706); write(COMPANY_LOCATION, 686);
  write(source.full_name, 660); write(source.address?.trim() || "Not provided", 640);
  write(source.mobile, 620); write(source.email, 600);
  write(source.identity_type && source.masked_identity ? `${source.identity_type}: ${source.masked_identity}` : "Not provided", 580);
  write(amount(source.principal_minor), 554); write(source.transaction_reference, 534);
  write(source.payment_date, 514); write(source.maturity_date, 494); write("30 days", 474);
  write("Subject to approved contractual terms; not recorded as earned profit.", 454, 430);
  page.drawText("Draft only. This document records independently verified offline information and is not an executed agreement.", { x: 48, y: 285, size: 7.8, font: regular, color: rgb(0.08, 0.15, 0.27) });
  page.drawText(`Authorized signatory: ${COMPANY_SIGNATORY} (not signed)`, { x: 294, y: 220, size: 7.8, font: regular, color: rgb(0.08, 0.15, 0.27) });
  pdf.setTitle("Draft investment record - not executed");
  return pdf.save();
}

export async function renderOfflineReceiptDraft(source: OfflineDocumentDraftSource, documentId: string): Promise<Uint8Array> {
  assertSource(source);
  const pdf = await PDFDocument.load(await readVerifiedTemplate("receipt-sandbox-v2"), { updateMetadata: false });
  if (pdf.getPageCount() !== 1) throw new Error("Invalid receipt draft template");
  const page = pdf.getPage(0);
  const regular = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  addDraftWatermark(page, bold);
  const ink = rgb(0.08, 0.15, 0.27);
  const write = (value: string, y: number) => {
    if (regular.widthOfTextAtSize(value, 8.8) > 194) throw new Error("Draft receipt field exceeds template space");
    page.drawText(value, { x: 177, y, size: 8.8, font: regular, color: ink });
  };
  page.drawRectangle({ x: 47, y: 544, width: 370, height: 21, color: rgb(1, 1, 1) });
  page.drawText("DRAFT PAYMENT RECORD - NOT A RECEIPT", { x: 48, y: 548, size: 11.5, font: bold, color: ink });
  const displayAmount = new Intl.NumberFormat("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(source.principal_minor / 100);
  if (bold.widthOfTextAtSize(displayAmount, 15) > 240) throw new Error("Draft receipt amount exceeds template space");
  page.drawText(displayAmount, { x: 102, y: 462, size: 15, font: bold, color: ink });
  write(`DRAFT-${documentId.slice(0, 8).toUpperCase()}`, 421); write(source.full_name, 394); write(source.payment_date, 367);
  write(source.transaction_reference, 340); write(source.reference, 313); write("30 days", 286);
  page.drawText("Draft only - payment and terms require independent confirmation.", { x: 47, y: 148, size: 7.2, font: regular, color: ink });
  pdf.setTitle("Draft payment record - not an official receipt");
  return pdf.save();
}
