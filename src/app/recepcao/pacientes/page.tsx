import { z } from "zod";
import { ReceptionPage } from "../reception-page";

export const dynamic = "force-dynamic";

interface RecepcaoPacientesPageProps {
  readonly searchParams: Promise<{ readonly paciente?: string | readonly string[] }>;
}

/** The reception's patient search and records; `?paciente=<id>` opens that patient. */
export default async function RecepcaoPacientesPage({ searchParams }: RecepcaoPacientesPageProps) {
  const requested = z
    .string()
    .uuid()
    .safeParse((await searchParams).paciente);
  return (
    <ReceptionPage view="patients" openPatientId={requested.success ? requested.data : null} />
  );
}
