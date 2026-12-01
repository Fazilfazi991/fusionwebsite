import { z } from "zod";

const uuid = z.string().uuid();
const amount = z.number().int().positive().safe().max(100000000000);
const evidence = z.string().trim().min(1).max(300);
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
export const offlineCommand = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("investment"), investorId: uuid, reference: z.string().trim().min(1).max(80), amountMinor: amount, startDate: date, evidenceReference: evidence, idempotencyKey: uuid }).strict(),
  ...(["confirmed_profit", "offline_settlement"] as const).map(kind => z.object({ kind: z.literal(kind), investmentId: uuid, amountMinor: amount, eventDate: date, evidenceReference: evidence, idempotencyKey: uuid }).strict()),
  z.object({ kind: z.literal("request_review"), requestId: uuid, decision: z.enum(["approved", "rejected"]), note: z.string().trim().min(1).max(1000), idempotencyKey: uuid }).strict(),
  z.object({ kind: z.literal("submission_review"), submissionId: uuid, decision: z.enum(["approved", "rejected"]), evidenceReference: evidence, idempotencyKey: uuid, synthetic: z.boolean().optional() }).strict(),
]);
export const offlineRequest = z.object({ investmentId: uuid, kind: z.enum(["withdrawal", "reinvestment"]), amountMinor: amount, idempotencyKey: uuid }).strict();
export const historicalSubmission = z.object({ reference: z.string().trim().regex(/^[A-Za-z0-9][A-Za-z0-9/-]{5,63}$/), amountMinor: amount, transactionDate: date, idempotencyKey: uuid, alreadyCompleted: z.literal(true) }).strict();

export function validWrite(request: Request): boolean {
  const origin = request.headers.get("origin");
  return (!origin || origin === new URL(request.url).origin) && request.headers.get("content-type")?.toLowerCase().startsWith("application/json") === true;
}
