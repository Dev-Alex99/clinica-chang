"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { ChangeEvent } from "react";
import type {
  AlergologiaPayload,
  ClinicaGeralPayload,
  SpecialtyPayload,
  UltrassonografiaPayload,
  VitalsInput,
} from "@/lib/clinical/clinical-schemas";
import {
  GestationalAgeCalculator,
  PediatricDoseCalculator,
} from "./clinical-calculators";
import {
  createDefaultSpecialtyPayload,
  extractApiErrorMessage,
  formatDateTimeBahia,
  formatFileSize,
} from "./types";
import type { AttachmentDto, MedicalSpecialtyKey } from "./types";
import { VoiceDictationButton } from "./voice-dictation-button";
import { apiFetch } from "@/lib/client/api-fetch";

function appendDictatedText(current: string | null | undefined, chunk: string): string {
  const cleanChunk = chunk.trim();
  const base = current ?? "";
  if (cleanChunk.length === 0) {
    return base;
  }
  if (base.trim().length === 0) {
    return cleanChunk;
  }
  return /\s$/.test(base) ? `${base}${cleanChunk}` : `${base} ${cleanChunk}`;
}

interface SpecialtyFormsProps {
  readonly patientId: string;
  readonly encounterId: string;
  readonly clinicalRecordId: string | null;
  readonly payload: SpecialtyPayload;
  readonly disabled: boolean;
  readonly onChange: (next: SpecialtyPayload) => void;
}

const SPECIALTY_TABS: readonly {
  readonly key: MedicalSpecialtyKey;
  readonly label: string;
}[] = [
  { key: "CLINICA_GERAL", label: "Clínica Geral" },
  { key: "ALERGOLOGIA", label: "Alergologia e Imunologia" },
  { key: "ULTRASSONOGRAFIA", label: "Ultrassonografia" },
];

interface UltrasoundTemplate {
  readonly label: string;
  readonly examType: string;
  readonly probe: string;
  readonly findingsByRegion: readonly { readonly region: string; readonly description: string }[];
  readonly conclusion: string;
}

const ULTRASOUND_TEMPLATES: readonly UltrasoundTemplate[] = [
  {
    label: "Abdome Total",
    examType: "Ultrassonografia de Abdome Total",
    probe: "Convexo 3,5 MHz",
    findingsByRegion: [
      {
        region: "Fígado",
        description:
          "Dimensões normais, contornos regulares e ecotextura homogênea, sem lesões focais.",
      },
      {
        region: "Vesícula Biliar",
        description:
          "Normodistendida, paredes finas e regulares, conteúdo anecogênico, sem cálculos.",
      },
      {
        region: "Pâncreas e Baço",
        description: "Morfologia, dimensões e ecotextura preservadas.",
      },
      {
        region: "Rins e Bexiga",
        description:
          "Rins tópicos, dimensões preservadas, sem dilatação pielocalicial ou litíase. Bexiga de paredes regulares.",
      },
    ],
    conclusion: "Exame ultrassonográfico do abdome total dentro dos limites da normalidade.",
  },
  {
    label: "Tireoide",
    examType: "Ultrassonografia da Tireoide",
    probe: "Linear de alta frequência 7,5–12 MHz",
    findingsByRegion: [
      {
        region: "Lobo Direito",
        description: "Dimensões normais, contornos regulares, ecotextura homogênea.",
      },
      {
        region: "Lobo Esquerdo",
        description: "Dimensões normais, contornos regulares, ecotextura homogênea.",
      },
      {
        region: "Istmo e Linfonodos Cervicais",
        description: "Istmo de espessura preservada. Ausência de linfonodomegalias suspeitas.",
      },
    ],
    conclusion: "Glândula tireoide de aspecto ultrassonográfico normal.",
  },
  {
    label: "Obstétrico",
    examType: "Ultrassonografia Obstétrica",
    probe: "Convexo 3,5–5 MHz",
    findingsByRegion: [
      {
        region: "Feto / Biometria",
        description:
          "Feto único, situação longitudinal, apresentação cefálica, batimentos cardíacos fetais presentes e rítmicos.",
      },
      {
        region: "Placenta",
        description: "Inserção tópica, ecotextura homogênea, grau compatível com idade gestacional.",
      },
      {
        region: "Líquido Amniótico",
        description: "Volume normal para a idade gestacional (ILA adequado).",
      },
    ],
    conclusion: "Gestação tópica única, feto vivo com vitalidade e crescimento preservados.",
  },
];

function parseOptionalInt(value: string): number | null {
  const trimmed = value.trim();
  if (trimmed.length === 0) {
    return null;
  }
  const parsed = Number.parseInt(trimmed, 10);
  return Number.isNaN(parsed) ? null : parsed;
}

function parseOptionalFloat(value: string): number | null {
  const trimmed = value.trim().replace(",", ".");
  if (trimmed.length === 0) {
    return null;
  }
  const parsed = Number.parseFloat(trimmed);
  return Number.isNaN(parsed) ? null : parsed;
}

function calculateBmi(vitals: VitalsInput | undefined): string | null {
  const weight = vitals?.weightKg;
  const heightCm = vitals?.heightCm;
  if (
    weight === undefined ||
    weight === null ||
    heightCm === undefined ||
    heightCm === null ||
    heightCm <= 0
  ) {
    return null;
  }
  const heightM = heightCm / 100;
  const bmi = weight / (heightM * heightM);
  return Number.isFinite(bmi) ? bmi.toFixed(1) : null;
}

