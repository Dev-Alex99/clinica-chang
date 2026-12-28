import { eq } from "drizzle-orm";
import { generateUuidV7 } from "@/db/uuid";
import { psychologyRecords } from "@/db/schema";
import {
  cancelPayment,
  createOrUpdateServicePrice,
  createPayment,
  exportDailyCashflowCsv,
  generatePaymentReceiptPdf,
  listDailyPayments,
  listServicePrices,
} from "@/lib/finance/finance-service";
import { listMyPatients } from "@/lib/patients/my-patients-service";
import { exportPatientIntegralProntuarioPdf } from "@/lib/patients/prontuario-export";
import { exportPatientIntegralProntuarioJson } from "@/lib/patients/prontuario-export-json";
import { createPatient, getPatientById, updatePatient } from "@/lib/patients/patient-service";
import { searchPatients } from "@/lib/patients/patient-search";
import { runAsPsychologist } from "@/lib/psychology/psychologist-scope";
import { getPsychologyCarryOver } from "@/lib/psychology/psychology-carry-over";
import {
  addPsychologyAddendum,
  createPsychologyRecord,
  getPsychologyRecordById,
  listPatientPsychologyRecords,
  signPsychologyRecord,
  updatePsychologyRecord,
} from "@/lib/psychology/psychology-service";
import { PROBE_CLIENT_META as META } from "../service-probe";
import type { ServiceProbe } from "../service-probe";

