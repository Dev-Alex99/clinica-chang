import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { RememberedDevicesList } from "./remembered-devices-list";

const CHROME = {
  id: "0193a1b2-0000-7000-8000-0000000000c1",
  label: "Chrome no Windows",
  createdAt: "2026-12-01T13:00:00.000Z",
  lastUsedAt: "2026-12-10T11:30:00.000Z",
  expiresAt: "2026-12-31T13:00:00.000Z",
};
const SAFARI = {
  id: "0193a1b2-0000-7000-8000-0000000000c2",
  label: "Safari no iPhone",
  createdAt: "2026-11-20T13:00:00.000Z",
  lastUsedAt: null,
  expiresAt: "2026-12-20T13:00:00.000Z",
};

/** Fake of the remembered-devices API over an in-memory list; records the deletions. */
function stubApi(initial: readonly (typeof CHROME | typeof SAFARI)[]) {
  let devices = [...initial];
  const deleted: string[] = [];
  vi.stubGlobal("fetch", async (input: string, init?: RequestInit) => {
    const method = init?.method ?? "GET";
    if (input === "/api/auth/mfa/remembered-devices" && method === "GET") {
      return Response.json({ devices });
    }
    if (input === "/api/auth/mfa/remembered-devices" && method === "DELETE") {
      deleted.push("all");
      const forgotten = devices.length;
      devices = [];
      return Response.json({ forgotten });
    }
    const id = input.replace("/api/auth/mfa/remembered-devices/", "");
    if (method === "DELETE") {
      deleted.push(id);
      devices = devices.filter((device) => device.id !== id);
      return Response.json({ forgotten: 1 });
    }
    return Response.json({ error: "not found" }, { status: 404 });
  });
  return { deleted };
}

describe("RememberedDevicesList", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("lists each remembered browser with its date and last use", async () => {
    stubApi([CHROME, SAFARI]);
    render(<RememberedDevicesList />);

    const chrome = await screen.findByRole("listitem", { name: "Chrome no Windows" });
    expect(chrome.textContent).toContain("Lembrado em 01/12/2026");
    expect(chrome.textContent).toContain("Último uso em 10/12/2026");
    const safari = screen.getByRole("listitem", { name: "Safari no iPhone" });
    expect(safari.textContent).toContain("Ainda não usado");
  });

  it("forgets one device", async () => {
    const user = userEvent.setup();
    const { deleted } = stubApi([CHROME, SAFARI]);
    render(<RememberedDevicesList />);

    const chrome = await screen.findByRole("listitem", { name: "Chrome no Windows" });
    await user.click(within(chrome).getByRole("button", { name: "Esquecer" }));

    await waitFor(() => {
      expect(screen.queryByRole("listitem", { name: "Chrome no Windows" })).toBeNull();
    });
    expect(deleted).toEqual([CHROME.id]);
    expect(screen.getByRole("listitem", { name: "Safari no iPhone" })).not.toBeNull();
  });

  it("forgets every device", async () => {
    const user = userEvent.setup();
    const { deleted } = stubApi([CHROME, SAFARI]);
    render(<RememberedDevicesList />);

    await user.click(await screen.findByRole("button", { name: "Esquecer todos os dispositivos" }));

    expect(await screen.findByText("Nenhum dispositivo lembrado.")).not.toBeNull();
    expect(deleted).toEqual(["all"]);
  });

  it("says so when no device is remembered, without the bulk action", async () => {
    stubApi([]);
    render(<RememberedDevicesList />);

    expect(await screen.findByText("Nenhum dispositivo lembrado.")).not.toBeNull();
    expect(screen.queryByRole("button", { name: "Esquecer todos os dispositivos" })).toBeNull();
  });
});
