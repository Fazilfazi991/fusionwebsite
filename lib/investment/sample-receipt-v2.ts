import "server-only";
import { degrees, PDFDocument, rgb, StandardFonts } from "pdf-lib";
import { readVerifiedTemplate } from "./template-assets";
import { moveWatermarkBehindContent } from "./watermark";
import { COMPANY_NAME, LEGACY_SAMPLE_COMPANY_NAME } from "./company-profile";

export type MinimalSandboxReceiptData = {
  receiptReference: string; investmentReference: string; companyName: string;
  investorName: string; amountMinor: number; paymentDate: string; paymentReference: string;
};

/** Generates a simulated sandbox receipt only; this cannot issue an official receipt. */
export async function renderMinimalSandboxReceipt(data: MinimalSandboxReceiptData, expectedTemplateSha256?: string): Promise<Uint8Array> {
  const fields = [data.receiptReference, data.investmentReference, data.companyName, data.investorName, data.paymentReference];
  const date = data.paymentDate || "";
  if (fields.some(value => !value?.trim() || /[^\x20-\x7e]/.test(value)) || ![COMPANY_NAME.toLowerCase(), LEGACY_SAMPLE_COMPANY_NAME.toLowerCase()].includes(data.companyName.trim().toLowerCase()) ||
      !Number.isSafeInteger(data.amountMinor) || data.amountMinor <= 0 || !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
      !Number.isFinite(Date.parse(`${date}T00:00:00Z`)) || new Date(`${date}T00:00:00Z`).toISOString().slice(0, 10) !== date) throw new Error("Invalid sandbox receipt data");
  const pdf = await PDFDocument.load(await readVerifiedTemplate("receipt-sandbox-v2", expectedTemplateSha256), { updateMetadata: false });
  if (pdf.getPageCount() !== 1) throw new Error("Invalid receipt template");
  const page = pdf.getPage(0);
  const regular = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  // Keep the watermark below both the template and the personalized content.
  page.drawText("SIMULATED PAYMENT - NOT PROOF OF FUNDS", { x: 27, y: 261, size: 12, font: bold, color: rgb(0.7, 0.1, 0.1), opacity: 0.10, rotate: degrees(33) });
  moveWatermarkBehindContent(page);
  if (data.companyName === COMPANY_NAME) {
    page.drawRectangle({ x: 47, y: 544, width: 320, height: 21, color: rgb(1, 1, 1) });
    page.drawText(COMPANY_NAME.toUpperCase(), { x: 48, y: 548, size: 13, font: bold, color: rgb(0.08, 0.15, 0.27) });
    page.drawRectangle({ x: 47, y: 166, width: 320, height: 16, color: rgb(1, 1, 1) });
    page.drawText(COMPANY_NAME.toUpperCase(), { x: 48, y: 170, size: 9, font: bold, color: rgb(0.08, 0.15, 0.27) });
  }
  const ink = rgb(0.08, 0.15, 0.27);
  const amount = new Intl.NumberFormat("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(data.amountMinor / 100);
  if (bold.widthOfTextAtSize(amount, 15) > 240) throw new Error("Receipt amount exceeds template space");
  page.drawText(amount, { x: 102, y: 462, size: 15, font: bold, color: ink });
  const write = (value: string, y: number) => {
    if (regular.widthOfTextAtSize(value, 9) > 194) throw new Error("Receipt field exceeds template space");
    page.drawText(value, { x: 177, y, size: 9, font: regular, color: ink });
  };
  write(data.receiptReference, 421); write(data.investorName, 394); write(data.paymentDate, 367);
  write(data.paymentReference, 340); write(data.investmentReference, 313); write("30 days", 286);
  pdf.setTitle("Simulated payment receipt - not proof of funds");
  return pdf.save();
}
