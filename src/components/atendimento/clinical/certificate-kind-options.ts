/** The kinds of Atestado Médico the documents panel offers (CFM Res. 2.381/2024). */

export type MedicalCertificateKindValue =
  | "AFASTAMENTO"
  | "COMPARECIMENTO"
  | "ACOMPANHAMENTO"
  | "SAUDE";

export const CERTIFICATE_KIND_OPTIONS: readonly {
  readonly value: MedicalCertificateKindValue;
  readonly label: string;
  readonly defaultTitle: string;
}[] = [
  {
    value: "AFASTAMENTO",
    label: "Atestado de Afastamento",
    defaultTitle: "Atestado Médico",
  },
  {
    value: "COMPARECIMENTO",
    label: "Declaração de Comparecimento",
    defaultTitle: "Declaração de Comparecimento",
  },
  {
    value: "ACOMPANHAMENTO",
    label: "Atestado de Acompanhamento",
    defaultTitle: "Atestado de Acompanhamento",
  },
  {
    value: "SAUDE",
    label: "Atestado de Saúde",
    defaultTitle: "Atestado de Saúde",
  },
];
