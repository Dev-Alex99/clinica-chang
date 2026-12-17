import { NextResponse } from "next/server";

/** The encounter's record a first save meant to create, created first by another tab or device. */
export type RecordAlreadyExistsCode = "CLINICAL_RECORD_EXISTS" | "PSYCHOLOGY_RECORD_EXISTS";

/**
 * HTTP 409 for a first save (POST) of an encounter's record that another tab or device already
 * created (ticket 03). It names the existing record, so the client stops creating and tells the
 * user to copy the text and reload, the same notice as a stale save.
 */
export class RecordAlreadyExistsError extends Error {
  public readonly statusCode = 409 as const;
  public readonly code: RecordAlreadyExistsCode;
  public readonly recordId: string;
  public readonly userMessagePtBr: string;

  constructor(code: RecordAlreadyExistsCode, recordId: string, userMessagePtBr: string) {
    super(`${code}: record ${recordId} already exists for the encounter`);
    this.name = "RecordAlreadyExistsError";
    this.code = code;
    this.recordId = recordId;
    this.userMessagePtBr = userMessagePtBr;
  }
}

/** `mapError` of the create routes: the default domain answer plus the existing `recordId`. */
export function mapRecordAlreadyExists(error: unknown): Response | undefined {
  if (!(error instanceof RecordAlreadyExistsError)) {
    return undefined;
  }
  return NextResponse.json(
    { error: { code: error.code, message: error.userMessagePtBr, recordId: error.recordId } },
    { status: error.statusCode, headers: { "Cache-Control": "no-store" } },
  );
}
