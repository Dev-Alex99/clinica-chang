import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { expectNoSeriousAxeViolations } from "@/test/axe";
import { Button } from "./button";
import { Tabs } from "./tabs";
import type { TabItem } from "./tabs";

/** A panel with its own state, to tell a kept panel from one mounted again. */
function Draft({ name }: { readonly name: string }) {
  return (
    <label>
      {name}
      <input />
    </label>
  );
}

const onMount = vi.fn<(id: string) => void>();

function Probe({ id }: { readonly id: string }) {
  const [mounted] = useState(() => {
    onMount(id);
    return id;
  });
  return <Draft name={`Rascunho ${mounted}`} />;
}

const SIDEBAR_TABS: readonly TabItem[] = [
  { id: "historico", label: "Histórico", count: 0, content: <Probe id="historico" /> },
  { id: "exames", label: "Exames", count: 2, content: <Probe id="exames" /> },
  { id: "documentos", label: "Documentos", count: null, content: <Probe id="documentos" /> },
];

/** The workspace's sidebar: a shortcut outside the tablist opens "Documentos". */
function Sidebar() {
  const [selected, setSelected] = useState("historico");
  return (
    <>
      <Button onClick={() => setSelected("documentos")}>Nova receita</Button>
      <Tabs
        label="Painel lateral"
        tabs={SIDEBAR_TABS}
        selectedId={selected}
        onSelect={setSelected}
        mount="visited"
        preload={["documentos"]}
        variant="sidebar"
        trailing={<Button size="sm">Recolher painel</Button>}
      />
    </>
  );
}

describe("Tabs controlled from outside", () => {
  it("follows the selection its owner gives it", async () => {
    render(<Sidebar />);

    await userEvent.click(screen.getByRole("button", { name: "Nova receita" }));

    expect(screen.getByRole("tab", { name: /^Documentos/ }).getAttribute("aria-selected")).toBe(
      "true",
    );
    expect(screen.getByRole("tabpanel", { name: /^Documentos/ })).toBeTruthy();
  });

  it("asks its owner to change the selection on click and with the arrow keys", async () => {
    const onSelect = vi.fn<(id: string) => void>();
    render(<Tabs label="Painel" tabs={SIDEBAR_TABS} selectedId="historico" onSelect={onSelect} />);

    await userEvent.click(screen.getByRole("tab", { name: /^Exames/ }));
    expect(onSelect).toHaveBeenLastCalledWith("exames");
    // The owner did not change it: the selection stays where the owner keeps it.
    expect(screen.getByRole("tab", { name: /^Histórico/ }).getAttribute("aria-selected")).toBe(
      "true",
    );

    screen.getByRole("tab", { name: /^Histórico/ }).focus();
    await userEvent.keyboard("{End}");
    expect(onSelect).toHaveBeenLastCalledWith("documentos");
  });
});

describe("Tabs that keep their panels", () => {
  it("mounts a panel when first opened, then keeps it (and what was typed) while hidden", async () => {
    onMount.mockClear();
    render(<Sidebar />);

    expect(onMount.mock.calls.map(([id]) => id)).toEqual(["historico", "documentos"]);
    expect(screen.queryByLabelText("Rascunho exames")).toBeNull();

    await userEvent.click(screen.getByRole("tab", { name: /^Exames/ }));
    await userEvent.type(screen.getByLabelText("Rascunho exames"), "TSH");
    await userEvent.click(screen.getByRole("tab", { name: /^Histórico/ }));

    const hiddenDraft = screen.getByLabelText<HTMLInputElement>("Rascunho exames");
    expect(hiddenDraft.closest("[role=tabpanel]")?.hasAttribute("hidden")).toBe(true);
    await userEvent.click(screen.getByRole("tab", { name: /^Exames/ }));
    expect(screen.getByLabelText<HTMLInputElement>("Rascunho exames").value).toBe("TSH");
    expect(onMount.mock.calls.filter(([id]) => id === "exames")).toHaveLength(1);
  });

  it("points each tab at its panel only once the panel exists", () => {
    render(<Sidebar />);

    const exams = screen.getByRole("tab", { name: /^Exames/ });
    expect(exams.hasAttribute("aria-controls")).toBe(false);
    const documents = screen.getByRole("tab", { name: /^Documentos/ });
    const panelId = documents.getAttribute("aria-controls") ?? "";
    expect(document.getElementById(panelId)?.getAttribute("role")).toBe("tabpanel");
  });

  it("unmounts the hidden panels by default", async () => {
    render(<Tabs label="Painel" tabs={SIDEBAR_TABS} />);

    await userEvent.click(screen.getByRole("tab", { name: /^Exames/ }));

    expect(screen.queryByLabelText("Rascunho historico")).toBeNull();
  });
});

describe("Tabs with counts and a trailing action", () => {
  it("names each tab with its count, and leaves a tab without one unnumbered", () => {
    render(<Sidebar />);

    const tablist = screen.getByRole("tablist", { name: "Painel lateral" });
    expect(
      within(tablist)
        .getAllByRole("tab")
        .map((tab) => tab.textContent),
    ).toHaveLength(3);
    expect(screen.getByRole("tab", { name: "Histórico (0)" })).toBeTruthy();
    expect(screen.getByRole("tab", { name: "Exames (2)" })).toBeTruthy();
    expect(screen.getByRole("tab", { name: "Documentos" })).toBeTruthy();
  });

  it("keeps the trailing action out of the tablist", () => {
    render(<Sidebar />);

    const tablist = screen.getByRole("tablist", { name: "Painel lateral" });
    expect(within(tablist).queryByRole("button", { name: "Recolher painel" })).toBeNull();
    expect(screen.getByRole("button", { name: "Recolher painel" })).toBeTruthy();
  });

  it("has no serious or critical axe violations with hidden panels kept", async () => {
    const { container } = render(<Sidebar />);
    await userEvent.click(screen.getByRole("tab", { name: /^Exames/ }));

    await expectNoSeriousAxeViolations(container);
  });
});

describe("Tabs that become columns on a wide screen", () => {
  const SPLIT_TABS: readonly TabItem[] = [
    {
      id: "fila",
      label: "Fila e agenda",
      content: <Probe id="fila" />,
      panelClassName: "xl:col-span-8",
    },
    {
      id: "pendencias",
      label: "Pendências",
      content: <Probe id="pendencias" />,
      panelClassName: "xl:col-span-4",
    },
  ];

  it("mounts every panel and hides the unselected ones only below xl, where the tab row shows", async () => {
    render(
      <Tabs label="Seções do início" tabs={SPLIT_TABS} splitFrom="xl" panelsClassName="xl:grid" />,
    );

    const panels = screen.getAllByRole("tabpanel", { hidden: true });
    expect(panels).toHaveLength(2);
    expect(panels.some((panel) => panel.hasAttribute("hidden"))).toBe(false);
    const queue = screen.getByLabelText("Rascunho fila").closest("[role=tabpanel]");
    const inbox = screen.getByLabelText("Rascunho pendencias").closest("[role=tabpanel]");
    expect(inbox?.className).toContain("max-xl:hidden");
    expect(inbox?.className).toContain("xl:col-span-4");
    expect(queue?.className).not.toContain("max-xl:hidden");
    expect(queue?.parentElement?.className).toBe("xl:grid");
    expect(screen.getByRole("tablist").parentElement?.className).toContain("xl:hidden");

    await userEvent.click(screen.getByRole("tab", { name: "Pendências" }));
    expect(queue?.className).toContain("max-xl:hidden");
    expect(inbox?.className).not.toContain("max-xl:hidden");
  });
});
