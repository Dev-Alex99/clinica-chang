import { appointments, encounters } from "./schema";
import type {
  AppointmentStatus,
  AppointmentType,
  EncounterPriority,
  EncounterStatus,
} from "./schema";
import { DEMO_IDS, bahiaTimestamp } from "./seed-demo-ids";
import type { DemoActors, DemoDates } from "./seed-demo-ids";
import type { TenantTx } from "./tenant-scope";

/** Today's appointments and queue in America/Bahia, plus two historical finished visits. */
export async function seedDemoVisits(
  db: TenantTx,
  actors: DemoActors,
  dates: DemoDates,
): Promise<void> {
  const {
    secretaryUserId,
    drCarlosProfId,
    draMarianaProfId,
    draBeatrizProfId,
    specGeneralId,
    specAllergyId,
    specUltrasoundId,
    specPsychologyId,
    roomCons01Id,
    roomUsg01Id,
    roomPsi01Id,
  } = actors;
  const { todayBa, hist14DaysAgoBa, hist7DaysAgoBa } = dates;

  // 4. Appointments (Today in America/Bahia + 2 historical completed visits)

  const appointmentSeeds: readonly {
    readonly id: string;
    readonly patientId: string;
    readonly professionalId: string;
    readonly specialtyId: string;
    readonly roomId: string;
    readonly scheduledStart: Date;
    readonly scheduledEnd: Date;
    readonly appointmentType: AppointmentType;
    readonly status: AppointmentStatus;
    readonly notesReception: string;
  }[] = [
    // Dr. Carlos Chang — Clínica Geral & Alergologia
    {
      id: DEMO_IDS.appointments.todayMarcosCompleted,
      patientId: DEMO_IDS.patients.marcosVinicius,
      professionalId: drCarlosProfId,
      specialtyId: specGeneralId,
      roomId: roomCons01Id,
      scheduledStart: bahiaTimestamp(todayBa, "08:00"),
      scheduledEnd: bahiaTimestamp(todayBa, "08:30"),
      appointmentType: "FOLLOW_UP",
      status: "COMPLETED",
      notesReception: "Retorno para revisão de exames laboratoriais e renovação de receita.",
    },
    {
      id: DEMO_IDS.appointments.todayMariaCheckedIn,
      patientId: DEMO_IDS.patients.mariaClara,
      professionalId: drCarlosProfId,
      specialtyId: specGeneralId,
      roomId: roomCons01Id,
      scheduledStart: bahiaTimestamp(todayBa, "08:30"),
      scheduledEnd: bahiaTimestamp(todayBa, "09:00"),
      appointmentType: "FIRST_VISIT",
      status: "CHECKED_IN",
      notesReception: "Queixa de cefaleia recorrente. Atenção: alergia grave a Dipirona.",
    },
    {
      id: DEMO_IDS.appointments.todayRafaelCheckedIn,
      patientId: DEMO_IDS.patients.rafaelNascimento,
      professionalId: drCarlosProfId,
      specialtyId: specGeneralId,
      roomId: roomCons01Id,
      scheduledStart: bahiaTimestamp(todayBa, "09:00"),
      scheduledEnd: bahiaTimestamp(todayBa, "09:30"),
      appointmentType: "FOLLOW_UP",
      status: "CHECKED_IN",
      notesReception: "Check-up clínico anual e avaliação de exames de rotina.",
    },
    {
      id: DEMO_IDS.appointments.todayPedroCheckedIn,
      patientId: DEMO_IDS.patients.pedroHenrique,
      professionalId: drCarlosProfId,
      specialtyId: specAllergyId,
      roomId: roomCons01Id,
      scheduledStart: bahiaTimestamp(todayBa, "09:40"),
      scheduledEnd: bahiaTimestamp(todayBa, "10:20"),
      appointmentType: "FIRST_VISIT",
      status: "CHECKED_IN",
      notesReception:
        "Acompanhado pela mãe (Fernanda). Crise de urticária após exposição acidental.",
    },
    {
      id: DEMO_IDS.appointments.todayAntonioConfirmed,
      patientId: DEMO_IDS.patients.antonioCarlos,
      professionalId: drCarlosProfId,
      specialtyId: specGeneralId,
      roomId: roomCons01Id,
      scheduledStart: bahiaTimestamp(todayBa, "14:00"),
      scheduledEnd: bahiaTimestamp(todayBa, "14:30"),
      appointmentType: "FOLLOW_UP",
      status: "CONFIRMED",
      notesReception: "Prioridade Legal 80+. Confirmado via WhatsApp pela filha Patrícia.",
    },
    {
      id: DEMO_IDS.appointments.todayMariaAllergyScheduled,
      patientId: DEMO_IDS.patients.mariaClara,
      professionalId: drCarlosProfId,
      specialtyId: specAllergyId,
      roomId: roomCons01Id,
      scheduledStart: bahiaTimestamp(todayBa, "15:00"),
      scheduledEnd: bahiaTimestamp(todayBa, "15:40"),
      appointmentType: "EXAM",
      status: "SCHEDULED",
      notesReception:
        "Avaliação alergológica para investigação de hipersensibilidade a analgésicos.",
    },
    // Dra. Mariana Oliveira — Ultrassonografia
    {
      id: DEMO_IDS.appointments.todayCamilaUsgCheckedIn,
      patientId: DEMO_IDS.patients.camilaRibeiro,
      professionalId: draMarianaProfId,
      specialtyId: specUltrasoundId,
      roomId: roomUsg01Id,
      scheduledStart: bahiaTimestamp(todayBa, "09:00"),
      scheduledEnd: bahiaTimestamp(todayBa, "09:30"),
      appointmentType: "EXAM",
      status: "CHECKED_IN",
      notesReception: "Gestante (Prioridade Legal). Ultrassonografia obstétrica com Doppler.",
    },
    {
      id: DEMO_IDS.appointments.todayJulianaUsgConfirmed,
      patientId: DEMO_IDS.patients.julianaMendes,
      professionalId: draMarianaProfId,
      specialtyId: specUltrasoundId,
      roomId: roomUsg01Id,
      scheduledStart: bahiaTimestamp(todayBa, "10:30"),
      scheduledEnd: bahiaTimestamp(todayBa, "11:00"),
      appointmentType: "EXAM",
      status: "CONFIRMED",
      notesReception: "Ultrassonografia de abdome total. Orientada sobre jejum de 8 horas.",
    },
    {
      id: DEMO_IDS.appointments.todayAntonioUsgScheduled,
      patientId: DEMO_IDS.patients.antonioCarlos,
      professionalId: draMarianaProfId,
      specialtyId: specUltrasoundId,
      roomId: roomUsg01Id,
      scheduledStart: bahiaTimestamp(todayBa, "14:30"),
      scheduledEnd: bahiaTimestamp(todayBa, "15:00"),
      appointmentType: "EXAM",
      status: "SCHEDULED",
      notesReception: "Ultrassonografia de vias urinárias e próstata. Prioridade Legal 80+.",
    },
    // Dra. Beatriz Santos — Psicologia
    {
      id: DEMO_IDS.appointments.todayLucasPsiCheckedIn,
      patientId: DEMO_IDS.patients.lucasAlmeida,
      professionalId: draBeatrizProfId,
      specialtyId: specPsychologyId,
      roomId: roomPsi01Id,
      scheduledStart: bahiaTimestamp(todayBa, "08:30"),
      scheduledEnd: bahiaTimestamp(todayBa, "09:20"),
      appointmentType: "FOLLOW_UP",
      status: "CHECKED_IN",
      notesReception: "Sessão 4 de psicoterapia. Utilizar sempre Nome Social: Lucas Almeida.",
    },
    {
      id: DEMO_IDS.appointments.todayJulianaPsiCheckedIn,
      patientId: DEMO_IDS.patients.julianaMendes,
      professionalId: draBeatrizProfId,
      specialtyId: specPsychologyId,
      roomId: roomPsi01Id,
      scheduledStart: bahiaTimestamp(todayBa, "09:30"),
      scheduledEnd: bahiaTimestamp(todayBa, "10:20"),
      appointmentType: "FIRST_VISIT",
      status: "CHECKED_IN",
      notesReception: "Primeira entrevista psicológica — acolhimento inicial.",
    },
    {
      id: DEMO_IDS.appointments.todayRafaelPsiScheduled,
      patientId: DEMO_IDS.patients.rafaelNascimento,
      professionalId: draBeatrizProfId,
      specialtyId: specPsychologyId,
      roomId: roomPsi01Id,
      scheduledStart: bahiaTimestamp(todayBa, "15:00"),
      scheduledEnd: bahiaTimestamp(todayBa, "15:50"),
      appointmentType: "FIRST_VISIT",
      status: "SCHEDULED",
      notesReception: "Avaliação psicológica para manejo de estresse ocupacional.",
    },
    // Historical Completed Appointments
    {
      id: DEMO_IDS.appointments.histAntonioCompleted,
      patientId: DEMO_IDS.patients.antonioCarlos,
      professionalId: drCarlosProfId,
      specialtyId: specGeneralId,
      roomId: roomCons01Id,
      scheduledStart: bahiaTimestamp(hist14DaysAgoBa, "10:00"),
      scheduledEnd: bahiaTimestamp(hist14DaysAgoBa, "10:30"),
      appointmentType: "FOLLOW_UP",
      status: "COMPLETED",
      notesReception: "Consulta de controle da hipertensão arterial (Prioridade Legal 80+).",
    },
    {
      id: DEMO_IDS.appointments.histLucasCompleted,
      patientId: DEMO_IDS.patients.lucasAlmeida,
      professionalId: draBeatrizProfId,
      specialtyId: specPsychologyId,
      roomId: roomPsi01Id,
      scheduledStart: bahiaTimestamp(hist7DaysAgoBa, "08:30"),
      scheduledEnd: bahiaTimestamp(hist7DaysAgoBa, "09:20"),
      appointmentType: "FOLLOW_UP",
      status: "COMPLETED",
      notesReception: "Sessão 3 de acompanhamento psicoterapêutico.",
    },
  ];

  await db
    .insert(appointments)
    .values(
      appointmentSeeds.map((a) => ({
        id: a.id,
        patientId: a.patientId,
        professionalId: a.professionalId,
        specialtyId: a.specialtyId,
        roomId: a.roomId,
        scheduledStart: a.scheduledStart,
        scheduledEnd: a.scheduledEnd,
        appointmentType: a.appointmentType,
        status: a.status,
        notesReception: a.notesReception,
        createdBy: secretaryUserId,
      })),
    )
    .onConflictDoNothing();

  // 5. Encounters (Today's Active Queue + Today's Finished + 2 Historical Finished)
  const encounterSeeds: readonly {
    readonly id: string;
    readonly appointmentId: string;
    readonly patientId: string;
    readonly professionalId: string;
    readonly specialtyId: string;
    readonly roomId: string;
    readonly queueNumber: string;
    readonly priorityLevel: EncounterPriority;
    readonly status: EncounterStatus;
    readonly checkedInAt: Date;
    readonly calledAt: Date | null;
    readonly startedAt: Date | null;
    readonly finishedAt: Date | null;
  }[] = [
    // Today — FINISHED (with signed clinical record, addendum & Receituário PDF)
    {
      id: DEMO_IDS.encounters.todayMarcosFinished,
      appointmentId: DEMO_IDS.appointments.todayMarcosCompleted,
      patientId: DEMO_IDS.patients.marcosVinicius,
      professionalId: drCarlosProfId,
      specialtyId: specGeneralId,
      roomId: roomCons01Id,
      queueNumber: "CG-001",
      priorityLevel: "NORMAL",
      status: "FINISHED",
      checkedInAt: bahiaTimestamp(todayBa, "07:50"),
      calledAt: bahiaTimestamp(todayBa, "08:00"),
      startedAt: bahiaTimestamp(todayBa, "08:02"),
      finishedAt: bahiaTimestamp(todayBa, "08:26"),
    },
    // Today — IN_PROGRESS (Dr. Carlos Clínica Geral — ready to open Prontuário Clínico)
    {
      id: DEMO_IDS.encounters.todayMariaInProgress,
      appointmentId: DEMO_IDS.appointments.todayMariaCheckedIn,
      patientId: DEMO_IDS.patients.mariaClara,
      professionalId: drCarlosProfId,
      specialtyId: specGeneralId,
      roomId: roomCons01Id,
      queueNumber: "CG-002",
      priorityLevel: "NORMAL",
      status: "IN_PROGRESS",
      checkedInAt: bahiaTimestamp(todayBa, "08:22"),
      calledAt: bahiaTimestamp(todayBa, "08:32"),
      startedAt: bahiaTimestamp(todayBa, "08:35"),
      finishedAt: null,
    },
    // Today — WAITING (NORMAL — Dr. Carlos Clínica Geral)
    {
      id: DEMO_IDS.encounters.todayRafaelWaiting,
      appointmentId: DEMO_IDS.appointments.todayRafaelCheckedIn,
      patientId: DEMO_IDS.patients.rafaelNascimento,
      professionalId: drCarlosProfId,
      specialtyId: specGeneralId,
      roomId: roomCons01Id,
      queueNumber: "CG-003",
      priorityLevel: "NORMAL",
      status: "WAITING",
      checkedInAt: bahiaTimestamp(todayBa, "08:50"),
      calledAt: null,
      startedAt: null,
      finishedAt: null,
    },
    // Today — WAITING (URGENT — Dr. Carlos Alergologia)
    {
      id: DEMO_IDS.encounters.todayPedroWaitingUrgent,
      appointmentId: DEMO_IDS.appointments.todayPedroCheckedIn,
      patientId: DEMO_IDS.patients.pedroHenrique,
      professionalId: drCarlosProfId,
      specialtyId: specAllergyId,
      roomId: roomCons01Id,
      queueNumber: "AL-001",
      priorityLevel: "URGENT",
      status: "WAITING",
      checkedInAt: bahiaTimestamp(todayBa, "09:15"),
      calledAt: null,
      startedAt: null,
      finishedAt: null,
    },
    // Today — WAITING (PRIORITY_LEGAL — Dra. Mariana Ultrassonografia)
    {
      id: DEMO_IDS.encounters.todayCamilaWaitingPriority,
      appointmentId: DEMO_IDS.appointments.todayCamilaUsgCheckedIn,
      patientId: DEMO_IDS.patients.camilaRibeiro,
      professionalId: draMarianaProfId,
      specialtyId: specUltrasoundId,
      roomId: roomUsg01Id,
      queueNumber: "US-001",
      priorityLevel: "PRIORITY_LEGAL",
      status: "WAITING",
      checkedInAt: bahiaTimestamp(todayBa, "08:48"),
      calledAt: null,
      startedAt: null,
      finishedAt: null,
    },
    // Today — IN_PROGRESS (Dra. Beatriz Psicologia — ready to open Prontuário Psicológico)
    {
      id: DEMO_IDS.encounters.todayLucasInProgress,
      appointmentId: DEMO_IDS.appointments.todayLucasPsiCheckedIn,
      patientId: DEMO_IDS.patients.lucasAlmeida,
      professionalId: draBeatrizProfId,
      specialtyId: specPsychologyId,
      roomId: roomPsi01Id,
      queueNumber: "PS-001",
      priorityLevel: "NORMAL",
      status: "IN_PROGRESS",
      checkedInAt: bahiaTimestamp(todayBa, "08:25"),
      calledAt: bahiaTimestamp(todayBa, "08:30"),
      startedAt: bahiaTimestamp(todayBa, "08:33"),
      finishedAt: null,
    },
    // Today — CALLED (Dra. Beatriz Psicologia)
    {
      id: DEMO_IDS.encounters.todayJulianaCalled,
      appointmentId: DEMO_IDS.appointments.todayJulianaPsiCheckedIn,
      patientId: DEMO_IDS.patients.julianaMendes,
      professionalId: draBeatrizProfId,
      specialtyId: specPsychologyId,
      roomId: roomPsi01Id,
      queueNumber: "PS-002",
      priorityLevel: "NORMAL",
      status: "CALLED",
      checkedInAt: bahiaTimestamp(todayBa, "09:20"),
      calledAt: bahiaTimestamp(todayBa, "09:31"),
      startedAt: null,
      finishedAt: null,
    },
    // Historical — FINISHED (Antônio Carlos, 14 days ago)
    {
      id: DEMO_IDS.encounters.histAntonioFinished,
      appointmentId: DEMO_IDS.appointments.histAntonioCompleted,
      patientId: DEMO_IDS.patients.antonioCarlos,
      professionalId: drCarlosProfId,
      specialtyId: specGeneralId,
      roomId: roomCons01Id,
      queueNumber: "CG-104",
      priorityLevel: "PRIORITY_LEGAL",
      status: "FINISHED",
      checkedInAt: bahiaTimestamp(hist14DaysAgoBa, "09:45"),
      calledAt: bahiaTimestamp(hist14DaysAgoBa, "10:00"),
      startedAt: bahiaTimestamp(hist14DaysAgoBa, "10:02"),
      finishedAt: bahiaTimestamp(hist14DaysAgoBa, "10:28"),
    },
    // Historical — FINISHED (Lucas Almeida, 7 days ago)
    {
      id: DEMO_IDS.encounters.histLucasFinished,
      appointmentId: DEMO_IDS.appointments.histLucasCompleted,
      patientId: DEMO_IDS.patients.lucasAlmeida,
      professionalId: draBeatrizProfId,
      specialtyId: specPsychologyId,
      roomId: roomPsi01Id,
      queueNumber: "PS-041",
      priorityLevel: "NORMAL",
      status: "FINISHED",
      checkedInAt: bahiaTimestamp(hist7DaysAgoBa, "08:20"),
      calledAt: bahiaTimestamp(hist7DaysAgoBa, "08:30"),
      startedAt: bahiaTimestamp(hist7DaysAgoBa, "08:32"),
      finishedAt: bahiaTimestamp(hist7DaysAgoBa, "09:20"),
    },
  ];

  await db
    .insert(encounters)
    .values(
      encounterSeeds.map((e) => ({
        id: e.id,
        appointmentId: e.appointmentId,
        patientId: e.patientId,
        professionalId: e.professionalId,
        specialtyId: e.specialtyId,
        roomId: e.roomId,
        queueNumber: e.queueNumber,
        priorityLevel: e.priorityLevel,
        status: e.status,
        checkedInAt: e.checkedInAt,
        calledAt: e.calledAt,
        startedAt: e.startedAt,
        finishedAt: e.finishedAt,
        checkedInBy: secretaryUserId,
      })),
    )
    .onConflictDoNothing();
}
