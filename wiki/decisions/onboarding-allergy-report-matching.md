# Onboarding Allergy Reports on an Existing Patient

## Timeline

### 2026-12-10 — Open question 15 of spec 01 resolved (review finding M4)
- On 2026-12-10, the spec 01 review found that anyone holding a pre-registration link could attach pending allergy reports to another patient by typing that patient's CPF or CNS. A pending report feeds the prescription safety engine: it raises CRITICAL alerts that force a justification and shows in the allergies banner, where a doctor may confirm it.
- Decision: `submitOnboardingRegistration` attaches the report to a matched existing patient only on a complete match.
  - A link issued for a patient (`patient_onboarding_links.patient_id` set before use) attaches only when the matched patient is that patient.
  - An anonymous link (every link today) also requires the birth date to match the stored one.
  - Otherwise no report is created. The link is still consumed, the submitter sees the same `EXISTING_PATIENT` message (no hint about what matched), and the `ONBOARDING_LINK_COMPLETED` audit row carries `hasReportedAllergies: true` and `allergyReportAttached: false`, so reception can ask the patient at check-in. The reported text itself is not kept anywhere.
- Patient data is never overwritten by onboarding, whatever the match; that rule is unchanged.

## Related Pages
- [Spec 01 Deploy Checklist](./spec-01-deploy-checklist.md)
- [Doctor-First Program](./doctor-first-program.md)
- [Wiki Index](../index.md)
