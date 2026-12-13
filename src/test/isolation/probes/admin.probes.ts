import { generateUuidV7 } from "@/db/uuid";
import { getAdminOverview } from "@/lib/admin/admin-overview-service";
import { authorizeUserChange } from "@/lib/admin/admin-user-access";
import { listAuditLogs } from "@/lib/admin/audit-console-service";
import { exportAuditLogsCsv } from "@/lib/admin/audit-log-export";
import { authorizeClinicConfigChange } from "@/lib/admin/clinic-catalog-errors";
import { getClinicSettings, updateClinicSettings } from "@/lib/admin/clinic-settings-service";
import {
  exportDailyOperationalReportCsv,
  getDailyOperationalReport,
} from "@/lib/admin/reports-service";
import { createRoom, deleteRoom, toggleRoomActive, updateRoom } from "@/lib/admin/rooms-service";
import { createSpecialty, deleteSpecialty, updateSpecialty } from "@/lib/admin/specialties-service";
import {
  deleteAdminUser,
  getAdminUser,
  isClinicMember,
  listAdminUsers,
} from "@/lib/admin/users-service";
import { updateAdminUser } from "@/lib/admin/users-update-service";
import { resetUserMfa } from "@/lib/auth/mfa/mfa-service";
import { createMfaTestDependencies, createTestClock } from "@/lib/auth/mfa/test-fixtures";
import { listPendingInvitations, revokeInvitation } from "@/lib/invitations/invitation-admin";
import { inviteClinicMember } from "@/lib/invitations/invitation-service";
import { PROBE_CLIENT_META as META } from "../service-probe";
import type { ServiceProbe } from "../service-probe";

const PROBE_PASSWORD = "Sonda-Isolamento-2026!";

/** A value no other probe call uses, for names and identifiers that must be unique. */
function unique(): string {
  return generateUuidV7().replace(/-/g, "").slice(-10);
}

