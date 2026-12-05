# Frozen-head XCHK evidence

Target 28ceb0d798bb1157264c373c082db776c4ae3ab6. All executions completed before checking out this docs-only results branch. Full commands and environment are in ../final-verdict.md and tm8 verdict doc 01a245a2-0664-75d9-ba79-daa1451a5d73.

Vault full run 2062/2062, capture-page 81/81, independent PG checks 8/8, phone-live 18/18. No bypass observed. Original probe run had two scratch import TypeErrors, not product failures; both initial and corrected receipts retained. JSON paths identify the reviewer's original checkout and scratch. To reproduce external scratch tests elsewhere, adapt only their absolute checkout paths and own PG URL; never point at shared production databases.

A2 count 2082 adds 20 review-only tests (8 approval, 1 audit API, 4 crypto, 7 DB permission) to the frozen 2062; those files are absent from the target. Own additional eight probes are separate. Browser subset 78 included in 2062; actual Chromium subset 29. The browser test-only sandbox-off setting does not establish production host isolation/availability.

No product edits, PR or deployment. This report does not close the remaining release/security gates. The immutable holdout inputs must remain hidden from C0 authors; no new case material is copied here.
