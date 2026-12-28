import { z } from "zod";
import type { ConfirmRequest } from "@/components/ui/use-confirm";
import {
  CRITICAL_VALUES_CONFIRM_LABEL_PT_BR,
  CRITICAL_VALUES_NOT_ACKNOWLEDGED,
} from "@/lib/clinical/lab-critical-values";

/** Matches the 422 response body returned when critical values lack explicit acknowledgment. */
export const criticalAckRequiredSchema = z.object({
  error: z.object({ code: z.literal(CRITICAL_VALUES_NOT_ACKNOWLEDGED) }),
});

/** Builds the explicit confirmation dialog payload required before reviewing a critical result. */
export function buildCriticalAckConfirmRequest(subjectDescription: string): ConfirmRequest {
  return {
    title: "Confirmar ciência de valor crítico",
    message: `${subjectDescription} contém valor crítico. Confirme que tomou ciência antes de marcar como revisado.`,
    confirmLabel: CRITICAL_VALUES_CONFIRM_LABEL_PT_BR,
    cancelLabel: "Cancelar",
    tone: "danger",
  };
}
