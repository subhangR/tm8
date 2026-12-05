import { createHash, createHmac } from "node:crypto";
import { refuse } from "./errors.js";
import type { ApprovalBinding, Digest } from "./contract.js";
/** RFC 8785 on validated I-JSON: UTF-16 key ordering and ECMAScript primitive serialization. */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value === "boolean" || typeof value === "string")
    return JSON.stringify(value);
  if (typeof value === "number") {
    if (!Number.isFinite(value)) refuse("invalid_input");
    return JSON.stringify(value);
  }
  if (Array.isArray(value))
    return "[" + value.map(canonicalJson).join(",") + "]";
  if (
    typeof value === "object" &&
    Object.getPrototypeOf(value) === Object.prototype
  )
    return (
      "{" +
      Object.keys(value)
        .sort()
        .map(
          (k) =>
            JSON.stringify(k) +
            ":" +
            canonicalJson((value as Record<string, unknown>)[k]),
        )
        .join(",") +
      "}"
    );
  refuse("invalid_input");
}
export function digest(value: unknown): Digest {
  return (
    "sha256:" + createHash("sha256").update(canonicalJson(value)).digest("hex")
  );
}
export function intentHash(binding: ApprovalBinding): Digest {
  return (
    "sha256:" +
    createHash("sha256")
      .update("tm8.browse.approval.v1\n")
      .update(canonicalJson(binding))
      .digest("hex")
  );
}
export function correlation(hash: Digest, key: Buffer): string {
  return createHmac("sha256", key).update(hash).digest("hex");
}
export const equal = (a: unknown, b: unknown): boolean =>
  canonicalJson(a) === canonicalJson(b);
