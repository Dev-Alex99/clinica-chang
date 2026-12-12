import { describe, expect, it } from "vitest";
import { combineTourSteps, isOnRoute, placeTourCard } from "./product-tour-model";

const CARD = { width: 360, height: 200 };
const DESKTOP = { width: 1440, height: 900 };

describe("placeTourCard", () => {
  it("is a bottom sheet on a phone, whatever the target", () => {
    expect(
      placeTourCard({ top: 10, left: 10, width: 40, height: 40 }, CARD, {
        width: 390,
        height: 844,
      }),
    ).toEqual({
      mode: "sheet",
    });
    expect(placeTourCard(null, CARD, { width: 390, height: 844 })).toEqual({ mode: "sheet" });
  });

  it("is centred without a target", () => {
    expect(placeTourCard(null, CARD, DESKTOP)).toEqual({ mode: "centered" });
  });

  it("goes under the target, aligned to its left edge", () => {
    expect(placeTourCard({ top: 10, left: 300, width: 80, height: 44 }, CARD, DESKTOP)).toEqual({
      mode: "anchored",
      top: 66,
      left: 300,
    });
  });

  it("goes over the target when there is no room under it, kept inside the viewport", () => {
    expect(placeTourCard({ top: 800, left: 1400, width: 30, height: 40 }, CARD, DESKTOP)).toEqual({
      mode: "anchored",
      top: 588,
      left: 1068,
    });
  });
});

describe("combineTourSteps", () => {
  it("keeps each shared step once and moves the named one to the end", () => {
    const step = (id: string) => ({ id, title: id, body: id });
    const combined = combineTourSteps(
      [
        [step("home"), step("search"), step("call")],
        [step("home"), step("queue"), step("search")],
      ],
      "search",
    );
    expect(combined.map((item) => item.id)).toEqual(["home", "call", "queue", "search"]);
  });
});

describe("isOnRoute", () => {
  it("matches the route and the pages under it, not a sibling prefix", () => {
    expect(isOnRoute("/admin", "/admin")).toBe(true);
    expect(isOnRoute("/admin/equipe", "/admin")).toBe(true);
    expect(isOnRoute("/administracao", "/admin")).toBe(false);
  });
});
