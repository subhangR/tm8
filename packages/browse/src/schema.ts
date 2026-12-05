import { z } from "zod";
import { isIP } from "node:net";
import { refuse } from "./errors.js";
const text = (max = 8192) =>
  z
    .string()
    .max(max)
    .refine(
      (v) =>
        Buffer.byteLength(v) <= max &&
        !/[\u0000-\u0008\u000b-\u001f\u007f\ud800-\udfff]/u.test(v),
      "invalid text",
    );
export const idSchema = text(128).refine((v) => /^[A-Za-z0-9_:.-]+$/.test(v));
export const digestSchema = z.string().regex(/^sha256:[a-f0-9]{64}$/);
export const revisionSchema = z.number().int().positive().safe();
export function canonicalUrl(value: string, fixture = false): URL {
  if (
    !/^https?:\/\//.test(value) ||
    /[^\x00-\x7f%]/.test(value.split("/")[2] ?? "") ||
    /%/.test(value.split("/")[2] ?? "") ||
    Buffer.byteLength(value) > 4096 ||
    /[\\\s\u0000-\u001f\u007f]/u.test(value) ||
    /%(?:00|0[ad]|5c)/i.test(value)
  )
    refuse("unsafe_origin");
  let u: URL;
  try {
    u = new URL(value);
  } catch {
    refuse("unsafe_origin");
  }
  if (
    u.username ||
    u.password ||
    u.hostname.endsWith(".") ||
    u.hash ||
    u.port ||
    isIP(u.hostname.replace(/^\[|\]$/g, ""))
  )
    refuse("unsafe_origin");
  if (
    fixture
      ? !(u.protocol === "http:" && /^[a-z0-9-]+\.test$/.test(u.hostname))
      : u.protocol !== "https:"
  )
    refuse("unsafe_origin");
  if (
    !/^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$/.test(u.hostname) ||
    !u.hostname.includes(".") ||
    /(?:^|\.)(localhost|local|internal|metadata|home|lan|svc|cluster)(?:\.|$)/.test(
      u.hostname,
    )
  )
    refuse("unsafe_origin");
  if (
    u.hostname.length > 253 ||
    u.hostname
      .split(".")
      .some(
        (label) =>
          !label ||
          label.startsWith("xn--") ||
          label.length > 63 ||
          label.startsWith("-") ||
          label.endsWith("-"),
      )
  )
    refuse("unsafe_origin");
  return u;
}
export const originSchema = text(4096).refine((v) => {
  try {
    return canonicalUrl(v).origin === v;
  } catch {
    return false;
  }
});
// Fixture origins are a separate explicitly injected validation capability, never a live wire option.
export const fixtureOriginSchema = text(4096).refine((v) => {
  try {
    return canonicalUrl(v, true).origin === v;
  } catch {
    return false;
  }
});
export const scopeSchema = z
  .object({
    ownerId: idSchema,
    taskId: idSchema,
    sessionId: idSchema,
    jobId: idSchema,
    policyVersion: revisionSchema,
  })
  .strict();
export const targetSchema = z
  .object({
    documentId: idSchema,
    documentVersion: revisionSchema,
    frameOrigin: text(4096),
    elementRef: idSchema.nullable(),
    formRef: idSchema.nullable(),
  })
  .strict();
export const policyRequestSchema = z
  .object({
    schemaVersion: z.literal(1),
    operationId: idSchema,
    kind: z.enum([
      "navigate",
      "read",
      "search",
      "fill",
      "select",
      "preview",
      "submit",
      "book",
      "pay",
    ]),
    target: targetSchema.nullable(),
    destinationUrl: text(4096).nullable(),
    fillPlanId: idSchema.nullable(),
    previewId: idSchema.nullable(),
    intentId: idSchema.nullable(),
  })
  .strict();
const currencies: Record<string, number> = {
  USD: 2,
  EUR: 2,
  GBP: 2,
  AED: 2,
  INR: 2,
  JPY: 0,
  KWD: 3,
};
export const moneySchema = z
  .object({
    minorUnits: z.string().regex(/^(0|[1-9][0-9]{0,23})$/),
    currency: z.string(),
    exponent: z.number().int(),
  })
  .strict()
  .refine(
    (m) => currencies[m.currency] === m.exponent,
    "unsupported currency/exponent",
  );
const arr = <T extends z.ZodTypeAny>(t: T) => z.array(t).max(200);
const item = z
  .object({
    itemRef: idSchema,
    description: text(),
    variant: text(),
    quantity: revisionSchema,
    unitPrice: moneySchema,
    lineTotal: moneySchema,
  })
  .strict();
const delivery = z
  .object({
    recipient: text(),
    addressLines: arr(text()),
    locality: text(),
    region: text(),
    postalCode: text(),
    countryCode: text(2).refine((v) => /^[A-Z]{2}$/.test(v)),
    method: text(),
    expectedWindow: text(),
  })
  .strict();
const traveller = z
  .object({
    travellerRef: idSchema,
    fullName: text(),
    category: z.enum(["adult", "child", "infant"]),
  })
  .strict();
const journey = z
  .object({
    serviceRef: text(),
    from: text(),
    to: text(),
    startsAt: text(),
    endsAt: text(),
    timeZone: text(),
    cabinOrRoom: text(),
    fareOrRate: text(),
    cancellationTerms: text(),
  })
  .strict();
