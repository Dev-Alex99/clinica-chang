"use client";

import { memo, useEffect, useState } from "react";
import { fetchEncounterTriage } from "@/components/shared/triage/triage-api";
import type { EncounterTriageDto } from "@/components/shared/triage/triage-api";
import { VitalFlagChips } from "@/components/shared/triage/vital-flag-chips";
import type { VitalsInput } from "@/lib/clinical/clinical-schemas";
import { VITAL_SIGN_CODES, VITAL_SIGN_DEFINITIONS } from "@/lib/clinical/vital-sign-codes";
import { useDraftField } from "./draft-store";
import type { DraftStore } from "./draft-store";
import { formatVitalNumber } from "./latest-vital-signs-card";

const TIME_FORMAT = new Intl.DateTimeFormat("pt-BR", {
  timeZone: "America/Bahia",
  hour: "2-digit",
  minute: "2-digit",
});

interface TriageCardProps {
  readonly store: DraftStore;
  readonly encounterId: string;
  readonly disabled: boolean;
}

/** No value typed and no triage brought in yet: the draft's vital signs can take the triage's. */
function hasNoVitalSigns(vitals: VitalsInput): boolean {
  if (vitals.triageId !== undefined && vitals.triageId !== null) {
    return false;
  }
  return VITAL_SIGN_CODES.every((code) => {
    const value = vitals[VITAL_SIGN_DEFINITIONS[code].field];
    return value === undefined || value === null;
  });
}

function applyTriage(store: DraftStore, triage: EncounterTriageDto): void {
  store.updateField("vitalSigns", (previous): VitalsInput => ({
    ...previous,
    ...triage.vitalSigns,
    triageId: triage.id,
  }));
}

/**
 * "Coletado na recepção às HH:MM por <nome>" in the vital signs of O (spec 03, D3). While the
 * draft has no vital signs, the triage's current values fill them on their own (spec 03, ticket
 * 18: one action less per consult); they stay editable. Once the doctor typed a value, "Usar no
 * prontuário" overwrites with the triage instead. Either way the draft records
 * `vitalSigns.triageId`, so signing does not measure the unchanged values twice.
 */
export const TriageCard = memo(function TriageCard({
  store,
  encounterId,
  disabled,
}: TriageCardProps) {
  const [triage, setTriage] = useState<EncounterTriageDto | null>(null);
  const vitals = useDraftField(store, "vitalSigns");
  const prefills =
    triage !== null &&
    !disabled &&
    VITAL_SIGN_CODES.some(
      (code) => triage.vitalSigns[VITAL_SIGN_DEFINITIONS[code].field] !== undefined,
    ) &&
    hasNoVitalSigns(vitals);

  useEffect(() => {
    if (prefills && triage !== null) {
      applyTriage(store, triage);
    }
  }, [prefills, store, triage]);

  useEffect(() => {
    if (disabled) {
      return;
    }
    let active = true;
    void fetchEncounterTriage(encounterId).then((result) => {
      if (active && result.ok) {
        setTriage(result.data.triage);
      }
    });
    return () => {
      active = false;
    };
  }, [encounterId, disabled]);

  if (triage === null || disabled) {
    return null;
  }

  const measured = VITAL_SIGN_CODES.filter(
    (code) => triage.vitalSigns[VITAL_SIGN_DEFINITIONS[code].field] !== undefined,
  );
  const isUsed = vitals.triageId === triage.id;

  return (
    <section
      aria-label="Triagem da recepção"
      className="rounded-xl border border-primary-300 bg-primary-50/60 p-2.5"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-[11px] font-semibold text-neutral-900">
          {`Coletado na recepção às ${TIME_FORMAT.format(new Date(triage.recordedAt))} por ${triage.recordedByName}`}
        </p>
        {isUsed ? (
          <span role="status" className="text-[11px] font-semibold text-success-800">
            Sinais vitais preenchidos com a triagem. Revise e edite se necessário.
          </span>
        ) : (
          <button
            type="button"
            disabled={measured.length === 0}
            onClick={() => applyTriage(store, triage)}
            className="inline-flex min-h-7 items-center rounded-lg bg-primary-600 px-2.5 text-[11px] font-semibold text-white hover:bg-primary-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-60"
          >
            Usar no prontuário
          </button>
        )}
      </div>
      {measured.length > 0 && (
        <p className="mt-1 text-[11px] tabular-nums text-neutral-900/80">
          {measured
            .map((code) => {
              const definition = VITAL_SIGN_DEFINITIONS[code];
              return `${definition.labelPt}: ${formatVitalNumber(triage.vitalSigns[definition.field] ?? 0)}`;
            })
            .join(" · ")}
        </p>
      )}
      <div className="mt-1">
        <VitalFlagChips flags={triage.flags} />
      </div>
    </section>
  );
});
