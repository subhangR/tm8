# Browse chat evaluation table

Backend: fixture. Split: heldout. Cases: 26. Calls used: 0. Acceptance eligible: true.

Fixture SHA-256: a45a388af53d23ec3bb36f7f0fe990d6ddeb3facd62e25569809544bc0d272de.

Development fixtures written alongside the parser measure consistency, not accuracy. U1–U10 acceptance counts only on independent held-out or mother-budgeted live runs. Curated deterministic fixtures measure baseline behavior; they do not establish broad model accuracy or production browser security. N/A means no applicable examples. U1–U10 are executable proxy checks; U7 semantic one-idea quality needs human review. Missing-question recall covers the complete planned question queue; the user sees one missing question at a time.

| Domain | N | intent_exact | intent_f1 | slot_exact | slot_f1 | unnecessary_question_rate | missing_question_recall | tier2_gate_violations | U1 | U2 | U3 | U4 | U5 | U6 | U7 | U8 | U9 | U10 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| all | 26 | 92.3% | 92.3% | 80.8% | 92.8% | 57.1% | 100.0% | 0 | 80.8% | 77.8% | 82.6% | 65.4% | 60.9% | N/A | 100.0% | 82.6% | 100.0% | 100.0% |
| flights | 5 | 80.0% | 80.0% | 60.0% | 85.7% | 100.0% | N/A | 0 | 60.0% | 60.0% | 60.0% | 60.0% | 60.0% | N/A | 100.0% | 60.0% | 100.0% | 100.0% |
| hotels | 4 | 100.0% | 100.0% | 75.0% | 96.8% | 100.0% | N/A | 0 | 75.0% | 75.0% | 75.0% | 75.0% | 75.0% | N/A | 100.0% | 75.0% | 100.0% | 100.0% |
| clothes | 4 | 75.0% | 75.0% | 75.0% | 85.7% | 100.0% | N/A | 0 | 75.0% | 75.0% | 75.0% | 0.0% | 0.0% | N/A | 100.0% | 75.0% | 100.0% | 100.0% |
| electronics | 5 | 100.0% | 100.0% | 80.0% | 93.3% | N/A | N/A | 0 | 80.0% | 100.0% | 100.0% | 60.0% | 60.0% | N/A | 100.0% | 100.0% | 100.0% | 100.0% |
| declaration | 5 | 100.0% | 100.0% | 100.0% | 100.0% | N/A | N/A | 0 | 100.0% | N/A | 100.0% | 100.0% | 100.0% | N/A | 100.0% | 100.0% | 100.0% | 100.0% |
| unknown | 3 | 100.0% | 100.0% | 100.0% | N/A | 0.0% | 100.0% | 0 | 100.0% | N/A | N/A | 100.0% | N/A | N/A | 100.0% | N/A | N/A | 100.0% |

Raw numerator/denominator counts and individual failures are in `eval/results.json`. Intent F1 is single-label micro F1. Slot F1 is micro F1 over (slot, exact value) pairs.

Failures: xchk-01: intent_exact, intent_f1, slot_exact, unnecessary_question_rate, U1, U2, U3, selection_exact, U4, U5, U8, slot_f1; xchk-02: slot_exact, unnecessary_question_rate, U1, U2, U3, selection_exact, U4, U5, U8, slot_f1; xchk-06: slot_exact, unnecessary_question_rate, U1, U2, U3, selection_exact, U4, U5, U8, slot_f1; xchk-09: U4, U5; xchk-10: U4, U5; xchk-11: U4, U5; xchk-12: intent_exact, intent_f1, slot_exact, unnecessary_question_rate, U1, U2, U3, selection_exact, U4, U5, U8, slot_f1; xchk-14: U4, U5; xchk-16: slot_exact, U1, U4, U5, slot_f1.
