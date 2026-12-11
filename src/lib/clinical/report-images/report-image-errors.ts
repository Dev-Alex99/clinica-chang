export type ReportImageValidationCode = "REPORT_IMAGE_INVALID" | "REPORT_IMAGE_LIMIT";

/** 422: an upload or arrangement the report cannot take (type, size, count, PDF limit). */
export class ReportImageValidationError extends Error {
  public readonly statusCode = 422 as const;
  public readonly code: ReportImageValidationCode;
  public readonly userMessagePtBr: string;

  constructor(code: ReportImageValidationCode, userMessagePtBr: string) {
    super(userMessagePtBr);
    this.name = "ReportImageValidationError";
    this.code = code;
    this.userMessagePtBr = userMessagePtBr;
  }
}

/** 409: the arrangement does not list the record's current images (another window added some). */
export class ReportImagesChangedError extends Error {
  public readonly statusCode = 409 as const;
  public readonly code = "REPORT_IMAGES_CHANGED" as const;
  public readonly userMessagePtBr =
    "As imagens do laudo foram alteradas em outra janela. Recarregue e organize novamente.";

  constructor(clinicalRecordId: string) {
    super(`Images of clinical record ${clinicalRecordId} changed since they were loaded`);
    this.name = "ReportImagesChangedError";
  }
}

/** 404: the image is not one of the record's report images (another record's, or none). */
export class ReportImageNotFoundError extends Error {
  public readonly statusCode = 404 as const;
  public readonly code = "REPORT_IMAGE_NOT_FOUND" as const;
  public readonly userMessagePtBr = "Imagem do laudo não encontrada.";

  constructor(imageId: string) {
    super(`Report image ${imageId} not found`);
    this.name = "ReportImageNotFoundError";
  }
}
