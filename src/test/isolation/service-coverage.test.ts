import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { listClinicServiceExports } from "./clinic-service-exports";
import { SERVICE_PROBES } from "./probes";

const REPOSITORY_ROOT = resolve(__dirname, "../../..");

/**
 * Every public operation of the clinic services (an export of `src/lib` whose first parameter is
 * a `TenantScope`) has at least one probe in the cross-tenant isolation suite. A new operation
 * without a probe fails here, named `module#export`; its probe goes into `./probes`.
 */
describe("cross-tenant isolation: probe coverage of the clinic services", () => {
  it("finds the clinic service exports in the sources", async () => {
    const exports = await listClinicServiceExports(REPOSITORY_ROOT);

    expect(exports.length).toBeGreaterThan(90);
    expect(exports).toContainEqual({
      modulePath: "src/lib/patients/patient-service.ts",
      exportName: "getPatientById",
    });
  });

  it("has a probe for every clinic service export", async () => {
    const probed = new Set(SERVICE_PROBES.map((probe) => probe.operation));
    const unprobed: string[] = [];
    for (const { modulePath, exportName } of await listClinicServiceExports(REPOSITORY_ROOT)) {
      const exported: unknown = await import(resolve(REPOSITORY_ROOT, modulePath));
      const operation: unknown =
        typeof exported === "object" && exported !== null
          ? Reflect.get(exported, exportName)
          : null;
      if (
        typeof operation !== "function" ||
        !SERVICE_PROBES.some((probe) => probe.operation === operation)
      ) {
        unprobed.push(`${modulePath}#${exportName}`);
      }
    }

    expect(probed.size).toBeGreaterThan(0);
    expect(unprobed).toEqual([]);
  });
});
