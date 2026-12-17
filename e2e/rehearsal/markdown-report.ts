import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type {
  FullResult,
  Reporter,
  TestCase,
  TestResult,
  TestStep,
} from "@playwright/test/reporter";
import { REHEARSAL_CLINIC_NAME } from "../../src/lib/platform/rehearsal-clinic-profile";
import { readRehearsalEnvironment } from "./rehearsal-env";
import { formatRehearsalReport } from "./report-format";
import type { RehearsalReportInput, RehearsalStepTiming } from "./report-format";

/** Annotation type the suite uses for an observation that belongs in the report. */
export const REHEARSAL_NOTE = "rehearsal-note";

/**
 * Writes the rehearsal's Markdown report (`--report <path>`): the duration of each top-level
 * `test.step` of the clinic day, the notes and the first line of the error that stopped it.
 */
export default class RehearsalMarkdownReporter implements Reporter {
  private readonly steps: RehearsalStepTiming[] = [];
  private readonly notes: string[] = [];
  private failure: string | null = null;
  private readonly startedAt = new Date();

  onStepEnd(_test: TestCase, _result: TestResult, step: TestStep): void {
    if (step.category !== "test.step" || step.parent !== undefined) {
      return;
    }
    this.steps.push({
      title: step.title,
      durationMs: step.duration,
      passed: step.error === undefined,
    });
  }

  onTestEnd(test: TestCase, result: TestResult): void {
    // Annotations added while the test runs arrive on the result; the static ones on the test.
    for (const annotation of [...test.annotations, ...result.annotations]) {
      const note = annotation.description;
      if (annotation.type === REHEARSAL_NOTE && note !== undefined && !this.notes.includes(note)) {
        this.notes.push(note);
      }
    }
    const message = result.error?.message;
    if (message !== undefined && this.failure === null) {
      // ANSI colours out, first line only: the report is read as plain Markdown.
      this.failure = (message.replace(/\u001b\[[0-9;]*m/g, "").split("\n")[0] ?? "").trim();
    }
  }

  onEnd(result: FullResult): void {
    const environment = readRehearsalEnvironment();
    const input: RehearsalReportInput = {
      baseUrl: environment.baseUrl,
      clinicName: REHEARSAL_CLINIC_NAME,
      startedAt: this.startedAt,
      status: result.status,
      steps: this.steps,
      notes: this.notes,
      failure: this.failure,
    };
    mkdirSync(dirname(environment.reportFile), { recursive: true });
    writeFileSync(environment.reportFile, formatRehearsalReport(input));
  }
}
