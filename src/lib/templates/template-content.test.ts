import { describe, expect, it } from "vitest";
import { CLINICAL_TEMPLATE_CATEGORIES } from "@/db/schema/enums";
import {
  TEMPLATE_CATEGORY_DOMAIN,
  parseSnippetTrigger,
  parseTemplateContent,
  templateCategoriesOf,
} from "./template-content";

describe("template category domains", () => {
  it("puts every category in exactly one domain, psychology holding only session templates", () => {
    expect(templateCategoriesOf("PSYCHOLOGY")).toEqual(["PSYCHOLOGY_SESSION"]);
    expect(templateCategoriesOf("MEDICAL")).toEqual([
      "PRESCRIPTION",
      "PRESCRIPTION_ITEM",
      "EXAM_REQUEST",
      "MEDICAL_CERTIFICATE",
      "ULTRASOUND_REPORT",
      "SOAP_SNIPPET",
    ]);
    expect(Object.keys(TEMPLATE_CATEGORY_DOMAIN).sort()).toEqual(
      [...CLINICAL_TEMPLATE_CATEGORIES].sort(),
    );
  });
});

describe("parseTemplateContent", () => {
  it("accepts the content the documents panel saves for a prescription kit", () => {
    const result = parseTemplateContent("PRESCRIPTION", {
      title: "Receituário Médico",
      body: "",
      items: [{ medication: "Amoxicilina 500mg", frequency: "8/8h", duration: "7 dias" }],
      prescriptionCategory: "ANTIMICROBIAL",
      continuousUse: false,
    });
    expect(result.ok).toBe(true);
  });

  it("rejects a kit without items with a pt-BR message", () => {
    const result = parseTemplateContent("PRESCRIPTION", { title: "Vazio", items: [] });
    expect(result).toEqual({
      ok: false,
      message: "O kit de receita precisa de ao menos um medicamento.",
    });
  });

  it("holds one medication in a prescription favorite", () => {
    expect(
      parseTemplateContent("PRESCRIPTION_ITEM", { item: { medication: "Dipirona 1g" } }).ok,
    ).toBe(true);
    expect(parseTemplateContent("PRESCRIPTION_ITEM", { item: { medication: " " } })).toEqual({
      ok: false,
      message: "Informe o nome do medicamento.",
    });
  });

  it("requires a section and text in a SOAP snippet", () => {
    expect(parseTemplateContent("SOAP_SNIPPET", { section: "S", text: "Nega febre." }).ok).toBe(
      true,
    );
    expect(parseTemplateContent("SOAP_SNIPPET", { text: "Nega febre." })).toEqual({
      ok: false,
      message: "Escolha a seção do trecho SOAP.",
    });
    expect(parseTemplateContent("SOAP_SNIPPET", { section: "ANY", text: "" })).toEqual({
      ok: false,
      message: "Informe o texto do trecho.",
    });
  });

  it("accepts the panel's exam request, certificate and ultrasound forms", () => {
    expect(
      parseTemplateContent("EXAM_REQUEST", { title: "Check-up", body: "", exams: ["Hemograma"] })
        .ok,
    ).toBe(true);
    expect(
      parseTemplateContent("MEDICAL_CERTIFICATE", {
        title: "Atestado",
        body: "Repouso.",
        certificateKind: "AFASTAMENTO",
        daysOff: "3",
        purpose: "",
        includeCid10: false,
      }).ok,
    ).toBe(true);
    expect(
      parseTemplateContent("ULTRASOUND_REPORT", {
        examTitle: "Ultrassonografia de Abdome Total",
        findings: ["Fígado normal."],
        impression: "Normal.",
      }).ok,
    ).toBe(true);
  });

  it("rejects an exam request with no exam and no text", () => {
    expect(parseTemplateContent("EXAM_REQUEST", { title: "Vazio", body: "", exams: [] })).toEqual({
      ok: false,
      message: "Inclua ao menos um exame no modelo.",
    });
  });

  it("keeps only known psychology session fields and needs one with text", () => {
    const result = parseTemplateContent("PSYCHOLOGY_SESSION", {
      fields: { demandOrComplaint: "Primeira sessão — anamnese." },
    });
    expect(result).toEqual({
      ok: true,
      content: { fields: { demandOrComplaint: "Primeira sessão — anamnese." } },
    });
    expect(parseTemplateContent("PSYCHOLOGY_SESSION", { fields: {} })).toEqual({
      ok: false,
      message: "Preencha ao menos um campo do modelo de sessão.",
    });
  });

  it("rejects content that is not an object", () => {
    expect(parseTemplateContent("SOAP_SNIPPET", "texto")).toEqual({
      ok: false,
      message: "Conteúdo do modelo inválido.",
    });
  });
});

describe("parseSnippetTrigger", () => {
  it("normalizes a leading dot and case, and refuses other shapes", () => {
    expect(parseSnippetTrigger(".IVAS")).toEqual({ ok: true, trigger: "ivas" });
    expect(parseSnippetTrigger("exame-normal")).toEqual({ ok: true, trigger: "exame-normal" });
    expect(parseSnippetTrigger("a")).toEqual({
      ok: false,
      message: "O atalho deve ter de 2 a 24 caracteres: letras minúsculas, números ou hífen.",
    });
    expect(parseSnippetTrigger("com espaço").ok).toBe(false);
  });
});
