import { ReceptionPage } from "../../reception-page";

export const dynamic = "force-dynamic";

/** The agenda's week view (spec 05 ticket 04): Recepção › Agenda › Semana. */
export default function RecepcaoAgendaSemanaPage() {
  return <ReceptionPage view="agenda" />;
}
