import { apiFetch } from "@/lib/client/api-fetch";
import { extractApiErrorMessage } from "./admin-api-errors";

const EXPORT_ERROR = "Não foi possível exportar o registro de atividades. Tente de novo.";
const NETWORK_ERROR = "Não foi possível falar com o servidor. Verifique a conexão e tente de novo.";
const FALLBACK_FILENAME = "registro-de-atividades.csv";

function filenameFrom(disposition: string | null): string {
  const match = /filename="([^"]+)"/.exec(disposition ?? "");
  return match?.[1] ?? FALLBACK_FILENAME;
}

/**
 * Downloads the CSV of every event matching `filters` (09/04). Fetched rather than linked, so a
 * refused export (too many events, session gone) shows its pt-BR reason instead of saving an
 * error as a file. Resolves to that reason, or `null` once the file is handed to the browser.
 */
export async function downloadAuditCsv(filters: URLSearchParams): Promise<string | null> {
  const query = filters.toString();
  let response: Response;
  try {
    response = await apiFetch(
      `/api/v1/admin/audit-logs/export${query.length > 0 ? `?${query}` : ""}`,
      { credentials: "same-origin", cache: "no-store", timeout: "long" },
    );
  } catch {
    return NETWORK_ERROR;
  }
  if (!response.ok) {
    const body: unknown = await response.json().catch(() => null);
    return extractApiErrorMessage(body, EXPORT_ERROR);
  }
  const blob = await response.blob();
  const href = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = href;
  link.download = filenameFrom(response.headers.get("Content-Disposition"));
  document.body.append(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(href);
  return null;
}
