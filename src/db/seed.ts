import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { eq, sql } from "drizzle-orm";
import { hashPassword } from "../lib/auth/password";
import { computeSha256Hex, encryptPsychologyPayload } from "../lib/psychology/crypto";
import { isValidCns, isValidCpf } from "../lib/validators/br";
import { closeDbPool, getDb } from "./index";
import {
  appointments,
  auditLogs,
  ciap2Codes,
  cid10Codes,
  clinicalDocuments,
  clinicalRecordAddendums,
  clinicalRecords,
  encounters,
  patientAllergies,
  patientConditions,
  patients,
  professionalSpecialties,
  professionals,
  psychologyRecords,
  rooms,
  specialties,
  userRoles,
  users,
} from "./schema";
import type {
  AllergyCategory,
  AllergySeverity,
  AppointmentStatus,
  AppointmentType,
  BiologicalSex,
  ConditionStatus,
  CouncilType,
  EncounterPriority,
  EncounterStatus,
  RaceColor,
  RecordDomain,
  RoomType,
  UserRole,
} from "./schema";

/**
 * Loads missing environment variables from a local `.env` file when running standalone via `tsx`.
 */
function loadLocalEnvIfNeeded(): void {
  if (process.env.DATABASE_URL !== undefined) {
    return;
  }

  const envPath = resolve(process.cwd(), ".env");
  if (!existsSync(envPath)) {
    return;
  }

  const lines = readFileSync(envPath, "utf8").split(/\r?\n/);
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (line.length === 0 || line.startsWith("#")) {
      continue;
    }

    const eqIndex = line.indexOf("=");
    if (eqIndex <= 0) {
      continue;
    }

    const key = line.slice(0, eqIndex).trim();
    const value = line.slice(eqIndex + 1).trim();
    if (process.env[key] === undefined) {
      process.env[key] = value;
    }
  }
}

interface SpecialtySeed {
  readonly code: string;
  readonly namePt: string;
  readonly recordDomain: RecordDomain;
  readonly payloadSchemaKey: string;
  readonly defaultDurationMin: number;
}

const SPECIALTY_SEEDS: readonly SpecialtySeed[] = [
  {
    code: "GENERAL_MEDICINE",
    namePt: "Clínica Geral",
    recordDomain: "MEDICAL",
    payloadSchemaKey: "general_medicine_v1",
    defaultDurationMin: 30,
  },
  {
    code: "PSYCHOLOGY",
    namePt: "Psicologia",
    recordDomain: "PSYCHOLOGY",
    payloadSchemaKey: "psychology_v1",
    defaultDurationMin: 50,
  },
  {
    code: "ALLERGY_IMMUNOLOGY",
    namePt: "Alergologia e Imunologia",
    recordDomain: "MEDICAL",
    payloadSchemaKey: "allergy_immunology_v1",
    defaultDurationMin: 40,
  },
  {
    code: "ULTRASOUND",
    namePt: "Ultrassonografia",
    recordDomain: "MEDICAL",
    payloadSchemaKey: "ultrasound_v1",
    defaultDurationMin: 30,
  },
];

interface RoomSeed {
  readonly code: string;
  readonly namePt: string;
  readonly roomType: RoomType;
}

const ROOM_SEEDS: readonly RoomSeed[] = [
  { code: "CONS-01", namePt: "Consultório 1", roomType: "GENERAL" },
  { code: "CONS-02", namePt: "Consultório 2", roomType: "GENERAL" },
  { code: "PSI-01", namePt: "Consultório 3 - Psicologia", roomType: "PSYCHOLOGY" },
  { code: "USG-01", namePt: "Sala de Ultrassom", roomType: "ULTRASOUND" },
];

interface Cid10Seed {
  readonly code: string;
  readonly descriptionPt: string;
  readonly category: string;
}

const CID10_SEEDS: readonly Cid10Seed[] = [
  // Primary Care (Bahia)
  { code: "I10", descriptionPt: "Hipertensão essencial (primária)", category: "I10" },
  { code: "E11.9", descriptionPt: "Diabetes mellitus não-insulino-dependente - sem complicações", category: "E11" },
  { code: "E78.5", descriptionPt: "Hiperlipidemia não especificada", category: "E78" },
  { code: "J06.9", descriptionPt: "Infecção aguda das vias aéreas superiores não especificada", category: "J06" },
  { code: "A90", descriptionPt: "Dengue (dengue clássico)", category: "A90" },
  { code: "A92.0", descriptionPt: "Febre de Chikungunya", category: "A92" },
  { code: "N39.0", descriptionPt: "Infecção do trato urinário de localização não especificada", category: "N39" },
  { code: "K29.7", descriptionPt: "Gastrite não especificada", category: "K29" },
  { code: "M54.5", descriptionPt: "Dor lombar baixa", category: "M54" },
  { code: "R51", descriptionPt: "Cefaleia", category: "R51" },
  { code: "Z00.0", descriptionPt: "Exame médico geral", category: "Z00" },
  // Allergy & Immunology
  { code: "J30.4", descriptionPt: "Rinite alérgica não especificada", category: "J30" },
  { code: "J45.0", descriptionPt: "Asma predominantemente alérgica", category: "J45" },
  { code: "L20.9", descriptionPt: "Dermatite atópica não especificada", category: "L20" },
  { code: "L50.0", descriptionPt: "Urticária alérgica", category: "L50" },
  { code: "T78.2", descriptionPt: "Choque anafilático não especificado", category: "T78" },
  { code: "T78.4", descriptionPt: "Alergia não especificada", category: "T78" },
  { code: "H10.1", descriptionPt: "Conjuntivite aguda atópica", category: "H10" },
  // Psychology
  { code: "F41.1", descriptionPt: "Ansiedade generalizada", category: "F41" },
  { code: "F32.1", descriptionPt: "Episódio depressivo moderado", category: "F32" },
  { code: "F43.2", descriptionPt: "Transtornos de adaptação", category: "F43" },
  { code: "F51.0", descriptionPt: "Insônia não-orgânica", category: "F51" },
  { code: "Z73.0", descriptionPt: "Esgotamento (Burnout)", category: "Z73" },
  // Ultrasound & Diagnostics
  { code: "K76.0", descriptionPt: "Degeneração gordurosa do fígado (esteatose hepática)", category: "K76" },
  { code: "K80.2", descriptionPt: "Calculose da vesícula biliar sem colecistite", category: "K80" },
  { code: "N20.0", descriptionPt: "Calculose do rim", category: "N20" },
  { code: "E04.1", descriptionPt: "Nódulo tireoidiano único não-tóxico", category: "E04" },
  { code: "R10.4", descriptionPt: "Outras dores abdominais e as não especificadas", category: "R10" },
  { code: "Z34.9", descriptionPt: "Supervisão de gravidez normal não especificada", category: "Z34" },
];

interface Ciap2Seed {
  readonly code: string;
  readonly descriptionPt: string;
  readonly chapter: string;
  readonly component: number;
}

