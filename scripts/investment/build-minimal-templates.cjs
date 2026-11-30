// Build immutable, unfilled sandbox v2 reference layouts. No investor data is used.
const { PDFDocument, StandardFonts, rgb } = require("pdf-lib");
const fs = require("node:fs/promises");
const path = require("node:path");

async function base(title, size) {
  const pdf = await PDFDocument.create();
  pdf.setTitle(title);
  pdf.setAuthor("Fusion Ventures FZ LLC");
  pdf.setCreationDate(new Date("2026-01-01T00:00:00.000Z"));
  pdf.setModificationDate(new Date("2026-01-01T00:00:00.000Z"));
  const page = pdf.addPage(size);
  const regular = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  return { pdf, page, regular, bold };
}
const ink = rgb(0.08, 0.15, 0.27);
const muted = rgb(0.35, 0.4, 0.48);
const light = rgb(0.84, 0.87, 0.9);
function text(page, font, value, x, y, size = 9, color = ink) {
  page.drawText(value, { x, y, size, font, color });
}
function horizontal(page, x, y, width) {
  page.drawLine({ start: { x, y }, end: { x: x + width, y }, color: light, thickness: 0.6 });
}
async function write(name, pdf) {
  const target = path.join(process.cwd(), "lib", "investment", "templates", name);
  await fs.writeFile(target, await pdf.save());
}

async function agreement() {
  const { pdf, page, regular, bold } = await base("Sample investment agreement v2", [595.28, 841.89]);
  text(page, bold, "FUSION VENTURES FZ LLC", 48, 798, 14);
  text(page, regular, "INVESTMENT AGREEMENT - 30-DAY SANDBOX SAMPLE", 48, 780, 9, muted);
  horizontal(page, 48, 769, 499);
  text(page, bold, "Agreement details", 48, 746, 10);
  for (const [label, y] of [["Agreement reference", 726], ["Company", 706], ["Company address", 686], ["Investor", 660], ["Investor address", 640], ["Mobile", 620], ["Email", 600], ["Masked identity", 580], ["Investment amount", 554], ["Payment reference", 534], ["Start date", 514], ["Maturity date", 494], ["Investment period", 474], ["Profit participation", 454]]) {
    text(page, regular, label, 48, y, 8, muted); horizontal(page, 181, y - 4, 366);
  }
  text(page, bold, "Basic terms", 48, 427, 10);
  const clauses = [
    "1. The amount stated above is the investor's simulated contribution under the recorded terms.",
    "2. Participation is a share of actual distributable net profit after applicable costs, expenses,",
    "   taxes and liabilities. No fixed or guaranteed profit is promised. If no distributable profit",
    "   exists, no profit payment is due.",
    "3. The period is 30 days from the recorded receipt date. Any extension must be agreed in writing.",
    "4. Capital settlement terms are stated below. Capital repayment is subject to those terms.",
    "5. The investor is not required to contribute additional funds to cover losses."
  ];
  clauses.forEach((line, i) => text(page, regular, line, 48, 410 - i * 14, 8.2));
  text(page, regular, "Capital settlement terms", 48, 300, 8, muted);
  horizontal(page, 48, 271, 499);
  text(page, bold, "Signatures", 48, 249, 10);
  horizontal(page, 48, 211, 215); horizontal(page, 304, 211, 243);
  text(page, regular, "Investor signature / date", 48, 197, 8, muted);
  text(page, regular, "Authorized company representative / date", 304, 197, 8, muted);
  text(page, regular, "Sample only. Revised wording requires approval before any binding agreement is issued.", 48, 148, 8, muted);
  text(page, regular, "No signature or acceptance is implied by payment verification.", 48, 134, 8, muted);
  await write("agreement-sandbox-v2.pdf", pdf);
}
async function receipt() {
  const { pdf, page, regular, bold } = await base("Simulated payment receipt v2", [419.53, 595.28]);
  text(page, bold, "FUSION VENTURES FZ LLC", 48, 548, 14);
  text(page, regular, "SIMULATED PAYMENT RECEIPT", 48, 529, 9, muted);
  horizontal(page, 48, 518, 323);
  page.drawRectangle({ x: 48, y: 448, width: 323, height: 54, color: rgb(0.95, 0.96, 0.98), borderColor: light, borderWidth: 0.6 });
  text(page, regular, "AMOUNT RECEIVED (SIMULATED)", 60, 484, 8, muted);
  text(page, bold, "INR", 60, 462, 15);
  for (const [label, y] of [["Receipt number", 421], ["Investor", 394], ["Payment date", 367], ["UTR / test reference", 340], ["Investment reference", 313], ["Investment period", 286]]) {
    text(page, regular, label, 48, y, 8.5, muted); horizontal(page, 177, y - 6, 194);
  }
  horizontal(page, 48, 248, 323);
  text(page, regular, "Simulation only. No funds have been confirmed as received.", 48, 225, 8, muted);
  text(page, regular, "This sample is not evidence of payment or a financial credit.", 48, 211, 8, muted);
  text(page, bold, "FUSION VENTURES FZ LLC", 48, 170, 9);
  text(page, regular, "Sandbox record - not an official receipt", 48, 155, 8, muted);
  await write("receipt-sandbox-v2.pdf", pdf);
}
Promise.all([agreement(), receipt()]).catch(() => { process.exitCode = 1; });
