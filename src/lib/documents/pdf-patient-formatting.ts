/** Pure pt-BR formatting of the patient identification printed on clinical PDFs. */

export function formatCpfPtBr(cpf: string | null): string {
  if (cpf === null) {
    return "Não informado";
  }
  const digits = cpf.replace(/\D/g, "");
  if (digits.length !== 11) {
    return cpf;
  }
  return `${digits.slice(0, 3)}.${digits.slice(3, 6)}.${digits.slice(6, 9)}-${digits.slice(9, 11)}`;
}

export function formatDatePtBr(rawDate: string): string {
  const trimmed = rawDate.trim();
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
  if (match === null) {
    return trimmed;
  }
  return `${match[3]}/${match[2]}/${match[1]}`;
}

export function formatBiologicalSexPtBr(sex: string | null | undefined): string {
  switch (sex) {
    case "FEMALE":
      return "Feminino";
    case "MALE":
      return "Masculino";
    case "INTERSEX":
      return "Intersexo";
    default:
      return "Não informado";
  }
}

export function computeAgePtBr(birthDateIso: string, referenceDate: Date): string | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(birthDateIso.trim());
  if (match === null) {
    return null;
  }
  const birthYear = Number(match[1]);
  const birthMonth = Number(match[2]);
  const birthDay = Number(match[3]);
  if (!Number.isFinite(birthYear) || !Number.isFinite(birthMonth) || !Number.isFinite(birthDay)) {
    return null;
  }

  const refParts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Bahia",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(referenceDate);

  const refYear = Number(refParts.find((p) => p.type === "year")?.value ?? "0");
  const refMonth = Number(refParts.find((p) => p.type === "month")?.value ?? "0");
  const refDay = Number(refParts.find((p) => p.type === "day")?.value ?? "0");
  if (refYear === 0 || refMonth === 0 || refDay === 0) {
    return null;
  }

  let age = refYear - birthYear;
  if (refMonth < birthMonth || (refMonth === birthMonth && refDay < birthDay)) {
    age -= 1;
  }
  if (age < 0) {
    return null;
  }
  if (age === 0) {
    return "< 1 ano";
  }
  return age === 1 ? "1 ano" : `${age} anos`;
}

export function formatCepPtBr(cep: string): string {
  const digits = cep.replace(/\D/g, "");
  if (digits.length !== 8) {
    return cep.trim();
  }
  return `${digits.slice(0, 5)}-${digits.slice(5, 8)}`;
}
