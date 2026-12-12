import { ReceptionPage } from "../../reception-page";

export const dynamic = "force-dynamic";

/** The agenda's list view (spec 05 ticket 04): Recepção › Agenda › Lista. */
export default function RecepcaoAgendaListaPage() {
  return <ReceptionPage view="agenda" />;
}
