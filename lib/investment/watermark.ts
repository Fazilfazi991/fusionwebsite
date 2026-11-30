import { PDFArray, type PDFPage } from "pdf-lib";

/** Put the newly drawn watermark behind the template and start a fresh stream for filled fields. */
export function moveWatermarkBehindContent(page: PDFPage): void {
  const contents = page.node.Contents();
  if (!(contents instanceof PDFArray) || contents.size() < 2) throw new Error("Invalid template content streams");
  const last = contents.size() - 1;
  const watermark = contents.get(last);
  contents.remove(last);
  contents.insert(0, watermark);
  // pdf-lib caches the active stream; clear it so later fields use a new foreground stream.
  const writable = page as unknown as { contentStream?: unknown; contentStreamRef?: unknown };
  writable.contentStream = undefined;
  writable.contentStreamRef = undefined;
}
