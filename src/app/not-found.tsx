import { NotFoundState } from "@/components/shared/not-found-state";

export default function NotFound() {
  return (
    <main className="flex min-h-screen flex-col items-center justify-center bg-neutral-50">
      <NotFoundState
        title="Página não encontrada"
        description="O endereço acessado não existe ou não está mais disponível."
      />
    </main>
  );
}
