import { render } from "@testing-library/react";
import type { RenderResult } from "@testing-library/react";
import type { ReactElement, ReactNode } from "react";
import { ActiveClinicProvider } from "@/components/layout/active-clinic";

/** The active clinic of a component rendered by {@link renderInClinic}. */
export const TEST_CLINIC_NAME = "Clínica Aurora";

/** Renders a clinic screen inside its active clinic, as the app shell does. */
export function renderInClinic(
  ui: ReactElement,
  clinicName: string = TEST_CLINIC_NAME,
): RenderResult {
  function InClinic({ children }: { readonly children: ReactNode }) {
    return <ActiveClinicProvider displayName={clinicName}>{children}</ActiveClinicProvider>;
  }
  return render(ui, { wrapper: InClinic });
}
