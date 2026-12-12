/** How the first-run tour ended for an account in a clinic: seen to the end, or skipped. */
export const PRODUCT_TOUR_OUTCOMES = ["COMPLETED", "DISMISSED"] as const;

export type ProductTourOutcome = (typeof PRODUCT_TOUR_OUTCOMES)[number];
