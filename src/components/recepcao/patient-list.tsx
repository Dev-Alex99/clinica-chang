import { Button } from "@/components/ui/button";
import { MessageIcon, PencilIcon, ShieldCheckIcon } from "@/components/ui/icons";
import { maskCpf } from "@/lib/patients/cpf-mask";
import { calculateAgeYears } from "@/lib/patients/patient-schemas";
import { stripNonDigits } from "@/lib/validators/br";
import { LegalAgeBadges } from "./patient-badges";
import {
  BIOLOGICAL_SEX_LABELS,
  formatIsoDateToBr,
  formatPhoneBr,
  getPatientDisplayName,
} from "./types";
import type { PatientListItemDto } from "./types";

/**
 * The CNS as the list shows it (LGPD minimization, like `maskCpf`): only the last four digits,
 * `*** **** **** 0009`. Anything that is not fifteen digits shows as `—`.
 */
export function maskCns(raw: string | null): string {
  const digits = stripNonDigits(raw ?? "");
  return digits.length === 15 ? `*** **** **** ${digits.slice(11)}` : "—";
}

// Below 768 px of its own width the table stacks: one card per patient, each value with its
// label (`data-label`), since the column headers are hidden (guide `responsive-table`).
const CELL =
  "flex min-w-0 flex-col text-sm text-neutral-800 " +
  "before:text-xs before:text-neutral-600 before:content-[attr(data-label)] " +
  "@3xl:table-cell @3xl:px-3 @3xl:py-2.5 @3xl:align-middle @3xl:before:hidden";
const HEADER_CELL = "px-3 py-2.5 text-left text-xs font-semibold text-neutral-700";

export interface PatientListProps {
  readonly patients: readonly PatientListItemDto[];
  /** The patient whose cadastro is being opened; every Editar waits meanwhile. */
  readonly loadingEditId: string | null;
  readonly onEdit: (patientId: string) => void;
  /** Opens the patient's privacy notice acknowledgement and consents (LGPD). */
  readonly onPrivacy: (patientId: string, displayName: string) => void;
}

/**
 * The clinic's patients: CPF and CNS masked, the age with its legal meaning, Editar and
 * Privacidade per row.
 */
export function PatientList({ patients, loadingEditId, onEdit, onPrivacy }: PatientListProps) {
  return (
    <div className="@container">
      <table className="block w-full border-collapse text-left @3xl:table">
        <caption className="sr-only">Pacientes cadastrados</caption>
        <thead className="hidden border-b border-neutral-200 @3xl:table-header-group">
          <tr>
            <th scope="col" className={`${HEADER_CELL} pl-4`}>
              Paciente
            </th>
            <th scope="col" className={HEADER_CELL}>
              CPF
            </th>
            <th scope="col" className={HEADER_CELL}>
              CNS
            </th>
            <th scope="col" className={HEADER_CELL}>
              Nascimento
            </th>
            <th scope="col" className={HEADER_CELL}>
              Telefone
            </th>
            <th scope="col" className={HEADER_CELL}>
              Cidade
            </th>
            <th scope="col" className={`${HEADER_CELL} pr-4 text-right`}>
              <span className="sr-only">Ações</span>
            </th>
          </tr>
        </thead>
        <tbody className="block divide-y divide-neutral-100 @3xl:table-row-group">
          {patients.map((patient) => {
            const displayName = getPatientDisplayName(patient);
            const age = calculateAgeYears(patient.birthDate);
            const hasSocialName =
              patient.socialName !== null && patient.socialName.trim().length > 0;
            return (
              <tr
                key={patient.id}
                className="content-auto-row grid grid-cols-2 gap-x-4 gap-y-2 px-4 py-3 hover:bg-neutral-50 @3xl:table-row @3xl:p-0"
              >
                <th
                  scope="row"
                  className="col-span-2 block text-left font-normal @3xl:table-cell @3xl:py-2.5 @3xl:pl-4 @3xl:pr-3 @3xl:align-middle"
                >
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-sm font-semibold text-neutral-900">{displayName}</span>
                    {age >= 0 ? <LegalAgeBadges age={age} /> : null}
                  </div>
                  {hasSocialName ? (
                    <p className="mt-0.5 text-xs text-neutral-600">
                      Nome civil: {patient.fullName}
                    </p>
                  ) : null}
                </th>
                <td data-label="CPF" className={`${CELL} tabular-nums`}>
                  {maskCpf(patient.cpf)}
                </td>
                <td data-label="CNS" className={`${CELL} tabular-nums`}>
                  {maskCns(patient.cns)}
                </td>
                <td data-label="Nascimento" className={CELL}>
                  <span>
                    <span className="tabular-nums">{formatIsoDateToBr(patient.birthDate)}</span>
                    <span className="text-neutral-600">
                      {" · "}
                      {BIOLOGICAL_SEX_LABELS[patient.biologicalSex]}
                    </span>
                  </span>
                </td>
                <td data-label="Telefone" className={CELL}>
                  <span className="inline-flex flex-wrap items-center gap-1.5">
                    <span className="tabular-nums">{formatPhoneBr(patient.phone)}</span>
                    {patient.phoneIsWhatsapp ? (
                      <span className="inline-flex items-center gap-1 text-xs text-success-text">
                        <MessageIcon size="sm" />
                        WhatsApp
                      </span>
                    ) : null}
                  </span>
                </td>
                <td data-label="Cidade" className={CELL}>
                  {patient.addressCity !== null
                    ? `${patient.addressCity}${patient.addressUf !== null ? `/${patient.addressUf}` : ""}`
                    : "—"}
                </td>
                <td className="col-span-2 flex flex-wrap items-end justify-end gap-2 @3xl:table-cell @3xl:space-x-2 @3xl:py-2.5 @3xl:pl-3 @3xl:pr-4 @3xl:text-right @3xl:align-middle @3xl:whitespace-nowrap">
                  <Button
                    size="sm"
                    variant="secondary"
                    icon={<ShieldCheckIcon size="sm" />}
                    aria-label={`Privacidade (LGPD) de ${displayName}`}
                    onClick={() => onPrivacy(patient.id, displayName)}
                  >
                    Privacidade
                  </Button>
                  <Button
                    size="sm"
                    variant="secondary"
                    icon={<PencilIcon size="sm" />}
                    aria-label={`Editar cadastro de ${displayName}`}
                    disabled={loadingEditId !== null}
                    loading={loadingEditId === patient.id}
                    onClick={() => onEdit(patient.id)}
                  >
                    Editar
                  </Button>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
