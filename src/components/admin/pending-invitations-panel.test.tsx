import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { PendingInvitationsPanel } from "./pending-invitations-panel";

const PENDING = [
  {
    id: "01900000-0000-7000-8000-0000000000a1",
    maskedEmail: "ma***@clinicachang.local",
    roles: ["DOCTOR"],
    createdAt: "2026-12-10T12:00:00.000Z",
    expiresAt: "2026-12-13T12:00:00.000Z",
  },
  {
    id: "01900000-0000-7000-8000-0000000000a2",
    maskedEmail: "jo***@clinicachang.local",
    roles: ["SECRETARY"],
    createdAt: "2026-12-01T12:00:00.000Z",
    expiresAt: "2026-12-04T12:00:00.000Z",
  },
];

/** In-memory fake of GET /api/v1/admin/invitations and DELETE /api/v1/admin/invitations/:id. */
function stubInvitationsApi(): { readonly deleted: string[] } {
  const deleted: string[] = [];
  let current = PENDING;
  vi.stubGlobal("fetch", (input: string, init?: RequestInit) => {
    if (init?.method === "DELETE") {
      const id = input.split("/").pop() ?? "";
      deleted.push(id);
      current = current.filter((item) => item.id !== id);
      return Promise.resolve(new Response(null, { status: 204 }));
    }
    return Promise.resolve(Response.json({ invitations: current }));
  });
  return { deleted };
}

describe("PendingInvitationsPanel", () => {
  it("lists the pending invitations with the masked email, roles and expiry, marking an expired one", async () => {
    stubInvitationsApi();
    render(<PendingInvitationsPanel refreshKey={0} now={new Date("2026-12-10T13:00:00.000Z")} />);

    const table = await screen.findByRole("table", { name: "Convites pendentes" });
    const rows = within(table).getAllByRole("row");
    expect(rows).toHaveLength(3);
    expect(rows[1]?.textContent).toContain("ma***@clinicachang.local");
    expect(rows[1]?.textContent).toContain("Médico(a)");
    expect(rows[1]?.textContent).not.toContain("Expirado");
    expect(rows[2]?.textContent).toContain("Recepção");
    expect(rows[2]?.textContent).toContain("Expirado");
  });

  it("revokes an invitation after confirmation and reports it", async () => {
    const api = stubInvitationsApi();
    const onRevoked = vi.fn();
    const user = userEvent.setup();
    render(<PendingInvitationsPanel refreshKey={0} onRevoked={onRevoked} />);

    await user.click(
      await screen.findByRole("button", { name: "Revogar convite de ma***@clinicachang.local" }),
    );
    expect(api.deleted).toEqual([]);
    await user.click(
      screen.getByRole("button", { name: "Confirmar revogação de ma***@clinicachang.local" }),
    );

    expect((await screen.findByRole("status")).textContent).toBe(
      "Convite revogado; o código não funciona mais.",
    );
    expect(api.deleted).toEqual(["01900000-0000-7000-8000-0000000000a1"]);
    expect(screen.queryByText("ma***@clinicachang.local")).toBeNull();
    expect(onRevoked).toHaveBeenCalledTimes(1);
  });
});
