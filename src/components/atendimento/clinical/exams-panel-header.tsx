import { Button } from "@/components/ui/button";
import { PlusIcon } from "@/components/ui/icons";

interface ExamsPanelHeaderProps {
  readonly isCreateOpen: boolean;
  readonly isExternalOpen: boolean;
  readonly onToggleCreate: () => void;
  readonly onToggleExternal: () => void;
}

/** The exams tab's title and its two entry points; the buttons wrap in a narrow sidebar. */
export function ExamsPanelHeader({
  isCreateOpen,
  isExternalOpen,
  onToggleCreate,
  onToggleExternal,
}: ExamsPanelHeaderProps) {
  return (
    <div className="space-y-2">
      <div>
        <h3 className="text-sm font-semibold text-neutral-900">Exames e resultados</h3>
        <p className="text-xs text-neutral-700">
          Pedidos pendentes, PDFs anexados e histórico revisado.
        </p>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button
          size="sm"
          variant="secondary"
          icon={isCreateOpen ? undefined : <PlusIcon />}
          aria-expanded={isCreateOpen}
          onClick={onToggleCreate}
        >
          {isCreateOpen ? "Fechar" : "Registrar exame"}
        </Button>
        <Button
          size="sm"
          variant="secondary"
          aria-expanded={isExternalOpen}
          onClick={onToggleExternal}
        >
          Registrar resultado externo
        </Button>
      </div>
    </div>
  );
}
