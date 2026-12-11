import type { PDFFont, PDFPage } from "pdf-lib";
import type { ClinicalDocumentType } from "@/db/schema/enums";
import {
  BRAND_NAVY,
  CONTENT_WIDTH,
  MARGIN_X,
  sanitizeWinAnsi,
  SURFACE_SOFT,
  TEXT_DARK,
  TEXT_MUTED,
  wrapParagraph,
} from "./pdf-primitives";
import type { PrescriptionCategory } from "./prescription-issuance-policy";
import { printedPosologyDetails } from "./prescription-posology";
import type { PrescriptionDuration } from "./prescription-posology";

/**
 * Prescription-specific PDF layout: the 2-via forms of RDC ANVISA nº 471/2021
 * (antimicrobials) and of the Receituário de Controle Especial (Portaria SVS/MS
 * nº 344/1998), their boxes, validity notices and item lines.
 */

export interface PdfPrescriptionItemLine {
  readonly medication: string;
  readonly dosage?: string | undefined;
  readonly pharmaceuticalForm?: string | undefined;
  readonly usageType?: "USO_INTERNO" | "USO_EXTERNO" | undefined;
  readonly route?: string | undefined;
  readonly quantity?: string | undefined;
  readonly frequency?: string | undefined;
  readonly duration?: PrescriptionDuration | undefined;
  readonly instructions?: string | undefined;
}

export interface DocumentViaConfig {
  readonly viaBadgeLabel: string | null;
  readonly includePharmacyDispensingBox: boolean;
  readonly includeControlledSpecialBoxes: boolean;
}

const SINGLE_VIA: readonly DocumentViaConfig[] = [
  {
    viaBadgeLabel: null,
    includePharmacyDispensingBox: false,
    includeControlledSpecialBoxes: false,
  },
];

const ANTIMICROBIAL_VIAS: readonly DocumentViaConfig[] = [
  {
    viaBadgeLabel: "1ª VIA — ORIENTAÇÃO AO PACIENTE (DEVOLVIDA AO PACIENTE)",
    includePharmacyDispensingBox: false,
    includeControlledSpecialBoxes: false,
  },
  {
    viaBadgeLabel: "2ª VIA — RETENÇÃO DA FARMÁCIA",
    includePharmacyDispensingBox: true,
    includeControlledSpecialBoxes: false,
  },
];

const CONTROLLED_SPECIAL_VIAS: readonly DocumentViaConfig[] = [
  {
    viaBadgeLabel: "1ª via – Retenção da Farmácia ou Drogaria",
    includePharmacyDispensingBox: false,
    includeControlledSpecialBoxes: true,
  },
  {
    viaBadgeLabel: "2ª via – Orientação ao Paciente",
    includePharmacyDispensingBox: false,
    includeControlledSpecialBoxes: true,
  },
];

export const CONTROLLED_SPECIAL_TITLE_PT = "RECEITUÁRIO DE CONTROLE ESPECIAL";

export function resolvePrescriptionCategory(
  documentType: ClinicalDocumentType,
  category: PrescriptionCategory | undefined,
): PrescriptionCategory | null {
  return documentType === "PRESCRIPTION" ? (category ?? "SIMPLE") : null;
}

export function resolveDocumentVias(
  category: PrescriptionCategory | null,
): readonly DocumentViaConfig[] {
  switch (category) {
    case "ANTIMICROBIAL":
      return ANTIMICROBIAL_VIAS;
    case "CONTROLLED_SPECIAL":
      return CONTROLLED_SPECIAL_VIAS;
    case "SIMPLE":
    case null:
      return SINGLE_VIA;
  }
}

const ANTIMICROBIAL_VALIDITY_10_DAYS =
  "Validade: 10 (dez) dias a partir da data de emissão (RDC ANVISA nº 471/2021).";

const ANTIMICROBIAL_VALIDITY_90_DAYS =
  "Validade: 90 (noventa) dias a partir da data de emissão — USO CONTÍNUO (RDC ANVISA nº 471/2021).";

const CONTROLLED_SPECIAL_VALIDITY = "Validade: 30 (trinta) dias a partir da data de emissão.";

export function prescriptionValidityNotice(
  category: PrescriptionCategory | null,
  continuousUse: boolean | undefined,
): string | null {
  switch (category) {
    case "ANTIMICROBIAL":
      return continuousUse === true
        ? ANTIMICROBIAL_VALIDITY_90_DAYS
        : ANTIMICROBIAL_VALIDITY_10_DAYS;
    case "CONTROLLED_SPECIAL":
      return CONTROLLED_SPECIAL_VALIDITY;
    case "SIMPLE":
    case null:
      return null;
  }
}

// ---------------------------------------------------------------------------
// Quantity in numbers and in words (pt-BR)
// ---------------------------------------------------------------------------