/** Admin console: overview, audit console, settings, reports, rooms, specialties and team. */
export const ADMIN_PROBES: readonly ServiceProbe[] = [
  {
    operation: getAdminOverview,
    scenario: "reads the admin overview",
    expect: "noLeak",
    run: (w) => getAdminOverview(w.scope, w.actors.admin),
  },
  {
    operation: authorizeUserChange,
    scenario: "authorizes a team change of its own admin",
    expect: "noLeak",
    withoutPositiveControl: "an authorization check returns nothing",
    run: (w) => authorizeUserChange(w.scope, w.actors.admin, "update", META, "Sonda de isolamento"),
  },
  {
    operation: authorizeClinicConfigChange,
    scenario: "authorizes a configuration change of its own admin",
    expect: "noLeak",
    withoutPositiveControl: "an authorization check returns nothing",
    run: (w) =>
      authorizeClinicConfigChange(w.scope, w.actors.admin, "update", META, "Sonda de isolamento"),
  },
  {
    operation: listAuditLogs,
    scenario: "lists the audit trail",
    expect: "noLeak",
    run: (w) => listAuditLogs(w.scope, w.actors.admin, { limit: 200 }),
  },
  {
    operation: listAuditLogs,
    scenario: "filters the audit trail by the other clinic's patient",
    expect: "noLeak",
    run: (w) =>
      listAuditLogs(w.scope, w.actors.admin, { patientId: w.target.patientId, limit: 200 }),
  },
  {
    operation: exportAuditLogsCsv,
    scenario: "exports the audit trail as CSV",
    expect: "noLeak",
    run: (w) => exportAuditLogsCsv(w.scope, w.actors.admin, {}, META),
  },
  {
    operation: exportAuditLogsCsv,
    scenario: "exports the audit trail filtered by the other clinic's patient",
    expect: "noLeak",
    run: (w) =>
      exportAuditLogsCsv(w.scope, w.actors.admin, { patientId: w.target.patientId }, META),
  },
  {
    operation: getClinicSettings,
    scenario: "reads its clinic settings",
    expect: "noLeak",
    run: (w) => getClinicSettings(w.scope, w.actors.admin),
  },
  {
    operation: updateClinicSettings,
    scenario: "saves its clinic settings unchanged",
    expect: "noLeak",
    withoutPositiveControl: "it writes the acting clinic's own row and names no other row",
    run: async (w) => {
      const current = await getClinicSettings(w.scope, w.actors.admin);
      return updateClinicSettings(
        w.scope,
        w.actors.admin,
        {
          displayName: current.displayName,
          legalName: current.legalName,
          addressStreet: "Rua da Sonda, 1",
          city: "Itabuna",
          verificationPrefix: current.verificationPrefix,
        },
        META,
      );
    },
  },
  {
    operation: getDailyOperationalReport,
    scenario: "reads today's operational report",
    expect: "noLeak",
    run: (w) => getDailyOperationalReport(w.scope, w.actors.admin, { date: w.today }),
  },
  {
    operation: exportDailyOperationalReportCsv,
    scenario: "exports today's operational report",
    expect: "noLeak",
    run: (w) => exportDailyOperationalReportCsv(w.scope, w.actors.admin, { date: w.today }, META),
  },
  {
    operation: createRoom,
    scenario: "creates a room of its own",
    expect: "noLeak",
    withoutPositiveControl: "a new room names no other row",
    run: (w) => createRoom(w.scope, w.actors.admin, { name: `Sala Sonda ${unique()}` }, META),
  },
  {
    operation: updateRoom,
    scenario: "renames the other clinic's room",
    expect: "notFound",
    run: (w) =>
      updateRoom(
        w.scope,
        w.actors.admin,
        w.target.roomId,
        { name: `Sala Sonda ${unique()}` },
        META,
      ),
  },
  {
    operation: toggleRoomActive,
    scenario: "deactivates the other clinic's room",
    expect: "notFound",
    run: (w) => toggleRoomActive(w.scope, w.actors.admin, w.target.roomId, false, META),
  },
  {
    operation: deleteRoom,
    scenario: "deletes the other clinic's room",
    expect: "notFound",
    run: (w) => deleteRoom(w.scope, w.actors.admin, w.target.roomId, META),
  },
  {
    operation: createSpecialty,
    scenario: "creates a specialty of its own",
    expect: "noLeak",
    withoutPositiveControl: "a new specialty names no other row",
    run: (w) =>
      createSpecialty(w.scope, w.actors.admin, { name: `Especialidade Sonda ${unique()}` }, META),
  },
  {
    operation: updateSpecialty,
    scenario: "renames the other clinic's specialty",
    expect: "notFound",
    run: (w) =>
      updateSpecialty(
        w.scope,
        w.actors.admin,
        w.target.specialtyId,
        { name: `Especialidade ${unique()}` },
        META,
      ),
  },
  {
    operation: deleteSpecialty,
    scenario: "deletes the other clinic's specialty",
    expect: "notFound",
    run: (w) => deleteSpecialty(w.scope, w.actors.admin, w.target.specialtyId, META),
  },
  {
    operation: listAdminUsers,
    scenario: "lists the team",
    expect: "noLeak",
    run: (w) => listAdminUsers(w.scope, w.actors.admin),
  },
  {
    operation: getAdminUser,
    scenario: "reads the other clinic's admin",
    expect: "notFound",
    run: (w) => getAdminUser(w.scope, w.actors.admin, w.target.adminUserId),
  },
  {
    operation: isClinicMember,
    scenario: "asks whether the other clinic's doctor is a member",
    expect: "noLeak",
    withoutPositiveControl: "it answers a bare boolean, which holds no identifier to find",
    run: async (w) => {
      const member = await isClinicMember(w.scope, w.target.doctorUserId);
      if (member) {
        throw new Error("The other clinic's doctor is reported as a member of the acting clinic.");
      }
      return member;
    },
  },
  {
    operation: inviteClinicMember,
    scenario: "invites a new secretary with a fresh email",
    expect: "noLeak",
    withoutPositiveControl: "the answer is the typed email and a new code, the same for any email",
    run: (w) =>
      inviteClinicMember(
        w.scope,
        w.actors.admin,
        {
          identifier: `sonda.${unique()}@clinicachang.local`,
          fullName: "Secretária Sonda",
          password: PROBE_PASSWORD,
          roles: ["SECRETARY"],
        },
        META,
      ),
  },
  {
    operation: inviteClinicMember,
    // Spec 02, ticket 14: an existing account of the other clinic gets the same answer as an email
    // nobody has (the phantom run types a fresh e-mail), with nothing of that account in it.
    scenario: "invites the other clinic's doctor by email",
    expect: "noLeak",
    withoutPositiveControl: "the answer is the typed email and a new code, the same for any email",
    run: async (w) => {
      const invited = await inviteClinicMember(
        w.scope,
        w.actors.admin,
        {
          identifier: w.target.doctorEmail,
          fullName: "Nome Sonda",
          password: PROBE_PASSWORD,
          roles: ["SECRETARY"],
        },
        META,
      );
      if (await isClinicMember(w.scope, w.target.doctorUserId)) {
        throw new Error("Inviting linked the other clinic's doctor to the acting clinic.");
      }
      return { ...invited, keys: Object.keys(invited.invitation).sort() };
    },
  },
  {
    operation: inviteClinicMember,
    scenario: "invites a doctor with the other clinic's room and specialty",
    expect: "refused",
    run: (w) =>
      inviteClinicMember(
        w.scope,
        w.actors.admin,
        {
          identifier: `sonda.${unique()}@clinicachang.local`,
          fullName: "Médica Sonda",
          password: PROBE_PASSWORD,
          roles: ["DOCTOR"],
          councilNumber: unique(),
          defaultRoomId: w.target.roomId,
          specialtyIds: [w.target.specialtyId],
        },
        META,
      ),
  },
  {
    operation: listPendingInvitations,
    scenario: "lists the pending invitations",
    expect: "noLeak",
    run: (w) => listPendingInvitations(w.scope, w.actors.admin),
  },
  {
    operation: revokeInvitation,
    scenario: "revokes the other clinic's invitation",
    expect: "notFound",
    run: (w) => revokeInvitation(w.scope, w.actors.admin, w.target.invitationId, META),
  },
  {
    operation: updateAdminUser,
    scenario: "renames the other clinic's doctor",
    expect: "notFound",
    run: (w) =>
      updateAdminUser(
        w.scope,
        w.actors.admin,
        w.target.doctorUserId,
        { fullName: "Nome Sonda" },
        META,
      ),
  },
  {
    operation: updateAdminUser,
    scenario: "deactivates the other clinic's secretary",
    expect: "notFound",
    run: (w) =>
      updateAdminUser(w.scope, w.actors.admin, w.target.secretaryUserId, { isActive: false }, META),
  },
  {
    operation: updateAdminUser,
    scenario: "gives its own doctor the other clinic's room and specialty",
    expect: "refused",
    run: (w) =>
      updateAdminUser(
        w.scope,
        w.actors.admin,
        w.own.doctorUserId,
        { defaultRoomId: w.target.roomId, specialtyIds: [w.target.specialtyId] },
        META,
      ),
  },
  {
    operation: resetUserMfa,
    // Refused before the admin's own code is checked: the target is not a member here.
    scenario: "resets the second factor of the other clinic's doctor",
    expect: "notFound",
    run: (w) =>
      resetUserMfa(
        w.scope,
        w.actors.admin,
        w.target.doctorUserId,
        { code: "000000" },
        META,
        createMfaTestDependencies(w.platformDb, createTestClock()),
      ),
  },
  {
    operation: deleteAdminUser,
    scenario: "removes the other clinic's doctor",
    expect: "notFound",
    run: (w) => deleteAdminUser(w.scope, w.actors.admin, w.target.doctorUserId, META),
  },
];
