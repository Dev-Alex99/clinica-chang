"use client";

import { ActionMenu } from "@/components/ui/action-menu";
import type { ActionMenuItem } from "@/components/ui/action-menu";
import { Button } from "@/components/ui/button";
import { CopyIcon, PencilIcon } from "@/components/ui/icons";
import type { ClinicalTemplateListItemDto } from "../clinical/api-schemas";
import { INCOMPATIBLE_TEMPLATE_LABEL } from "./template-api";

export interface TemplateRowProps {
  readonly template: ClinicalTemplateListItemDto;
  /** Whether the actor writes templates of this domain (an ADMIN without council does not). */
  readonly canDuplicate: boolean;
  readonly isSaving: boolean;
  readonly onEdit: () => void;
  readonly onDuplicate: () => void;
  readonly onShare: () => void;
  readonly onDelete: () => void;
}

/**
 * One template of "Modelos": title, shortcut and scope, "Editar" as the visible action and the
 * rest (duplicate, share, delete) in its "Mais ações" menu, so "Excluir" is never the default.
 */
export function TemplateRow({
  template,
  canDuplicate,
  isSaving,
  onEdit,
  onDuplicate,
  onShare,
  onDelete,
}: TemplateRowProps) {
  const items: ActionMenuItem[] = [];
  if (canDuplicate && template.compatible) {
    items.push({
      label: "Duplicar",
      icon: <CopyIcon size="sm" />,
      disabled: isSaving,
      onSelect: onDuplicate,
    });
  }
  if (
    template.isOwn &&
    template.scope === "PERSONAL" &&
    template.compatible &&
    template.category !== "PSYCHOLOGY_SESSION"
  ) {
    items.push({ label: "Compartilhar com a clínica", disabled: isSaving, onSelect: onShare });
  }
  if (template.canEdit) {
    items.push({ label: "Excluir", danger: true, disabled: isSaving, onSelect: onDelete });
  }

  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
        <span className="min-w-0 text-sm font-semibold break-words text-neutral-900">
          {template.title}
        </span>
        {template.trigger !== null && (
          <code className="rounded-md bg-neutral-100 px-1.5 text-xs text-neutral-800">
            .{template.trigger}
          </code>
        )}
        {template.scope === "CLINIC" && (
          <span className="rounded-full border border-primary-200 bg-primary-50 px-2 py-0.5 text-xs font-medium text-primary-800">
            Clínica
          </span>
        )}
        {!template.compatible && (
          <span className="text-xs font-medium text-warning-text">
            {INCOMPATIBLE_TEMPLATE_LABEL}
          </span>
        )}
      </div>
      <div className="flex shrink-0 items-center gap-1">
        {template.canEdit && (
          <Button size="sm" variant="ghost" icon={<PencilIcon size="sm" />} onClick={onEdit}>
            Editar
          </Button>
        )}
        {items.length > 0 && (
          <ActionMenu label={`Mais ações para ${template.title}`} items={items} />
        )}
      </div>
    </div>
  );
}
