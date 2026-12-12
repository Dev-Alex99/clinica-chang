import { redirect } from "next/navigation";
import { z } from "zod";
import { ReceptionPage } from "./reception-page";

export const dynamic = "force-dynamic";

interface RecepcaoPageProps {
  readonly searchParams: Promise<{ readonly paciente?: string | readonly string[] }>;
}

/** The waiting room. `?paciente=<id>` (the patient search, spec 03 D5) still opens that record. */
export default async function RecepcaoPage({ searchParams }: RecepcaoPageProps) {
  const requested = z
    .string()
    .uuid()
    .safeParse((await searchParams).paciente);
  if (requested.success) {
    redirect(`/recepcao/pacientes?paciente=${requested.data}`);
  }
  return <ReceptionPage view="queue" />;
}
