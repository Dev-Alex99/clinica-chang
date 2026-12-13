import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { BackupFreshness } from "@/lib/backup/backup-freshness";
import { BackupNotice } from "./backup-notice";

const HEALTHY: BackupFreshness = {
  state: "ok",
  lastSuccessAt: "2026-12-13T05:05:00.000Z",
  lastSuccessAgeHours: 10,
  lastSuccessBytes: 535_000,
  remoteEnabled: true,
};

describe("BackupNotice", () => {
  it("says nothing when the last copy is recent and also kept off-site", () => {
    const { container } = render(<BackupNotice freshness={HEALTHY} />);

    expect(container.textContent).toBe("");
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("warns that copies stay only on this server when no off-site copy is configured", () => {
    render(<BackupNotice freshness={{ ...HEALTHY, remoteEnabled: false }} />);

    const notice = screen.getByRole("status");
    expect(notice.textContent).toContain("As cópias de segurança ficam só neste servidor");
    expect(notice.textContent).toContain("13/12/2026 02:05");
    expect(notice.textContent).toContain("há 10 horas");
    expect(notice.textContent).toContain("522 KB");
  });

  it("warns when the last good copy is older than 26 hours", () => {
    render(<BackupNotice freshness={{ ...HEALTHY, state: "stale", lastSuccessAgeHours: 30 }} />);

    const notice = screen.getByRole("status");
    expect(notice.textContent).toContain("A cópia de segurança está atrasada");
    expect(notice.textContent).toContain("há 30 horas");
    expect(notice.textContent).not.toContain("ficam só neste servidor");
  });

  it("warns when the last run failed, and also about the missing off-site copy", () => {
    render(
      <BackupNotice
        freshness={{ ...HEALTHY, state: "failed", lastSuccessAgeHours: 1, remoteEnabled: false }}
      />,
    );

    const notice = screen.getByRole("status");
    expect(notice.textContent).toContain("A última cópia de segurança falhou");
    expect(notice.textContent).toContain("há 1 hora");
    expect(notice.textContent).toContain("ficam só neste servidor");
  });

  it("says no good copy exists when none ever succeeded", () => {
    render(
      <BackupNotice
        freshness={{
          ...HEALTHY,
          state: "failed",
          lastSuccessAt: null,
          lastSuccessAgeHours: null,
          lastSuccessBytes: null,
        }}
      />,
    );

    expect(screen.getByRole("status").textContent).toContain(
      "Nenhuma cópia correta foi registrada",
    );
  });

  it("warns when the backup service has recorded nothing on this server", () => {
    render(
      <BackupNotice
        freshness={{
          state: "unknown",
          lastSuccessAt: null,
          lastSuccessAgeHours: null,
          lastSuccessBytes: null,
          remoteEnabled: null,
        }}
      />,
    );

    expect(screen.getByRole("status").textContent).toContain("Sem registro de cópias de segurança");
  });

  it("counts a copy younger than an hour as less than one hour old", () => {
    render(
      <BackupNotice freshness={{ ...HEALTHY, lastSuccessAgeHours: 0, remoteEnabled: false }} />,
    );

    expect(screen.getByRole("status").textContent).toContain("há menos de 1 hora");
  });
});
