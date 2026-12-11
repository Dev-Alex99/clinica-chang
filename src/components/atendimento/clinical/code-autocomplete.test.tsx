import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { CodeAutocomplete } from "./code-autocomplete";

describe("CodeAutocomplete", () => {
  it("finds a code by searching in its labelled field and adds the one the doctor picks", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn<typeof fetch>(async () =>
        new Response(
          JSON.stringify({ data: [{ code: "I10", descriptionPt: "Hipertensão essencial (primária)" }] }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
      ),
    );
    const onAddCode = vi.fn<(code: string) => void>();
    const user = userEvent.setup();
    render(
      <CodeAutocomplete
        system="CID10"
        label="CID-10 Principal"
        placeholder="Buscar CID-10..."
        selectedCodes={[]}
        maxCodes={1}
        disabled={false}
        onAddCode={onAddCode}
        onRemoveCode={() => undefined}
      />,
    );

    await user.type(screen.getByLabelText("CID-10 Principal"), "hipertens");
    await user.click(await screen.findByRole("button", { name: /^I10/ }));

    expect(onAddCode).toHaveBeenCalledWith("I10");
  });
});
