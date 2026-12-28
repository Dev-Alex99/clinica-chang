import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { clinics, encounters, patients } from "@/db/schema";
import { AuthorizationError } from "@/lib/auth/rbac";
import type { AuthActor } from "@/lib/auth/roles";
import type { EncounterGraph, TestClinic, TestDatabases } from "@/test/test-clinic";
import { createTestClinic, openTestDatabases } from "@/test/test-clinic";
import { getPainelCalls, getPainelCallsForTvDevice } from "./painel-service";
import {
  getTvDeviceByToken,
  listTvDevices,
  pairTvDeviceByCode,
  requestTvPairing,
  revokeTvDevice,
  TvDeviceNotFoundError,
  TvPairingCodeError,
} from "./tv-device-service";
import type { PairedTvDevice } from "./tv-device-service";

function secretary(userId: string): AuthActor {
  return {
    userId,
    roles: ["SECRETARY"],
    activeRole: "SECRETARY",
    isActive: true,
    professionalId: null,
    councilType: null,
    councilNumber: null,
  };
}

describe("waiting-room TVs per clinic (clinica_chang_test)", () => {
  let databases: TestDatabases;
  let clinicA: TestClinic;
  let clinicB: TestClinic;
  let graphA: EncounterGraph;
  let graphB: EncounterGraph;
  let secretaryA: AuthActor;
  let secretaryB: AuthActor;

  async function markCalled(encounterId: string): Promise<void> {
    await databases.owner
      .update(encounters)
      .set({ status: "CALLED", calledAt: new Date(), version: 2 })
      .where(eq(encounters.id, encounterId));
  }

  async function pairedDevice(rawToken: string): Promise<PairedTvDevice> {
    const device = await getTvDeviceByToken(rawToken, databases.app);
    if (device?.status !== "PAIRED") {
      throw new Error("Expected a paired TV");
    }
    return device;
  }

  beforeAll(async () => {
    databases = openTestDatabases();
    clinicA = await createTestClinic(databases);
    clinicB = await createTestClinic(databases);
    graphA = await clinicA.fixtures.encounterGraph();
    graphB = await clinicB.fixtures.encounterGraph();
    secretaryA = secretary(await clinicA.fixtures.user({ roles: ["SECRETARY"] }));
    secretaryB = secretary(await clinicB.fixtures.user({ roles: ["SECRETARY"] }));
    await markCalled(graphA.encounterId);
    await markCalled(graphB.encounterId);
  });

  afterAll(async () => {
    await databases.end();
  });

  it("shows a TV paired from clinic A only A's calls, and nothing once revoked", async () => {
    const pairing = await requestTvPairing(databases.app);
    const pending = await getTvDeviceByToken(pairing.rawToken, databases.app);
    expect(pending?.status).toBe("PENDING");

    const paired = await pairTvDeviceByCode(clinicA.scope, secretaryA, {
      code: pairing.pairingCodeFormatted,
      label: "TV Recepção A",
    });
    const device = await pairedDevice(pairing.rawToken);
    expect(device.id).toBe(paired.id);
    expect(device.scope.clinicId).toBe(clinicA.clinicId);

    const calls = await getPainelCallsForTvDevice(device);
    const shown = [calls.currentCall, ...calls.recentCalls].map((call) => call?.id);
    expect(shown).toContain(graphA.encounterId);
    expect(shown).not.toContain(graphB.encounterId);

    await revokeTvDevice(clinicA.scope, secretaryA, paired.id);
    const revoked = await getTvDeviceByToken(pairing.rawToken, databases.app);
    expect(revoked?.status).toBe("REVOKED");
    await expect(getPainelCallsForTvDevice(device)).rejects.toBeInstanceOf(AuthorizationError);
  });

  it("does not let clinic B claim, list or revoke a TV already paired with clinic A", async () => {
    const pairing = await requestTvPairing(databases.app);
    const paired = await pairTvDeviceByCode(clinicA.scope, secretaryA, {
      code: pairing.pairingCodeFormatted,
    });

    await expect(
      pairTvDeviceByCode(clinicB.scope, secretaryB, { code: pairing.pairingCodeFormatted }),
    ).rejects.toBeInstanceOf(TvPairingCodeError);
    expect((await pairedDevice(pairing.rawToken)).scope.clinicId).toBe(clinicA.clinicId);

    const listedByB = await listTvDevices(clinicB.scope, secretaryB);
    expect(listedByB.map((tv) => tv.id)).not.toContain(paired.id);
    expect((await listTvDevices(clinicA.scope, secretaryA)).map((tv) => tv.id)).toContain(
      paired.id,
    );

    await expect(revokeTvDevice(clinicB.scope, secretaryB, paired.id)).rejects.toBeInstanceOf(
      TvDeviceNotFoundError,
    );
    expect((await pairedDevice(pairing.rawToken)).status).toBe("PAIRED");
  });

  it("keeps the staff panel of clinic B to B's calls", async () => {
    const calls = await getPainelCalls(clinicB.scope, secretaryB);
    const shown = [calls.currentCall, ...calls.recentCalls].map((call) => call?.id);
    expect(shown).toContain(graphB.encounterId);
    expect(shown).not.toContain(graphA.encounterId);
  });

  it("honors tvShowFullNamesEnabled per clinic (default false, ignores global env var)", async () => {
    const previousEnv = process.env.TV_SHOW_FULL_NAMES;
    process.env.TV_SHOW_FULL_NAMES = "true";
    try {
      const [patientA] = await databases.owner
        .select({ fullName: patients.fullName })
        .from(patients)
        .where(eq(patients.id, graphA.patientId))
        .limit(1);
      if (patientA === undefined) {
        throw new Error("Expected patient for clinic A");
      }

      const defaultA = await getPainelCalls(clinicA.scope, secretaryA);
      expect(defaultA.fullNamesAllowed).toBe(false);
      expect(defaultA.currentCall?.fullDisplayName).toBe(defaultA.currentCall?.privacyDisplayName);

      const pairingA = await requestTvPairing(databases.app);
      await pairTvDeviceByCode(clinicA.scope, secretaryA, {
        code: pairingA.pairingCodeFormatted,
      });
      const tvA = await pairedDevice(pairingA.rawToken);

      await databases.owner
        .update(clinics)
        .set({ tvShowFullNamesEnabled: true })
        .where(eq(clinics.id, clinicA.clinicId));

      try {
        const staffA = await getPainelCalls(clinicA.scope, secretaryA);
        expect(staffA.fullNamesAllowed).toBe(true);
        expect(staffA.currentCall?.fullDisplayName).toBe(patientA.fullName.trim());

        const tvCallsA = await getPainelCallsForTvDevice(tvA);
        expect(tvCallsA.fullNamesAllowed).toBe(true);
        expect(tvCallsA.currentCall?.fullDisplayName).toBe(patientA.fullName.trim());

        // Enabling on clinic A never affects clinic B.
        const staffB = await getPainelCalls(clinicB.scope, secretaryB);
        expect(staffB.fullNamesAllowed).toBe(false);
        expect(staffB.currentCall?.fullDisplayName).toBe(staffB.currentCall?.privacyDisplayName);
      } finally {
        await databases.owner
          .update(clinics)
          .set({ tvShowFullNamesEnabled: false })
          .where(eq(clinics.id, clinicA.clinicId));
      }
    } finally {
      if (previousEnv === undefined) {
        delete process.env.TV_SHOW_FULL_NAMES;
      } else {
        process.env.TV_SHOW_FULL_NAMES = previousEnv;
      }
    }
  });

  it("stops resolving the TV of a suspended clinic", async () => {
    const clinic = await createTestClinic(databases);
    const staff = secretary(await clinic.fixtures.user({ roles: ["SECRETARY"] }));
    const pairing = await requestTvPairing(databases.app);
    await pairTvDeviceByCode(clinic.scope, staff, { code: pairing.pairingCodeFormatted });
    expect((await pairedDevice(pairing.rawToken)).scope.clinicId).toBe(clinic.clinicId);

    await databases.owner
      .update(clinics)
      .set({ status: "SUSPENDED" })
      .where(eq(clinics.id, clinic.clinicId));

    expect(await getTvDeviceByToken(pairing.rawToken, databases.app)).toBeNull();
  });
});
