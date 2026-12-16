"use client";

import { RouteErrorScreen } from "@/components/shared/route-error-screen";

interface ErrorPageProps {
  readonly reset: () => void;
}

export default function ErrorPage({ reset }: ErrorPageProps) {
  return (
    <RouteErrorScreen
      reset={reset}
      title="Algo deu errado"
      message="Não foi possível exibir esta tela. Tente novamente; se o problema continuar, avise a administração."
    />
  );
}
