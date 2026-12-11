interface DraftStatusProps {
  readonly isSaving: boolean;
  readonly isDirty: boolean;
  readonly lastSavedAt: Date | null;
  readonly problem: string | null;
}

const timeFormatter = new Intl.DateTimeFormat("pt-BR", {
  timeZone: "America/Bahia",
  hour: "2-digit",
  minute: "2-digit",
});

export function DraftStatus({ isSaving, isDirty, lastSavedAt, problem }: DraftStatusProps) {
  let text = lastSavedAt === null ? "" : `Salvo às ${timeFormatter.format(lastSavedAt)}`;
  let tone = "text-emerald-800";
  if (isSaving) {
    text = "Salvando...";
    tone = "text-slate-600";
  } else if (isDirty && problem !== null) {
    text = `Não salvo: ${problem}`;
    tone = "text-red-800";
  } else if (isDirty) {
    text = "Alterações não salvas";
    tone = "text-amber-800";
  }

  return (
    <span
      role="status"
      aria-live="polite"
      title="Salvamento automático do rascunho. Atalho: Ctrl+S"
      className={`max-w-xs text-xs font-semibold tabular-nums ${tone}`}
    >
      {text}
    </span>
  );
}