/** Patients and their export, psychology records, and finance. */
export const PATIENT_PROBES: readonly ServiceProbe[] = [
  {
    operation: searchPatients,
    scenario: "searches by the other clinic's patient name",
    expect: "noLeak",
    run: (w) => searchPatients(w.scope, w.actors.secretary, { q: w.targetTag }, META),
  },
  {
    operation: listMyPatients,
    scenario: "lists the doctor's attended patients, searching the other clinic's name",
    expect: "noLeak",
    run: (w) => listMyPatients(w.scope, w.actors.doctor, { period: "90", q: w.targetTag }, META),
  },
  {
    operation: listMyPatients,
    scenario: "lists the psychologist's attended patients",
    expect: "noLeak",
    run: (w) => listMyPatients(w.scope, w.actors.psychologist, { period: "90" }, META),
  },
  {
    operation: getPatientById,
    scenario: "reads the other clinic's patient",
    expect: "notFound",
    run: (w) => getPatientById(w.scope, w.actors.secretary, w.target.patientId, META),
  },
  {
    operation: createPatient,
    scenario: "registers a patient of its own",
    expect: "noLeak",
    withoutPositiveControl: "a new patient has no reference to any other row",
    run: (w) =>
      createPatient(
        w.scope,
        w.actors.secretary,
        {
          fullName: "Paciente Novo Sonda",
          birthDate: "1992-02-02",
          biologicalSex: "MALE",
          motherName: "Mãe Sonda",
          phone: "71993334444",
        },
        META,
      ),
  },
  {
    operation: updatePatient,
    scenario: "renames the other clinic's patient",
    expect: "notFound",
    run: (w) =>
      updatePatient(
        w.scope,
        w.actors.secretary,
        w.target.patientId,
        { fullName: "Nome Alterado" },
        META,
      ),
  },
  {
    operation: exportPatientIntegralProntuarioPdf,
    scenario: "exports the other clinic's patient record",
    expect: "notFound",
    run: (w) =>
      exportPatientIntegralProntuarioPdf(w.scope, w.actors.doctor, w.target.patientId, META),
  },
  {
    operation: exportPatientIntegralProntuarioJson,
    scenario: "exports the other clinic's patient record as structured JSON",
    expect: "notFound",
    run: (w) =>
      exportPatientIntegralProntuarioJson(w.scope, w.actors.doctor, w.target.patientId, META),
  },
  {
    operation: listPatientPsychologyRecords,
    scenario: "lists the psychology records of the other clinic's patient",
    expect: "notFound",
    run: (w) =>
      listPatientPsychologyRecords(w.scope, w.actors.psychologist, w.target.patientId, META),
  },
  {
    operation: getPsychologyRecordById,
    scenario: "reads the other clinic's psychology record",
    expect: "notFound",
    run: (w) =>
      getPsychologyRecordById(w.scope, w.actors.psychologist, w.target.psychologyRecordId, META),
  },
  {
    operation: createPsychologyRecord,
    scenario: "writes a record for the other clinic's patient and encounter",
    expect: "notFound",
    run: (w) =>
      createPsychologyRecord(
        w.scope,
        w.actors.psychologist,
        w.target.patientId,
        {
          encounterId: w.target.psychologyEncounterId,
          content: { schemaVersion: 1, demandOrComplaint: "Sonda", sessionEvolution: "Sonda" },
        },
        META,
      ),
  },
  {
    operation: updatePsychologyRecord,
    scenario: "edits the other clinic's psychology record",
    expect: "notFound",
    run: (w) =>
      updatePsychologyRecord(
        w.scope,
        w.actors.psychologist,
        w.target.psychologyRecordId,
        { multidisciplinarySummary: "Sonda" },
        META,
      ),
  },
  {
    operation: signPsychologyRecord,
    scenario: "signs the other clinic's psychology record",
    expect: "notFound",
    run: (w) =>
      signPsychologyRecord(w.scope, w.actors.psychologist, w.target.psychologyRecordId, META),
  },
  {
    operation: addPsychologyAddendum,
    scenario: "appends to the other clinic's psychology record",
    expect: "notFound",
    run: (w) =>
      addPsychologyAddendum(
        w.scope,
        w.actors.psychologist,
        w.target.psychologyRecordId,
        { content: "Sonda" },
        META,
      ),
  },
  {
    operation: getPsychologyCarryOver,
    scenario: "reads the previous session focus for the other clinic's psychology encounter",
    expect: "notFound",
    run: (w) =>
      getPsychologyCarryOver(w.scope, w.actors.psychologist, w.target.psychologyEncounterId, META),
  },
  {
    operation: runAsPsychologist,
    scenario: "acts as the other clinic's psychologist and reads her record",
    expect: "noLeak",
    run: (w) =>
      runAsPsychologist(w.scope, w.target.psychologistProfessionalId, (tx) =>
        tx
          .select()
          .from(psychologyRecords)
          .where(eq(psychologyRecords.id, w.target.psychologyRecordId)),
      ),
  },
  {
    operation: listServicePrices,
    scenario: "lists the price table",
    expect: "noLeak",
    run: (w) => listServicePrices(w.scope, w.actors.admin),
  },
  {
    operation: createOrUpdateServicePrice,
    scenario: "updates the other clinic's price",
    expect: "notFound",
    run: (w) =>
      createOrUpdateServicePrice(
        w.scope,
        w.actors.admin,
        { id: w.target.servicePriceId, name: "Consulta Sonda", amountCents: 100 },
        META,
      ),
  },
  {
    operation: createOrUpdateServicePrice,
    scenario: "prices a service of the other clinic's specialty",
    expect: "notFound",
    run: (w) =>
      createOrUpdateServicePrice(
        w.scope,
        w.actors.admin,
        { name: "Consulta Sonda", specialtyId: w.target.specialtyId, amountCents: 100 },
        META,
      ),
  },
  {
    operation: listDailyPayments,
    scenario: "lists today's payments",
    expect: "noLeak",
    run: (w) => listDailyPayments(w.scope, w.actors.secretary, { date: w.today }),
  },
  {
    operation: createPayment,
    scenario: "charges the other clinic's patient",
    expect: "notFound",
    run: (w) =>
      createPayment(
        w.scope,
        w.actors.secretary,
        {
          idempotencyKey: generateUuidV7(),
          patientId: w.target.patientId,
          serviceName: "Consulta Sonda",
          amountCents: 100,
          paymentMethod: "PIX",
        },
        META,
      ),
  },
  {
    operation: createPayment,
    scenario: "charges its own patient against the other clinic's appointment and encounter",
    expect: "notFound",
    run: (w) =>
      createPayment(
        w.scope,
        w.actors.secretary,
        {
          idempotencyKey: generateUuidV7(),
          patientId: w.own.patientId,
          appointmentId: w.target.appointmentId,
          encounterId: w.target.encounterId,
          serviceName: "Consulta Sonda",
          amountCents: 100,
          paymentMethod: "PIX",
        },
        META,
      ),
  },
  {
    operation: cancelPayment,
    scenario: "cancels the other clinic's payment",
    expect: "notFound",
    run: (w) =>
      cancelPayment(
        w.scope,
        w.actors.admin,
        w.target.paymentId,
        { reason: "Sonda de isolamento" },
        META,
      ),
  },
  {
    operation: exportDailyCashflowCsv,
    scenario: "exports today's cash flow",
    expect: "noLeak",
    run: (w) => exportDailyCashflowCsv(w.scope, w.actors.admin, { date: w.today }, META),
  },
  {
    operation: generatePaymentReceiptPdf,
    scenario: "prints the other clinic's receipt",
    expect: "notFound",
    run: (w) => generatePaymentReceiptPdf(w.scope, w.actors.secretary, w.target.paymentId, META),
  },
];