export const actionPayloadSchema = z
  .object({
    actionId: idSchema,
    actionRevision: revisionSchema,
    taskIntentRevision: revisionSchema,
    optionId: idSchema.nullable(),
    kind: z.enum(["submit", "book", "pay"]),
    merchant: z.object({ displayName: text(), origin: text(4096) }).strict(),
    items: arr(item),
    total: moneySchema,
    subtotal: moneySchema,
    taxes: moneySchema,
    fees: moneySchema,
    discounts: moneySchema,
    delivery: delivery.nullable(),
    travellers: arr(traveller),
    journeys: arr(journey),
    contact: z
      .object({ name: text(), email: text(), phone: text() })
      .strict()
      .nullable(),
    formFields: arr(
      z.object({ fieldRef: idSchema, label: text(), value: text() }).strict(),
    ),
    terms: arr(text()),
    form: z
      .object({
        target: targetSchema,
        actionUrl: text(4096),
        method: z.enum(["GET", "POST"]),
        semanticPayloadDigest: digestSchema,
        requestTemplateDigest: digestSchema,
      })
      .strict(),
    previewId: idSchema,
    previewDigest: digestSchema,
  })
  .strict()
  .superRefine((a, ctx) => {
    const monies = [
      a.subtotal,
      a.taxes,
      a.fees,
      a.discounts,
      ...a.items.flatMap((i) => [i.unitPrice, i.lineTotal]),
    ];
    if (
      monies.some(
        (m) =>
          m.currency !== a.total.currency || m.exponent !== a.total.exponent,
      ) ||
      a.items.some(
        (i) =>
          BigInt(i.unitPrice.minorUnits) * BigInt(i.quantity) !==
          BigInt(i.lineTotal.minorUnits),
      ) ||
      a.items.reduce((n, i) => n + BigInt(i.lineTotal.minorUnits), 0n) !==
        BigInt(a.subtotal.minorUnits) ||
      BigInt(a.subtotal.minorUnits) +
        BigInt(a.taxes.minorUnits) +
        BigInt(a.fees.minorUnits) -
        BigInt(a.discounts.minorUnits) !==
        BigInt(a.total.minorUnits)
    )
      ctx.addIssue({ code: "custom", message: "unreconciled money" });
  });
export const originPayloadSchema = z
  .object({
    origin: text(4096),
    purpose: text(),
    role: z.enum(["navigation", "asset", "api"]),
  })
  .strict();
export const approvalRequestSchema = z
  .object({
    operationId: idSchema,
    purpose: z.enum(["action", "origin"]),
    intentId: idSchema.nullable(),
    proposedOrigin: originPayloadSchema.nullable(),
  })
  .strict();
export const approvalAnswerSchema = z
  .object({
    approvalId: idSchema,
    intentHash: digestSchema,
    questionId: idSchema,
  })
  .strict();
export const approvalConsumeSchema = z
  .object({
    approvalId: idSchema,
    operationId: idSchema,
    intentHash: digestSchema,
    decisionId: idSchema,
  })
  .strict();
export function parse<T>(schema: z.ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value);
  if (!result.success) refuse("invalid_input");
  return result.data;
}
/** Closed JSON parser: JSON.parse's last-key-wins behavior is forbidden at the wire boundary. */
export function parseJson(source: string): unknown {
  if (Buffer.byteLength(source) > 256 * 1024) refuse("invalid_input");
  let at = 0;
  const ws = () => {
    while (/[\x20\t\r\n]/.test(source[at] ?? "x")) at++;
  };
  const str = (): string => {
    const start = at++;
    while (at < source.length) {
      const c = source[at++];
      if (c === '"') {
        try {
          return JSON.parse(source.slice(start, at));
        } catch {
          refuse("invalid_input");
        }
      }
      if (c === "\\") at++;
    }
    refuse("invalid_input");
  };
  const value = (depth = 0): void => {
    if (depth > 64) refuse("invalid_input");
    ws();
    const c = source[at];
    if (c === "{" || c === "[") {
      at++;
      const end = c === "{" ? "}" : "]";
      const keys = new Set<string>();
      ws();
      if (source[at] === end) {
        at++;
        return;
      }
      while (at < source.length) {
        if (c === "{") {
          ws();
          if (source[at] !== '"') refuse("invalid_input");
          const key = str();
          if (keys.has(key)) refuse("invalid_input");
          keys.add(key);
          ws();
          if (source[at++] !== ":") refuse("invalid_input");
        }
        value(depth + 1);
        ws();
        if (source[at] === end) {
          at++;
          return;
        }
        if (source[at++] !== ",") refuse("invalid_input");
      }
      refuse("invalid_input");
    } else if (c === '"') str();
    else {
      const m =
        /^(?:true|false|null|-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?)/.exec(
          source.slice(at),
        );
      if (!m) refuse("invalid_input");
      at += m[0].length;
    }
  };
  value();
  ws();
  if (at !== source.length) refuse("invalid_input");
  try {
    const data = JSON.parse(source);
    const finite = (v: unknown): boolean =>
      typeof v === "number"
        ? Number.isFinite(v)
        : v !== null && typeof v === "object"
          ? Object.values(v).every(finite)
          : true;
    if (!finite(data)) refuse("invalid_input");
    return data;
  } catch {
    refuse("invalid_input");
  }
}
