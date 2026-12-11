"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import type { EncounterStatus } from "@/db/schema/enums";
import { AllergiesBanner } from "./allergies-banner";
import { ConditionsStrip } from "./conditions-strip";
import { EncounterStatusBadge } from "./encounter-status-badge";
import { MedicationsStrip } from "./medications-strip";
import { calculateAgeYears, formatBirthDatePtBr, formatCpf } from "./types";
import type { EncounterWorkspaceData } from "./types";

interface EncounterHeaderProps {
  readonly encounter: EncounterWorkspaceData;
  readonly encounterStatus: EncounterStatus;
  readonly isSigned: boolean;
  /** The always-reachable actions on the right of the patient's identity. */
  readonly children: ReactNode;
}

/** Sticky bar with the patient's identity, the encounter's status, the actions and the alerts. */
export function EncounterHeader({ encounter, encounterStatus, isSigned, children }: EncounterHeaderProps) {
  const { patient } = encounter;
  const displayName = patient.socialName ?? patient.fullName;
  const ageYears = calculateAgeYears(patient.birthDate);
  const formattedCpf = formatCpf(patient.cpf);

  return (
    <header className="sticky top-14 z-20 rounded-2xl border border-[#C3E7EC] bg-white/95 shadow-sm backdrop-blur-xs">
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5">
        <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5">
          <Link
            href="/atendimento"
            className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-[#C3E7EC] bg-[#F4FAFB] px-2.5 py-1 text-xs font-semibold text-[#1E7A84] transition-colors hover:bg-[#E6F6F8] hover:text-[#263547]"
          >
            ← Fila
          </Link>

          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="truncate text-base font-bold tracking-tight text-[#263547] sm:text-lg">
                {displayName}
              </h1>
              <EncounterStatusBadge status={encounterStatus} />
              {isSigned && (
                <span className="inline-flex items-center rounded-full border border-emerald-300 bg-emerald-100 px-2 py-0.5 text-[11px] font-bold text-emerald-900">
                  Assinado
                </span>
              )}
            </div>

            <div className="mt-0.5 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-xs text-[#263547]/80">
              {patient.socialName !== null && (
                <span className="text-slate-500">Civil: {patient.fullName}</span>
              )}
              <span className="tabular-nums">
                {ageYears !== null ? `${ageYears} anos` : ""}
                {ageYears !== null ? " · " : ""}
                {formatBirthDatePtBr(patient.birthDate)}
              </span>
              {formattedCpf !== null && <span className="tabular-nums">CPF {formattedCpf}</span>}
              <span className="rounded bg-[#E6F6F8] px-1.5 py-0.5 font-mono text-[11px] font-semibold text-[#263547]">
                Senha {encounter.queueNumber}
              </span>
              <span className="inline-flex items-center rounded-full border border-[#9ED8DF] bg-[#E6F6F8] px-2 py-0.5 text-[11px] font-semibold text-[#1E7A84]">
                {encounter.specialty.namePt}
              </span>
              <span className="inline-flex items-center rounded-full border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11px] font-semibold text-[#263547]">
                {encounter.roomNamePt}
              </span>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">{children}</div>
      </div>

      <AllergiesBanner patientId={patient.id} embedded />
      <ConditionsStrip patientId={patient.id} />
      <MedicationsStrip patientId={patient.id} />
    </header>
  );
}
