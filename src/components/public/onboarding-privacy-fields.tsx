import {
  OPTIONAL_CONSENT_TITLES,
  OPTIONAL_CONSENTS_INTRO,
  PRIVACY_NOTICE_ACKNOWLEDGEMENT_HINT,
  PRIVACY_NOTICE_ACKNOWLEDGEMENT_LEAD,
  PRIVACY_NOTICE_LINK_LABEL,
  optionalConsentText,
  privacyNoticeAcknowledgementTail,
} from "@/lib/privacy/privacy-consent-texts";
import { OnboardingCheckbox, type OnboardingBinding } from "./onboarding-controls";

interface OnboardingPrivacyFieldsProps {
  readonly form: OnboardingBinding;
  readonly clinicName: string;
  /** Path of the clinic's privacy notice; `null` when the page does not know the clinic. */
  readonly noticeHref: string | null;
}

/**
 * Parte A (the acknowledgement of the privacy notice, required to send) and Parte B (optional
 * consents, each in its own unticked box) of docs/legal/termo-de-consentimento-cadastro.md.
 */
export function OnboardingPrivacyFields({
  form,
  clinicName,
  noticeHref,
}: OnboardingPrivacyFieldsProps) {
  return (
    <>
      <div className="flex flex-col gap-1">
        <OnboardingCheckbox form={form} name="privacyNoticeAcknowledged">
          {PRIVACY_NOTICE_ACKNOWLEDGEMENT_LEAD}{" "}
          {noticeHref === null ? (
            <strong className="font-semibold">{PRIVACY_NOTICE_LINK_LABEL}</strong>
          ) : (
            <a
              href={noticeHref}
              target="_blank"
              rel="noopener"
              className="font-semibold text-primary-700 underline underline-offset-2"
            >
              {PRIVACY_NOTICE_LINK_LABEL}
            </a>
          )}{" "}
          {privacyNoticeAcknowledgementTail(clinicName)}
        </OnboardingCheckbox>
        <p className="pl-8 text-sm text-neutral-600">{PRIVACY_NOTICE_ACKNOWLEDGEMENT_HINT}</p>
      </div>

      <fieldset className="flex flex-col gap-2">
        <legend className="text-base font-semibold text-neutral-900">Autorizações opcionais</legend>
        <p className="text-sm text-neutral-600">{OPTIONAL_CONSENTS_INTRO}</p>
        <OnboardingCheckbox form={form} name="consentReminders">
          <strong className="font-semibold">{OPTIONAL_CONSENT_TITLES.REMINDERS}.</strong>{" "}
          {optionalConsentText("REMINDERS", clinicName)}
        </OnboardingCheckbox>
        <OnboardingCheckbox form={form} name="consentImageUse">
          <strong className="font-semibold">{OPTIONAL_CONSENT_TITLES.IMAGE_USE}.</strong>{" "}
          {optionalConsentText("IMAGE_USE", clinicName)}
        </OnboardingCheckbox>
      </fieldset>
    </>
  );
}
