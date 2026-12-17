import { describe, expect, it } from "vitest";
import { apiHandler } from "./api-handler";
import { mapRecordAlreadyExists, RecordAlreadyExistsError } from "./record-already-exists";

const RECORD_ID = "0193a1b2-0000-7000-8000-000000000005";
const MESSAGE =
  "Este prontuário já foi criado em outra janela ou dispositivo. Copie seu texto e recarregue a página.";

describe("a create route whose record another tab created first", () => {
  it("answers 409 with its code, the pt-BR message and the existing record's id", async () => {
    const POST = apiHandler(
      "POST /api/v1/clinical-records",
      async (): Promise<Response> => {
        throw new RecordAlreadyExistsError("CLINICAL_RECORD_EXISTS", RECORD_ID, MESSAGE);
      },
      { mapError: mapRecordAlreadyExists },
    );

    const response = await POST();

    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({
      error: { code: "CLINICAL_RECORD_EXISTS", message: MESSAGE, recordId: RECORD_ID },
    });
  });
});
