import { describe, expect, it, vi } from "vitest";
import {
  REDACTION_PLACEHOLDER,
  createLogger,
  logger,
  redactPii,
  redactSensitivePatterns,
} from "./logger";

describe("PII/PHI-safe structured JSON logger", () => {
  it("redacts all prohibited PII/PHI and credential keys deeply", () => {
    const rawPayload = {
      requestId: "req-123",
      patientId: "pat-456",
      statusCode: 200,
      cpf: "529.982.247-25",
      cns: "700000000000007",
      password: "super-secret-password",
      token: "jwt.secret.token",
      fullName: "Maria Silva Santos",
      socialName: "Mari Santos",
      motherName: "Ana Silva",
      clinicalNotes: "Paciente refere dispneia aos esforços",
      subjective: "Queixa de rinite alérgica",
      objective: "PA 120x80 mmHg",
      assessment: "J30.4 Rinite alérgica",
      plan: "Prescrever anti-histamínico",
      psychologyNotes: "Conteúdo sigiloso de psicoterapia CFP",
      nested: {
        full_name: "João Oliveira",
        psychology_notes: "Sessão confidencial",
        accessToken: "bearer-123",
        encounterId: "enc-789",
      },
    };

    const sanitized = redactPii(rawPayload) as Record<string, unknown>;

    // Technical IDs remain intact
    expect(sanitized.requestId).toBe("req-123");
    expect(sanitized.patientId).toBe("pat-456");
    expect(sanitized.statusCode).toBe(200);

    // All sensitive keys are redacted
    for (const key of [
      "cpf",
      "cns",
      "password",
      "token",
      "fullName",
      "socialName",
      "motherName",
      "clinicalNotes",
      "subjective",
      "objective",
      "assessment",
      "plan",
      "psychologyNotes",
    ]) {
      expect(sanitized[key]).toBe(REDACTION_PLACEHOLDER);
    }

    const nested = sanitized.nested as Record<string, unknown>;
    expect(nested.full_name).toBe(REDACTION_PLACEHOLDER);
    expect(nested.psychology_notes).toBe(REDACTION_PLACEHOLDER);
    expect(nested.accessToken).toBe(REDACTION_PLACEHOLDER);
    expect(nested.encounterId).toBe("enc-789");
  });

  it("redacts raw and formatted 11-digit CPF and 15-digit CNS numbers inside strings", () => {
    expect(
      redactSensitivePatterns("Patient lookup failed for CPF 529.982.247-25"),
    ).toBe("Patient lookup failed for CPF [REDACTED_CPF]");

    expect(
      redactSensitivePatterns("Duplicate key value 52998224725 in patients"),
    ).toBe("Duplicate key value [REDACTED_CPF] in patients");

    expect(
      redactSensitivePatterns("Invalid CNS 700 0000 0000 0007 submitted"),
    ).toBe("Invalid CNS [REDACTED_CNS] submitted");

    expect(
      redactSensitivePatterns("CNS 700000000000007 already registered"),
    ).toBe("CNS [REDACTED_CNS] already registered");

    // Non-PII short numeric IDs remain untouched
    expect(redactSensitivePatterns("Encounter 42 completed in 125ms")).toBe(
      "Encounter 42 completed in 125ms",
    );
  });

  it("writes structured JSON lines to stdout for info/warn/debug and stderr for error with redaction", () => {
    const stdoutLines: string[] = [];
    const stderrLines: string[] = [];

    const testLogger = createLogger({
      now: () => new Date("2026-11-28T14:00:00.000Z"),
      writer: {
        stdout: (line) => stdoutLines.push(line),
        stderr: (line) => stderrLines.push(line),
      },
    });

    testLogger.info("Check-in completed for CPF 52998224725", {
      requestId: "req-1",
      encounterId: "enc-1",
      fullName: "Carlos Souza",
      cpf: "52998224725",
    });

    testLogger.error("Failed to persist record for CNS 700000000000007", {
      requestId: "req-2",
      error: new Error("Duplicate CPF 529.982.247-25"),
      psychologyNotes: "Confidencial",
    });

    expect(stdoutLines).toHaveLength(1);
    expect(stderrLines).toHaveLength(1);

    const infoEntry = JSON.parse(stdoutLines[0] ?? "{}") as {
      timestamp: string;
      level: string;
      message: string;
      context: Record<string, unknown>;
    };
    expect(infoEntry.timestamp).toBe("2026-11-28T14:00:00.000Z");
    expect(infoEntry.level).toBe("info");
    expect(infoEntry.message).toBe("Check-in completed for CPF [REDACTED_CPF]");
    expect(infoEntry.context.requestId).toBe("req-1");
    expect(infoEntry.context.fullName).toBe(REDACTION_PLACEHOLDER);
    expect(infoEntry.context.cpf).toBe(REDACTION_PLACEHOLDER);
    expect(stdoutLines[0]).not.toContain("52998224725");
    expect(stdoutLines[0]).not.toContain("Carlos Souza");

    const errorEntry = JSON.parse(stderrLines[0] ?? "{}") as {
      level: string;
      message: string;
      context: { error: { name: string; message: string }; psychologyNotes: string };
    };
    expect(errorEntry.level).toBe("error");
    expect(errorEntry.message).toBe(
      "Failed to persist record for CNS [REDACTED_CNS]",
    );
    expect(errorEntry.context.error.message).toBe("Duplicate CPF [REDACTED_CPF]");
    expect(errorEntry.context.psychologyNotes).toBe(REDACTION_PLACEHOLDER);
    expect(stderrLines[0]).not.toContain("700000000000007");
    expect(stderrLines[0]).not.toContain("Confidencial");
  });

  it("handles circular references safely without throwing", () => {
    const circular: Record<string, unknown> = { requestId: "req-circ" };
    circular.self = circular;

    const sanitized = redactPii(circular) as Record<string, unknown>;
    expect(sanitized.requestId).toBe("req-circ");
    expect(sanitized.self).toBe("[CIRCULAR]");
  });

  it("routes default logger output to process.stdout and process.stderr without console", () => {
    const stdoutSpy = vi.spyOn(process.stdout, "write").mockReturnValue(true);
    const stderrSpy = vi.spyOn(process.stderr, "write").mockReturnValue(true);

    try {
      logger.info("Health check ok", { statusCode: 200 });
      logger.error("Unexpected failure", { requestId: "req-err" });

      expect(stdoutSpy).toHaveBeenCalledTimes(1);
      expect(stderrSpy).toHaveBeenCalledTimes(1);
    } finally {
      stdoutSpy.mockRestore();
      stderrSpy.mockRestore();
    }
  });
});
