/** The highest amount of one payment or price, as the API accepts it (R$ 1.000.000,00). */
export const MAX_AMOUNT_CENTS = 100_000_000;

export function formatBrl(amountCents: number): string {
  return new Intl.NumberFormat("pt-BR", {
    style: "currency",
    currency: "BRL",
  }).format(amountCents / 100);
}

export function formatBrlInput(amountCents: number): string {
  return (amountCents / 100).toFixed(2).replace(".", ",");
}

/** An amount typed in reais, in cents; `null` when it is not a positive amount. Any size. */
export function parseBrlAmountCents(raw: string): number | null {
  const cleaned = raw.replace(/R\$/gi, "").replace(/\s+/g, "").trim();
  if (cleaned.length === 0) {
    return null;
  }

  let normalized = cleaned;
  if (cleaned.includes(",")) {
    normalized = cleaned.replace(/\./g, "").replace(",", ".");
  } else {
    const dotParts = cleaned.split(".");
    if (dotParts.length > 2) {
      normalized = cleaned.replace(/\./g, "");
    }
  }

  if (!/^\d+(\.\d{1,2})?$/.test(normalized)) {
    return null;
  }

  const parsed = Number(normalized);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return null;
  }

  const cents = Math.round(parsed * 100);
  return cents > 0 ? cents : null;
}

/** An amount typed in reais, in cents; `null` when it is not one the API accepts. */
export function parseBrlToCents(raw: string): number | null {
  const cents = parseBrlAmountCents(raw);
  return cents !== null && cents <= MAX_AMOUNT_CENTS ? cents : null;
}