const UNITS = [
  "zero",
  "um",
  "dois",
  "três",
  "quatro",
  "cinco",
  "seis",
  "sete",
  "oito",
  "nove",
  "dez",
  "onze",
  "doze",
  "treze",
  "catorze",
  "quinze",
  "dezesseis",
  "dezessete",
  "dezoito",
  "dezenove",
] as const;
const TENS = [
  "",
  "",
  "vinte",
  "trinta",
  "quarenta",
  "cinquenta",
  "sessenta",
  "setenta",
  "oitenta",
  "noventa",
] as const;
const HUNDREDS = [
  "",
  "cento",
  "duzentos",
  "trezentos",
  "quatrocentos",
  "quinhentos",
  "seiscentos",
  "setecentos",
  "oitocentos",
  "novecentos",
] as const;

function feminize(word: string, feminine: boolean): string {
  if (!feminine) {
    return word;
  }
  if (word === "um") {
    return "uma";
  }
  if (word === "dois") {
    return "duas";
  }
  return word.endsWith("entos") ? `${word.slice(0, -2)}as` : word;
}

function belowThousandInWords(value: number, feminine: boolean): string {
  if (value === 100) {
    return "cem";
  }
  const parts: string[] = [];
  const hundreds = Math.floor(value / 100);
  const rest = value % 100;
  if (hundreds > 0) {
    parts.push(feminize(HUNDREDS[hundreds] ?? "", feminine));
  }
  if (rest >= 20) {
    parts.push(TENS[Math.floor(rest / 10)] ?? "");
    if (rest % 10 > 0) {
      parts.push(feminize(UNITS[rest % 10] ?? "", feminine));
    }
  } else if (rest > 0 || hundreds === 0) {
    parts.push(feminize(UNITS[rest] ?? "", feminine));
  }
  return parts.join(" e ");
}

/** Integer in pt-BR words, up to 999.999; `null` beyond that. */
export function integerInWordsPtBr(value: number, feminine: boolean): string | null {
  if (!Number.isInteger(value) || value < 0 || value > 999_999) {
    return null;
  }
  const thousands = Math.floor(value / 1000);
  const rest = value % 1000;
  if (thousands === 0) {
    return belowThousandInWords(rest, feminine);
  }
  const thousandsWords =
    thousands === 1 ? "mil" : `${belowThousandInWords(thousands, feminine)} mil`;
  if (rest === 0) {
    return thousandsWords;
  }
  const connector = rest < 100 || rest % 100 === 0 ? " e " : " ";
  return `${thousandsWords}${connector}${belowThousandInWords(rest, feminine)}`;
}

/**
 * Rewrites every whole number of a free-text quantity in words, agreeing in gender with
 * the noun that follows ("1 caixa (30 comprimidos)" → "uma caixa (trinta comprimidos)").
 */
export function quantityInWordsPtBr(quantity: string): string {
  return quantity.replace(/\d+(?:[.,]\d+)*/g, (match, offset: number) => {
    if (!/^\d+$/.test(match)) {
      return match;
    }
    const nextWord = /^\s*([A-Za-zÀ-ÿ]+)/.exec(quantity.slice(offset + match.length))?.[1] ?? "";
    const feminine = /as?$/i.test(nextWord);
    return integerInWordsPtBr(Number(match), feminine) ?? match;
  });
}

// ---------------------------------------------------------------------------
// Item lines
// ---------------------------------------------------------------------------

/** Each item as printed; on a Receita de Controle Especial the quantity goes in numbers and words. */
export function buildPrescriptionItemLines(
  items: readonly PdfPrescriptionItemLine[],
  category: PrescriptionCategory | null,
): string[] {
  const quantityInWords = category === "CONTROLLED_SPECIAL";
  return items.map((item, idx) => {
    const usageTag =
      item.usageType === "USO_INTERNO"
        ? "[Uso Interno] "
        : item.usageType === "USO_EXTERNO"
          ? "[Uso Externo] "
          : "";
    const headerParts = [`${idx + 1}. ${usageTag}${item.medication.trim()}`];
    const quantity = item.quantity?.trim() ?? "";
    if (item.pharmaceuticalForm !== undefined && item.pharmaceuticalForm.trim().length > 0) {
      headerParts.push(`(${item.pharmaceuticalForm.trim()})`);
    }
    if (item.dosage !== undefined && item.dosage.trim().length > 0) {
      headerParts.push(`— ${item.dosage.trim()}`);
    }
    if (quantity.length > 0 && !quantityInWords) {
      headerParts.push(`— Qtd.: ${quantity}`);
    }

    const details = printedPosologyDetails(item);

    const lines = [headerParts.join(" ")];
    if (details.length > 0) {
      lines.push(`    ${details.join("  •  ")}`);
    }
    if (quantity.length > 0 && quantityInWords) {
      lines.push(`    Quantidade: ${quantity}, por extenso: ${quantityInWordsPtBr(quantity)}`);
    }
    return lines.join("\n");
  });
}

// ---------------------------------------------------------------------------
// Boxes
// ---------------------------------------------------------------------------

interface BoxFont {
  readonly regular: PDFFont;
  readonly bold: PDFFont;
}

