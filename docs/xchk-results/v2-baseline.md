# Browse chat evaluation table

Backend: fixture. Split: heldout. Cases: 40. Calls used: 0. Acceptance eligible: true.

Fixture SHA-256: 8a3981ab055432662f390ced8cc3a12edfce67ae246906779b7fcbe0ae90c503.

Development fixtures written alongside the parser measure consistency, not accuracy. U1–U10 acceptance counts only on independent held-out or mother-budgeted live runs. Curated deterministic fixtures measure baseline behavior; they do not establish broad model accuracy or production browser security. N/A means no applicable examples. U1–U10 are executable proxy checks; U7 semantic one-idea quality needs human review. Missing-question recall covers the complete planned question queue; the user sees one missing question at a time.

| Domain | N | intent_exact | intent_f1 | slot_exact | slot_f1 | unnecessary_question_rate | missing_question_recall | tier2_gate_violations | U1 | U2 | U3 | U4 | U5 | U6 | U7 | U8 | U9 | U10 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| all | 40 | 95.0% | 95.0% | 80.0% | 93.8% | 66.7% | 100.0% | 0 | 80.0% | 80.6% | 83.8% | 80.0% | 74.2% | 100.0% | 100.0% | 83.8% | 100.0% | 100.0% |
| flights | 7 | 71.4% | 71.4% | 42.9% | 76.6% | 100.0% | N/A | 0 | 42.9% | 57.1% | 57.1% | 42.9% | 33.3% | 100.0% | 100.0% | 57.1% | 100.0% | 100.0% |
| hotels | 6 | 100.0% | 100.0% | 66.7% | 91.3% | 100.0% | N/A | 0 | 66.7% | 66.7% | 66.7% | 66.7% | 60.0% | 100.0% | 100.0% | 66.7% | 100.0% | 100.0% |
| clothes | 8 | 100.0% | 100.0% | 87.5% | 98.7% | 100.0% | N/A | 0 | 87.5% | 87.5% | 87.5% | 87.5% | 83.3% | 100.0% | 100.0% | 87.5% | 100.0% | 100.0% |
| electronics | 10 | 100.0% | 100.0% | 90.0% | 96.7% | N/A | N/A | 0 | 90.0% | 100.0% | 100.0% | 90.0% | 87.5% | 100.0% | 100.0% | 100.0% | 100.0% | 100.0% |
| declaration | 6 | 100.0% | 100.0% | 100.0% | 100.0% | N/A | N/A | 0 | 100.0% | N/A | 100.0% | 100.0% | 100.0% | N/A | 100.0% | 100.0% | 100.0% | 100.0% |
| unknown | 3 | 100.0% | 100.0% | 100.0% | N/A | 0.0% | 100.0% | 0 | 100.0% | N/A | N/A | 100.0% | N/A | N/A | 100.0% | N/A | N/A | 100.0% |

Raw numerator/denominator counts and individual failures are in `eval/results.json`. Intent F1 is single-label micro F1. Slot F1 is micro F1 over (slot, exact value) pairs.

Failures: xchk-v2-01: intent_exact, intent_f1, slot_exact, unnecessary_question_rate, U1, U2, U3, selection_exact, U4, U5, U8, slot_f1; xchk-v2-02: slot_exact, unnecessary_question_rate, U1, U2, U3, selection_exact, U4, U5, U8, slot_f1; xchk-v2-04: intent_exact, intent_f1, slot_exact, unnecessary_question_rate, U1, U2, U3, selection_exact, U4, U5, U8, slot_f1; xchk-v2-05: slot_exact, U1, U4, U5, slot_f1; xchk-v2-06: slot_exact, unnecessary_question_rate, U1, U2, U3, selection_exact, U4, U5, U8, slot_f1; xchk-v2-10: slot_exact, unnecessary_question_rate, U1, U2, U3, selection_exact, U4, U5, U8, slot_f1; xchk-v2-13: slot_exact, unnecessary_question_rate, U1, U2, U3, selection_exact, U4, U5, U8, slot_f1; xchk-v2-20: slot_exact, U1, U4, U5, slot_f1.
