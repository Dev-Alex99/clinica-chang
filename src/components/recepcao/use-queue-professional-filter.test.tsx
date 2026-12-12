import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useQueueProfessionalFilter } from "./use-queue-professional-filter";

// What Next hands a page after a reload: the query of the address bar.
vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(window.location.search),
}));

const PROFESSIONALS = [{ id: "prof-ana" }, { id: "prof-bruno" }] as const;

describe("useQueueProfessionalFilter", () => {
  afterEach(() => {
    window.history.replaceState(null, "", "/");
  });

  it("keeps the chosen professional after a reload (F16)", () => {
    window.history.replaceState(null, "", "/recepcao");
    const first = renderHook(() => useQueueProfessionalFilter(PROFESSIONALS));
    expect(first.result.current[0]).toBe("");

    act(() => first.result.current[1]("prof-bruno"));
    expect(first.result.current[0]).toBe("prof-bruno");
    expect(`${window.location.pathname}${window.location.search}`).toBe(
      "/recepcao?profissional=prof-bruno",
    );
    first.unmount();

    const reloaded = renderHook(() => useQueueProfessionalFilter(PROFESSIONALS));
    expect(reloaded.result.current[0]).toBe("prof-bruno");
  });

  it("drops the filter from the address when every professional is shown again", () => {
    window.history.replaceState(null, "", "/recepcao?profissional=prof-ana&aba=fila");
    const { result } = renderHook(() => useQueueProfessionalFilter(PROFESSIONALS));

    act(() => result.current[1](""));

    expect(`${window.location.pathname}${window.location.search}`).toBe("/recepcao?aba=fila");
  });

  it("ignores a professional the clinic does not have", () => {
    window.history.replaceState(null, "", "/recepcao?profissional=prof-desconhecido");

    const { result } = renderHook(() => useQueueProfessionalFilter(PROFESSIONALS));

    expect(result.current[0]).toBe("");
  });
});
