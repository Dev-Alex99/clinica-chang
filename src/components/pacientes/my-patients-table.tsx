import { AppLink } from "@/components/ui/app-link";
import { AlertTriangleIcon, ChevronRightIcon } from "@/components/ui/icons";
import { formatAgeLabel } from "@/lib/patients/age-label";
import type { MyPatientItemDto } from "@/lib/patients/my-patients-schemas";

const VISIT_DATE = new Intl.DateTimeFormat("pt-BR", {
  timeZone: "America/Bahia",
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
});

// Below 768 px of its own width the table stacks into one card per patient, each value with its
// label (`data-label`), since the column headers are hidden (as in the reception's PatientList).
const CELL =
  "flex min-w-0 flex-col text-sm text-neutral-800 " +
  "before:text-xs before:text-neutral-600 before:content-[attr(data-label)] " +
  "@3xl:table-cell @3xl:px-3 @3xl:py-3 @3xl:align-middle @3xl:before:hidden";
const HEADER_CELL = "px-3 py-2.5 text-left text-xs font-semibold text-neutral-700";

/** Solid red, triangle and words: a severe or life-threatening active allergy (never colour alone). */
function SevereAllergyBadge() {
  return (
    <span className="inline-flex items-center gap-1 rounded-full bg-danger-solid px-2 py-0.5 text-xs font-semibold text-white">
      <AlertTriangleIcon size="sm" />
      Alergia grave
    </span>
  );
}

/** The `data-focus-return` key of a patient's row, where the focus lands back from the chart. */
export function myPatientRowFocusKey(patientId: string): string {
  return `my-patient-${patientId}`;
}

export interface MyPatientsTableProps {
  readonly domain: "MEDICAL" | "PSYCHOLOGY";
  readonly patients: readonly MyPatientItemDto[];
  /** Called as a patient's chart is opened from the list. */
  readonly onOpenPatient?: (patientId: string) => void;
}

/**
 * The attended patients, latest visit first. The name is the link to the chart, which asks for
 * the access reason itself when there is no encounter today (spec 03, D5).
 */
export function MyPatientsTable({ domain, patients, onOpenPatient }: MyPatientsTableProps) {
  const isMedical = domain === "MEDICAL";
  const visitLabel = isMedical ? "Última consulta" : "Última sessão";
  return (
    <div className="@container">
      <table className="block w-full border-collapse text-left @3xl:table">
        <caption className="sr-only">Pacientes atendidos</caption>
        <thead className="hidden border-b border-neutral-200 @3xl:table-header-group">
          <tr>
            <th scope="col" className={`${HEADER_CELL} pl-4`}>
              Paciente
            </th>
            <th scope="col" className={HEADER_CELL}>
              Idade
            </th>
            <th scope="col" className={HEADER_CELL}>
              {visitLabel}
            </th>
            {isMedical ? (
              <th scope="col" className={`${HEADER_CELL} pr-4`}>
                Diagnóstico
              </th>
            ) : null}
          </tr>
        </thead>
        <tbody className="block divide-y divide-neutral-100 @3xl:table-row-group">
          {patients.map((patient) => {
            const hasSocialName = patient.displayName !== patient.fullName;
            return (
              <tr
                key={patient.patientId}
                data-focus-return={myPatientRowFocusKey(patient.patientId)}
                className="content-auto-row relative grid grid-cols-2 gap-x-4 gap-y-2 px-4 py-3 hover:bg-neutral-50 @3xl:table-row @3xl:p-0"
              >
                <th
                  scope="row"
                  className="col-span-2 block text-left font-normal @3xl:table-cell @3xl:py-3 @3xl:pl-4 @3xl:pr-3 @3xl:align-middle"
                >
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <AppLink
                      href={`/pacientes/${encodeURIComponent(patient.patientId)}/prontuario`}
                      onClick={() => onOpenPatient?.(patient.patientId)}
                      className="inline-flex min-h-6 items-center gap-1 rounded-md text-sm font-semibold text-neutral-900 underline-offset-4 hover:text-primary-700 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-600 pointer-coarse:min-h-11"
                    >
                      {patient.displayName}
                      <ChevronRightIcon size="sm" />
                    </AppLink>
                    {patient.domain === "MEDICAL" && patient.hasSevereAllergy ? (
                      <SevereAllergyBadge />
                    ) : null}
                  </div>
                  {hasSocialName ? (
                    <p className="mt-0.5 text-xs text-neutral-600">
                      Nome civil: {patient.fullName}
                    </p>
                  ) : null}
                </th>
                <td data-label="Idade" className={`${CELL} tabular-nums`}>
                  {formatAgeLabel(patient.birthDate)}
                </td>
                <td data-label={visitLabel} className={`${CELL} tabular-nums`}>
                  {VISIT_DATE.format(new Date(patient.lastVisitAt))}
                </td>
                {patient.domain === "MEDICAL" ? (
                  <td data-label="Diagnóstico" className={`${CELL} col-span-2 @3xl:pr-4`}>
                    {patient.diagnosis === null ? (
                      <span className="text-neutral-600">Sem diagnóstico registrado</span>
                    ) : (
                      <span className="min-w-0">
                        <span className="font-medium tabular-nums">{patient.diagnosis.code}</span>
                        {patient.diagnosis.description.length > 0 ? (
                          <span className="text-neutral-700">
                            {" · "}
                            {patient.diagnosis.description}
                          </span>
                        ) : null}
                      </span>
                    )}
                  </td>
                ) : null}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
