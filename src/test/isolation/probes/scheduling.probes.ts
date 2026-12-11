import {
  createAppointment,
  listAppointments,
  updateAppointment,
} from "@/lib/appointments/appointment-service";
import type { CreateAppointmentInput } from "@/lib/appointments/appointment-schemas";
import { getClinicCatalog } from "@/lib/appointments/clinic-catalog";
import {
  checkInEncounter,
  listEncounters,
  reassignEncounter,
  transitionEncounter,
} from "@/lib/encounters/encounter-service";
import { closeEncounter } from "@/lib/encounters/close-encounter-service";
import { getPainelCalls } from "@/lib/painel/painel-service";
import { listTvDevices, pairTvDeviceByCode, revokeTvDevice } from "@/lib/painel/tv-device-service";
import {
  createScheduleBlock,
  deleteScheduleBlock,
  listScheduleBlocks,
} from "@/lib/schedules/schedule-blocks-service";
import {
  deleteProfessionalScheduleBlock,
  getDaySlotsGrid,
  getWeekOccupancy,
  listProfessionalSchedules,
  saveProfessionalSchedules,
} from "@/lib/schedules/schedule-service";
import { PROBE_CLIENT_META as META } from "../service-probe";
import type { ProbeWorld, ServiceProbe } from "../service-probe";

/** An encaixe two days ahead, so working hours and overlaps never refuse it first. */
function encaixeSlot(): Pick<
  CreateAppointmentInput,
  "scheduledStart" | "scheduledEnd" | "isWalkIn" | "allowOverlap"
> {
  const start = new Date();
  start.setUTCDate(start.getUTCDate() + 2);
  start.setUTCHours(13, 0, 0, 0);
  return {
    scheduledStart: start.toISOString(),
    scheduledEnd: new Date(start.getTime() + 30 * 60_000).toISOString(),
    isWalkIn: true,
    allowOverlap: true,
  };
}

/** An appointment of the acting clinic's own rows, with `foreign` replacing one reference. */
function appointmentWith(
  w: ProbeWorld,
  foreign: Partial<CreateAppointmentInput>,
): CreateAppointmentInput {
  return {
    patientId: w.own.patientId,
    professionalId: w.own.doctorProfessionalId,
    specialtyId: w.own.specialtyId,
    roomId: w.own.roomId,
    ...encaixeSlot(),
    ...foreign,
  };
}

/** A walk-in of the acting clinic's own rows, with `foreign` replacing one reference. */
function walkInWith(
  w: ProbeWorld,
  foreign: {
    readonly patientId?: string;
    readonly professionalId?: string;
    readonly roomId?: string;
  },
) {
  return {
    patientId: w.own.patientId,
    professionalId: w.own.doctorProfessionalId,
    specialtyId: w.own.specialtyId,
    roomId: w.own.roomId,
    priorityLevel: "NORMAL" as const,
    ...foreign,
  };
}

