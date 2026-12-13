/** The shapes the admin API answers with, parsed at the boundary of every admin section. */
import { z } from "zod";
import { specialtyDtoSchema } from "./specialty-dto";

export const roomDtoSchema = z.object({
  id: z.string().uuid(),
  code: z.string(),
  namePt: z.string(),
  roomType: z.enum(["GENERAL", "ULTRASOUND", "PSYCHOLOGY", "PROCEDURE"]),
  isActive: z.boolean(),
});

export type RoomDto = z.infer<typeof roomDtoSchema>;

export const roomMutationResponseSchema = z.object({ data: roomDtoSchema });

export const todayOperationalCountsSchema = z.object({
  dateBahia: z.string(),
  totalAppointments: z.number().int(),
  waiting: z.number().int(),
  inProgress: z.number().int(),
  finished: z.number().int(),
});

export type TodayOperationalCounts = z.infer<typeof todayOperationalCountsSchema>;

/** `GET /api/v1/admin/overview`: the catalog (rooms, specialties) and today's counters. */
export const overviewResponseSchema = z.object({
  data: z.object({
    specialties: z.array(specialtyDtoSchema),
    rooms: z.array(roomDtoSchema),
    todayOperationalCounts: todayOperationalCountsSchema,
  }),
});

export type AdminOverviewDto = z.infer<typeof overviewResponseSchema>["data"];

export const userRoleSchema = z.enum(["SECRETARY", "DOCTOR", "PSYCHOLOGIST", "ADMIN"]);
export type UserRole = z.infer<typeof userRoleSchema>;

export const councilTypeSchema = z.enum(["CRM", "CRP"]);
export type CouncilType = z.infer<typeof councilTypeSchema>;

export const adminUserDtoSchema = z.object({
  id: z.string(),
  email: z.string(),
  fullName: z.string(),
  isActive: z.boolean(),
  lastLoginAt: z.string().nullable(),
  mfaEnabled: z.boolean(),
  roles: z.array(userRoleSchema),
  professional: z
    .object({
      id: z.string(),
      councilType: councilTypeSchema,
      councilNumber: z.string(),
      councilUf: z.string(),
      rqe: z.string().nullable(),
      signatureTitle: z.string(),
      defaultRoomId: z.string().nullable(),
      specialtyIds: z.array(z.string()),
    })
    .nullable(),
});

export type AdminUserDto = z.infer<typeof adminUserDtoSchema>;

export const adminUsersResponseSchema = z.object({ users: z.array(adminUserDtoSchema) });

export const adminUserMutationResponseSchema = z.object({ user: adminUserDtoSchema });

export const auditLogItemDtoSchema = z.object({
  id: z.string().uuid(),
  actorId: z.string().nullable(),
  actorRole: z.string().nullable(),
  actorName: z.string().nullable(),
  actorEmail: z.string().nullable(),
  action: z.string(),
  resourceType: z.string(),
  /** Ids only, to tell repeats apart (09/04); the console never shows clinical content. */
  resourceId: z.string().nullable(),
  patientId: z.string().nullable(),
  ipAddress: z.string().nullable(),
  createdAt: z.string(),
});

export type AuditLogItemDto = z.infer<typeof auditLogItemDtoSchema>;

export const auditLogsResponseSchema = z.object({
  data: z.array(auditLogItemDtoSchema),
  pagination: z.object({
    total: z.number().int(),
    limit: z.number().int(),
    offset: z.number().int(),
  }),
});

const dailyReportMetricsSchema = z.object({
  finishedCount: z.number().int(),
  inProgressCount: z.number().int(),
  waitingCount: z.number().int(),
  noShowCount: z.number().int(),
  cancelledCount: z.number().int(),
  avgWaitMinutes: z.number().int().nullable(),
  avgConsultationMinutes: z.number().int().nullable(),
});

export type DailyReportMetrics = z.infer<typeof dailyReportMetricsSchema>;

export const dailyReportResponseSchema = z.object({
  data: z.object({
    dateBahia: z.string(),
    professionals: z.array(
      dailyReportMetricsSchema.extend({
        professionalId: z.string(),
        professionalName: z.string(),
      }),
    ),
    totals: dailyReportMetricsSchema,
  }),
});

export type DailyOperationalReportDto = z.infer<typeof dailyReportResponseSchema>["data"];
