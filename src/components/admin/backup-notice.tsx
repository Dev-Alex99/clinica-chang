import { InlineAlert } from "@/components/ui/inline-alert";
import type { BackupFreshness } from "@/lib/backup/backup-freshness";

const BAHIA_TIMEZONE = "America/Bahia";

const LOCAL_ONLY_TITLE = "As cópias de segurança ficam só neste servidor";
const LOCAL_ONLY_TEXT =
  "Se o servidor for perdido, as cópias se perdem com ele. Peça ao responsável técnico para ativar a cópia externa cifrada.";

const TITLE: Readonly<Record<Exclude<BackupFreshness["state"], "ok">, string>> = {
  stale: "A cópia de segurança está atrasada",
  failed: "A última cópia de segurança falhou",
  unknown: "Sem registro de cópias de segurança",
};

const ADVICE: Readonly<Record<Exclude<BackupFreshness["state"], "ok">, string>> = {
  stale: "As cópias são feitas a cada 24 horas. Avise o responsável técnico.",
  failed:
    "O serviço tenta de novo a cada hora. Se continuar falhando, avise o responsável técnico.",
  unknown:
    "O serviço de cópias não registrou nenhuma execução neste servidor. Avise o responsável técnico.",
};

function formatBahiaDateTime(isoString: string): string {
  const parts = new Intl.DateTimeFormat("pt-BR", {
    timeZone: BAHIA_TIMEZONE,
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).formatToParts(new Date(isoString));
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((candidate) => candidate.type === type)?.value ?? "";
  return `${part("day")}/${part("month")}/${part("year")} ${part("hour")}:${part("minute")}`;
}

function formatAge(hours: number): string {
  if (hours < 1) {
    return "há menos de 1 hora";
  }
  return hours === 1 ? "há 1 hora" : `há ${hours} horas`;
}

function formatSize(bytes: number): string {
  const megabytes = bytes / (1024 * 1024);
  if (megabytes >= 1) {
    return `${megabytes.toLocaleString("pt-BR", { maximumFractionDigits: 1 })} MB`;
  }
  return `${Math.max(1, Math.floor(bytes / 1024)).toLocaleString("pt-BR")} KB`;
}

/** "Última cópia correta: 13/12/2026 02:05 (há 10 horas, 522 KB)." */
function lastSuccessSentence(freshness: BackupFreshness): string {
  if (freshness.lastSuccessAt === null || freshness.lastSuccessAgeHours === null) {
    return "Nenhuma cópia correta foi registrada neste servidor.";
  }
  const details = [formatAge(freshness.lastSuccessAgeHours)];
  if (freshness.lastSuccessBytes !== null) {
    details.push(formatSize(freshness.lastSuccessBytes));
  }
  return `Última cópia correta: ${formatBahiaDateTime(freshness.lastSuccessAt)} (${details.join(", ")}).`;
}

/**
 * Administração's warning about the platform's backups: shown when the last good copy is older than
 * 26 hours, the last run failed, nothing was recorded, or no off-site copy is configured. Silent
 * otherwise. Only ADMIN sees it, so it may give the time and size of the last copy.
 */
export function BackupNotice({ freshness }: { readonly freshness: BackupFreshness }) {
  const localOnly = freshness.remoteEnabled === false;
  if (freshness.state === "ok") {
    if (!localOnly) {
      return null;
    }
    return (
      <InlineAlert tone="warning" title={LOCAL_ONLY_TITLE}>
        <p>{lastSuccessSentence(freshness)}</p>
        <p>{LOCAL_ONLY_TEXT}</p>
      </InlineAlert>
    );
  }

  return (
    <InlineAlert tone="warning" title={TITLE[freshness.state]}>
      {freshness.state === "unknown" ? null : <p>{lastSuccessSentence(freshness)}</p>}
      <p>{ADVICE[freshness.state]}</p>
      {localOnly ? (
        <p>
          {LOCAL_ONLY_TITLE}. {LOCAL_ONLY_TEXT}
        </p>
      ) : null}
    </InlineAlert>
  );
}
