const SPECIALTIES = [
  {
    name: "Clínica Geral",
    description: "Evolução SOAP, lista de problemas ativos e conciliação medicamentosa.",
  },
  {
    name: "Psicologia (CRP)",
    description: "Prontuário segregado com sigilo exclusivo e controle de acesso dedicado.",
  },
  {
    name: "Alergologia",
    description: "Registro estruturado de Prick Test e acompanhamento de imunoterapia.",
  },
  {
    name: "Ultrassonografia",
    description: "Laudos estruturados por região anatômica e gestão segura de imagens.",
  },
] as const;

export default function HomePage() {
  return (
    <main className="mx-auto flex min-h-screen max-w-4xl flex-col justify-center px-6 py-16">
      <header className="mb-10 space-y-3">
        <span className="inline-flex items-center rounded-full bg-emerald-100 px-3 py-1 text-xs font-semibold tracking-wide text-emerald-800">
          Fase 0 • Fundação Operacional
        </span>
        <h1 className="text-3xl font-bold tracking-tight text-slate-900 sm:text-4xl">
          Clínica Chang
        </h1>
        <p className="max-w-2xl text-base text-slate-600">
          Sistema integrado de recepção, agendamento, encaminhamento em tempo real e
          prontuário eletrônico em conformidade com e-SUS APS, CFM, CFP/CRP e LGPD.
        </p>
      </header>

      <section
        aria-labelledby="specialties-heading"
        className="grid gap-4 sm:grid-cols-2"
      >
        <h2 id="specialties-heading" className="sr-only">
          Especialidades atendidas
        </h2>
        {SPECIALTIES.map((specialty) => (
          <article
            key={specialty.name}
            className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs"
          >
            <h3 className="text-base font-semibold text-slate-900">
              {specialty.name}
            </h3>
            <p className="mt-1.5 text-sm text-slate-600">{specialty.description}</p>
          </article>
        ))}
      </section>

      <footer className="mt-10 flex flex-wrap items-center justify-between gap-4 border-t border-slate-200 pt-6 text-xs text-slate-500">
        <span>Fuso horário clínico: America/Bahia (UTC-3)</span>
        <span>Status da API: /api/health</span>
      </footer>
    </main>
  );
}
