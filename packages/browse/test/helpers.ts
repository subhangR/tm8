import type { ActionPayload, Scope, PolicyRequest } from "../src/contract.js";
import { digest } from "../src/canonical.js";
export const scope: Scope = {
  ownerId: "owner-fixture",
  taskId: "task-fixture",
  sessionId: "session-fixture",
  jobId: "job-fixture",
  policyVersion: 1,
};
export const origin = "http://shop.test";
export const money = (minorUnits: string) => ({
  minorUnits,
  currency: "USD",
  exponent: 2,
});
export function action(): ActionPayload {
  return {
    actionId: "action-1",
    actionRevision: 1,
    taskIntentRevision: 1,
    optionId: null,
    kind: "book",
    merchant: { displayName: "Synthetic fixture", origin },
    items: [
      {
        itemRef: "item-1",
        description: "Fake item",
        variant: "blue",
        quantity: 2,
        unitPrice: money("500"),
        lineTotal: money("1000"),
      },
    ],
    total: money("1200"),
    subtotal: money("1000"),
    taxes: money("100"),
    fees: money("100"),
    discounts: money("0"),
    delivery: {
      recipient: "Fake Canary Person",
      addressLines: ["12 Synthetic Road"],
      locality: "Fixture",
      region: "Test",
      postalCode: "00000",
      countryCode: "US",
      method: "fake",
      expectedWindow: "test",
    },
    travellers: [],
    journeys: [],
    contact: {
      name: "Fake Person",
      email: "fake@example.test",
      phone: "5550100",
    },
    formFields: [
      {
        fieldRef: "field-1",
        label: "Fake recipient",
        value: "Fake Canary Person",
      },
    ],
    terms: ["Fake no-cost fixture"],
    form: {
      target: {
        documentId: "doc-1",
        documentVersion: 1,
        frameOrigin: origin,
        elementRef: "submit-1",
        formRef: "form-1",
      },
      actionUrl: origin + "/commit",
      method: "POST",
      semanticPayloadDigest: digest("fake-payload"),
      requestTemplateDigest: digest("fake-template"),
    },
    previewId: "preview-1",
    previewDigest: digest("fake-preview"),
  };
}
export function request(kind: PolicyRequest["kind"] = "read"): PolicyRequest {
  return {
    schemaVersion: 1,
    operationId: "op-1",
    kind,
    target: null,
    destinationUrl: origin + "/",
    fillPlanId: null,
    previewId: null,
    intentId: null,
  };
}
