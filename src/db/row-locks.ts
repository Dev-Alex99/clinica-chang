import { eq, sql } from "drizzle-orm";
import { clinicalRecords, encounters, examOrders, immunotherapyCourses, patients } from "./schema";
import type { ClinicalRecord, Encounter, ExamOrder, ImmunotherapyCourse } from "./schema";
import type { TenantTx } from "./tenant-scope";

/**
 * The one lock order of the clinic's write paths. A transaction that needs several of these locks
 * takes them in this order, and only through these helpers, so two transactions can never wait on
 * each other in a cycle (PostgreSQL 40P01, a 500 for one of them):
 *
 *   1. request-level advisory locks: the issuance request's (`lockIssuanceRequest`, documents),
 *      the professional's queue ({@link lockProfessionalQueue}, call-next), the professional's
 *      working hours ({@link lockProfessionalSchedule}) or a clinic catalog
 *      ({@link lockClinicCatalog}, rooms and specialties);
 *   2. the encounter row ({@link lockEncounter}): before changing its status, its triage or its
 *      clinical record's state (sign, close, start of consultation);
 *   3. the clinical record row (`SELECT … FOR UPDATE` in sign and draft save, or
 *      {@link lockClinicalRecord}: before adding, reordering or choosing the images of its report);
 *   4. the encounter's triage row (`lockEncounterTriage`, `recordTriage`), or an immunotherapy
 *      course row ({@link lockImmunotherapyCourse}): before numbering a dose, recording a reaction
 *      to one of its doses or changing the course;
 *   5. the patient row ({@link lockPatient}): before reading and then writing the patient's lists
 *      (medications in use, active problems), so a check-then-insert cannot run twice at once;
 *      also before finding or creating an external result's exam order;
 *   6. the exam order row ({@link lockExamOrder}): before reading its current lab values and
 *      writing new ones or changing its status (spec 04, D4);
 *   7. the patient's allergy rows `FOR SHARE` (`buildAnaphylaxisPlan`, documents): read last, after
 *      the issuance's encounter `FOR SHARE` (level 2), so an allergy being changed is waited for and
 *      read as committed. An allergy's writer (`updatePatientAllergy`) locks that one row `FOR UPDATE`
 *      and takes no other lock after it.
 *
 * A transaction may skip levels, never go back up one. The row locks are `FOR NO KEY UPDATE`: they
 * serialize the writers but not the foreign-key checks (`FOR KEY SHARE`) of rows that reference the
 * locked one, which a transaction may already hold when it takes the lock. The two `FOR SHARE`
 * reads (the issuance's encounter at level 2, the allergies at level 7) block writers of those rows
 * only, and sit at their level like any other lock.
 */

/** Only this module holds it, so only {@link lockEncounter} mints a {@link LockedEncounter}. */
const LOCK_PROOF: unique symbol = Symbol("LockedEncounter");

/**
 * Proof that this transaction holds the encounter row `FOR UPDATE` (level 2). The writes that must
 * come after it (the triage lock, a status change) take one as a parameter, so a path that skipped
 * the encounter lock does not compile. Its private field makes the type nominal.
 */
export class LockedEncounter {
  readonly #row: Encounter;

  constructor(proof: typeof LOCK_PROOF, row: Encounter) {
    if (proof !== LOCK_PROOF) {
      throw new Error("A LockedEncounter is only made by lockEncounter");
    }
    this.#row = row;
  }

  /** The row as read under the lock. */
  get row(): Encounter {
    return this.#row;
  }
}

/** Level 2: locks the encounter row `FOR UPDATE`; `null` when it is not visible in this clinic. */
export async function lockEncounter(
  tx: TenantTx,
  encounterId: string,
): Promise<LockedEncounter | null> {
  const [row] = await tx
    .select()
    .from(encounters)
    .where(eq(encounters.id, encounterId))
    .for("no key update")
    .limit(1);
  return row === undefined ? null : new LockedEncounter(LOCK_PROOF, row);
}

/** Level 5: serializes the writes to one patient's lists (medications, problems). */
export async function lockPatient(tx: TenantTx, patientId: string): Promise<void> {
  await tx
    .select({ id: patients.id })
    .from(patients)
    .where(eq(patients.id, patientId))
    .for("no key update");
}

/** Level 6: locks the exam order row; `null` when it is not visible in this clinic. */
export async function lockExamOrder(tx: TenantTx, examOrderId: string): Promise<ExamOrder | null> {
  const [row] = await tx
    .select()
    .from(examOrders)
    .where(eq(examOrders.id, examOrderId))
    .for("no key update")
    .limit(1);
  return row ?? null;
}

/**
 * Level 1: serializes calling the next patient for one professional, so two concurrent closes see
 * each other's call and never call two patients for one doctor.
 */
export async function lockProfessionalQueue(tx: TenantTx, professionalId: string): Promise<void> {
  await tx.execute(
    sql`SELECT pg_advisory_xact_lock(hashtextextended(${`call-next:${tx.__tenant}:${professionalId}`}, 0))`,
  );
}

/**
 * Level 1: serializes saving one professional's working hours, which reads the windows in force
 * and then writes the new version (`saveScheduleVersion`), with retiring one of its windows
 * (`retireScheduleWindow`).
 */
export async function lockProfessionalSchedule(
  tx: TenantTx,
  professionalId: string,
): Promise<void> {
  await tx.execute(
    sql`SELECT pg_advisory_xact_lock(hashtextextended(${`schedule:${tx.__tenant}:${professionalId}`}, 0))`,
  );
}

/**
 * Level 1: serializes adding or renaming one clinic's rooms or specialties. Their names are unique
 * case-insensitively, a rule the service checks and no index enforces.
 */
export async function lockClinicCatalog(
  tx: TenantTx,
  catalog: "rooms" | "specialties",
): Promise<void> {
  await tx.execute(
    sql`SELECT pg_advisory_xact_lock(hashtextextended(${`catalog:${tx.__tenant}:${catalog}`}, 0))`,
  );
}

/**
 * Level 4: locks an immunotherapy course row, serializing its doses (their numbers), the reactions
 * to them and the course's own changes (spec 04, D7). `null` when it is not visible in this clinic.
 */
export async function lockImmunotherapyCourse(
  tx: TenantTx,
  courseId: string,
): Promise<ImmunotherapyCourse | null> {
  const [row] = await tx
    .select()
    .from(immunotherapyCourses)
    .where(eq(immunotherapyCourses.id, courseId))
    .for("no key update")
    .limit(1);
  return row ?? null;
}

/**
 * Level 3: locks a clinical record row, serializing the images of its report (their positions and
 * the choice for the PDF) with each other and with the signature that freezes them (spec 04, D8).
 * `null` when it is not visible in this clinic.
 */
export async function lockClinicalRecord(
  tx: TenantTx,
  clinicalRecordId: string,
): Promise<ClinicalRecord | null> {
  const [row] = await tx
    .select()
    .from(clinicalRecords)
    .where(eq(clinicalRecords.id, clinicalRecordId))
    .for("no key update")
    .limit(1);
  return row ?? null;
}
