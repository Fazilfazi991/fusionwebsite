import "server-only";
import { degrees, PDFDocument, rgb, StandardFonts } from "pdf-lib";
import { readVerifiedTemplate } from "./template-assets";
import { moveWatermarkBehindContent } from "./watermark";

export type SampleAgreementData = {
  agreementDate: string; investorName: string; identityType: "PAN" | "Aadhaar"; maskedIdentity: string; address: string;
  mobile: string; email: string; partnerName: string; entityType: string; partnerAddress: string;
  representative: string; representativeDesignation: string; representativeAuthorized: boolean; projectName: string; projectDescription: string;
  projectReference: string; location: string; amountMinor: number; paymentDate: string;
  maturityDate: string; profitSharePercent: number; paymentReference: string;
  beneficiaryName: string; beneficiaryReference: string; capitalSettlementTerms: string;
};

/** Renders only a clearly watermarked simulation; finalized legal documents are unsupported. */
export async function renderSampleAgreement(data: SampleAgreementData, expectedTemplateSha256?: string): Promise<Uint8Array> {
  const datePattern = /^\d{4}-\d{2}-\d{2}$/;
  const dates = [data.agreementDate, data.paymentDate, data.maturityDate];
  const maskedIdentity = data.maskedIdentity?.replaceAll("•", "*");
  if (data.representativeAuthorized !== true || !["PAN", "Aadhaar"].includes(data.identityType) || !/^TEST-\*+[A-Z0-9]{1,4}$/i.test(maskedIdentity) || data.location?.toLowerCase() !== "india" ||
      dates.some(d => !datePattern.test(d) || Number.isNaN(Date.parse(`${d}T00:00:00Z`)) || new Date(`${d}T00:00:00Z`).toISOString().slice(0, 10) !== d) ||
      Date.parse(`${data.maturityDate}T00:00:00Z`) - Date.parse(`${data.paymentDate}T00:00:00Z`) !== 30 * 86400000 ||
      !Number.isSafeInteger(data.amountMinor) || data.amountMinor <= 0 ||
      !Number.isFinite(data.profitSharePercent) || data.profitSharePercent < 0 || data.profitSharePercent > 100) {
    throw new Error("Invalid agreement terms or authorization");
  }
  const values = [data.investorName, maskedIdentity, data.address, data.mobile, data.email, data.partnerName,
    data.entityType, data.partnerAddress, data.representative, data.representativeDesignation, data.projectName, data.projectDescription, data.projectReference,
    data.paymentReference, data.beneficiaryName, data.beneficiaryReference, data.capitalSettlementTerms];
  if (values.some(value => !value?.trim() || /[^\x20-\x7e]/.test(value))) throw new Error("Agreement fields are missing or unsupported");
  const pdf = await PDFDocument.load(await readVerifiedTemplate("agreement-v1", expectedTemplateSha256), { updateMetadata: false });
  if (pdf.getPageCount() !== 1) throw new Error("Invalid agreement template");
  const page = pdf.getPage(0);
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  // Keep the watermark below both the template and the personalized content.
  page.drawText("SAMPLE - NOT LEGALLY BINDING", { x: 80, y: 300, size: 26, font: bold, color: rgb(0.7, 0.1, 0.1), opacity: 0.10, rotate: degrees(32) });
  moveWatermarkBehindContent(page);
  const write = (text: string, x: number, y: number, width: number, size = 6.4) => {
    if (font.widthOfTextAtSize(text, size) > width) throw new Error("Agreement field exceeds template space");
    page.drawRectangle({ x, y: y - 1.5, width, height: 8, color: rgb(1, 1, 1) });
    page.drawText(text, { x, y, size, font, color: rgb(0, 0, 0) });
  };
  write(data.agreementDate, 135, 776, 70);
  write(data.investorName, 176, 754, 154);
  if (data.identityType === "Aadhaar") write("ID:", 334, 754, 18);
  write(maskedIdentity, 352, 754, 190);
  write(data.address, 182, 746, 148); write(`${data.mobile} / ${data.email}`, 380, 746, 162, 5.5);
  write(data.partnerName, 194, 733, 136); write(data.entityType, 368, 733, 174);
  write(data.partnerAddress, 182, 725, 148); write(`${data.representative}, ${data.representativeDesignation}`, 414, 725, 128, 5.5);
  write(`${data.projectName}: ${data.projectDescription}`, 235, 711, 306); write(data.projectReference, 222, 703, 107);
  const amount = new Intl.NumberFormat("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(data.amountMinor / 100);
  write(amount, 143, 675, 68); write(data.paymentDate, 399, 675, 66);
  write(data.maturityDate, 399, 662, 66); write(String(data.profitSharePercent), 123, 649, 24);
  write(data.paymentReference, 398, 649, 68); write(data.beneficiaryName, 171, 635, 88);
  write(data.beneficiaryReference, 326, 635, 97); write(data.capitalSettlementTerms, 266, 533, 258);
  pdf.setTitle("Sample project investment agreement - not legally binding");
  return pdf.save();
}