const CIAP2_SEEDS: readonly Ciap2Seed[] = [
  // Primary Care
  { code: "K86", descriptionPt: "Hipertensão sem complicações", chapter: "K", component: 7 },
  { code: "T90", descriptionPt: "Diabetes não-insulino-dependente", chapter: "T", component: 7 },
  { code: "R74", descriptionPt: "Infecção aguda do aparelho respiratório superior", chapter: "R", component: 7 },
  { code: "A77", descriptionPt: "Outras doenças virais (inclui dengue/arboviroses)", chapter: "A", component: 7 },
  { code: "U71", descriptionPt: "Cistite / outra infecção urinária", chapter: "U", component: 7 },
  { code: "D02", descriptionPt: "Dor de estômago / epigástrica", chapter: "D", component: 1 },
  { code: "L03", descriptionPt: "Sinais/sintomas da região lombar", chapter: "L", component: 1 },
  { code: "N01", descriptionPt: "Cefaleia", chapter: "N", component: 1 },
  { code: "A98", descriptionPt: "Medicina preventiva / manutenção da saúde", chapter: "A", component: 6 },
  // Allergy & Immunology
  { code: "R97", descriptionPt: "Rinite alérgica", chapter: "R", component: 7 },
  { code: "R96", descriptionPt: "Asma", chapter: "R", component: 7 },
  { code: "S87", descriptionPt: "Dermatite / eczema atópico", chapter: "S", component: 7 },
  { code: "S98", descriptionPt: "Urticária", chapter: "S", component: 7 },
  { code: "A92", descriptionPt: "Alergia / reação alérgica NE", chapter: "A", component: 7 },
  // Psychology
  { code: "P01", descriptionPt: "Sensação de ansiedade / nervosismo / tensão", chapter: "P", component: 1 },
  { code: "P74", descriptionPt: "Distúrbio ansioso / estado de ansiedade", chapter: "P", component: 7 },
  { code: "P76", descriptionPt: "Perturbações depressivas", chapter: "P", component: 7 },
  { code: "P06", descriptionPt: "Perturbação do sono", chapter: "P", component: 1 },
  { code: "P02", descriptionPt: "Reação aguda ao estresse", chapter: "P", component: 1 },
  // Ultrasound & Diagnostics
  { code: "D01", descriptionPt: "Dor abdominal generalizada / cólicas", chapter: "D", component: 1 },
  { code: "W78", descriptionPt: "Gravidez", chapter: "W", component: 7 },
];

interface DevStaffSeed {
  readonly email: string;
  readonly fullName: string;
  readonly phone: string;
  readonly devPassword: string;
  readonly roles: readonly UserRole[];
  readonly professional?: {
    readonly councilType: CouncilType;
    readonly councilNumber: string;
    readonly councilUf: string;
    readonly rqeNumber?: string;
    readonly cboCode: string;
    readonly defaultRoomCode: string;
    readonly signatureTitlePt: string;
    readonly specialties: readonly { readonly code: string; readonly isPrimary: boolean }[];
  };
}

// DEV-ONLY credentials — NEVER used in production (guarded by NODE_ENV !== "production").
const DEV_STAFF_SEEDS: readonly DevStaffSeed[] = [
  {
    email: "admin.medico@clinicachang.local",
    fullName: "Dr. Carlos Chang",
    phone: "71999990001",
    devPassword: "DevOnly!AdminDoctor2026",
    roles: ["ADMIN", "DOCTOR"],
    professional: {
      councilType: "CRM",
      councilNumber: "12345",
      councilUf: "BA",
      rqeNumber: "9876",
      cboCode: "225125",
      defaultRoomCode: "CONS-01",
      signatureTitlePt: "Dr. Carlos Chang — CRM-BA 12345 | RQE 9876",
      specialties: [
        { code: "GENERAL_MEDICINE", isPrimary: true },
        { code: "ALLERGY_IMMUNOLOGY", isPrimary: false },
      ],
    },
  },
  {
    email: "medico.usg@clinicachang.local",
    fullName: "Dra. Mariana Oliveira",
    phone: "71999990002",
    devPassword: "DevOnly!Doctor2026",
    roles: ["DOCTOR"],
    professional: {
      councilType: "CRM",
      councilNumber: "23456",
      councilUf: "BA",
      cboCode: "225320",
      defaultRoomCode: "USG-01",
      signatureTitlePt: "Dra. Mariana Oliveira — CRM-BA 23456",
      specialties: [
        { code: "ULTRASOUND", isPrimary: true },
        { code: "GENERAL_MEDICINE", isPrimary: false },
      ],
    },
  },
  {
    email: "psicologa@clinicachang.local",
    fullName: "Dra. Beatriz Santos",
    phone: "71999990003",
    devPassword: "DevOnly!Psychologist2026",
    roles: ["PSYCHOLOGIST"],
    professional: {
      councilType: "CRP",
      councilNumber: "03/15432",
      councilUf: "BA",
      cboCode: "251510",
      defaultRoomCode: "PSI-01",
      signatureTitlePt: "Dra. Beatriz Santos — CRP 03/15432",
      specialties: [{ code: "PSYCHOLOGY", isPrimary: true }],
    },
  },
  {
    email: "secretaria@clinicachang.local",
    fullName: "Juliana Ferreira",
    phone: "71999990004",
    devPassword: "DevOnly!Secretary2026",
    roles: ["SECRETARY"],
  },
];

function buildValidCpf(base9: string): string {
  if (!/^\d{9}$/.test(base9)) {
    throw new Error(`Invalid CPF base9: ${base9}`);
  }

  let firstSum = 0;
  for (let i = 0; i < 9; i += 1) {
    firstSum += (base9.charCodeAt(i) - 48) * (10 - i);
  }
  const firstRemainder = (firstSum * 10) % 11;
  const d1 = firstRemainder === 10 ? 0 : firstRemainder;

  const base10 = `${base9}${d1}`;
  let secondSum = 0;
  for (let i = 0; i < 10; i += 1) {
    secondSum += (base10.charCodeAt(i) - 48) * (11 - i);
  }
  const secondRemainder = (secondSum * 10) % 11;
  const d2 = secondRemainder === 10 ? 0 : secondRemainder;

  const cpf = `${base10}${d2}`;
  if (!isValidCpf(cpf)) {
    throw new Error(`Generated invalid CPF from base9=${base9}: ${cpf}`);
  }
  return cpf;
}

function buildValidCns(pis11: string): string {
  if (!/^[12]\d{10}$/.test(pis11)) {
    throw new Error(`Invalid CNS base11 (must start with 1 or 2): ${pis11}`);
  }

  let sum = 0;
  for (let i = 0; i < 11; i += 1) {
    sum += (pis11.charCodeAt(i) - 48) * (15 - i);
  }

  const remainder = sum % 11;
  let dv = 11 - remainder;
  if (dv === 11) {
    dv = 0;
  }

  const cns =
    dv === 10
      ? `${pis11}001${11 - ((sum + 2) % 11)}`
      : `${pis11}000${dv}`;

  if (!isValidCns(cns)) {
    throw new Error(`Generated invalid CNS from pis11=${pis11}: ${cns}`);
  }
  return cns;
}

function getBahiaDateString(daysOffset = 0): string {
  const target = new Date(Date.now() + daysOffset * 24 * 60 * 60 * 1000);
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Bahia",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(target);
}

function bahiaTimestamp(dateStr: string, hhmm: string): Date {
  return new Date(`${dateStr}T${hhmm}:00-03:00`);
}

