import { formatDateInClinicTimezone } from "@/lib/appointments/appointment-schemas";

const DAY_MS = 86_400_000;

function utcDayOf(isoDate: string): Date {
  return new Date(`${isoDate}T00:00:00.000Z`);
}

/**
 * A patient's age as the doctor reads it, on the clinic's calendar day: "42 anos", "1 ano";
 * before the first birthday "6 meses", "1 mês"; in the first month "9 dias".
 */
export function formatAgeLabel(birthDate: string, now: Date = new Date()): string {
  const birth = utcDayOf(birthDate);
  const today = utcDayOf(formatDateInClinicTimezone(now));

  let months =
    (today.getUTCFullYear() - birth.getUTCFullYear()) * 12 +
    (today.getUTCMonth() - birth.getUTCMonth());
  if (today.getUTCDate() < birth.getUTCDate()) {
    months -= 1;
  }
  const years = Math.floor(months / 12);
  if (years >= 1) {
    return years === 1 ? "1 ano" : `${years} anos`;
  }
  if (months >= 1) {
    return months === 1 ? "1 mês" : `${months} meses`;
  }
  const days = Math.max(0, Math.round((today.getTime() - birth.getTime()) / DAY_MS));
  return days === 1 ? "1 dia" : `${days} dias`;
}
