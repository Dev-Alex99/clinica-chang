import { describe, expect, it } from "vitest";
import { ActionCounter, type CountableTarget } from "./action-counter";

/** Records what the counter forwarded, standing in for a Playwright locator. */
function fakeTarget(): CountableTarget & { readonly calls: string[] } {
  const calls: string[] = [];
  return {
    calls,
    click: () => {
      calls.push("click");
      return Promise.resolve();
    },
    press: (key: string) => {
      calls.push(`press:${key}`);
      return Promise.resolve();
    },
    fill: (value: string) => {
      calls.push(`fill:${value}`);
      return Promise.resolve();
    },
  };
}

describe("ActionCounter", () => {
  it("starts at zero", () => {
    expect(new ActionCounter().count).toBe(0);
  });

  it("counts a click as one action and performs it", async () => {
    const counter = new ActionCounter();
    const target = fakeTarget();

    await counter.click(target);

    expect(counter.count).toBe(1);
    expect(target.calls).toEqual(["click"]);
  });

  it("counts a key press as one action and performs it", async () => {
    const counter = new ActionCounter();
    const target = fakeTarget();

    await counter.press(target, "Enter");

    expect(counter.count).toBe(1);
    expect(target.calls).toEqual(["press:Enter"]);
  });

  it("does not count typing text, but still types it", async () => {
    const counter = new ActionCounter();
    const target = fakeTarget();

    await counter.fill(target, "Cefaleia há 3 dias.");

    expect(counter.count).toBe(0);
    expect(target.calls).toEqual(["fill:Cefaleia há 3 dias."]);
  });

  it("adds up a mixed sequence", async () => {
    const counter = new ActionCounter();
    const target = fakeTarget();

    await counter.click(target);
    await counter.fill(target, "PA 120x80");
    await counter.press(target, "Alt+R");
    await counter.click(target);

    expect(counter.count).toBe(3);
  });
});
