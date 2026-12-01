import "server-only";
import { degrees, PDFDocument, rgb, StandardFonts } from "pdf-lib";
import { readVerifiedTemplate } from "./template-assets";
import { moveWatermarkBehindContent } from "./watermark";
import { COMPANY_NAME, LEGACY_SAMPLE_COMPANY_NAME } from "./company-profile";

export type MinimalSandboxAgreementData = {
  agreementReference: string; companyName: string; companyAddress?: string | null; authorizedSignatory?: string;
  investorName: string; address: string; mobile: string; email: string;
  identityType: "PAN" | "Aadhaar" | null; maskedIdentity: string | null;
  amountMinor: number; paymentReference: string; paymentDate: string; maturityDate: string;
  profitSharePercent: number; capitalSettlementTerms: string;
};

/** A revised nonbinding sandbox sample. It never creates a signature or a legal agreement. */
export async function renderMinimalSandboxAgreement(data: MinimalSandboxAgreementData, expectedTemplateSha256?: string): Promise<Uint8Array> {
  const dateIsValid = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value || "") && Number.isFinite(Date.parse(`${value}T00:00:00Z`)) && new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value;
  const masked = data.maskedIdentity?.replaceAll("•", "*") || "";
  const fields = [data.agreementReference, data.companyName, data.investorName, data.address, data.mobile, data.email, data.paymentReference, data.capitalSettlementTerms];
  if (fields.some(value => !value?.trim() || /[^\x20-\x7e]/.test(value)) || (data.companyAddress && /[^\x20-\x7e]/.test(data.companyAddress)) ||
      ![COMPANY_NAME.toLowerCase(), LEGACY_SAMPLE_COMPANY_NAME.toLowerCase()].includes(data.companyName.trim().toLowerCase()) || (data.authorizedSignatory && /[^\x20-\x7e]/.test(data.authorizedSignatory)) ||
      !((data.identityType === null && data.maskedIdentity === null) || (data.identityType !== null && ["PAN", "Aadhaar"].includes(data.identityType) && /^TEST-\*+[A-Z0-9]{1,4}$/i.test(masked))) ||
      !dateIsValid(data.paymentDate) || !dateIsValid(data.maturityDate) || Date.parse(`${data.maturityDate}T00:00:00Z`) - Date.parse(`${data.paymentDate}T00:00:00Z`) !== 30 * 86400000 ||
      !Number.isSafeInteger(data.amountMinor) || data.amountMinor <= 0 || !Number.isFinite(data.profitSharePercent) || data.profitSharePercent < 0 || data.profitSharePercent > 100) {
    throw new Error("Invalid sandbox agreement data");
  }
  const pdf = await PDFDocument.load(await readVerifiedTemplate("agreement-sandbox-v2", expectedTemplateSha256), { updateMetadata: false });
  if (pdf.getPageCount() !== 1) throw new Error("Invalid agreement template");
  const page = pdf.getPage(0);
  const regular = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  // Keep the watermark below both the template and the personalized content.
  page.drawText("SAMPLE - NOT LEGALLY BINDING", { x: 62, y: 270, size: 25, font: bold, color: rgb(0.7, 0.1, 0.1), opacity: 0.10, rotate: degrees(32) });
  moveWatermarkBehindContent(page);
  if (data.companyName === COMPANY_NAME) {
    page.drawRectangle({ x: 47, y: 794, width: 320, height: 21, color: rgb(1, 1, 1) });
    page.drawText(COMPANY_NAME.toUpperCase(), { x: 48, y: 798, size: 14, font: bold, color: rgb(0.08, 0.15, 0.27) });
    if (data.authorizedSignatory) page.drawText(`Authorized signatory: ${data.authorizedSignatory}`, { x: 304, y: 220, size: 8, font: regular, color: rgb(0.08, 0.15, 0.27) });
  }
  const write = (value: string, y: number) => {
    if (regular.widthOfTextAtSize(value, 9) > 360) throw new Error("Agreement field exceeds template space");
    page.drawText(value, { x: 181, y, size: 9, font: regular, color: rgb(0.08, 0.15, 0.27) });
  };
  write(data.agreementReference, 726); write(data.companyName, 706);
  write(data.companyAddress?.trim() || "Not provided", 686);
  write(data.investorName, 660); write(data.address, 640); write(data.mobile, 620); write(data.email, 600);
  write(data.identityType === null ? "Not provided" : `${data.identityType}: ${masked}`, 580);
  write(`INR ${new Intl.NumberFormat("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(data.amountMinor / 100)}`, 554);
  write(data.paymentReference, 534); write(data.paymentDate, 514); write(data.maturityDate, 494);
  write("30 days", 474); write(`${data.profitSharePercent}% of actual distributable net profit`, 454);
  const words = data.capitalSettlementTerms.trim().split(/\s+/);
  const lines: string[] = [];
  for (const word of words) {
    const candidate = lines.length ? `${lines[lines.length - 1]} ${word}` : word;
    if (regular.widthOfTextAtSize(candidate, 8.5) <= 499) {
      if (lines.length) lines[lines.length - 1] = candidate; else lines.push(candidate);
    } else lines.push(word);
  }
  if (lines.length > 2 || lines.some(line => regular.widthOfTextAtSize(line, 8.5) > 499)) throw new Error("Capital settlement terms exceed template space");
  lines.forEach((line, i) => page.drawText(line, { x: 48, y: 285 - i * 12, size: 8.5, font: regular, color: rgb(0.08, 0.15, 0.27) }));
  pdf.setTitle("Sample investment agreement - not legally binding");
  return pdf.save();
}
