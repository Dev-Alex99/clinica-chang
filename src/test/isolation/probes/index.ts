import type { ServiceProbe } from "../service-probe";
import { ADMIN_PROBES } from "./admin.probes";
import { CLINICAL_PROBES } from "./clinical.probes";
import { DOCUMENT_PROBES } from "./documents.probes";
import { HOME_PROBES } from "./home.probes";
import { IMMUNOTHERAPY_PROBES } from "./immunotherapy.probes";
import { PATIENT_PROBES } from "./patients.probes";
import { PRIVACY_PROBES } from "./privacy.probes";
import { PRODUCT_TOUR_PROBES } from "./product-tour.probes";
import { REPORT_IMAGE_PROBES } from "./report-images.probes";
import { SCHEDULING_PROBES } from "./scheduling.probes";
import { TRIAGE_PROBES } from "./triage.probes";

/**
 * Every service probe, by area. A new clinic service export goes into the file of its area;
 * the coverage test names any export left without a probe.
 */
export const SERVICE_PROBES: readonly ServiceProbe[] = [
  ...ADMIN_PROBES,
  ...SCHEDULING_PROBES,
  ...PATIENT_PROBES,
  ...CLINICAL_PROBES,
  ...DOCUMENT_PROBES,
  ...TRIAGE_PROBES,
  ...HOME_PROBES,
  ...IMMUNOTHERAPY_PROBES,
  ...REPORT_IMAGE_PROBES,
  ...PRODUCT_TOUR_PROBES,
  ...PRIVACY_PROBES,
];
