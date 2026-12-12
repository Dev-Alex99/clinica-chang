import {
  getProductTourState,
  recordProductTourOutcome,
} from "@/lib/product-tour/product-tour-service";
import type { ServiceProbe } from "../service-probe";

const NO_CLINIC_DATA =
  "Returns the account's own tour flags and the tour version: no id or text of any clinic to find.";

/** The first-run tour (spec 07, ticket 03): the account's own progress in its clinic. */
export const PRODUCT_TOUR_PROBES: readonly ServiceProbe[] = [
  {
    operation: getProductTourState,
    scenario: "reads the doctor's first-run tour state",
    expect: "noLeak",
    withoutPositiveControl: NO_CLINIC_DATA,
    run: (w) => getProductTourState(w.scope, w.actors.doctor),
  },
  {
    operation: recordProductTourOutcome,
    scenario: "records that the doctor skipped the first-run tour",
    expect: "noLeak",
    withoutPositiveControl: NO_CLINIC_DATA,
    run: (w) => recordProductTourOutcome(w.scope, w.actors.doctor, { outcome: "DISMISSED" }),
  },
];