// Deterministic UUIDs for idempotent DEV-ONLY demo records (never seeded in production).
const DEMO_IDS = {
  patients: {
    mariaClara: "10000000-0000-4000-8000-000000000001",
    antonioCarlos: "10000000-0000-4000-8000-000000000002",
    lucasAlmeida: "10000000-0000-4000-8000-000000000003",
    pedroHenrique: "10000000-0000-4000-8000-000000000004",
    camilaRibeiro: "10000000-0000-4000-8000-000000000005",
    rafaelNascimento: "10000000-0000-4000-8000-000000000006",
    julianaMendes: "10000000-0000-4000-8000-000000000007",
    marcosVinicius: "10000000-0000-4000-8000-000000000008",
  },
  allergies: {
    mariaDipirona: "11000000-0000-4000-8000-000000000001",
    antonioPenicilina: "11000000-0000-4000-8000-000000000002",
    pedroCamarao: "11000000-0000-4000-8000-000000000003",
    pedroPoeira: "11000000-0000-4000-8000-000000000004",
  },
  conditions: {
    antonioHipertensao: "12000000-0000-4000-8000-000000000001",
    pedroRinite: "12000000-0000-4000-8000-000000000002",
    camilaGravidez: "12000000-0000-4000-8000-000000000003",
    marcosHipertensao: "12000000-0000-4000-8000-000000000004",
  },
  appointments: {
    todayMarcosCompleted: "20000000-0000-4000-8000-000000000001",
    todayMariaCheckedIn: "20000000-0000-4000-8000-000000000002",
    todayRafaelCheckedIn: "20000000-0000-4000-8000-000000000003",
    todayPedroCheckedIn: "20000000-0000-4000-8000-000000000004",
    todayAntonioConfirmed: "20000000-0000-4000-8000-000000000005",
    todayMariaAllergyScheduled: "20000000-0000-4000-8000-000000000006",
    todayCamilaUsgCheckedIn: "20000000-0000-4000-8000-000000000007",
    todayJulianaUsgConfirmed: "20000000-0000-4000-8000-000000000008",
    todayAntonioUsgScheduled: "20000000-0000-4000-8000-000000000009",
    todayLucasPsiCheckedIn: "20000000-0000-4000-8000-000000000010",
    todayJulianaPsiCheckedIn: "20000000-0000-4000-8000-000000000011",
    todayRafaelPsiScheduled: "20000000-0000-4000-8000-000000000012",
    histAntonioCompleted: "20000000-0000-4000-8000-000000000013",
    histLucasCompleted: "20000000-0000-4000-8000-000000000014",
  },
  encounters: {
    todayMarcosFinished: "30000000-0000-4000-8000-000000000001",
    todayMariaInProgress: "30000000-0000-4000-8000-000000000002",
    todayRafaelWaiting: "30000000-0000-4000-8000-000000000003",
    todayPedroWaitingUrgent: "30000000-0000-4000-8000-000000000004",
    todayCamilaWaitingPriority: "30000000-0000-4000-8000-000000000005",
    todayLucasInProgress: "30000000-0000-4000-8000-000000000006",
    todayJulianaCalled: "30000000-0000-4000-8000-000000000007",
    histAntonioFinished: "30000000-0000-4000-8000-000000000008",
    histLucasFinished: "30000000-0000-4000-8000-000000000009",
  },
  clinicalRecords: {
    todayMarcosSigned: "40000000-0000-4000-8000-000000000001",
    histAntonioSigned: "40000000-0000-4000-8000-000000000002",
  },
  addendums: {
    todayMarcosAddendum: "41000000-0000-4000-8000-000000000001",
  },
  clinicalDocuments: {
    todayMarcosPrescription: "42000000-0000-4000-8000-000000000001",
  },
  psychologyRecords: {
    histLucasSigned: "50000000-0000-4000-8000-000000000001",
  },
  auditLogs: {
    patientCreated: "60000000-0000-4000-8000-000000000001",
    appointmentCreated: "60000000-0000-4000-8000-000000000002",
    encounterCheckedIn: "60000000-0000-4000-8000-000000000003",
    allergyRecorded: "60000000-0000-4000-8000-000000000004",
    clinicalRecordSigned: "60000000-0000-4000-8000-000000000005",
    addendumCreated: "60000000-0000-4000-8000-000000000006",
    documentCreated: "60000000-0000-4000-8000-000000000007",
    psychologyRecordSigned: "60000000-0000-4000-8000-000000000008",
  },
} as const;

interface DemoPatientSeed {
  readonly id: string;
  readonly cpf: string;
  readonly cns: string | null;
  readonly fullName: string;
  readonly socialName?: string;
  readonly birthDate: string;
  readonly biologicalSex: BiologicalSex;
  readonly genderIdentity?: string;
  readonly raceColor: RaceColor;
  readonly motherName: string;
  readonly maritalStatus: string;
  readonly occupation: string;
  readonly phone: string;
  readonly email: string;
  readonly addressCep: string;
  readonly addressStreet: string;
  readonly addressNumber: string;
  readonly addressComplement?: string;
  readonly addressNeighborhood: string;
  readonly guardianName?: string;
  readonly guardianCpf?: string;
  readonly guardianRelationship?: string;
  readonly emergencyContactName: string;
  readonly emergencyContactPhone: string;
}