export function SpecialtyForms({
  patientId,
  encounterId,
  clinicalRecordId,
  payload,
  disabled,
  onChange,
}: SpecialtyFormsProps) {
  function handleSwitchSpecialty(nextKey: MedicalSpecialtyKey): void {
    if (disabled || payload.specialty === nextKey) {
      return;
    }
    onChange(createDefaultSpecialtyPayload(nextKey));
  }

  return (
    <section className="rounded-2xl border border-[#C3E7EC] bg-white p-4 shadow-2xs">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-[#E6F6F8] pb-2.5">
        <div>
          <h3 className="text-sm font-bold text-[#263547]">
            Seção Clínica da Especialidade
          </h3>
          <p className="text-xs text-[#263547]/70">
            Campos estruturados específicos salvos junto ao prontuário eletrônico.
          </p>
        </div>

        <div
          role="tablist"
          aria-label="Selecionar formulário de especialidade"
          className="flex flex-wrap gap-1.5"
        >
          {SPECIALTY_TABS.map((tab) => {
            const isSelected = payload.specialty === tab.key;
            return (
              <button
                key={tab.key}
                type="button"
                role="tab"
                aria-selected={isSelected}
                disabled={disabled && !isSelected}
                onClick={() => {
                  handleSwitchSpecialty(tab.key);
                }}
                className={`rounded-lg px-2.5 py-1 text-xs font-semibold transition-colors ${
                  isSelected
                    ? "bg-[#263547] text-white shadow-2xs"
                    : "border border-[#C3E7EC] bg-[#F4FAFB] text-[#263547] hover:bg-[#E6F6F8] disabled:cursor-not-allowed disabled:opacity-50"
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>
      </div>

      {payload.specialty === "CLINICA_GERAL" && (
        <ClinicaGeralForm
          payload={payload}
          disabled={disabled}
          onChange={onChange}
        />
      )}

      {payload.specialty === "ALERGOLOGIA" && (
        <AlergologiaForm
          payload={payload}
          disabled={disabled}
          onChange={onChange}
        />
      )}

      {payload.specialty === "ULTRASSONOGRAFIA" && (
        <UltrassonografiaForm
          patientId={patientId}
          encounterId={encounterId}
          clinicalRecordId={clinicalRecordId}
          payload={payload}
          disabled={disabled}
          onChange={onChange}
        />
      )}
    </section>
  );
}

interface ClinicaGeralFormProps {
  readonly payload: ClinicaGeralPayload;
  readonly disabled: boolean;
  readonly onChange: (next: SpecialtyPayload) => void;
}

function ClinicaGeralForm({ payload, disabled, onChange }: ClinicaGeralFormProps) {
  const vitals: VitalsInput = payload.vitals ?? {};
  const bmi = calculateBmi(vitals);

  function updateVitals(patch: Partial<VitalsInput>): void {
    onChange({
      ...payload,
      vitals: {
        ...vitals,
        ...patch,
      },
    });
  }

  return (
    <div className="space-y-3">
      <div>
        <div className="mb-2 flex items-center justify-between">
          <h4 className="text-xs font-bold uppercase tracking-wide text-[#1E7A84]">
            Sinais Vitais e Antropometria
          </h4>
          {bmi !== null && (
            <span className="rounded-full border border-[#9ED8DF] bg-[#E6F6F8] px-2.5 py-0.5 text-xs font-semibold tabular-nums text-[#263547]">
              IMC: {bmi} kg/m²
            </span>
          )}
        </div>

        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4 xl:grid-cols-6">
          <div>
            <label className="mb-1 block text-[11px] font-semibold text-[#263547]">
              PA Sistólica (mmHg)
            </label>
            <input
              type="number"
              min={30}
              max={350}
              disabled={disabled}
              value={vitals.bpSystolic ?? ""}
              onChange={(event) => {
                updateVitals({ bpSystolic: parseOptionalInt(event.target.value) });
              }}
              placeholder="120"
              className="w-full rounded-lg border border-[#C3E7EC] px-2.5 py-1.5 text-xs tabular-nums text-[#263547] focus:border-[#1E7A84] focus:outline-none focus:ring-2 focus:ring-[#9ED8DF] disabled:bg-slate-50"
            />
          </div>

          <div>
            <label className="mb-1 block text-[11px] font-semibold text-[#263547]">
              PA Diastólica (mmHg)
            </label>
            <input
              type="number"
              min={20}
              max={250}
              disabled={disabled}
              value={vitals.bpDiastolic ?? ""}
              onChange={(event) => {
                updateVitals({ bpDiastolic: parseOptionalInt(event.target.value) });
              }}
              placeholder="80"
              className="w-full rounded-lg border border-[#C3E7EC] px-2.5 py-1.5 text-xs tabular-nums text-[#263547] focus:border-[#1E7A84] focus:outline-none focus:ring-2 focus:ring-[#9ED8DF] disabled:bg-slate-50"
            />
          </div>

          <div>
            <label className="mb-1 block text-[11px] font-semibold text-[#263547]">
              FC (bpm)
            </label>
            <input
              type="number"
              min={20}
              max={300}
              disabled={disabled}
              value={vitals.heartRate ?? ""}
              onChange={(event) => {
                updateVitals({ heartRate: parseOptionalInt(event.target.value) });
              }}
              placeholder="72"
              className="w-full rounded-lg border border-[#C3E7EC] px-2.5 py-1.5 text-xs tabular-nums text-[#263547] focus:border-[#1E7A84] focus:outline-none focus:ring-2 focus:ring-[#9ED8DF] disabled:bg-slate-50"
            />
          </div>

          <div>
            <label className="mb-1 block text-[11px] font-semibold text-[#263547]">
              Temp. (°C)
            </label>
            <input
              type="number"
              step="0.1"
              min={30}
              max={45}
              disabled={disabled}
              value={vitals.temperatureC ?? ""}
              onChange={(event) => {
                updateVitals({ temperatureC: parseOptionalFloat(event.target.value) });
              }}
              placeholder="36.5"
              className="w-full rounded-lg border border-[#C3E7EC] px-2.5 py-1.5 text-xs tabular-nums text-[#263547] focus:border-[#1E7A84] focus:outline-none focus:ring-2 focus:ring-[#9ED8DF] disabled:bg-slate-50"
            />
          </div>

          <div>
            <label className="mb-1 block text-[11px] font-semibold text-[#263547]">
              SpO2 (%)
            </label>
            <input
              type="number"
              min={50}
              max={100}
              disabled={disabled}
              value={vitals.spo2 ?? ""}
              onChange={(event) => {
                updateVitals({ spo2: parseOptionalInt(event.target.value) });
              }}
              placeholder="98"
              className="w-full rounded-lg border border-[#C3E7EC] px-2.5 py-1.5 text-xs tabular-nums text-[#263547] focus:border-[#1E7A84] focus:outline-none focus:ring-2 focus:ring-[#9ED8DF] disabled:bg-slate-50"
            />
          </div>

          <div>
            <label className="mb-1 block text-[11px] font-semibold text-[#263547]">
              Peso (kg)
            </label>
            <input
              type="number"
              step="0.1"
              min={0.5}
              max={500}
              disabled={disabled}
              value={vitals.weightKg ?? ""}
              onChange={(event) => {
                updateVitals({ weightKg: parseOptionalFloat(event.target.value) });
              }}
              placeholder="70.5"
              className="w-full rounded-lg border border-[#C3E7EC] px-2.5 py-1.5 text-xs tabular-nums text-[#263547] focus:border-[#1E7A84] focus:outline-none focus:ring-2 focus:ring-[#9ED8DF] disabled:bg-slate-50"
            />
          </div>

          <div>
            <label className="mb-1 block text-[11px] font-semibold text-[#263547]">
              Altura (cm)
            </label>
            <input
              type="number"
              step="0.5"
              min={20}
              max={300}
              disabled={disabled}
              value={vitals.heightCm ?? ""}
              onChange={(event) => {
                updateVitals({ heightCm: parseOptionalFloat(event.target.value) });
              }}
              placeholder="170"
              className="w-full rounded-lg border border-[#C3E7EC] px-2.5 py-1.5 text-xs tabular-nums text-[#263547] focus:border-[#1E7A84] focus:outline-none focus:ring-2 focus:ring-[#9ED8DF] disabled:bg-slate-50"
            />
          </div>

          <div>
            <label className="mb-1 block text-[11px] font-semibold text-[#263547]">
              Retorno (dias)
            </label>
            <input
              type="number"
              min={0}
              max={3650}
              disabled={disabled}
              value={payload.followUpDays ?? ""}
              onChange={(event) => {
                onChange({
                  ...payload,
                  followUpDays: parseOptionalInt(event.target.value),
                });
              }}
              placeholder="30"
              className="w-full rounded-lg border border-[#C3E7EC] px-2.5 py-1.5 text-xs tabular-nums text-[#263547] focus:border-[#1E7A84] focus:outline-none focus:ring-2 focus:ring-[#9ED8DF] disabled:bg-slate-50"
            />
          </div>
        </div>
      </div>

      <PediatricDoseCalculator initialWeightKg={vitals.weightKg ?? null} />

      <div>
        <label className="mb-1 block text-xs font-semibold text-[#263547]">
          Exame Físico Detalhado
        </label>
        <textarea
          rows={3}
          disabled={disabled}
          value={payload.physicalExam ?? ""}
          onChange={(event) => {
            const val = event.target.value;
            onChange({
              ...payload,
              physicalExam: val.trim().length === 0 ? null : val,
            });
          }}
          placeholder="Descreva o exame físico geral e segmentar (ACV, AR, abdome, extremidades)..."
          className="w-full rounded-xl border border-[#C3E7EC] px-3 py-2 text-sm text-[#263547] focus:border-[#1E7A84] focus:outline-none focus:ring-2 focus:ring-[#9ED8DF] disabled:bg-slate-50"
        />
      </div>
    </div>
  );
}

interface AlergologiaFormProps {
  readonly payload: AlergologiaPayload;
  readonly disabled: boolean;
  readonly onChange: (next: SpecialtyPayload) => void;
}

function AlergologiaForm({ payload, disabled, onChange }: AlergologiaFormProps) {
  const [triggerInput, setTriggerInput] = useState("");
  const [allergenInput, setAllergenInput] = useState("");
  const [whealInput, setWhealInput] = useState("0");
  const [positiveInput, setPositiveInput] = useState(false);

  const hasImmunotherapy = payload.immunotherapyProtocol !== null && payload.immunotherapyProtocol !== undefined;

  function handleAddTrigger(): void {
    const trimmed = triggerInput.trim();
    if (trimmed.length === 0 || payload.triggers.includes(trimmed)) {
      return;
    }
    onChange({
      ...payload,
      triggers: [...payload.triggers, trimmed],
    });
    setTriggerInput("");
  }

  function handleRemoveTrigger(target: string): void {
    onChange({
      ...payload,
      triggers: payload.triggers.filter((item) => item !== target),
    });
  }

  function handleAddPrickRow(): void {
    const trimmed = allergenInput.trim();
    if (trimmed.length === 0) {
      return;
    }
    const whealMm = Number.parseFloat(whealInput.replace(",", "."));
    const safeWheal = Number.isFinite(whealMm) && whealMm >= 0 ? whealMm : 0;

    onChange({
      ...payload,
      prickTestResults: [
        ...payload.prickTestResults,
        {
          allergen: trimmed,
          whealMm: safeWheal,
          positive: positiveInput,
        },
      ],
    });
    setAllergenInput("");
    setWhealInput("0");
    setPositiveInput(false);
  }

  function handleRemovePrickRow(index: number): void {
    onChange({
      ...payload,
      prickTestResults: payload.prickTestResults.filter((_, idx) => idx !== index),
    });
  }

  function handleToggleImmunotherapy(enabled: boolean): void {
    if (!enabled) {
      onChange({
        ...payload,
        immunotherapyProtocol: null,
      });
      return;
    }
    onChange({
      ...payload,
      immunotherapyProtocol: {
        vaccineName: "",
        dose: "",
        batch: null,
        nextDoseDate: null,
        observationMinutes: 30,
      },
    });
  }

  return (
    <div className="space-y-5">
      {/* Triggers */}
      <div>
        <h4 className="mb-2 text-xs font-bold uppercase tracking-wide text-[#1E7A84]">
          Gatilhos Identificados
        </h4>
        {payload.triggers.length > 0 && (
          <div className="mb-2 flex flex-wrap gap-1.5">
            {payload.triggers.map((trigger) => (
              <span
                key={trigger}
                className="inline-flex items-center gap-1.5 rounded-full border border-[#9ED8DF] bg-[#E6F6F8] px-3 py-1 text-xs font-semibold text-[#263547]"
              >
                <span>{trigger}</span>
                {!disabled && (
                  <button
                    type="button"
                    aria-label={`Remover gatilho ${trigger}`}
                    onClick={() => {
                      handleRemoveTrigger(trigger);
                    }}
                    className="text-[#1E7A84] hover:text-[#263547]"
                  >
                    ×
                  </button>
                )}
              </span>
            ))}
          </div>
        )}
        {!disabled && (
          <div className="flex gap-2">
            <input
              type="text"
              value={triggerInput}
              onChange={(event) => {
                setTriggerInput(event.target.value);
              }}
              onKeyDown={(event) => {
                if (event.nativeEvent.isComposing || event.keyCode === 229) return;
                if (event.key === "Enter") {
                  event.preventDefault();
                  handleAddTrigger();
                }
              }}
              placeholder="Ex.: Ácaros, poeira domiciliar, AINEs, mudança climática"
              className="flex-1 rounded-lg border border-[#C3E7EC] px-3 py-2 text-sm text-[#263547]"
            />
            <button
              type="button"
              onClick={handleAddTrigger}
              className="rounded-lg bg-[#1E7A84] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#17626A]"
            >
              Adicionar
            </button>
          </div>
        )}
      </div>

      {/* Prick Test */}
      <div>
        <h4 className="mb-2 text-xs font-bold uppercase tracking-wide text-[#1E7A84]">
          Prick Test (Teste Cutâneo de Puntura)
        </h4>

        {payload.prickTestResults.length > 0 ? (
          <div className="mb-3 overflow-x-auto rounded-xl border border-[#C3E7EC]">
            <table className="min-w-full divide-y divide-[#E6F6F8] text-left text-xs">
              <thead className="bg-[#F4FAFB] text-[#263547]">
                <tr>
                  <th className="px-3 py-2 font-semibold">Alérgeno</th>
                  <th className="px-3 py-2 font-semibold">Pápula (mm)</th>
                  <th className="px-3 py-2 font-semibold">Resultado</th>
                  {!disabled && <th className="px-3 py-2 text-right font-semibold">Ação</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E6F6F8] bg-white">
                {payload.prickTestResults.map((row, index) => (
                  <tr key={`${row.allergen}-${index}`}>
                    <td className="px-3 py-2 font-medium text-[#263547]">{row.allergen}</td>
                    <td className="px-3 py-2 text-[#263547]">{row.whealMm} mm</td>
                    <td className="px-3 py-2">
                      <span
                        className={`inline-flex rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                          row.positive
                            ? "bg-red-100 text-red-800"
                            : "bg-emerald-100 text-emerald-800"
                        }`}
                      >
                        {row.positive ? "Positivo" : "Negativo"}
                      </span>
                    </td>
                    {!disabled && (
                      <td className="px-3 py-2 text-right">
                        <button
                          type="button"
                          onClick={() => {
                            handleRemovePrickRow(index);
                          }}
                          className="text-xs font-semibold text-red-700 hover:underline"
                        >
                          Remover
                        </button>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="mb-2 text-xs text-slate-500">Nenhum resultado de Prick Test registrado.</p>
        )}

        {!disabled && (
          <div className="grid gap-2 rounded-xl border border-[#E6F6F8] bg-[#F4FAFB] p-3 sm:grid-cols-12">
            <input
              type="text"
              value={allergenInput}
              onChange={(event) => {
                setAllergenInput(event.target.value);
              }}
              placeholder="Alérgeno (ex.: Dermatophagoides pteronyssinus)"
              className="rounded-lg border border-[#C3E7EC] bg-white px-3 py-2 text-xs text-[#263547] sm:col-span-5"
            />
            <input
              type="number"
              min={0}
              max={100}
              step="0.5"
              value={whealInput}
              onChange={(event) => {
                setWhealInput(event.target.value);
              }}
              placeholder="Pápula (mm)"
              className="rounded-lg border border-[#C3E7EC] bg-white px-3 py-2 text-xs text-[#263547] sm:col-span-2"
            />
            <label className="flex items-center gap-2 rounded-lg border border-[#C3E7EC] bg-white px-3 py-2 text-xs font-semibold text-[#263547] sm:col-span-3">
              <input
                type="checkbox"
                checked={positiveInput}
                onChange={(event) => {
                  setPositiveInput(event.target.checked);
                }}
                className="h-4 w-4 accent-[#1E7A84]"
              />
              <span>Positivo</span>
            </label>
            <button
              type="button"
              onClick={handleAddPrickRow}
              className="rounded-lg bg-[#263547] px-3 py-2 text-xs font-semibold text-white hover:bg-[#1B2735] sm:col-span-2"
            >
              + Linha
            </button>
          </div>
        )}
      </div>

      {/* Immunotherapy */}
      <div className="rounded-xl border border-[#C3E7EC] bg-[#F4FAFB]/60 p-3.5">
        <div className="mb-3 flex items-center justify-between gap-2">
          <h4 className="text-xs font-bold uppercase tracking-wide text-[#1E7A84]">
            Protocolo de Imunoterapia
          </h4>
          {!disabled && (
            <label className="inline-flex items-center gap-2 text-xs font-semibold text-[#263547]">
              <input
                type="checkbox"
                checked={hasImmunotherapy}
                onChange={(event) => {
                  handleToggleImmunotherapy(event.target.checked);
                }}
                className="h-4 w-4 accent-[#1E7A84]"
              />
              <span>Incluir protocolo neste atendimento</span>
            </label>
          )}
        </div>

        {hasImmunotherapy && payload.immunotherapyProtocol ? (
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
            <div className="lg:col-span-2">
              <label className="mb-1 block text-xs font-semibold text-[#263547]">
                Vacina / Extrato *
              </label>
              <input
                type="text"
                disabled={disabled}
                value={payload.immunotherapyProtocol.vaccineName}
                onChange={(event) => {
                  if (!payload.immunotherapyProtocol) return;
                  onChange({
                    ...payload,
                    immunotherapyProtocol: {
                      ...payload.immunotherapyProtocol,
                      vaccineName: event.target.value,
                    },
                  });
                }}
                placeholder="Ex.: Extrato de ácaros 1:100"
                className="w-full rounded-lg border border-[#C3E7EC] bg-white px-3 py-2 text-xs text-[#263547] disabled:bg-slate-50"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold text-[#263547]">
                Dose *
              </label>
              <input
                type="text"
                disabled={disabled}
                value={payload.immunotherapyProtocol.dose}
                onChange={(event) => {
                  if (!payload.immunotherapyProtocol) return;
                  onChange({
                    ...payload,
                    immunotherapyProtocol: {
                      ...payload.immunotherapyProtocol,
                      dose: event.target.value,
                    },
                  });
                }}
                placeholder="Ex.: 0,3 mL SC"
                className="w-full rounded-lg border border-[#C3E7EC] bg-white px-3 py-2 text-xs text-[#263547] disabled:bg-slate-50"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold text-[#263547]">
                Lote
              </label>
              <input
                type="text"
                disabled={disabled}
                value={payload.immunotherapyProtocol.batch ?? ""}
                onChange={(event) => {
                  if (!payload.immunotherapyProtocol) return;
                  const val = event.target.value;
                  onChange({
                    ...payload,
                    immunotherapyProtocol: {
                      ...payload.immunotherapyProtocol,
                      batch: val.trim().length === 0 ? null : val,
                    },
                  });
                }}
                placeholder="Lote"
                className="w-full rounded-lg border border-[#C3E7EC] bg-white px-3 py-2 text-xs text-[#263547] disabled:bg-slate-50"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold text-[#263547]">
                Observação (min)
              </label>
              <input
                type="number"
                min={0}
                max={480}
                disabled={disabled}
                value={payload.immunotherapyProtocol.observationMinutes ?? ""}
                onChange={(event) => {
                  if (!payload.immunotherapyProtocol) return;
                  onChange({
                    ...payload,
                    immunotherapyProtocol: {
                      ...payload.immunotherapyProtocol,
                      observationMinutes: parseOptionalInt(event.target.value),
                    },
                  });
                }}
                placeholder="30"
                className="w-full rounded-lg border border-[#C3E7EC] bg-white px-3 py-2 text-xs text-[#263547] disabled:bg-slate-50"
              />
            </div>

            <div className="sm:col-span-2">
              <label className="mb-1 block text-xs font-semibold text-[#263547]">
                Próxima Dose (AAAA-MM-DD)
              </label>
              <input
                type="date"
                disabled={disabled}
                value={payload.immunotherapyProtocol.nextDoseDate ?? ""}
                onChange={(event) => {
                  if (!payload.immunotherapyProtocol) return;
                  const val = event.target.value;
                  onChange({
                    ...payload,
                    immunotherapyProtocol: {
                      ...payload.immunotherapyProtocol,
                      nextDoseDate: val.trim().length === 0 ? null : val,
                    },
                  });
                }}
                className="w-full rounded-lg border border-[#C3E7EC] bg-white px-3 py-2 text-xs text-[#263547] disabled:bg-slate-50"
              />
            </div>
          </div>
        ) : (
          <p className="text-xs text-slate-500">
            Nenhum protocolo de imunoterapia registrado neste atendimento.
          </p>
        )}
      </div>

      {/* Anaphylaxis Action Plan */}
      <div>
        <label className="mb-1 block text-xs font-semibold text-[#263547]">
          Plano de Ação de Anafilaxia
        </label>
        <textarea
          rows={3}
          disabled={disabled}
          value={payload.anaphylaxisActionPlan ?? ""}
          onChange={(event) => {
            const val = event.target.value;
            onChange({
              ...payload,
              anaphylaxisActionPlan: val.trim().length === 0 ? null : val,
            });
          }}
          placeholder="Orientações de emergência, uso de adrenalina autoinjetável, sinais de alarme e procura imediata de pronto-socorro..."
          className="w-full rounded-xl border border-[#C3E7EC] px-3 py-2 text-sm text-[#263547] disabled:bg-slate-50"
        />
      </div>

      <PediatricDoseCalculator />
    </div>
  );
}

interface UltrassonografiaFormProps {
  readonly patientId: string;
  readonly encounterId: string;
  readonly clinicalRecordId: string | null;
  readonly payload: UltrassonografiaPayload;
  readonly disabled: boolean;
  readonly onChange: (next: SpecialtyPayload) => void;
}

function UltrassonografiaForm({
  patientId,
  encounterId,
  clinicalRecordId,
  payload,
  disabled,
  onChange,
}: UltrassonografiaFormProps) {
  const [regionInput, setRegionInput] = useState("");
  const [descriptionInput, setDescriptionInput] = useState("");
  const [attachments, setAttachments] = useState<readonly AttachmentDto[]>([]);
  const [isLoadingAttachments, setIsLoadingAttachments] = useState(true);
  const [isUploading, setIsUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const loadAttachments = useCallback(async (): Promise<void> => {
    setIsLoadingAttachments(true);
    try {
      const response = await apiFetch(
        `/api/v1/attachments?encounterId=${encodeURIComponent(encounterId)}`,
        {
          method: "GET",
          credentials: "same-origin",
          cache: "no-store",
        },
      );
      if (!response.ok) {
        return;
      }
      const json: unknown = await response.json().catch(() => null);
      if (
        typeof json === "object" &&
        json !== null &&
        "data" in json &&
        Array.isArray(json.data)
      ) {
        setAttachments(json.data as readonly AttachmentDto[]);
      }
    } catch {
      // Non-blocking attachment load
    } finally {
      setIsLoadingAttachments(false);
    }
  }, [encounterId]);

  useEffect(() => {
    void loadAttachments();
  }, [loadAttachments]);

  function applyTemplate(template: UltrasoundTemplate): void {
    if (disabled) {
      return;
    }
    onChange({
      ...payload,
      examType: template.examType,
      probe: template.probe,
      findingsByRegion: template.findingsByRegion.map((item) => ({
        region: item.region,
        description: item.description,
      })),
      conclusion: template.conclusion,
    });
  }

  function handleAddFinding(): void {
    const region = regionInput.trim();
    const description = descriptionInput.trim();
    if (region.length === 0 || description.length === 0) {
      return;
    }
    onChange({
      ...payload,
      findingsByRegion: [...payload.findingsByRegion, { region, description }],
    });
    setRegionInput("");
    setDescriptionInput("");
  }

  function handleUpdateFinding(index: number, field: "region" | "description", value: string): void {
    onChange({
      ...payload,
      findingsByRegion: payload.findingsByRegion.map((item, idx) =>
        idx === index ? { ...item, [field]: value } : item,
      ),
    });
  }

  function handleRemoveFinding(index: number): void {
    onChange({
      ...payload,
      findingsByRegion: payload.findingsByRegion.filter((_, idx) => idx !== index),
    });
  }

  async function handleFileUpload(event: ChangeEvent<HTMLInputElement>): Promise<void> {
    const file = event.target.files?.[0];
    if (file === undefined) {
      return;
    }

    setIsUploading(true);
    setUploadError(null);
    try {
      const formData = new FormData();
      formData.append("file", file);
      formData.append("patientId", patientId);
      formData.append("encounterId", encounterId);
      if (clinicalRecordId !== null) {
        formData.append("clinicalRecordId", clinicalRecordId);
      }
      formData.append("category", "ULTRASOUND_IMAGE");

      const response = await apiFetch("/api/v1/attachments", {
        method: "POST",
        credentials: "same-origin",
        body: formData,
      });
      const json: unknown = await response.json().catch(() => null);
      if (!response.ok) {
        setUploadError(extractApiErrorMessage(json, "Não foi possível enviar o anexo."));
        return;
      }
      await loadAttachments();
    } catch {
      setUploadError("Erro de comunicação ao enviar imagem de ultrassonografia.");
    } finally {
      setIsUploading(false);
      if (fileInputRef.current !== null) {
        fileInputRef.current.value = "";
      }
    }
  }

  return (
    <div className="space-y-5">
      {/* Quick anatomical templates */}
      {!disabled && (
        <div className="flex flex-wrap items-center gap-2 rounded-xl border border-[#C3E7EC] bg-[#E6F6F8]/60 px-3.5 py-2.5">
          <span className="text-xs font-bold text-[#263547]">Modelos rápidos:</span>
          {ULTRASOUND_TEMPLATES.map((tpl) => (
            <button
              key={tpl.label}
              type="button"
              onClick={() => {
                applyTemplate(tpl);
              }}
              className="rounded-lg border border-[#9ED8DF] bg-white px-3 py-1 text-xs font-semibold text-[#1E7A84] transition-colors hover:bg-[#263547] hover:text-white"
            >
              {tpl.label}
            </button>
          ))}
        </div>
      )}

      {/* Exam metadata */}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className="sm:col-span-2">
          <label className="mb-1 block text-xs font-semibold text-[#263547]">
            Tipo de Exame *
          </label>
          <input
            type="text"
            disabled={disabled}
            value={payload.examType}
            onChange={(event) => {
              onChange({ ...payload, examType: event.target.value });
            }}
            placeholder="Ex.: Ultrassonografia de Abdome Total"
            className="w-full rounded-lg border border-[#C3E7EC] px-3 py-2 text-sm text-[#263547] disabled:bg-slate-50"
          />
        </div>

        <div>
          <label className="mb-1 block text-xs font-semibold text-[#263547]">
            Equipamento
          </label>
          <input
            type="text"
            disabled={disabled}
            value={payload.equipment ?? ""}
            onChange={(event) => {
              const val = event.target.value;
              onChange({
                ...payload,
                equipment: val.trim().length === 0 ? null : val,
              });
            }}
            placeholder="Ex.: GE Logiq P9"
            className="w-full rounded-lg border border-[#C3E7EC] px-3 py-2 text-sm text-[#263547] disabled:bg-slate-50"
          />
        </div>

        <div>
          <label className="mb-1 block text-xs font-semibold text-[#263547]">
            Sonda / Transdutor
          </label>
          <input
            type="text"
            disabled={disabled}
            value={payload.probe ?? ""}
            onChange={(event) => {
              const val = event.target.value;
              onChange({
                ...payload,
                probe: val.trim().length === 0 ? null : val,
              });
            }}
            placeholder="Ex.: Convexo 3,5 MHz"
            className="w-full rounded-lg border border-[#C3E7EC] px-3 py-2 text-sm text-[#263547] disabled:bg-slate-50"
          />
        </div>

        <div className="sm:col-span-2 lg:col-span-4">
          <label className="mb-1 block text-xs font-semibold text-[#263547]">
            Indicação Clínica
          </label>
          <input
            type="text"
            disabled={disabled}
            value={payload.clinicalIndication ?? ""}
            onChange={(event) => {
              const val = event.target.value;
              onChange({
                ...payload,
                clinicalIndication: val.trim().length === 0 ? null : val,
              });
            }}
            placeholder="Ex.: Dor em hipocôndrio direito / avaliação de rotina"
            className="w-full rounded-lg border border-[#C3E7EC] px-3 py-2 text-sm text-[#263547] disabled:bg-slate-50"
          />
        </div>

        <div className="sm:col-span-2 lg:col-span-4">
          <GestationalAgeCalculator
            disabled={disabled}
            onInsert={(summary) => {
              const existing = (payload.clinicalIndication ?? "").trim();
              const nextIndication =
                existing.length > 0 ? `${existing} · ${summary}` : summary;
              onChange({
                ...payload,
                clinicalIndication: nextIndication,
              });
            }}
          />
        </div>
      </div>

      {/* Findings by region */}
      <div>
        <h4 className="mb-2 text-xs font-bold uppercase tracking-wide text-[#1E7A84]">
          Achados por Região Anatômica
        </h4>

        <div className="space-y-2.5">
          {payload.findingsByRegion.map((item, index) => (
            <div
              key={`finding-${index}`}
              className="grid gap-2 rounded-xl border border-[#C3E7EC] bg-[#F4FAFB]/60 p-3 sm:grid-cols-12"
            >
              <input
                type="text"
                disabled={disabled}
                value={item.region}
                onChange={(event) => {
                  handleUpdateFinding(index, "region", event.target.value);
                }}
                placeholder="Região"
                className="rounded-lg border border-[#C3E7EC] bg-white px-2.5 py-1.5 text-xs font-semibold text-[#263547] disabled:bg-slate-50 sm:col-span-3"
              />
              <div className="space-y-1 sm:col-span-8">
                <textarea
                  rows={2}
                  disabled={disabled}
                  value={item.description}
                  onChange={(event) => {
                    handleUpdateFinding(index, "description", event.target.value);
                  }}
                  placeholder="Descrição dos achados..."
                  className="w-full rounded-lg border border-[#C3E7EC] bg-white px-2.5 py-1.5 text-xs text-[#263547] disabled:bg-slate-50"
                />
                {!disabled && (
                  <div className="flex justify-end">
                    <VoiceDictationButton
                      ariaLabel={`Ditar achado da região ${item.region || index + 1}`}
                      onTranscript={(chunk) => {
                        handleUpdateFinding(
                          index,
                          "description",
                          appendDictatedText(item.description, chunk),
                        );
                      }}
                    />
                  </div>
                )}
              </div>
              {!disabled && (
                <div className="flex items-start justify-end sm:col-span-1">
                  <button
                    type="button"
                    onClick={() => {
                      handleRemoveFinding(index);
                    }}
                    className="rounded-md border border-red-200 bg-white px-2 py-1 text-xs font-semibold text-red-700 hover:bg-red-50"
                  >
                    Remover
                  </button>
                </div>
              )}
            </div>
          ))}
        </div>

        {!disabled && (
          <div className="mt-2.5 grid gap-2 rounded-xl border border-dashed border-[#9ED8DF] bg-white p-3 sm:grid-cols-12">
            <input
              type="text"
              value={regionInput}
              onChange={(event) => {
                setRegionInput(event.target.value);
              }}
              placeholder="Nova região (ex.: Fígado)"
              className="rounded-lg border border-[#C3E7EC] px-2.5 py-1.5 text-xs text-[#263547] sm:col-span-3"
            />
            <div className="flex items-center gap-1.5 sm:col-span-7">
              <input
                type="text"
                value={descriptionInput}
                onChange={(event) => {
                  setDescriptionInput(event.target.value);
                }}
                placeholder="Descrição do achado anatômico"
                className="min-w-0 flex-1 rounded-lg border border-[#C3E7EC] px-2.5 py-1.5 text-xs text-[#263547]"
              />
              <VoiceDictationButton
                ariaLabel="Ditar descrição do novo achado"
                onTranscript={(chunk) => {
                  setDescriptionInput((prev) => appendDictatedText(prev, chunk));
                }}
              />
            </div>
            <button
              type="button"
              onClick={handleAddFinding}
              className="rounded-lg bg-[#1E7A84] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#17626A] sm:col-span-2"
            >
              + Achado
            </button>
          </div>
        )}
      </div>

      {/* Conclusion and Recommendations */}
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <div className="mb-1 flex items-center justify-between gap-2">
            <label className="block text-xs font-semibold text-[#263547]">
              Conclusão / Impressão Diagnóstica
            </label>
            {!disabled && (
              <VoiceDictationButton
                ariaLabel="Ditar conclusão do laudo"
                onTranscript={(chunk) => {
                  onChange({
                    ...payload,
                    conclusion: appendDictatedText(payload.conclusion, chunk),
                  });
                }}
              />
            )}
          </div>
          <textarea
            rows={3}
            disabled={disabled}
            value={payload.conclusion ?? ""}
            onChange={(event) => {
              const val = event.target.value;
              onChange({
                ...payload,
                conclusion: val.trim().length === 0 ? null : val,
              });
            }}
            placeholder="Conclusão do laudo ultrassonográfico..."
            className="w-full rounded-xl border border-[#C3E7EC] px-3 py-2 text-sm text-[#263547] disabled:bg-slate-50"
          />
        </div>

        <div>
          <div className="mb-1 flex items-center justify-between gap-2">
            <label className="block text-xs font-semibold text-[#263547]">
              Recomendações
            </label>
            {!disabled && (
              <VoiceDictationButton
                ariaLabel="Ditar recomendações do laudo"
                onTranscript={(chunk) => {
                  onChange({
                    ...payload,
                    recommendations: appendDictatedText(payload.recommendations, chunk),
                  });
                }}
              />
            )}
          </div>
          <textarea
            rows={3}
            disabled={disabled}
            value={payload.recommendations ?? ""}
            onChange={(event) => {
              const val = event.target.value;
              onChange({
                ...payload,
                recommendations: val.trim().length === 0 ? null : val,
              });
            }}
            placeholder="Correlação clínica, seguimento ou exames complementares..."
            className="w-full rounded-xl border border-[#C3E7EC] px-3 py-2 text-sm text-[#263547] disabled:bg-slate-50"
          />
        </div>
      </div>

      {/* Ultrasound Attachments Uploader & Viewer */}
      <div className="rounded-xl border border-[#C3E7EC] bg-[#F4FAFB] p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h4 className="text-xs font-bold uppercase tracking-wide text-[#1E7A84]">
              Imagens e Anexos da Ultrassonografia
            </h4>
            <p className="text-xs text-[#263547]/70">
              Formatos aceitos: JPEG, PNG, WebP ou PDF (máx. 15 MB por arquivo).
            </p>
          </div>

          <div>
            <input
              ref={fileInputRef}
              type="file"
              accept="image/jpeg,image/png,image/webp,application/pdf"
              disabled={isUploading}
              onChange={(event) => {
                void handleFileUpload(event);
              }}
              className="hidden"
              id="usg-attachment-upload"
            />
            <label
              htmlFor="usg-attachment-upload"
              className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-[#263547] px-3.5 py-2 text-xs font-semibold text-white transition-colors hover:bg-[#1B2735] ${
                isUploading ? "pointer-events-none opacity-60" : ""
              }`}
            >
              {isUploading ? "Enviando..." : "+ Anexar Imagem / PDF"}
            </label>
          </div>
        </div>

        {uploadError !== null && (
          <div
            role="alert"
            className="mt-2 rounded-lg border border-red-300 bg-red-50 px-3 py-2 text-xs text-red-800"
          >
            {uploadError}
          </div>
        )}

        {isLoadingAttachments ? (
          <p className="mt-3 text-xs text-[#263547]/60">Carregando anexos...</p>
        ) : attachments.length === 0 ? (
          <p className="mt-3 text-xs text-[#263547]/60">
            Nenhum anexo enviado para este atendimento.
          </p>
        ) : (
          <ul className="mt-3 grid gap-2 sm:grid-cols-2">
            {attachments.map((item) => (
              <li
                key={item.id}
                className="flex items-center justify-between gap-3 rounded-xl border border-[#C3E7EC] bg-white px-3 py-2.5"
              >
                <div className="min-w-0">
                  <p className="truncate text-xs font-semibold text-[#263547]">
                    {item.fileName}
                  </p>
                  <p className="text-[11px] text-slate-500">
                    {formatFileSize(item.sizeBytes)} • {formatDateTimeBahia(item.createdAt)}
                  </p>
                </div>
                <a
                  href={`/api/v1/attachments/${item.id}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="shrink-0 rounded-lg border border-[#9ED8DF] bg-[#E6F6F8] px-2.5 py-1.5 text-xs font-semibold text-[#1E7A84] hover:bg-[#9ED8DF]/50 hover:text-[#263547]"
                >
                  Visualizar
                </a>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
