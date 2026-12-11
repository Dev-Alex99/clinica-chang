import { DatabaseError } from "pg";
import { describe, expect, it } from "vitest";
import { apiHandler } from "@/lib/http/api-handler";
import { mapEncounterRouteError } from "./encounter-service";

function uniqueViolation(constraint: string): Error {
  const error = new DatabaseError(
    `duplicate key value violates unique constraint "${constraint}"`,
    0,
    "error",
  );
  error.code = "23505";
  error.severity = "ERROR";
  error.constraint = constraint;
  return new Error("Failed query: insert into ...", { cause: error });
}

async function encounterRouteAnswer(thrown: unknown) {
  const handler = apiHandler(
    "POST /api/v1/encounters",
    async (): Promise<Response> => {
      throw thrown;
    },
    { mapError: mapEncounterRouteError, format: "problem" },
  );
  const response = await handler();
  return { status: response.status, body: await response.json() };
}

describe("encounter routes answering a unique violation", () => {
  it("call a second encounter for the same appointment an ENCOUNTER_CONFLICT", async () => {
    expect(await encounterRouteAnswer(uniqueViolation("encounters_appointment_id_unique"))).toEqual(
      {
        status: 409,
        body: {
          type: "about:blank",
          title: "Conflict",
          status: 409,
          code: "ENCOUNTER_CONFLICT",
          detail: "Este agendamento já possui um atendimento registrado.",
        },
      },
    );
  });

  it("do not blame the appointment for another table's unique violation", async () => {
    const error = uniqueViolation("clinical_records_encounter_id_unique");

    expect(mapEncounterRouteError(error)).toBeUndefined();
    expect((await encounterRouteAnswer(error)).body).toMatchObject({
      status: 409,
      code: "CLINICAL_RECORD_ALREADY_EXISTS",
    });
  });
});
