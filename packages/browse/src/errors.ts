import type { ReasonCode } from "./contract.js";
export class BrowseError extends Error {
  constructor(
    readonly reason:
      | ReasonCode
      | "disabled"
      | "invalid_input"
      | "isolation_unavailable",
  ) {
    super(reason);
    this.name = "BrowseError";
  }
}
export function refuse(
  reason: ConstructorParameters<typeof BrowseError>[0],
): never {
  throw new BrowseError(reason);
}
