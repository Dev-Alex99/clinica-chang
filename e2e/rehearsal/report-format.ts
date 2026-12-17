/** One timed step of the rehearsal, as Playwright reported it. */
export interface RehearsalStepTiming {
  readonly title: string;
  readonly durationMs: number;
  readonly passed: boolean;
}

export interface RehearsalReportInput {
  readonly baseUrl: string;
  readonly clinicName: string;
  readonly startedAt: Date;
  readonly status: "passed" | "failed" | "timedout" | "interrupted";
  readonly steps: readonly RehearsalStepTiming[];
  /** Observations the suite recorded (`rehearsal-note` annotations): no secret, no real data. */
  readonly notes: readonly string[];
  /** The first line of the error that stopped the run, if any. */
  readonly failure: string | null;
}

const STATUS_PT: Readonly<Record<RehearsalReportInput["status"], string>> = {
  passed: "✅ concluído",
  failed: "❌ falhou",
  timedout: "❌ tempo esgotado",
  interrupted: "⚠️ interrompido",
};

function seconds(durationMs: number): string {
  return (durationMs / 1000).toFixed(1).replace(".", ",");
}

function bahiaDateTime(date: Date): string {
  return new Intl.DateTimeFormat("pt-BR", {
    timeZone: "America/Bahia",
    dateStyle: "short",
    timeStyle: "medium",
  }).format(date);
}

/** Markdown cells may not hold a pipe or a newline. */
function cell(text: string): string {
  return text.replaceAll("|", "\\|").replaceAll("\n", " ");
}

/**
 * The short Markdown report of a rehearsal run (docs/14): where and when it ran, each step with
 * its time, and the notes. Written in pt-BR, like the rest of what the clinic team reads.
 */
export function formatRehearsalReport(input: RehearsalReportInput): string {
  const total = input.steps.reduce((sum, step) => sum + step.durationMs, 0);
  const slowest = [...input.steps].sort((a, b) => b.durationMs - a.durationMs)[0];
  const lines = [
    "# Ensaio geral — relatório",
    "",
    `- **Ambiente:** ${input.baseUrl}`,
    `- **Clínica:** ${input.clinicName}`,
    `- **Início:** ${bahiaDateTime(input.startedAt)} (America/Bahia)`,
    `- **Resultado:** ${STATUS_PT[input.status]}`,
    `- **Tempo total dos passos:** ${seconds(total)} s`,
    ...(slowest === undefined
      ? []
      : [`- **Passo mais lento:** ${cell(slowest.title)} (${seconds(slowest.durationMs)} s)`]),
    "",
    "| # | Passo | Tempo (s) | Resultado |",
    "| -: | :-- | --: | :-: |",
    ...input.steps.map(
      (step, index) =>
        `| ${String(index + 1)} | ${cell(step.title)} | ${seconds(step.durationMs)} | ${step.passed ? "ok" : "falhou"} |`,
    ),
  ];
  if (input.failure !== null) {
    lines.push("", "## Falha", "", "```", input.failure, "```");
  }
  if (input.notes.length > 0) {
    lines.push("", "## Observações", "", ...input.notes.map((note) => `- ${note}`));
  }
  return `${lines.join("\n")}\n`;
}
