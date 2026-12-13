import { describe, expect, it } from "vitest";
import {
  AUDIT_ACTION_CATEGORY_OPTIONS,
  auditActionCategory,
  storedAuditActionCodesOfCategory,
} from "./audit-action-categories";
import { AUDIT_ACTIONS, LEGACY_AUDIT_ACTION_ALIASES, getAuditActionLabel } from "./audit-actions";

/** Every code the console can meet: the registry, the legacy aliases and migration-written rows. */
const KNOWN_CODES = [
  ...Object.keys(AUDIT_ACTIONS),
  ...Object.keys(LEGACY_AUDIT_ACTION_ALIASES),
  // drizzle/0012_repair_checked_in_appointments.sql writes this one directly.
  "APPOINTMENT_STATUS_CHANGE",
];

describe("audit action labels and categories", () => {
  it.each(KNOWN_CODES)("labels %s in pt-BR, never with its code", (code) => {
    const label = getAuditActionLabel(code);
    expect(label.trim().length).toBeGreaterThan(0);
    expect(label).not.toBe(code);
    expect(label).not.toMatch(/[A-Z]{2,}_[A-Z]/);
  });

  it.each(KNOWN_CODES)("files %s under one of the four kinds of activity", (code) => {
    expect(["read", "write", "access", "admin"]).toContain(auditActionCategory(code));
  });

  it("names the four kinds in pt-BR, in the order of the filter", () => {
    expect(AUDIT_ACTION_CATEGORY_OPTIONS).toEqual([
      { value: "read", label: "Leitura" },
      { value: "write", label: "Escrita" },
      { value: "access", label: "Acesso" },
      { value: "admin", label: "Administração" },
    ]);
  });

  it("reads a chart view as leitura, a signature as escrita, a login as acesso, a new user as admin", () => {
    expect(auditActionCategory("CLINICAL_RECORD_VIEWED")).toBe("read");
    expect(auditActionCategory("PATIENTS_LISTED")).toBe("read");
    expect(auditActionCategory("CLINICAL_RECORD_SIGNED")).toBe("write");
    expect(auditActionCategory("LOGIN_FAILED")).toBe("access");
    expect(auditActionCategory("CLINIC_SELECTED")).toBe("access");
    expect(auditActionCategory("USER_CREATED")).toBe("admin");
    // A legacy code keeps the kind of the action that replaced it.
    expect(auditActionCategory("VITAL_SIGNS_VIEWED")).toBe("read");
  });

  it("matches the stored codes of a kind, legacy ones included, and no code of another kind", () => {
    const reads = storedAuditActionCodesOfCategory("read");
    expect(reads).toContain("CLINICAL_RECORD_VIEWED");
    expect(reads).toContain("VITAL_SIGNS_VIEWED");
    expect(reads).not.toContain("CLINICAL_RECORD_SIGNED");
    const all = AUDIT_ACTION_CATEGORY_OPTIONS.flatMap((option) =>
      storedAuditActionCodesOfCategory(option.value),
    );
    expect(new Set(all).size).toBe(all.length);
    expect(all.length).toBe(
      Object.keys(AUDIT_ACTIONS).length + Object.keys(LEGACY_AUDIT_ACTION_ALIASES).length,
    );
  });
});
