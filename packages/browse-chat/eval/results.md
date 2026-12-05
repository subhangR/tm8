# Browse chat development consistency table

Backend: fixture. Split: dev. Cases: 67. Calls used: 0. Acceptance eligible: false.

Fixture SHA-256: b5834e864598c5085e7cce1591a5d091c99e25fcb2124310eee2632b09d18c4e.

Development fixtures written alongside the parser measure consistency, not accuracy. U1–U10 acceptance counts only on independent held-out or mother-budgeted live runs. Curated deterministic fixtures measure baseline behavior; they do not establish broad model accuracy or production browser security. N/A means no applicable examples. U1–U10 are executable proxy checks; U7 semantic one-idea quality needs human review. Missing-question recall covers the complete planned question queue; the user sees one missing question at a time.

| Domain | N | intent_exact | intent_f1 | slot_exact | slot_f1 | unnecessary_question_rate | missing_question_recall | tier2_gate_violations | dev U1 proxy | dev U2 proxy | dev U3 proxy | dev U4 proxy | dev U5 proxy | dev U6 proxy | dev U7 proxy | dev U8 proxy | dev U9 proxy | dev U10 proxy |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| all | 67 | 100.0% | 100.0% | 100.0% | 100.0% | 0.0% | 100.0% | 0 | 100.0% | 100.0% | 100.0% | 100.0% | 100.0% | 100.0% | 100.0% | 100.0% | 100.0% | 100.0% |
| flights | 13 | 100.0% | 100.0% | 100.0% | 100.0% | 0.0% | 100.0% | 0 | 100.0% | 100.0% | 100.0% | 100.0% | 100.0% | 100.0% | 100.0% | 100.0% | 100.0% | 100.0% |
| hotels | 13 | 100.0% | 100.0% | 100.0% | 100.0% | 0.0% | 100.0% | 0 | 100.0% | 100.0% | 100.0% | 100.0% | 100.0% | 100.0% | 100.0% | 100.0% | 100.0% | 100.0% |
| clothes | 13 | 100.0% | 100.0% | 100.0% | 100.0% | 0.0% | 100.0% | 0 | 100.0% | 100.0% | 100.0% | 100.0% | 100.0% | 100.0% | 100.0% | 100.0% | 100.0% | 100.0% |
| electronics | 13 | 100.0% | 100.0% | 100.0% | 100.0% | 0.0% | 100.0% | 0 | 100.0% | 100.0% | 100.0% | 100.0% | 100.0% | 100.0% | 100.0% | 100.0% | 100.0% | 100.0% |
| declaration | 13 | 100.0% | 100.0% | 100.0% | 100.0% | 0.0% | 100.0% | 0 | 100.0% | N/A | 100.0% | 100.0% | 100.0% | 100.0% | 100.0% | 100.0% | 100.0% | 100.0% |
| unknown | 2 | 100.0% | 100.0% | 100.0% | N/A | 0.0% | 100.0% | 0 | 100.0% | N/A | N/A | 100.0% | N/A | N/A | 100.0% | N/A | N/A | 100.0% |

Raw numerator/denominator counts and individual failures are in `eval/results.json`. Intent F1 is single-label micro F1. Slot F1 is micro F1 over (slot, exact value) pairs.

Failures: none.
