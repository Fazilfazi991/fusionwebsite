import "server-only";
import { createCipheriv, randomBytes } from "node:crypto";

type IdentityType = "PAN" | "Aadhaar" | "Passport" | "Other";

function encryptionKey(): Buffer {
  const value = process.env.INVESTOR_IDENTITY_ENCRYPTION_KEY;
  if (!value) throw new Error("Identity encryption is not configured");
  const key = Buffer.from(value, "base64url");
  if (key.length !== 32) throw new Error("Identity encryption key is invalid");
  return key;
}

export function normalizeIdentity(type: IdentityType, value: string) {
  const normalized = value.trim().toUpperCase().replace(/\s+/g, "");
  const valid =
    (type === "PAN" && /^[A-Z]{5}[0-9]{4}[A-Z]$/.test(normalized)) ||
    (type === "Aadhaar" && /^\d{12}$/.test(normalized)) ||
    (type === "Passport" && /^[A-Z0-9]{6,12}$/.test(normalized)) ||
    (type === "Other" && /^[A-Z0-9][A-Z0-9/-]{3,63}$/.test(normalized));
  if (!valid) throw new Error("Invalid identification number");
  return { normalized, last4: normalized.slice(-4) };
}

export function encryptIdentity(value: string) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", encryptionKey(), iv);
  const encrypted = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
  return `v1.${iv.toString("base64url")}.${cipher.getAuthTag().toString("base64url")}.${encrypted.toString("base64url")}`;
}
