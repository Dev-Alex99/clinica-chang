import { eq } from "drizzle-orm";
import { patients, professionals, users } from "@/db/schema";
import type { DbOrTx } from "@/lib/audit/audit-service";
import type { RenderClinicalDocumentPdfInput } from "./pdf-renderer";

export type RenderPatient = RenderClinicalDocumentPdfInput["patient"];
export type RenderProfessional = RenderClinicalDocumentPdfInput["professional"];

export async function loadRenderPatient(
  dbOrTx: DbOrTx,
  patientId: string,
): Promise<RenderPatient | undefined> {
  const [row] = await dbOrTx
    .select({
      fullName: patients.fullName,
      socialName: patients.socialName,
      cpf: patients.cpf,
      birthDate: patients.birthDate,
      biologicalSex: patients.biologicalSex,
      addressStreet: patients.addressStreet,
      addressNumber: patients.addressNumber,
      addressComplement: patients.addressComplement,
      addressNeighborhood: patients.addressNeighborhood,
      addressCity: patients.addressCity,
      addressUf: patients.addressUf,
      addressCep: patients.addressCep,
    })
    .from(patients)
    .where(eq(patients.id, patientId))
    .limit(1);
  return row;
}

export async function loadRenderProfessional(
  dbOrTx: DbOrTx,
  professionalId: string,
): Promise<RenderProfessional | undefined> {
  const [row] = await dbOrTx
    .select({
      fullName: users.fullName,
      email: users.email,
      phone: users.phone,
      signatureTitlePt: professionals.signatureTitlePt,
      councilType: professionals.councilType,
      councilNumber: professionals.councilNumber,
      councilUf: professionals.councilUf,
      rqeNumber: professionals.rqeNumber,
    })
    .from(professionals)
    .innerJoin(users, eq(professionals.userId, users.id))
    .where(eq(professionals.id, professionalId))
    .limit(1);
  return row;
}