/** Agenda, catalogue, working hours, blocks, queue, painel and TV devices. */
export const SCHEDULING_PROBES: readonly ServiceProbe[] = [
  {
    operation: listAppointments,
    scenario: "lists today's agenda",
    expect: "noLeak",
    run: (w) => listAppointments(w.scope, w.actors.secretary, { date: w.today }),
  },
  {
    operation: listAppointments,
    scenario: "lists today's agenda of the other clinic's doctor",
    expect: "noLeak",
    run: (w) =>
      listAppointments(w.scope, w.actors.secretary, {
        date: w.today,
        professionalId: w.target.doctorProfessionalId,
      }),
  },
  {
    operation: createAppointment,
    scenario: "books the other clinic's patient",
    expect: "refused",
    run: (w) =>
      createAppointment(
        w.scope,
        w.actors.secretary,
        appointmentWith(w, { patientId: w.target.patientId }),
        META,
      ),
  },
  {
    operation: createAppointment,
    scenario: "books with the other clinic's doctor",
    expect: "refused",
    run: (w) =>
      createAppointment(
        w.scope,
        w.actors.secretary,
        appointmentWith(w, { professionalId: w.target.doctorProfessionalId }),
        META,
      ),
  },
  {
    operation: createAppointment,
    scenario: "books in the other clinic's specialty",
    expect: "refused",
    run: (w) =>
      createAppointment(
        w.scope,
        w.actors.secretary,
        appointmentWith(w, { specialtyId: w.target.specialtyId }),
        META,
      ),
  },
  {
    operation: createAppointment,
    scenario: "books in the other clinic's room",
    expect: "refused",
    run: (w) =>
      createAppointment(
        w.scope,
        w.actors.secretary,
        appointmentWith(w, { roomId: w.target.roomId }),
        META,
      ),
  },
  {
    operation: updateAppointment,
    scenario: "confirms the other clinic's appointment",
    expect: "notFound",
    run: (w) =>
      updateAppointment(
        w.scope,
        w.actors.secretary,
        w.target.appointmentId,
        { status: "CONFIRMED" },
        META,
      ),
  },
  {
    operation: updateAppointment,
    scenario: "moves its own appointment to the other clinic's room",
    expect: "refused",
    run: (w) =>
      updateAppointment(
        w.scope,
        w.actors.secretary,
        w.own.appointmentId,
        { roomId: w.target.roomId },
        META,
      ),
  },
  {
    operation: getClinicCatalog,
    scenario: "reads the clinic catalogue",
    expect: "noLeak",
    run: (w) => getClinicCatalog(w.scope, w.actors.secretary),
  },
  {
    operation: listProfessionalSchedules,
    scenario: "lists the working hours of the other clinic's doctor",
    expect: "noLeak",
    run: (w) =>
      listProfessionalSchedules(w.scope, w.actors.secretary, {
        professionalId: w.target.doctorProfessionalId,
      }),
  },
  {
    operation: saveProfessionalSchedules,
    scenario: "saves working hours for the other clinic's doctor",
    expect: "refused",
    run: (w) =>
      saveProfessionalSchedules(
        w.scope,
        w.actors.admin,
        {
          professionalId: w.target.doctorProfessionalId,
          blocks: [{ dayOfWeek: 2, startTime: "08:00", endTime: "12:00" }],
        },
        META,
      ),
  },
  {
    operation: saveProfessionalSchedules,
    scenario: "saves its own doctor's hours in the other clinic's room and specialty",
    expect: "refused",
    run: (w) =>
      saveProfessionalSchedules(
        w.scope,
        w.actors.admin,
        {
          professionalId: w.own.doctorProfessionalId,
          blocks: [
            {
              dayOfWeek: 2,
              startTime: "08:00",
              endTime: "12:00",
              roomId: w.target.roomId,
              specialtyId: w.target.specialtyId,
            },
          ],
        },
        META,
      ),
  },
  {
    operation: deleteProfessionalScheduleBlock,
    scenario: "retires the other clinic's working-hours window",
    expect: "notFound",
    run: (w) => deleteProfessionalScheduleBlock(w.scope, w.actors.admin, w.target.scheduleId, META),
  },
  {
    operation: getDaySlotsGrid,
    scenario: "reads today's slots of the other clinic's doctor",
    expect: "noLeak",
    run: (w) =>
      getDaySlotsGrid(w.scope, w.actors.secretary, {
        date: w.today,
        professionalId: w.target.doctorProfessionalId,
      }),
  },
  {
    operation: getWeekOccupancy,
    scenario: "reads this week's occupancy of the other clinic's doctor",
    expect: "noLeak",
    run: (w) =>
      getWeekOccupancy(w.scope, w.actors.secretary, {
        date: w.today,
        professionalId: w.target.doctorProfessionalId,
      }),
  },
  {
    operation: listScheduleBlocks,
    scenario: "lists today's calendar blocks",
    expect: "noLeak",
    run: (w) =>
      listScheduleBlocks(w.scope, w.actors.secretary, { fromDate: w.today, toDate: w.today }),
  },
  {
    operation: listScheduleBlocks,
    scenario: "lists the calendar blocks of the other clinic's doctor",
    expect: "noLeak",
    run: (w) =>
      listScheduleBlocks(w.scope, w.actors.secretary, {
        professionalId: w.target.doctorProfessionalId,
      }),
  },
  {
    operation: createScheduleBlock,
    scenario: "blocks the calendar of the other clinic's doctor",
    expect: "refused",
    run: (w) =>
      createScheduleBlock(
        w.scope,
        w.actors.admin,
        {
          professionalId: w.target.doctorProfessionalId,
          startDate: w.today,
          endDate: w.today,
          reason: "Sonda de isolamento",
        },
        META,
      ),
  },
  {
    operation: deleteScheduleBlock,
    scenario: "deletes the other clinic's calendar block",
    expect: "notFound",
    run: (w) => deleteScheduleBlock(w.scope, w.actors.admin, w.target.scheduleBlockId, META),
  },
  {
    operation: listEncounters,
    scenario: "lists today's queue",
    expect: "noLeak",
    run: (w) => listEncounters(w.scope, w.actors.secretary, { date: w.today }),
  },
  {
    operation: listEncounters,
    scenario: "lists the queue of the other clinic's doctor",
    expect: "noLeak",
    run: (w) =>
      listEncounters(w.scope, w.actors.secretary, {
        professionalId: w.target.doctorProfessionalId,
      }),
  },
  {
    operation: checkInEncounter,
    scenario: "checks in the other clinic's appointment",
    expect: "refused",
    run: (w) =>
      checkInEncounter(
        w.scope,
        w.actors.secretary,
        { appointmentId: w.target.appointmentId },
        META,
      ),
  },
  {
    operation: checkInEncounter,
    scenario: "enqueues the other clinic's patient as a walk-in",
    expect: "refused",
    run: (w) =>
      checkInEncounter(
        w.scope,
        w.actors.secretary,
        walkInWith(w, { patientId: w.target.patientId }),
        META,
      ),
  },
  {
    operation: checkInEncounter,
    scenario: "enqueues its own patient for the other clinic's doctor",
    expect: "refused",
    run: (w) =>
      checkInEncounter(
        w.scope,
        w.actors.secretary,
        walkInWith(w, { professionalId: w.target.doctorProfessionalId }),
        META,
      ),
  },
  {
    operation: transitionEncounter,
    scenario: "calls the other clinic's encounter",
    expect: "notFound",
    run: (w) =>
      transitionEncounter(
        w.scope,
        w.actors.secretary,
        w.target.encounterId,
        { targetStatus: "CALLED", version: 1 },
        META,
      ),
  },
  {
    operation: closeEncounter,
    scenario: "signs, finishes and calls next from the other clinic's encounter",
    expect: "notFound",
    run: (w) =>
      closeEncounter(
        w.scope,
        w.actors.doctor,
        w.target.encounterId,
        {
          recordExpectedUpdatedAt: new Date().toISOString(),
          encounterVersion: 1,
          followUp: { days: 30 },
          promotePrimaryCid: false,
          callNext: true,
        },
        META,
      ),
  },
  {
    operation: reassignEncounter,
    scenario: "moves the other clinic's encounter to its own room",
    expect: "notFound",
    run: (w) =>
      reassignEncounter(
        w.scope,
        w.actors.secretary,
        w.target.encounterId,
        { roomId: w.own.roomId, version: 1 },
        META,
      ),
  },
  {
    operation: reassignEncounter,
    scenario: "hands its own encounter to the other clinic's doctor",
    expect: "refused",
    run: (w) =>
      reassignEncounter(
        w.scope,
        w.actors.secretary,
        w.own.encounterId,
        { professionalId: w.target.doctorProfessionalId, version: 1 },
        META,
      ),
  },
  {
    operation: getPainelCalls,
    scenario: "reads today's calls on the panel",
    expect: "noLeak",
    run: (w) => getPainelCalls(w.scope, w.actors.secretary),
  },
  {
    operation: listTvDevices,
    scenario: "lists the paired TVs",
    expect: "noLeak",
    run: (w) => listTvDevices(w.scope, w.actors.admin),
  },
  {
    operation: pairTvDeviceByCode,
    scenario: "claims a code derived from the other clinic's paired TV",
    expect: "notFound",
    run: (w) =>
      pairTvDeviceByCode(
        w.scope,
        w.actors.admin,
        { code: w.target.tvDeviceId.replace(/-/g, "").slice(-6).toUpperCase(), label: "TV Sonda" },
        META,
      ),
  },
  {
    operation: revokeTvDevice,
    scenario: "revokes the other clinic's TV",
    expect: "notFound",
    run: (w) => revokeTvDevice(w.scope, w.actors.admin, w.target.tvDeviceId, META),
  },
];
