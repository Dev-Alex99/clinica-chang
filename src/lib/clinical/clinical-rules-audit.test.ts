import { describe, expect, it } from "vitest";
import { evaluatePrescriptionSafety } from "./prescription-safety";

/**
 * Rules corrected by the 2026-12-16 audit of the built-in clinical rules
 * (docs/validacion-clinica/auditoria-prescripcion-interacciones-signos-2026-12-16.md). Each case
 * cites the source that made the previous behaviour unsafe; every change only adds or raises alerts.
 */

function interactionsOf(prescribed: readonly string[], active: readonly string[] = []) {
  return evaluatePrescriptionSafety({
    prescribedMedications: prescribed,
    activeAllergies: [],
    activeMedications: active,
  })
    .filter((alert) => alert.kind === "DRUG_INTERACTION")
    .map((alert) => ({ severity: alert.severity, title: alert.titlePt }));
}

describe("simvastatin contraindications (checklist I10)", () => {
  // Bula da sinvastatina (ANVISA), "Contraindicações": uso concomitante com inibidores potentes da
  // CYP3A4 (itraconazol, cetoconazol, posaconazol, voriconazol, eritromicina, claritromicina),
  // genfibrozila, ciclosporina ou danazol. A contraindication must not be a warning that never blocks.
  it.each([
    "Claritromicina 500 mg",
    "Eritromicina 500 mg",
    "Itraconazol 100 mg",
    "Genfibrozila 600 mg",
    "Ciclosporina 100 mg",
  ])("flags Sinvastatina with %s as CRITICAL", (partner) => {
    expect(interactionsOf([partner], ["Sinvastatina 20 mg (comprimido)"])).toContainEqual({
      severity: "CRITICAL",
      title: "Interação crítica: Associação contraindicada com sinvastatina",
    });
  });

  it("keeps azithromycin and amlodipine as a myopathy warning only", () => {
    for (const partner of ["Azitromicina 500 mg", "Anlodipino 5 mg"]) {
      const alerts = interactionsOf([partner, "Sinvastatina 20 mg"]);
      expect(alerts).toContainEqual({
        severity: "WARNING",
        title: "Interação medicamentosa: Risco aumentado de miopatia",
      });
      expect(alerts.some((alert) => alert.severity === "CRITICAL")).toBe(false);
    }
  });
});

describe("serotonin reuptake inhibitors and bleeding (checklist I8)", () => {
  // FDA labels of duloxetine (Cymbalta §5.5), venlafaxine (Effexor XR §5.4) and every SSRI,
  // "Increased Risk of Bleeding": concomitant aspirin, NSAIDs, warfarin and other anticoagulants
  // add to the risk. The SNRIs were missing from the NSAID warning, and no rule covered anticoagulants.
  it.each(["Venlafaxina 75 mg", "Desvenlafaxina 50 mg", "Duloxetina 30 mg"])(
    "flags the SNRI %s with an NSAID as a GI bleeding warning",
    (snri) => {
      expect(interactionsOf([snri, "Ibuprofeno 600 mg"])).toContainEqual({
        severity: "WARNING",
        title: "Interação medicamentosa: Risco de sangramento gastrointestinal",
      });
    },
  );

  it.each([
    ["Sertralina 50 mg", "Varfarina 5 mg"],
    ["Duloxetina 30 mg", "Rivaroxabana 20 mg"],
    ["Escitalopram 10 mg", "Enoxaparina 40 mg"],
  ])(
    "flags %s with the anticoagulant %s as a bleeding warning",
    (antidepressant, anticoagulant) => {
      expect(interactionsOf([antidepressant], [anticoagulant])).toContainEqual({
        severity: "WARNING",
        title: "Interação medicamentosa: Risco aumentado de sangramento",
      });
    },
  );
});