function drawLabeledBox(
  page: PDFPage,
  fonts: BoxFont,
  box: {
    readonly x: number;
    readonly topY: number;
    readonly width: number;
    readonly height: number;
  },
  heading: string,
  lines: readonly string[],
): void {
  page.drawRectangle({
    x: box.x,
    y: box.topY - box.height,
    width: box.width,
    height: box.height,
    color: SURFACE_SOFT,
    borderColor: BRAND_NAVY,
    borderWidth: 0.8,
  });
  page.drawText(sanitizeWinAnsi(heading), {
    x: box.x + 10,
    y: box.topY - 14,
    size: 7.8,
    font: fonts.bold,
    color: BRAND_NAVY,
  });
  let textY = box.topY - 30;
  for (const line of lines) {
    for (const wrapped of wrapParagraph(line, fonts.regular, 8.2, box.width - 20)) {
      page.drawText(wrapped, {
        x: box.x + 10,
        y: textY,
        size: 8.2,
        font: fonts.regular,
        color: TEXT_DARK,
      });
      textY -= 13;
    }
  }
}

export const PHARMACY_DISPENSING_BOX_HEIGHT = 94;

export function drawPharmacyDispensingBox(
  page: PDFPage,
  fontRegular: PDFFont,
  fontBold: PDFFont,
  cursorY: number,
): number {
  const boxHeight = 86;
  const boxBottomY = cursorY - boxHeight;

  page.drawRectangle({
    x: MARGIN_X,
    y: boxBottomY,
    width: CONTENT_WIDTH,
    height: boxHeight,
    color: SURFACE_SOFT,
    borderColor: BRAND_NAVY,
    borderWidth: 0.8,
  });

  page.drawText(
    sanitizeWinAnsi("REGISTRO DE DISPENSAÇÃO (USO EXCLUSIVO DA FARMÁCIA — RDC ANVISA Nº 471/2021)"),
    {
      x: MARGIN_X + 12,
      y: cursorY - 15,
      size: 7.8,
      font: fontBold,
      color: BRAND_NAVY,
    },
  );

  page.drawText(
    sanitizeWinAnsi(
      "Data da dispensação: ____/____/________       Quantidade aviada: ______________________",
    ),
    {
      x: MARGIN_X + 12,
      y: cursorY - 34,
      size: 8.5,
      font: fontRegular,
      color: TEXT_DARK,
    },
  );

  page.drawText(
    sanitizeWinAnsi(
      "Lote: _____________________________       Validade do lote: ____/____/________",
    ),
    {
      x: MARGIN_X + 12,
      y: cursorY - 52,
      size: 8.5,
      font: fontRegular,
      color: TEXT_DARK,
    },
  );

  page.drawText(
    sanitizeWinAnsi(
      "Carimbo e Rubrica do Farmacêutico: ________________________________________________",
    ),
    {
      x: MARGIN_X + 12,
      y: cursorY - 72,
      size: 8.5,
      font: fontRegular,
      color: TEXT_DARK,
    },
  );

  return boxBottomY - 14;
}

export interface ControlledEmitter {
  readonly name: string;
  readonly councilRegistration: string;
  readonly address: string;
  readonly phone: string;
}

/** "Identificação do Emitente" of the Receituário de Controle Especial. */
export function drawControlledEmitterBox(
  page: PDFPage,
  fonts: BoxFont,
  cursorY: number,
  emitter: ControlledEmitter,
): number {
  const height = 70;
  drawLabeledBox(
    page,
    fonts,
    { x: MARGIN_X, topY: cursorY, width: CONTENT_WIDTH, height },
    "IDENTIFICAÇÃO DO EMITENTE",
    [
      `Nome: ${emitter.name}  |  ${emitter.councilRegistration}`,
      `Endereço: ${emitter.address}`,
      `Telefone: ${emitter.phone}`,
    ],
  );
  return cursorY - height - 14;
}

export const BUYER_SUPPLIER_BOXES_HEIGHT = 140;

/** Blank "Identificação do Comprador" and "Identificação do Fornecedor" boxes, side by side. */
export function drawBuyerSupplierBoxes(page: PDFPage, fonts: BoxFont, cursorY: number): number {
  const gap = 10;
  const width = (CONTENT_WIDTH - gap) / 2;
  const height = 126;
  drawLabeledBox(
    page,
    fonts,
    { x: MARGIN_X, topY: cursorY, width, height },
    "IDENTIFICAÇÃO DO COMPRADOR",
    [
      "Nome: ________________________________",
      "Ident.: ______________ Órg. Emissor: _______",
      "End.: _________________________________",
      "Cidade: ___________________ UF: _____",
      "Telefone: ______________________________",
    ],
  );
  drawLabeledBox(
    page,
    fonts,
    { x: MARGIN_X + width + gap, topY: cursorY, width, height },
    "IDENTIFICAÇÃO DO FORNECEDOR",
    [
      "Assinatura do Farmacêutico:",
      "",
      "________________________________",
      "Data: ____/____/________",
    ],
  );
  page.drawText(sanitizeWinAnsi("Preenchimento exclusivo da farmácia ou drogaria."), {
    x: MARGIN_X,
    y: cursorY - height - 10,
    size: 7,
    font: fonts.regular,
    color: TEXT_MUTED,
  });
  return cursorY - height - 24;
}
