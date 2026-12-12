import { afterEach, describe, expect, it, vi } from "vitest";
import { findPublicPageClinicName, publicPageClinicName } from "./public-page-clinic-name";

describe("clinic heading a public link page", () => {
  it("is the clinic that issued the link", async () => {
    expect(await findPublicPageClinicName(async () => ({ clinicName: "Clínica Beta" }))).toBe(
      "Clínica Beta",
    );
  });

  it("is none when the link has no clinic to show", async () => {
    expect(
      await findPublicPageClinicName(async () => {
        throw new Error("expired link");
      }),
    ).toBeNull();
  });
});

describe("clinic named in the title of a public link page", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("names the clinic that issued the link", async () => {
    expect(await publicPageClinicName(async () => ({ clinicName: "Clínica Beta" }))).toBe(
      "Clínica Beta",
    );
  });

  it("names the platform when the link has no clinic to show", async () => {
    vi.stubEnv("PLATFORM_NAME", "Plataforma Saúde");

    expect(
      await publicPageClinicName(async () => {
        throw new Error("expired link");
      }),
    ).toBe("Plataforma Saúde");
  });

  it("calls the platform CuraDesk when no PLATFORM_NAME is configured", async () => {
    vi.stubEnv("PLATFORM_NAME", "");

    expect(
      await publicPageClinicName(async () => {
        throw new Error("expired link");
      }),
    ).toBe("CuraDesk");
  });
});