const DEMO_PATIENT_SEEDS: readonly DemoPatientSeed[] = [
  {
    id: DEMO_IDS.patients.mariaClara,
    cpf: buildValidCpf("142583690"),
    cns: buildValidCns("12045678901"),
    fullName: "Maria Clara Souza Santos",
    birthDate: "1988-04-17",
    biologicalSex: "FEMALE",
    raceColor: "PARDA",
    motherName: "Rosângela Souza Santos",
    maritalStatus: "CASADA",
    occupation: "Administradora",
    phone: "71991234501",
    email: "maria.clara@exemplo.ba.br",
    addressCep: "41810011",
    addressStreet: "Rua Ceará",
    addressNumber: "412",
    addressComplement: "Apto 604",
    addressNeighborhood: "Pituba",
    emergencyContactName: "Thiago Santos",
    emergencyContactPhone: "71991234599",
  },
  {
    id: DEMO_IDS.patients.antonioCarlos,
    cpf: buildValidCpf("235891407"),
    cns: buildValidCns("13579246802"),
    fullName: "Antônio Carlos Pereira Lima",
    birthDate: "1944-03-12",
    biologicalSex: "MALE",
    raceColor: "PRETA",
    motherName: "Maria José Pereira Lima",
    maritalStatus: "VIUVO",
    occupation: "Aposentado",
    phone: "71992345602",
    email: "antonio.lima@exemplo.ba.br",
    addressCep: "40140130",
    addressStreet: "Avenida Oceânica",
    addressNumber: "1280",
    addressComplement: "Apto 302",
    addressNeighborhood: "Barra",
    emergencyContactName: "Patrícia Pereira Lima (Filha)",
    emergencyContactPhone: "71992345688",
  },
  {
    id: DEMO_IDS.patients.lucasAlmeida,
    cpf: buildValidCpf("389124650"),
    cns: buildValidCns("20134567893"),
    fullName: "Luana Almeida Costa",
    socialName: "Lucas Almeida",
    birthDate: "1999-09-22",
    biologicalSex: "FEMALE",
    genderIdentity: "Homem trans",
    raceColor: "PARDA",
    motherName: "Sônia Maria Almeida Costa",
    maritalStatus: "SOLTEIRO",
    occupation: "Designer Gráfico",
    phone: "71993456703",
    email: "lucas.almeida@exemplo.ba.br",
    addressCep: "41940450",
    addressStreet: "Rua Fonte do Boi",
    addressNumber: "215",
    addressComplement: "Apto 201",
    addressNeighborhood: "Rio Vermelho",
    emergencyContactName: "Sônia Almeida",
    emergencyContactPhone: "71993456777",
  },
  {
    id: DEMO_IDS.patients.pedroHenrique,
    cpf: buildValidCpf("471205938"),
    cns: buildValidCns("21456789014"),
    fullName: "Pedro Henrique Oliveira Rocha",
    birthDate: "2017-05-14",
    biologicalSex: "MALE",
    raceColor: "PARDA",
    motherName: "Fernanda Oliveira Rocha",
    maritalStatus: "SOLTEIRO",
    occupation: "Estudante",
    phone: "71994567804",
    email: "fernanda.rocha@exemplo.ba.br",
    addressCep: "41815200",
    addressStreet: "Avenida Antônio Carlos Magalhães",
    addressNumber: "890",
    addressComplement: "Bloco B, Apto 1102",
    addressNeighborhood: "Itaigara",
    guardianName: "Fernanda Oliveira Rocha",
    guardianCpf: buildValidCpf("512904386"),
    guardianRelationship: "Mãe",
    emergencyContactName: "Fernanda Oliveira Rocha",
    emergencyContactPhone: "71994567804",
  },
  {
    id: DEMO_IDS.patients.camilaRibeiro,
    cpf: buildValidCpf("624718305"),
    cns: buildValidCns("14890123455"),
    fullName: "Camila Ribeiro Mascarenhas",
    birthDate: "1997-02-08",
    biologicalSex: "FEMALE",
    raceColor: "PARDA",
    motherName: "Cláudia Ribeiro Mascarenhas",
    maritalStatus: "CASADA",
    occupation: "Enfermeira",
    phone: "71995678905",
    email: "camila.mascarenhas@exemplo.ba.br",
    addressCep: "40285001",
    addressStreet: "Avenida Dom João VI",
    addressNumber: "650",
    addressComplement: "Casa 04",
    addressNeighborhood: "Brotas",
    emergencyContactName: "Bruno Mascarenhas",
    emergencyContactPhone: "71995678966",
  },
  {
    id: DEMO_IDS.patients.rafaelNascimento,
    cpf: buildValidCpf("739412860"),
    cns: buildValidCns("15901234566"),
    fullName: "Rafael Nascimento Silva",
    birthDate: "1985-11-03",
    biologicalSex: "MALE",
    raceColor: "PRETA",
    motherName: "Edilene Nascimento Silva",
    maritalStatus: "CASADO",
    occupation: "Engenheiro Civil",
    phone: "71996789006",
    email: "rafael.nascimento@exemplo.ba.br",
    addressCep: "40150000",
    addressStreet: "Rua da Graça",
    addressNumber: "320",
    addressComplement: "Apto 801",
    addressNeighborhood: "Graça",
    emergencyContactName: "Larissa Silva",
    emergencyContactPhone: "71996789055",
  },
  {
    id: DEMO_IDS.patients.julianaMendes,
    cpf: buildValidCpf("846209173"),
    cns: null,
    fullName: "Juliana Mendes Carvalho",
    birthDate: "1992-07-25",
    biologicalSex: "FEMALE",
    raceColor: "BRANCA",
    motherName: "Lúcia Mendes Carvalho",
    maritalStatus: "SOLTEIRA",
    occupation: "Arquiteta",
    phone: "71997890107",
    email: "juliana.carvalho@exemplo.ba.br",
    addressCep: "41820021",
    addressStreet: "Alameda das Espatódeas",
    addressNumber: "540",
    addressComplement: "Apto 1203",
    addressNeighborhood: "Caminho das Árvores",
    emergencyContactName: "Lúcia Carvalho",
    emergencyContactPhone: "71997890144",
  },
  {
    id: DEMO_IDS.patients.marcosVinicius,
    cpf: buildValidCpf("951734280"),
    cns: buildValidCns("16234567897"),
    fullName: "Marcos Vinícius Santana",
    birthDate: "1978-01-19",
    biologicalSex: "MALE",
    raceColor: "PARDA",
    motherName: "Ana Lúcia Santana",
    maritalStatus: "CASADO",
    occupation: "Professor Universitário",
    phone: "71998901208",
    email: "marcos.santana@exemplo.ba.br",
    addressCep: "40170110",
    addressStreet: "Avenida Adhemar de Barros",
    addressNumber: "198",
    addressComplement: "Apto 502",
    addressNeighborhood: "Ondina",
    emergencyContactName: "Renata Santana",
    emergencyContactPhone: "71998901233",
  },
];

interface DevDemoContext {
  readonly specialtyByCode: ReadonlyMap<string, string>;
  readonly roomByCode: ReadonlyMap<string, string>;
  readonly userIdByEmail: ReadonlyMap<string, string>;
  readonly profIdByEmail: ReadonlyMap<string, string>;
}

function requireMapId(map: ReadonlyMap<string, string>, key: string, label: string): string {
  const id = map.get(key);
  if (id === undefined) {
    throw new Error(`Missing required ${label} in seed context: ${key}`);
  }
  return id;
}

