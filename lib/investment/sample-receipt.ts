import "server-only";

import { degrees, PDFDocument, rgb, StandardFonts } from "pdf-lib";
import { moveWatermarkBehindContent } from "./watermark";
import { readVerifiedTemplate } from "./template-assets";

/** Data must come from an approved sandbox submission and its associated project. */
export type SampleReceiptData = {
  receiptReference: string;
  investorName: string;
  projectName: string;
  projectReference: string;
  paymentReference: string;
  amountMinor: number;
  paymentDate: string;
};

/** Render a watermarked sample only. Production receipt issuance is intentionally unsupported. */
export async function renderSampleReceipt(data: SampleReceiptData, expectedTemplateSha256?: string): Promise<Uint8Array> {
  if (!Number.isSafeInteger(data.amountMinor) || data.amountMinor <= 0 || !/^\d{4}-\d{2}-\d{2}$/.test(data.paymentDate) ||
      Number.isNaN(Date.parse(`${data.paymentDate}T00:00:00Z`)) || new Date(`${data.paymentDate}T00:00:00Z`).toISOString().slice(0, 10) !== data.paymentDate) {
    throw new Error("Invalid sample receipt amount or date");
  }
  const fields = [data.receiptReference, data.investorName, data.projectName, data.projectReference, data.paymentReference];
  if (fields.some(value => !value?.trim() || /[^\x20-\x7e]/.test(value))) {
    throw new Error("Sample receipt fields are missing or unsupported");
  }
  const source = await readVerifiedTemplate("receipt-v1", expectedTemplateSha256);
  const pdf = await PDFDocument.load(source, { updateMetadata: false });
  if (pdf.getPageCount() !== 1) throw new Error("Invalid receipt template");
  const page = pdf.getPage(0);
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  // Keep the watermark below both the template and the personalized content.
  page.drawText("SIMULATED PAYMENT - NOT PROOF OF FUNDS", { x: 23, y: 280, size: 13, font: bold, color: rgb(0.7, 0.1, 0.1), rotate: degrees(35), opacity: 0.10 });
  moveWatermarkBehindContent(page);
  const ink = rgb(0.08, 0.16, 0.29);
  const line = (text: string, x: number, y: number, width: number, size = 9) => {
    if (font.widthOfTextAtSize(text, size) > width) throw new Error("Sample receipt field exceeds template space");
    page.drawRectangle({ x, y: y - 2, width, height: 13, color: rgb(1, 1, 1) });
    page.drawText(text, { x, y, size, font, color: ink });
  };
  const amount = new Intl.NumberFormat("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(data.amountMinor / 100);
  if (bold.widthOfTextAtSize(amount, 16) > 110) throw new Error("Sample receipt amount exceeds template space");
  page.drawRectangle({ x: 174, y: 414, width: 126, height: 21, color: rgb(0.945, 0.957, 0.976) });
  page.drawText(amount, { x: 176, y: 418, size: 16, font: bold, color: ink });
  line(data.receiptReference, 174, 369, 145);
  line(data.paymentDate, 174, 344, 145);
  line(data.investorName, 174, 319, 145);
  line(data.projectName, 174, 294, 145);
  line(data.projectReference, 174, 269, 145);
  line(data.paymentReference, 174, 244, 145);
  pdf.setTitle("Simulated payment receipt - not proof of funds");
  return pdf.save();
}
