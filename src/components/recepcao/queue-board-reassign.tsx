"use client";

import type { FormEvent } from "react";
import { ENCOUNTER_PRIORITIES } from "@/db/schema/enums";
import type { EncounterPriority } from "@/db/schema/enums";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { PRIORITY_LABELS } from "./types";
import type { ClinicCatalogDto, EncounterQueueItemDto } from "./types";

export interface ReassignDraft {
  readonly encounterId: string;
  readonly version: number;
  readonly professionalId: string;
  readonly roomId: string;
  readonly priorityLevel: EncounterPriority;
}

export function reassignDraftOf(encounter: EncounterQueueItemDto): ReassignDraft {
  return {
    encounterId: encounter.id,
    version: encounter.version,
    professionalId: encounter.professionalId,
    roomId: encounter.roomId,
    priorityLevel: encounter.priorityLevel,
  };
}

function isPriority(value: string): value is EncounterPriority {
  return (ENCOUNTER_PRIORITIES as readonly string[]).includes(value);
}

interface ReassignFormProps {
  readonly draft: ReassignDraft;
  readonly catalog: ClinicCatalogDto;
  readonly busy: boolean;
  readonly onChange: (draft: ReassignDraft) => void;
  readonly onCancel: () => void;
  readonly onSubmit: () => void;
}

/** "Encaminhar" on a queue card: another professional, room or priority for the patient. */
export function ReassignForm({
  draft,
  catalog,
  busy,
  onChange,
  onCancel,
  onSubmit,
}: ReassignFormProps) {
  return (
    <form
      onSubmit={(event: FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        onSubmit();
      }}
      className="mt-3 flex flex-col gap-3 border-t border-neutral-100 pt-3"
    >
      <p className="text-sm font-semibold text-neutral-900">Encaminhar</p>
      <Field label="Profissional">
        {(control) => (
          <select
            {...control}
            value={draft.professionalId}
            onChange={(event) => {
              const professionalId = event.target.value;
              const prof = catalog.professionals.find((p) => p.id === professionalId);
              onChange({ ...draft, professionalId, roomId: prof?.defaultRoomId ?? draft.roomId });
            }}
          >
            {catalog.professionals.map((prof) => (
              <option key={prof.id} value={prof.id}>
                {prof.displayName}
              </option>
            ))}
          </select>
        )}
      </Field>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Consultório">
          {(control) => (
            <select
              {...control}
              value={draft.roomId}
              onChange={(event) => onChange({ ...draft, roomId: event.target.value })}
            >
              {catalog.rooms.map((room) => (
                <option key={room.id} value={room.id}>
                  {room.namePt}
                </option>
              ))}
            </select>
          )}
        </Field>
        <Field label="Prioridade">
          {(control) => (
            <select
              {...control}
              value={draft.priorityLevel}
              onChange={(event) => {
                const next = event.target.value;
                if (isPriority(next)) {
                  onChange({ ...draft, priorityLevel: next });
                }
              }}
            >
              {ENCOUNTER_PRIORITIES.map((priority) => (
                <option key={priority} value={priority}>
                  {PRIORITY_LABELS[priority]}
                </option>
              ))}
            </select>
          )}
        </Field>
      </div>
      <div className="flex flex-wrap items-center justify-end gap-2">
        <Button size="sm" disabled={busy} onClick={onCancel}>
          Voltar
        </Button>
        <Button type="submit" size="sm" variant="primary" loading={busy}>
          Confirmar encaminhamento
        </Button>
      </div>
    </form>
  );
}
