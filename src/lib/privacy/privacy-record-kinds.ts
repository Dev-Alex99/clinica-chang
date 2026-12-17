/**
 * What a patient's privacy record is about (docs/legal/termo-de-consentimento-cadastro.md): the
 * acknowledgement of the clinic's privacy notice (Parte A, not a consent) or one of the optional
 * consents (Parte B). No server dependencies, so client components can import it.
 */
export const PRIVACY_RECORD_SUBJECTS = ["PRIVACY_NOTICE", "REMINDERS", "IMAGE_USE"] as const;
export type PrivacyRecordSubject = (typeof PRIVACY_RECORD_SUBJECTS)[number];

/** The optional consents (Parte B): each may be granted and later revoked. */
export const OPTIONAL_CONSENT_SUBJECTS = ["REMINDERS", "IMAGE_USE"] as const;
export type OptionalConsentSubject = (typeof OPTIONAL_CONSENT_SUBJECTS)[number];

/** `ACKNOWLEDGED` only for the notice; `GRANTED`/`REVOKED` only for an optional consent. */
export const PRIVACY_RECORD_ACTIONS = ["ACKNOWLEDGED", "GRANTED", "REVOKED"] as const;
export type PrivacyRecordAction = (typeof PRIVACY_RECORD_ACTIONS)[number];

/** Where it was recorded: the patient's pre-cadastro link, or the reception desk. */
export const PRIVACY_RECORD_CHANNELS = ["ONBOARDING_LINK", "RECEPTION"] as const;
export type PrivacyRecordChannel = (typeof PRIVACY_RECORD_CHANNELS)[number];

/** Who made the declaration: the patient, or the legal guardian of a minor (LGPD art. 14). */
export const PRIVACY_DECLARANTS = ["PATIENT", "GUARDIAN"] as const;
export type PrivacyDeclarant = (typeof PRIVACY_DECLARANTS)[number];

/**
 * Version of the texts the patient saw, stored with every record (LGPD art. 8 §2: the clinic must
 * prove what was accepted). Raise it whenever the notice or a consent's wording changes.
 */
export const PRIVACY_TEXT_VERSION = "0.1-2026-12-16";