async function seedDevDemoData(ctx: DevDemoContext): Promise<void> {
  const db = getDb();

  const secretaryUserId = requireMapId(
    ctx.userIdByEmail,
    "secretaria@clinicachang.local",
    "secretary user",
  );
  const drCarlosUserId = requireMapId(
    ctx.userIdByEmail,
    "admin.medico@clinicachang.local",
    "Dr. Carlos user",
  );
  const draBeatrizUserId = requireMapId(
    ctx.userIdByEmail,
    "psicologa@clinicachang.local",
    "Dra. Beatriz user",
  );

  const drCarlosProfId = requireMapId(
    ctx.profIdByEmail,
    "admin.medico@clinicachang.local",
    "Dr. Carlos professional",
  );
  const draMarianaProfId = requireMapId(
    ctx.profIdByEmail,
    "medico.usg@clinicachang.local",
    "Dra. Mariana professional",
  );
  const draBeatrizProfId = requireMapId(
    ctx.profIdByEmail,
    "psicologa@clinicachang.local",
    "Dra. Beatriz professional",
  );

  const specGeneralId = requireMapId(ctx.specialtyByCode, "GENERAL_MEDICINE", "specialty");
  const specAllergyId = requireMapId(ctx.specialtyByCode, "ALLERGY_IMMUNOLOGY", "specialty");
  const specUltrasoundId = requireMapId(ctx.specialtyByCode, "ULTRASOUND", "specialty");
  const specPsychologyId = requireMapId(ctx.specialtyByCode, "PSYCHOLOGY", "specialty");

  const roomCons01Id = requireMapId(ctx.roomByCode, "CONS-01", "room");
  const roomUsg01Id = requireMapId(ctx.roomByCode, "USG-01", "room");
  const roomPsi01Id = requireMapId(ctx.roomByCode, "PSI-01", "room");

  // 1. Patients (Salvador/BA, IBGE 2927408, verified CPFs and CNS)
  for (const p of DEMO_PATIENT_SEEDS) {
    if (!isValidCpf(p.cpf)) {
      throw new Error(`Invalid demo patient CPF for ${p.fullName}`);
    }
    if (p.cns !== null && !isValidCns(p.cns)) {
      throw new Error(`Invalid demo patient CNS for ${p.fullName}`);
    }
    if (p.guardianCpf !== undefined && !isValidCpf(p.guardianCpf)) {
      throw new Error(`Invalid demo guardian CPF for ${p.fullName}`);
    }
  }

  await db
    .insert(patients)
    .values(
      DEMO_PATIENT_SEEDS.map((p) => ({
        id: p.id,
        cpf: p.cpf,
        cns: p.cns,
        fullName: p.fullName,
        socialName: p.socialName ?? null,
        birthDate: p.birthDate,
        biologicalSex: p.biologicalSex,
        genderIdentity: p.genderIdentity ?? null,
        raceColor: p.raceColor,
        motherName: p.motherName,
        nationalityCode: "BRA",
        maritalStatus: p.maritalStatus,
        occupation: p.occupation,
        phone: p.phone,
        phoneIsWhatsapp: true,
        email: p.email,
        addressCep: p.addressCep,
        addressStreet: p.addressStreet,
        addressNumber: p.addressNumber,
        addressComplement: p.addressComplement ?? null,
        addressNeighborhood: p.addressNeighborhood,
        addressCity: "Salvador",
        addressIbgeCode: "2927408",
        addressUf: "BA",
        guardianName: p.guardianName ?? null,
        guardianCpf: p.guardianCpf ?? null,
        guardianRelationship: p.guardianRelationship ?? null,
        emergencyContactName: p.emergencyContactName,
        emergencyContactPhone: p.emergencyContactPhone,
        isActive: true,
        createdBy: secretaryUserId,
      })),
    )
    .onConflictDoNothing();

  // 2. Patient Allergies
  const allergySeeds: readonly {
    readonly id: string;
    readonly patientId: string;
    readonly category: AllergyCategory;
    readonly substance: string;
    readonly reaction: string;
    readonly severity: AllergySeverity;
  }[] = [
    {
      id: DEMO_IDS.allergies.mariaDipirona,
      patientId: DEMO_IDS.patients.mariaClara,
      category: "MEDICATION",
      substance: "Dipirona",
      reaction: "Angioedema labial e urticária generalizada após uso oral",
      severity: "SEVERE",
    },
    {
      id: DEMO_IDS.allergies.antonioPenicilina,
      patientId: DEMO_IDS.patients.antonioCarlos,
      category: "MEDICATION",
      substance: "Penicilina",
      reaction: "Broncoespasmo e rash cutâneo difuso após antibioticoterapia",
      severity: "SEVERE",
    },
    {
      id: DEMO_IDS.allergies.pedroCamarao,
      patientId: DEMO_IDS.patients.pedroHenrique,
      category: "FOOD",
      substance: "Camarão",
      reaction: "Urticária aguda e edema periorbital após ingestão de frutos do mar",
      severity: "SEVERE",
    },
    {
      id: DEMO_IDS.allergies.pedroPoeira,
      patientId: DEMO_IDS.patients.pedroHenrique,
      category: "ENVIRONMENTAL",
      substance: "Poeira doméstica (ácaros)",
      reaction: "Rinite alérgica persistente, prurido nasal e espirros em salva",
      severity: "MODERATE",
    },
  ];

  await db
    .insert(patientAllergies)
    .values(
      allergySeeds.map((a) => ({
        id: a.id,
        patientId: a.patientId,
        category: a.category,
        substance: a.substance,
        reaction: a.reaction,
        severity: a.severity,
        status: "ACTIVE" as const,
        recordedBy: drCarlosProfId,
      })),
    )
    .onConflictDoNothing();

  // 3. Patient Conditions
  const conditionSeeds: readonly {
    readonly id: string;
    readonly patientId: string;
    readonly cid10Code: string;
    readonly ciap2Code: string;
    readonly description: string;
    readonly clinicalStatus: ConditionStatus;
    readonly onsetDate: string;
    readonly notes: string;
  }[] = [
    {
      id: DEMO_IDS.conditions.antonioHipertensao,
      patientId: DEMO_IDS.patients.antonioCarlos,
      cid10Code: "I10",
      ciap2Code: "K86",
      description: "Hipertensão arterial sistêmica essencial",
      clinicalStatus: "ACTIVE",
      onsetDate: "2012-06-01",
      notes: "Em uso regular de Losartana 50mg 1x/dia e Anlodipino 5mg 1x/dia.",
    },
    {
      id: DEMO_IDS.conditions.pedroRinite,
      patientId: DEMO_IDS.patients.pedroHenrique,
      cid10Code: "J30.4",
      ciap2Code: "R97",
      description: "Rinite alérgica persistente moderada",
      clinicalStatus: "ACTIVE",
      onsetDate: "2023-03-10",
      notes: "Piora em períodos chuvosos em Salvador e exposição a poeira.",
    },
    {
      id: DEMO_IDS.conditions.camilaGravidez,
      patientId: DEMO_IDS.patients.camilaRibeiro,
      cid10Code: "Z34.9",
      ciap2Code: "W78",
      description: "Gestação de risco habitual (24 semanas)",
      clinicalStatus: "ACTIVE",
      onsetDate: getBahiaDateString(-168),
      notes: "Pré-natal regular. Agendada para ultrassonografia obstétrica morfológica.",
    },
    {
      id: DEMO_IDS.conditions.marcosHipertensao,
      patientId: DEMO_IDS.patients.marcosVinicius,
      cid10Code: "I10",
      ciap2Code: "K86",
      description: "Hipertensão arterial sistêmica estágio 1",
      clinicalStatus: "ACTIVE",
      onsetDate: "2024-02-15",
      notes: "Bom controle pressórico com acompanhamento semestral.",
    },
  ];

  await db
    .insert(patientConditions)
    .values(
      conditionSeeds.map((c) => ({
        id: c.id,
        patientId: c.patientId,
        cid10Code: c.cid10Code,
        ciap2Code: c.ciap2Code,
        description: c.description,
        clinicalStatus: c.clinicalStatus,
        onsetDate: c.onsetDate,
        notes: c.notes,
        recordedBy: drCarlosProfId,
      })),
    )
    .onConflictDoNothing();

  // 4. Appointments (Today in America/Bahia + 2 historical completed visits)
  const todayBa = getBahiaDateString(0);
  const hist14DaysAgoBa = getBahiaDateString(-14);
  const hist7DaysAgoBa = getBahiaDateString(-7);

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
      notesReception: "Acompanhado pela mãe (Fernanda). Crise de urticária após exposição acidental.",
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
      notesReception: "Avaliação alergológica para investigação de hipersensibilidade a analgésicos.",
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

  // 6. Signed Clinical Records (Today's Marcos Vinícius + Historical Antônio Carlos)
  const marcosVitals = {
    bpSystolic: 128,
    bpDiastolic: 82,
    heartRate: 72,
    temperatureC: 36.5,
    spo2: 98,
    weightKg: 79.4,
    heightCm: 176,
  };
  const marcosPayload = {
    specialty: "CLINICA_GERAL" as const,
    schemaVersion: 1 as const,
    vitals: marcosVitals,
    physicalExam:
      "Bom estado geral, corado, hidratado, acianótico. Ausculta cardíaca com RCR em 2T, BNF sem sopros. Ausculta pulmonar com MV presente bilateralmente sem ruídos adventícios. Abdome plano, flácido, indolor à palpação.",
    followUpDays: 90,
  };
  const marcosSubjective =
    "Paciente comparece para consulta de retorno da hipertensão arterial sistêmica. Refere adesão regular ao tratamento, boa disposição, sem cefaleia, dor torácica ou dispneia. Realiza caminhadas 4x por semana na orla de Ondina.";
  const marcosObjective =
    "PA 128x82 mmHg (MSE sentado), FC 72 bpm, SpO2 98%, peso 79,4 kg. Exames laboratoriais recentes: glicemia de jejum 92 mg/dL, creatinina 0,9 mg/dL, potássio 4,3 mEq/L, LDL 108 mg/dL.";
  const marcosAssessment =
    "Hipertensão arterial sistêmica essencial (CID-10 I10) adequadamente controlada em monoterapia.";
  const marcosPlan =
    "Manter Losartana Potássica 50 mg 1 comprimido ao dia pela manhã. Reforçadas orientações de dieta hipossódica e atividade física regular. Emitido receituário de uso contínuo e retorno programado em 90 dias.";
  const marcosSignedAt = bahiaTimestamp(todayBa, "08:25");
  const marcosHash = computeSha256Hex(
    JSON.stringify({
      id: DEMO_IDS.clinicalRecords.todayMarcosSigned,
      encounterId: DEMO_IDS.encounters.todayMarcosFinished,
      subjective: marcosSubjective,
      objective: marcosObjective,
      assessment: marcosAssessment,
      plan: marcosPlan,
      primaryCid10Code: "I10",
      specialtyPayload: marcosPayload,
    }),
  );

  const antonioVitals = {
    bpSystolic: 138,
    bpDiastolic: 84,
    heartRate: 68,
    temperatureC: 36.3,
    spo2: 97,
    weightKg: 71.2,
    heightCm: 169,
  };
  const antonioPayload = {
    specialty: "CLINICA_GERAL" as const,
    schemaVersion: 1 as const,
    vitals: antonioVitals,
    physicalExam:
      "Idoso lúcido, orientado, eupneico em ar ambiente. Ausculta cardíaca regular em 2T sem sopros audíveis. Membros inferiores sem edema ou empastamento de panturrilhas.",
    followUpDays: 14,
  };
  const antonioSubjective =
    "Paciente de 82 anos acompanhado pela filha para revisão pressórica. Nega tonturas, síncope ou dispneia aos esforços habituais. Relata alergia conhecida a Penicilina.";
  const antonioObjective =
    "PA 138x84 mmHg, FC 68 bpm, SpO2 97%, peso 71,2 kg. Sem hipotensão ortostática aferida em consultório.";
  const antonioAssessment =
    "Hipertensão essencial (I10) em controle satisfatório para faixa etária (80+).";
  const antonioPlan =
    "Mantida terapia atual (Losartana 50 mg + Anlodipino 5 mg). Solicitada ultrassonografia de vias urinárias e retorno em 14 dias com mapa residencial de PA.";
  const antonioSignedAt = bahiaTimestamp(hist14DaysAgoBa, "10:27");
  const antonioHash = computeSha256Hex(
    JSON.stringify({
      id: DEMO_IDS.clinicalRecords.histAntonioSigned,
      encounterId: DEMO_IDS.encounters.histAntonioFinished,
      subjective: antonioSubjective,
      objective: antonioObjective,
      assessment: antonioAssessment,
      plan: antonioPlan,
      primaryCid10Code: "I10",
      specialtyPayload: antonioPayload,
    }),
  );

  await db
    .insert(clinicalRecords)
    .values([
      {
        id: DEMO_IDS.clinicalRecords.todayMarcosSigned,
        encounterId: DEMO_IDS.encounters.todayMarcosFinished,
        patientId: DEMO_IDS.patients.marcosVinicius,
        professionalId: drCarlosProfId,
        specialtyId: specGeneralId,
        subjective: marcosSubjective,
        objective: marcosObjective,
        assessment: marcosAssessment,
        plan: marcosPlan,
        vitalSigns: marcosVitals,
        primaryCid10Code: "I10",
        secondaryCid10Codes: ["Z00.0"],
        ciap2Codes: ["K86"],
        schemaVersion: "general_medicine_v1",
        specialtyPayload: marcosPayload,
        status: "SIGNED",
        signedAt: marcosSignedAt,
        contentHash: marcosHash,
        createdAt: bahiaTimestamp(todayBa, "08:05"),
        updatedAt: marcosSignedAt,
      },
      {
        id: DEMO_IDS.clinicalRecords.histAntonioSigned,
        encounterId: DEMO_IDS.encounters.histAntonioFinished,
        patientId: DEMO_IDS.patients.antonioCarlos,
        professionalId: drCarlosProfId,
        specialtyId: specGeneralId,
        subjective: antonioSubjective,
        objective: antonioObjective,
        assessment: antonioAssessment,
        plan: antonioPlan,
        vitalSigns: antonioVitals,
        primaryCid10Code: "I10",
        secondaryCid10Codes: [],
        ciap2Codes: ["K86"],
        schemaVersion: "general_medicine_v1",
        specialtyPayload: antonioPayload,
        status: "SIGNED",
        signedAt: antonioSignedAt,
        contentHash: antonioHash,
        createdAt: bahiaTimestamp(hist14DaysAgoBa, "10:05"),
        updatedAt: antonioSignedAt,
      },
    ])
    .onConflictDoNothing();

  // 7. Clinical Record Addendum (Today's Marcos Vinícius signed record)
  const addendumReason = "Complementação de orientação sobre MRPA";
  const addendumContent =
    "Paciente orientou-se na recepção quanto ao registro de Monitorização Residencial da Pressão Arterial (MRPA) por 5 dias antes do retorno em 90 dias, trazendo as aferições matinais e noturnas.";
  const addendumHash = computeSha256Hex(
    JSON.stringify({
      clinicalRecordId: DEMO_IDS.clinicalRecords.todayMarcosSigned,
      authorProfessionalId: drCarlosProfId,
      reason: addendumReason,
      content: addendumContent,
    }),
  );

  await db
    .insert(clinicalRecordAddendums)
    .values({
      id: DEMO_IDS.addendums.todayMarcosAddendum,
      clinicalRecordId: DEMO_IDS.clinicalRecords.todayMarcosSigned,
      authorProfessionalId: drCarlosProfId,
      reason: addendumReason,
      content: addendumContent,
      contentHash: addendumHash,
      createdAt: bahiaTimestamp(todayBa, "08:28"),
    })
    .onConflictDoNothing();

  // 8. Clinical Document (Receituário PDF ready to open for today's finished encounter)
  const prescriptionPayload = {
    schemaVersion: 1 as const,
    title: "Receituário de Uso Contínuo",
    body: "Uso oral contínuo conforme orientação médica. Não interromper o uso sem avaliação prévia.",
    releasedForReception: true,
    items: [
      {
        medication: "Losartana Potássica 50 mg",
        dosage: "1 comprimido",
        frequency: "1x ao dia (pela manhã)",
        duration: "Uso contínuo (90 dias)",
        instructions: "Tomar sempre no mesmo horário, com ou sem alimentos.",
      },
    ],
    observations:
      "Manter dieta com baixo teor de sódio, hidratação adequada e prática regular de atividade física.",
  };

  await db
    .insert(clinicalDocuments)
    .values({
      id: DEMO_IDS.clinicalDocuments.todayMarcosPrescription,
      encounterId: DEMO_IDS.encounters.todayMarcosFinished,
      patientId: DEMO_IDS.patients.marcosVinicius,
      professionalId: drCarlosProfId,
      documentType: "PRESCRIPTION",
      payload: prescriptionPayload,
      verificationCode: "CC-DEMO-2026-RX01",
      pdfStorageKey: null,
      pdfSha256: null,
      issuedAt: bahiaTimestamp(todayBa, "08:26"),
    })
    .onConflictDoNothing();

  // 9. Historical Encrypted Psychology Record (Lucas Almeida, 7 days ago, AES-256-GCM)
  const psychologySessionPayload = {
    schemaVersion: 1 as const,
    sessionNumber: 3,
    demandOrComplaint:
      "Ansiedade antecipatória relacionada a transições profissionais e busca por maior assertividade no ambiente de trabalho.",
    sessionEvolution:
      "Paciente compareceu pontualmente à sessão 3. Relatou semana mais estável após aplicar o registro de pensamentos automáticos combinado na sessão anterior. Conseguiu estabelecer limites saudáveis em duas demandas profissionais sem elevação intensa de sintomas ansiosos. Discurso organizado, afeto congruente e boa vinculação terapêutica.",
    therapeuticPlan:
      "Psicoterapia semanal com abordagem cognitivo-comportamental focada em regulação emocional, reestruturação cognitiva e treino de habilidades sociais.",
    interventions:
      "Revisão do diário de pensamentos automáticos, psicoeducação sobre ciclo da ansiedade antecipatória e ensaio comportamental de comunicação assertiva.",
    riskAssessment: "Sem ideação suicida ou sinais de autoagressão. Rede de apoio familiar preservada.",
    nextSessionFocus:
      "Aprofundar estratégias de manejo de sobrecarga e avaliar resposta ao treino de assertividade na rotina profissional.",
  };
  const encryptedPsychology = encryptPsychologyPayload(JSON.stringify(psychologySessionPayload));
  const psychologySignedAt = bahiaTimestamp(hist7DaysAgoBa, "09:20");
  const psychologyHash = computeSha256Hex(
    JSON.stringify({
      id: DEMO_IDS.psychologyRecords.histLucasSigned,
      encounterId: DEMO_IDS.encounters.histLucasFinished,
      sessionNumber: 3,
      payload: psychologySessionPayload,
    }),
  );

  await db
    .insert(psychologyRecords)
    .values({
      id: DEMO_IDS.psychologyRecords.histLucasSigned,
      encounterId: DEMO_IDS.encounters.histLucasFinished,
      patientId: DEMO_IDS.patients.lucasAlmeida,
      psychologistId: draBeatrizProfId,
      sessionNumber: 3,
      encryptedPayload: encryptedPsychology.ciphertext,
      encryptionIv: encryptedPsychology.iv,
      encryptionAuthTag: encryptedPsychology.authTag,
      encryptionKeyId: encryptedPsychology.keyId,
      multidisciplinarySummary:
        "Paciente em acompanhamento psicoterapêutico semanal regular, boa adesão ao processo e evolução clínica favorável.",
      status: "SIGNED",
      signedAt: psychologySignedAt,
      contentHash: psychologyHash,
      createdAt: bahiaTimestamp(hist7DaysAgoBa, "08:35"),
      updatedAt: psychologySignedAt,
    })
    .onConflictDoNothing();

  // 10. Audit Logs (Append-only LGPD trail for /admin Registro de Atividades)
  await db
    .insert(auditLogs)
    .values([
      {
        id: DEMO_IDS.auditLogs.patientCreated,
        actorId: secretaryUserId,
        actorRole: "SECRETARY",
        action: "PATIENT_CREATED",
        resourceType: "PATIENT",
        resourceId: DEMO_IDS.patients.mariaClara,
        patientId: DEMO_IDS.patients.mariaClara,
        ipAddress: "127.0.0.1",
        userAgent: "ClinicaChang-DevSeed/1.0",
        metadata: { source: "dev_seed", city: "Salvador-BA" },
        createdAt: bahiaTimestamp(hist14DaysAgoBa, "09:30"),
      },
      {
        id: DEMO_IDS.auditLogs.psychologyRecordSigned,
        actorId: draBeatrizUserId,
        actorRole: "PSYCHOLOGIST",
        action: "PSYCHOLOGY_RECORD_SIGNED",
        resourceType: "PSYCHOLOGY_RECORD",
        resourceId: DEMO_IDS.psychologyRecords.histLucasSigned,
        patientId: DEMO_IDS.patients.lucasAlmeida,
        ipAddress: "127.0.0.1",
        userAgent: "ClinicaChang-DevSeed/1.0",
        metadata: { sessionNumber: 3, encryptionKeyId: encryptedPsychology.keyId },
        createdAt: psychologySignedAt,
      },
      {
        id: DEMO_IDS.auditLogs.appointmentCreated,
        actorId: secretaryUserId,
        actorRole: "SECRETARY",
        action: "APPOINTMENT_CREATE",
        resourceType: "APPOINTMENT",
        resourceId: DEMO_IDS.appointments.todayMariaCheckedIn,
        patientId: DEMO_IDS.patients.mariaClara,
        ipAddress: "127.0.0.1",
        userAgent: "ClinicaChang-DevSeed/1.0",
        metadata: { specialty: "GENERAL_MEDICINE" },
        createdAt: bahiaTimestamp(todayBa, "07:45"),
      },
      {
        id: DEMO_IDS.auditLogs.encounterCheckedIn,
        actorId: secretaryUserId,
        actorRole: "SECRETARY",
        action: "ENCOUNTER_CHECK_IN",
        resourceType: "ENCOUNTER",
        resourceId: DEMO_IDS.encounters.todayCamilaWaitingPriority,
        patientId: DEMO_IDS.patients.camilaRibeiro,
        ipAddress: "127.0.0.1",
        userAgent: "ClinicaChang-DevSeed/1.0",
        metadata: { queueNumber: "US-001", priorityLevel: "PRIORITY_LEGAL" },
        createdAt: bahiaTimestamp(todayBa, "08:48"),
      },
      {
        id: DEMO_IDS.auditLogs.allergyRecorded,
        actorId: drCarlosUserId,
        actorRole: "DOCTOR",
        action: "PATIENT_ALLERGY_CREATED",
        resourceType: "PATIENT_ALLERGY",
        resourceId: DEMO_IDS.allergies.mariaDipirona,
        patientId: DEMO_IDS.patients.mariaClara,
        ipAddress: "127.0.0.1",
        userAgent: "ClinicaChang-DevSeed/1.0",
        metadata: { category: "MEDICATION", severity: "SEVERE" },
        createdAt: bahiaTimestamp(todayBa, "08:10"),
      },
      {
        id: DEMO_IDS.auditLogs.clinicalRecordSigned,
        actorId: drCarlosUserId,
        actorRole: "DOCTOR",
        action: "CLINICAL_RECORD_SIGNED",
        resourceType: "CLINICAL_RECORD",
        resourceId: DEMO_IDS.clinicalRecords.todayMarcosSigned,
        patientId: DEMO_IDS.patients.marcosVinicius,
        ipAddress: "127.0.0.1",
        userAgent: "ClinicaChang-DevSeed/1.0",
        metadata: { schemaVersion: "general_medicine_v1", primaryCid10Code: "I10" },
        createdAt: marcosSignedAt,
      },
      {
        id: DEMO_IDS.auditLogs.documentCreated,
        actorId: drCarlosUserId,
        actorRole: "DOCTOR",
        action: "DOCUMENT_CREATED",
        resourceType: "CLINICAL_DOCUMENT",
        resourceId: DEMO_IDS.clinicalDocuments.todayMarcosPrescription,
        patientId: DEMO_IDS.patients.marcosVinicius,
        ipAddress: "127.0.0.1",
        userAgent: "ClinicaChang-DevSeed/1.0",
        metadata: { documentType: "PRESCRIPTION", verificationCode: "CC-DEMO-2026-RX01" },
        createdAt: bahiaTimestamp(todayBa, "08:26"),
      },
      {
        id: DEMO_IDS.auditLogs.addendumCreated,
        actorId: drCarlosUserId,
        actorRole: "DOCTOR",
        action: "CLINICAL_ADDENDUM_CREATED",
        resourceType: "CLINICAL_RECORD_ADDENDUM",
        resourceId: DEMO_IDS.addendums.todayMarcosAddendum,
        patientId: DEMO_IDS.patients.marcosVinicius,
        ipAddress: "127.0.0.1",
        userAgent: "ClinicaChang-DevSeed/1.0",
        metadata: { clinicalRecordId: DEMO_IDS.clinicalRecords.todayMarcosSigned },
        createdAt: bahiaTimestamp(todayBa, "08:28"),
      },
    ])
    .onConflictDoNothing();
}

