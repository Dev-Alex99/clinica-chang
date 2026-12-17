import { AppLink } from "@/components/ui/app-link";

/** The templates page, from every place in the consult where a template is inserted. */
export const TEMPLATES_PAGE_HREF = "/atendimento/modelos";

/** "Gerenciar modelos": the same words and look wherever the consult inserts templates. */
export function ManageTemplatesLink() {
  return (
    <AppLink
      href={TEMPLATES_PAGE_HREF}
      className="text-xs font-semibold text-primary-700 underline underline-offset-2 hover:text-primary-800"
    >
      Gerenciar modelos
    </AppLink>
  );
}
