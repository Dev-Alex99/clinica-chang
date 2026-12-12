import { ReceptionPage } from "../reception-page";

export const dynamic = "force-dynamic";

/** The reception's agenda (spec 05 ticket 03): its own URL, so reloading and "Back" keep it. */
export default function RecepcaoAgendaPage() {
  return <ReceptionPage view="agenda" />;
}
