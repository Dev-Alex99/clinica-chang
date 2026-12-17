import { describe, expect, it } from "vitest";
import { formatRehearsalReport } from "./report-format";

describe("rehearsal report", () => {
  it("lists each step with its time, the slowest one and the notes", () => {
    const report = formatRehearsalReport({
      baseUrl: "https://app.curadesk.com.br",
      clinicName: "Clínica Ensaio CuraDesk",
      startedAt: new Date("2026-12-17T12:00:00Z"),
      status: "passed",
      steps: [
        { title: "Saúde do sistema", durationMs: 1200, passed: true },
        { title: "Recepção | check-in", durationMs: 15400, passed: true },
      ],
      notes: ["Pagamento repetido com a mesma chave: 1 pagamento registrado."],
      failure: null,
    });

    expect(report).toContain("- **Início:** 17/12/2026, 09:00:00 (America/Bahia)");
    expect(report).toContain("- **Resultado:** ✅ concluído");
    expect(report).toContain("- **Tempo total dos passos:** 16,6 s");
    expect(report).toContain("- **Passo mais lento:** Recepção \\| check-in (15,4 s)");
    expect(report).toContain("| 1 | Saúde do sistema | 1,2 | ok |");
    expect(report).toContain("- Pagamento repetido com a mesma chave: 1 pagamento registrado.");
    expect(report).not.toContain("## Falha");
  });

  it("names the failure that stopped the run", () => {
    const report = formatRehearsalReport({
      baseUrl: "http://localhost:3999",
      clinicName: "Clínica Ensaio CuraDesk",
      startedAt: new Date("2026-12-17T12:00:00Z"),
      status: "failed",
      steps: [{ title: "Login da recepção", durationMs: 500, passed: false }],
      notes: [],
      failure: "Error: the session belongs to another clinic",
    });

    expect(report).toContain("- **Resultado:** ❌ falhou");
    expect(report).toContain("| 1 | Login da recepção | 0,5 | falhou |");
    expect(report).toContain("## Falha\n\n```\nError: the session belongs to another clinic\n```");
  });
});
