import { beforeEach, describe, expect, it, vi } from "vitest";
import type * as NextNavigation from "next/navigation";
import type { Role } from "@/lib/auth/roles";

/** What the mocked `redirect` throws, like Next's own, so the page stops where it redirects. */
class RedirectSignal extends Error {
  constructor(readonly url: string) {
    super(`redirect to ${url}`);
  }
}

const session = vi.hoisted(() => {
  const roles: Role[] = ["ADMIN"];
  return { roles };
});

vi.mock("next/navigation", async (importOriginal) => ({
  ...(await importOriginal<typeof NextNavigation>()),
  redirect: (url: string) => {
    throw new RedirectSignal(url);
  },
}));

vi.mock("@/lib/auth/tenant-context", () => ({
  requireTenantPageContext: async () => ({
    actor: {
      userId: "0193a1b2-0000-7000-8000-0000000000f1",
      roles: session.roles,
      professionalId: null,
      councilType: null,
      councilNumber: null,
    },
    accountName: "Ana Admin",
    shellClinic: { clinicId: "clinic", displayName: "Clínica Chang", canSwitchClinic: false },
  }),
}));

const SECTIONS = [
  { path: "/admin", load: () => import("./page") },
  { path: "/admin/equipe", load: () => import("./equipe/page") },
  { path: "/admin/clinica", load: () => import("./clinica/page") },
  { path: "/admin/consultorios", load: () => import("./consultorios/page") },
  { path: "/admin/auditoria", load: () => import("./auditoria/page") },
  { path: "/admin/privacidade", load: () => import("./privacidade/page") },
] as const;

async function outcome(load: (typeof SECTIONS)[number]["load"]): Promise<string> {
  const page = await load();
  try {
    await page.default();
    return "rendered";
  } catch (error: unknown) {
    if (error instanceof RedirectSignal) return `redirect ${error.url}`;
    throw error;
  }
}

describe("administration sections", () => {
  beforeEach(() => {
    session.roles = ["ADMIN"];
  });

  it.each(SECTIONS)("$path sends a user without ADMIN to Recepção", async ({ load }) => {
    session.roles = ["SECRETARY", "DOCTOR", "PSYCHOLOGIST"];
    expect(await outcome(load)).toBe("redirect /recepcao");
  });

  it.each(SECTIONS)("$path renders for an ADMIN", async ({ load }) => {
    expect(await outcome(load)).toBe("rendered");
  });
});
