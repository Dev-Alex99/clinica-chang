import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { expectNoSeriousAxeViolations } from "@/test/axe";
import { ActionMenu } from "./action-menu";
import { Button, ButtonLink } from "./button";
import { CriticalBadge, PriorityBadge } from "./clinical-badges";
import { DialogFrame } from "./dialog-frame";
import { EmptyState } from "./empty-state";
import { Field } from "./field";
import { PlusIcon } from "./icons";
import { InlineAlert } from "./inline-alert";
import { LoadingState } from "./loading-state";
import { PageHeader } from "./page-header";
import { Panel } from "./panel";
import { StatusBadge } from "./status-badge";
import { SubNav } from "./sub-nav";
import { Tabs } from "./tabs";

vi.mock("next/navigation", () => ({ usePathname: () => "/recepcao" }));

function ReceptionPage() {
  return (
    <main>
      <PageHeader
        title="Sala de espera"
        description="Sexta-feira, 11 de dezembro"
        actions={
          <>
            <ButtonLink href="/painel">TVs da sala de espera</ButtonLink>
            <ButtonLink href="/api/v1/finance/payments?format=csv" target="download">
              Exportar CSV
            </ButtonLink>
            <Button variant="primary" icon={<PlusIcon />}>
              Novo check-in
            </Button>
          </>
        }
        subNav={
          <SubNav
            label="Recepção"
            items={[
              { href: "/recepcao", label: "Sala de espera" },
              { href: "/recepcao/agenda", label: "Agenda" },
            ]}
          />
        }
      />
      <Panel title="Aguardando" actions={<Button size="sm">Atualizar</Button>}>
        <ul>
          <li>
            Maria Souza <StatusBadge kind="encounter" status="WAITING" />{" "}
            <PriorityBadge priority="PRIORITY_LEGAL" /> <CriticalBadge />{" "}
            <StatusBadge kind="neutral" label="Retorno" /> <StatusBadge kind="count" count={2} />
            <ActionMenu
              label="Mais ações para Maria Souza"
              items={[
                { label: "Remarcar", onSelect: vi.fn() },
                { label: "Marcar falta", onSelect: vi.fn(), danger: true },
              ]}
            />
          </li>
        </ul>
        <InlineAlert tone="warning" title="Conexão instável">
          A fila pode demorar a atualizar.
        </InlineAlert>
        <EmptyState title="Ninguém finalizado hoje" />
        <LoadingState label="Carregando agenda" />
        <Field label="Buscar paciente" hint="Nome, CPF ou CNS." error="Digite ao menos 3 letras.">
          {(control) => <input {...control} type="search" />}
        </Field>
        <Tabs
          label="Detalhes"
          tabs={[
            { id: "fila", label: "Fila", content: <p>Três pacientes.</p> },
            { id: "pagos", label: "Pagamentos", content: <p>Nenhum.</p> },
          ]}
        />
      </Panel>
    </main>
  );
}

describe("UI primitives accessibility", () => {
  it("uses a check that does catch a serious violation", async () => {
    const { container } = render(
      <button type="button">
        <PlusIcon />
      </button>,
    );

    await expect(expectNoSeriousAxeViolations(container)).rejects.toThrow("button-name");
  });

  it("compose a page with no serious or critical axe violations", async () => {
    const { container } = render(<ReceptionPage />);
    await userEvent.click(screen.getByRole("button", { name: "Mais ações para Maria Souza" }));

    await expectNoSeriousAxeViolations(container);
  });

  it("frame a dialog with no serious or critical axe violations", async () => {
    render(
      <DialogFrame
        title="Marcar falta"
        description="Maria Souza não compareceu."
        onClose={vi.fn()}
        size="sm"
        actions={
          <>
            <Button data-autofocus>Voltar</Button>
            <Button variant="danger">Marcar falta</Button>
          </>
        }
      >
        <p>A consulta das 14:00 será registrada como falta.</p>
      </DialogFrame>,
    );

    expect(screen.getByRole("heading", { level: 2, name: "Marcar falta" })).toBeTruthy();
    await expectNoSeriousAxeViolations(document.body);
  });
});
