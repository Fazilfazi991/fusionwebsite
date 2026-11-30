import "server-only";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";

// These hashes pin the source bytes for every document version and its retries.
const templates = {
  "agreement-v1": { file: "agreement-reference-v1.pdf", sha256: "3c8fbfcb89596c224a9e5e05d9db4e8f5563df586dead6a934920e7d785ce12e" },
  "receipt-v1": { file: "receipt-reference-v1.pdf", sha256: "8239985ab1a1719699acfa3230ddbab36cc39fb8b2527185a563a5f3017afa0d" },
  "agreement-sandbox-v2": { file: "agreement-sandbox-v2.pdf", sha256: "87b8a7fdd449c9e375db91a60fae62e8c930050e8406651b4731d3374b88afde" },
  "receipt-sandbox-v2": { file: "receipt-sandbox-v2.pdf", sha256: "9d52a35f33862f3609c2ba615fc4313ffda558a763ce7aab9a3a43958e66326f" }
} as const;

export async function readVerifiedTemplate(version: keyof typeof templates, expectedSha256?: string): Promise<Buffer> {
  const template = templates[version];
  const bytes = await readFile(path.join(process.cwd(), "lib", "investment", "templates", template.file));
  const actualSha256 = createHash("sha256").update(bytes).digest("hex");
  if (actualSha256 !== template.sha256 || (expectedSha256 !== undefined && actualSha256 !== expectedSha256)) throw new Error("Document template version mismatch");
  return bytes;
}
