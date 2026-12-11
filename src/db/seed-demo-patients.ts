import { isValidCns, isValidCpf } from "../lib/validators/br";
import { patientAllergies, patientConditions, patients } from "./schema";
import type { AllergyCategory, AllergySeverity, BiologicalSex, ConditionStatus, RaceColor } from "./schema";
import { DEMO_IDS, getBahiaDateString } from "./seed-demo-ids";
import type { DemoActors } from "./seed-demo-ids";
import type { TenantTx } from "./tenant-scope";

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

/** Demo patients of Salvador/BA with their allergies and conditions. */
export async function seedDemoPatients(db: TenantTx, actors: DemoActors): Promise<void> {
  const { secretaryUserId, drCarlosProfId } = actors;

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
}
