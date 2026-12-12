import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ReferralPopover } from "./referral-popover";

const SPECIALTY_ID = "0193a1b2-0000-7000-8000-000000000091";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("ReferralPopover", () => {
  it("switches between a same-day referral and a suggested return with the kit's tabs", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn<typeof fetch>(
        async () =>
          new Response(
            JSON.stringify({
              data: [{ id: SPECIALTY_ID, code: "CLINICA", namePt: "Clínica Geral" }],
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          ),
      ),
    );
    const user = userEvent.setup();
    render(
      <ReferralPopover
        patientId="0193a1b2-0000-7000-8000-000000000092"
        encounterId="0193a1b2-0000-7000-8000-000000000093"
        specialtyId={SPECIALTY_ID}
        onScheduleReturn={() => undefined}
        onSent={() => undefined}
      />,
    );

    await user.click(screen.getByRole("button", { name: "Encaminhar" }));
    const dialog = screen.getByRole("dialog", {
      name: "Encaminhamento interno ou sugestão de retorno",
    });
    const tablist = within(dialog).getByRole("tablist", { name: "Tipo de solicitação" });
    expect(
      within(tablist).getByRole("tab", { name: "Encaminhar hoje" }).getAttribute("aria-selected"),
    ).toBe("true");
    expect(within(dialog).getByRole("tabpanel", { name: "Encaminhar hoje" })).toBeTruthy();
    // Opening moves the focus to the popover's first control (QA F20).
    expect(document.activeElement).toBe(
      within(tablist).getByRole("tab", { name: "Encaminhar hoje" }),
    );

    await user.keyboard("{ArrowRight}");

    const returnTab = within(tablist).getByRole("tab", { name: "Sugerir retorno" });
    expect(returnTab.getAttribute("aria-selected")).toBe("true");
    expect(document.activeElement).toBe(returnTab);
    const panel = within(dialog).getByRole("tabpanel", { name: "Sugerir retorno" });
    expect(
      within(panel).getByRole("button", { name: "Ver disponibilidade e agendar" }),
    ).toBeTruthy();
  });
});