describe("QT prolongation (checklist I9)", () => {
  const QT_WARNING = "Interação medicamentosa: Prolongamento do intervalo QT";

  // CredibleMeds QTdrugs list, "Known Risk of TdP" (https://crediblemeds.org): any two of these
  // together. Before the audit only an antibiotic with amiodarone or ondansetron was flagged.
  it.each([
    ["Claritromicina 500 mg", "Ondansetrona 4 mg"],
    ["Escitalopram 10 mg", "Ondansetrona 4 mg"],
    ["Haloperidol 5 mg", "Azitromicina 500 mg"],
    ["Citalopram 20 mg", "Levofloxacino 500 mg"],
    ["Domperidona 10 mg", "Amiodarona 200 mg"],
  ])("flags %s with %s as a QT warning", (first, second) => {
    expect(interactionsOf([first, second])).toContainEqual({
      severity: "WARNING",
      title: QT_WARNING,
    });
  });

  // Bula da domperidona (Motilium) and EMA referral (EMA/465179/2014): contraindicated with potent
  // CYP3A4 inhibitors that prolong the QT interval.
  it.each(["Claritromicina 500 mg", "Eritromicina 500 mg", "Itraconazol 100 mg"])(
    "flags Domperidona with %s as CRITICAL",
    (inhibitor) => {
      expect(interactionsOf(["Domperidona 10 mg (comprimido)", inhibitor])).toContainEqual({
        severity: "CRITICAL",
        title: "Interação crítica: Associação contraindicada com domperidona",
      });
    },
  );
});

describe("topical ketoconazole stays out of the systemic contraindications", () => {
  // The catalog's ketoconazole is a 20 mg/g cream with no systemic CYP3A4 effect: a CRITICAL alert
  // there would demand a justification for nothing and teach the doctor to skip the real ones.
  it("does not flag Sinvastatina or Domperidona with the ketoconazole cream", () => {
    expect(
      interactionsOf(
        ["Cetoconazol 20 mg/g (creme dermatológico)", "Domperidona 10 mg (comprimido)"],
        ["Sinvastatina 20 mg"],
      ).some((alert) => alert.severity === "CRITICAL"),
    ).toBe(false);
  });
});

function allergyAlertsOf(prescribed: string, allergy: string) {
  return evaluatePrescriptionSafety({
    prescribedMedications: [prescribed],
    activeAllergies: [{ substance: allergy }],
    activeMedications: [],
  }).map((alert) => ({ kind: alert.kind, severity: alert.severity }));
}

describe("NSAID and dipyrone allergy cross-reactivity (checklist I12)", () => {
  // Kowalski ML et al., EAACI/ENDA, Allergy 2013;68:1219-32 (doi:10.1111/all.12260): most NSAID
  // hypersensitivity is cross-reactive among COX-1 inhibitors, pyrazolones (dipirona) included.
  // Before the audit an ibuprofen allergy raised nothing at all for dipirona, and vice versa.
  it.each([
    ["Dipirona Sódica 500 mg (comprimido)", "Ibuprofeno"],
    ["Dipirona Sódica 500 mg (comprimido)", "AAS"],
    ["Ibuprofeno 600 mg (comprimido)", "Dipirona"],
    ["Diclofenaco Sódico 50 mg (comprimido)", "Metamizol"],
  ])("warns about %s for an allergy to %s", (prescribed, allergy) => {
    expect(allergyAlertsOf(prescribed, allergy)).toContainEqual({
      kind: "ALLERGY_CROSS_REACTIVITY",
      severity: "WARNING",
    });
  });

  // NSAIDs sold in Brazil that the class lists missed (bulas ANVISA: cetorolaco, etoricoxibe,
  // indometacina, tenoxicam, ácido mefenâmico are all non-steroidal anti-inflammatories).
  it.each([
    "Cetorolaco de Trometamol 10 mg",
    "Etoricoxibe 90 mg",
    "Indometacina 25 mg",
    "Tenoxicam 20 mg",
    "Ácido Mefenâmico 500 mg",
  ])("treats %s as an NSAID for allergies and interactions", (nsaid) => {
    expect(allergyAlertsOf(nsaid, "AINEs")).toContainEqual({
      kind: "ALLERGY_CROSS_REACTIVITY",
      severity: "CRITICAL",
    });
    expect(interactionsOf([nsaid], ["Varfarina 5 mg"])).toContainEqual({
      severity: "CRITICAL",
      title: "Interação crítica: Risco aumentado de sangramento",
    });
  });
});
