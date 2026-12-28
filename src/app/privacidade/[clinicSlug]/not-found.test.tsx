import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import PrivacyNoticeNotFound from "./not-found";

describe("PrivacyNoticeNotFound", () => {
  it("renders the pt-BR 404 state with a link to /privacidade", () => {
    render(<PrivacyNoticeNotFound />);

    expect(
      screen.getByRole("heading", { level: 1, name: "Aviso de privacidade não encontrado" }),
    ).toBeTruthy();
    expect(
      screen.getByText(/não corresponde a nenhuma clínica ativa ou não está mais disponível/),
    ).toBeTruthy();

    const link = screen.getByRole("link", { name: "Saiba mais sobre privacidade" });
    expect(link.getAttribute("href")).toBe("/privacidade");
  });
});