async function countRows(tableName: string): Promise<number> {
  const db = getDb();
  const result = await db.execute<{ count: string }>(
    sql.raw(`SELECT COUNT(*)::text AS count FROM "${tableName}"`),
  );
  const firstRow = result.rows[0];
  return firstRow !== undefined ? Number(firstRow.count) : 0;
}

async function seed(): Promise<void> {
  loadLocalEnvIfNeeded();
  const db = getDb();

  // 1. Specialties
  await db
    .insert(specialties)
    .values(
      SPECIALTY_SEEDS.map((item) => ({
        code: item.code,
        namePt: item.namePt,
        recordDomain: item.recordDomain,
        payloadSchemaKey: item.payloadSchemaKey,
        defaultDurationMin: item.defaultDurationMin,
      })),
    )
    .onConflictDoNothing({ target: specialties.code });

  // 2. Rooms
  await db
    .insert(rooms)
    .values(
      ROOM_SEEDS.map((item) => ({
        code: item.code,
        namePt: item.namePt,
        roomType: item.roomType,
      })),
    )
    .onConflictDoNothing({ target: rooms.code });

  // 3. CID-10 & CIAP-2 Reference Catalogs
  await db
    .insert(cid10Codes)
    .values(
      CID10_SEEDS.map((item) => ({
        code: item.code,
        descriptionPt: item.descriptionPt,
        category: item.category,
      })),
    )
    .onConflictDoNothing({ target: cid10Codes.code });

  await db
    .insert(ciap2Codes)
    .values(
      CIAP2_SEEDS.map((item) => ({
        code: item.code,
        descriptionPt: item.descriptionPt,
        chapter: item.chapter,
        component: item.component,
      })),
    )
    .onConflictDoNothing({ target: ciap2Codes.code });

  // 4. Dev-only sample clinic staff & realistic Bahian demo data (strictly skipped in production)
  const isProduction = process.env.NODE_ENV === "production";
  if (!isProduction) {
    const allSpecialties = await db.select().from(specialties);
    const specialtyByCode = new Map(allSpecialties.map((row) => [row.code, row.id]));

    const allRooms = await db.select().from(rooms);
    const roomByCode = new Map(allRooms.map((row) => [row.code, row.id]));

    const userIdByEmail = new Map<string, string>();
    const profIdByEmail = new Map<string, string>();

    for (const staff of DEV_STAFF_SEEDS) {
      const passwordHash = await hashPassword(staff.devPassword);

      await db
        .insert(users)
        .values({
          email: staff.email,
          passwordHash,
          fullName: staff.fullName,
          phone: staff.phone,
        })
        .onConflictDoUpdate({
          target: users.email,
          set: {
            passwordHash,
            updatedAt: new Date(),
          },
        });

      const [userRow] = await db
        .select({ id: users.id })
        .from(users)
        .where(eq(users.email, staff.email))
        .limit(1);

      if (userRow === undefined) {
        throw new Error(`Expected seeded user not found: ${staff.email}`);
      }
      userIdByEmail.set(staff.email, userRow.id);

      for (const role of staff.roles) {
        await db
          .insert(userRoles)
          .values({
            userId: userRow.id,
            role,
          })
          .onConflictDoNothing({ target: [userRoles.userId, userRoles.role] });
      }

      if (staff.professional !== undefined) {
        const defaultRoomId = roomByCode.get(staff.professional.defaultRoomCode) ?? null;

        await db
          .insert(professionals)
          .values({
            userId: userRow.id,
            councilType: staff.professional.councilType,
            councilNumber: staff.professional.councilNumber,
            councilUf: staff.professional.councilUf,
            rqeNumber: staff.professional.rqeNumber ?? null,
            cboCode: staff.professional.cboCode,
            defaultRoomId,
            signatureTitlePt: staff.professional.signatureTitlePt,
          })
          .onConflictDoNothing({ target: professionals.userId });

        const [profRow] = await db
          .select({ id: professionals.id })
          .from(professionals)
          .where(eq(professionals.userId, userRow.id))
          .limit(1);

        if (profRow === undefined) {
          throw new Error(`Expected seeded professional not found for user: ${staff.email}`);
        }
        profIdByEmail.set(staff.email, profRow.id);

        for (const spec of staff.professional.specialties) {
          const specialtyId = specialtyByCode.get(spec.code);
          if (specialtyId === undefined) {
            throw new Error(`Unknown specialty code in seed: ${spec.code}`);
          }

          await db
            .insert(professionalSpecialties)
            .values({
              professionalId: profRow.id,
              specialtyId,
              isPrimary: spec.isPrimary,
            })
            .onConflictDoNothing({
              target: [
                professionalSpecialties.professionalId,
                professionalSpecialties.specialtyId,
              ],
            });
        }
      }
    }

    await seedDevDemoData({
      specialtyByCode,
      roomByCode,
      userIdByEmail,
      profIdByEmail,
    });
  }

  const counts = {
    specialties: await countRows("specialties"),
    rooms: await countRows("rooms"),
    cid10_codes: await countRows("cid10_codes"),
    ciap2_codes: await countRows("ciap2_codes"),
    users: await countRows("users"),
    user_roles: await countRows("user_roles"),
    professionals: await countRows("professionals"),
    professional_specialties: await countRows("professional_specialties"),
    patients: await countRows("patients"),
    patient_allergies: await countRows("patient_allergies"),
    patient_conditions: await countRows("patient_conditions"),
    appointments: await countRows("appointments"),
    encounters: await countRows("encounters"),
    clinical_records: await countRows("clinical_records"),
    clinical_record_addendums: await countRows("clinical_record_addendums"),
    clinical_documents: await countRows("clinical_documents"),
    psychology_records: await countRows("psychology_records"),
    audit_logs: await countRows("audit_logs"),
  };

  process.stdout.write(
    `Clínica Chang seed completed (env=${process.env.NODE_ENV ?? "development"}): ${JSON.stringify(counts)}\n`,
  );
}

seed()
  .catch((error: unknown) => {
    const message = error instanceof Error ? error.message : "Unknown seed error";
    process.stderr.write(`Seed failed: ${message}\n`);
    process.exitCode = 1;
  })
  .finally(async () => {
    await closeDbPool();
  });
