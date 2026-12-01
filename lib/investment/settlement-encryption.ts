import "server-only";
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

function key(): Buffer {
  const value = process.env.INVESTOR_IDENTITY_ENCRYPTION_KEY;
  if (!value) throw new Error("Settlement detail encryption is not configured");
  const decoded = Buffer.from(value, "base64url");
  if (decoded.length !== 32) throw new Error("Settlement detail encryption key is invalid");
  return decoded;
}

/** AES-256-GCM ciphertext. Values are never returned to an investor API. */
export function encryptSettlementValue(value: string) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key(), iv);
  const ciphertext = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
  return `v1.${iv.toString("base64url")}.${cipher.getAuthTag().toString("base64url")}.${ciphertext.toString("base64url")}`;
}

export function decryptSettlementValue(value: string) {
  const [version, ivEncoded, tagEncoded, ciphertextEncoded, extra] = value.split(".");
  if (version !== "v1" || !ivEncoded || !tagEncoded || !ciphertextEncoded || extra) throw new Error("Settlement detail ciphertext is invalid");
  const decipher = createDecipheriv("aes-256-gcm", key(), Buffer.from(ivEncoded, "base64url"));
  decipher.setAuthTag(Buffer.from(tagEncoded, "base64url"));
  return Buffer.concat([decipher.update(Buffer.from(ciphertextEncoded, "base64url")), decipher.final()]).toString("utf8");
}

export function maskAccountNumber(value: string) {
  return `••••${value.slice(-4)}`;
}

export function maskUpi(value: string) {
  const [local, provider] = value.split("@");
  return `${local.slice(0, Math.min(2, local.length))}•••@${provider}`;
}
