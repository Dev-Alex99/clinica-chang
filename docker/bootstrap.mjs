import { randomBytes, scrypt } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Pool } from "pg";

const SCRYPT_ALGORITHM = "scrypt";
const SCRYPT_COST = 16_384;
const SCRYPT_BLOCK_SIZE = 8;
const SCRYPT_PARALLELIZATION = 1;
const SCRYPT_KEY_LENGTH = 64;
const SALT_BYTE_LENGTH = 16;
const SCRYPT_MAXMEM = 64 * 1024 * 1024;

const SPECIALTY_SEEDS = [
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

const ROOM_SEEDS = [
  { code: "CONS-01", namePt: "Consultório 1", roomType: "GENERAL" },
  { code: "CONS-02", namePt: "Consultório 2", roomType: "GENERAL" },
  { code: "PSI-01", namePt: "Consultório 3 - Psicologia", roomType: "PSYCHOLOGY" },
  { code: "USG-01", namePt: "Sala de Ultrassom", roomType: "ULTRASOUND" },
];

const CATALOG_PATH = join(
  dirname(fileURLToPath(import.meta.url)),
  "cid-ciap-catalog.json",
);

function loadCidCiapCatalog() {
  const raw = readFileSync(CATALOG_PATH, "utf8");
  const parsed = JSON.parse(raw);
  if (!Array.isArray(parsed.cid10) || !Array.isArray(parsed.ciap2)) {
    throw new Error(`Invalid CID-10 / CIAP-2 catalog structure in ${CATALOG_PATH}`);
  }
  return parsed;
}

function logInfo(message) {
  process.stdout.write(`[bootstrap] ${message}\n`);
}

function logError(message) {
  process.stderr.write(`[bootstrap] ${message}\n`);
}

function generateUuidV7(nowMs = Date.now()) {
  const bytes = randomBytes(16);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

  const timestamp = BigInt(Math.trunc(nowMs));
  view.setUint32(0, Number((timestamp >> 16n) & 0xffffffffn), false);
  view.setUint16(4, Number(timestamp & 0xffffn), false);

  const byte6 = view.getUint8(6);
  view.setUint8(6, (byte6 & 0x0f) | 0x70);

  const byte8 = view.getUint8(8);
  view.setUint8(8, (byte8 & 0x3f) | 0x80);

  const hex = bytes.toString("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

function hashPassword(plainPassword) {
  return new Promise((resolveHash, rejectHash) => {
    const salt = randomBytes(SALT_BYTE_LENGTH);
    scrypt(
      plainPassword,
      salt,
      SCRYPT_KEY_LENGTH,
      {
        N: SCRYPT_COST,
        r: SCRYPT_BLOCK_SIZE,
        p: SCRYPT_PARALLELIZATION,
        maxmem: SCRYPT_MAXMEM,
      },
      (error, derivedKey) => {
        if (error !== null) {
          rejectHash(error);
          return;
        }
        resolveHash(
          `${SCRYPT_ALGORITHM}$N=${SCRYPT_COST},r=${SCRYPT_BLOCK_SIZE},p=${SCRYPT_PARALLELIZATION}$${salt.toString("hex")}$${derivedKey.toString("hex")}`,
        );
      },
    );
  });
}

async function ensureCatalogs(client) {
  const specCountRes = await client.query("SELECT COUNT(*)::int AS count FROM specialties");
  if (specCountRes.rows[0].count === 0) {
    for (const spec of SPECIALTY_SEEDS) {
      await client.query(
        `INSERT INTO specialties (id, code, name_pt, record_domain, payload_schema_key, default_duration_min, is_active)
         VALUES ($1, $2, $3, $4, $5, $6, TRUE)
         ON CONFLICT (code) DO NOTHING`,
        [
          generateUuidV7(),
          spec.code,
          spec.namePt,
          spec.recordDomain,
          spec.payloadSchemaKey,
          spec.defaultDurationMin,
        ],
      );
    }
    logInfo(`Seeded ${SPECIALTY_SEEDS.length} base specialties.`);
  }

  const roomCountRes = await client.query("SELECT COUNT(*)::int AS count FROM rooms");
  if (roomCountRes.rows[0].count === 0) {
    for (const room of ROOM_SEEDS) {
      await client.query(
        `INSERT INTO rooms (id, code, name_pt, room_type, is_active)
         VALUES ($1, $2, $3, $4, TRUE)
         ON CONFLICT (code) DO NOTHING`,
        [generateUuidV7(), room.code, room.namePt, room.roomType],
      );
    }
    logInfo(`Seeded ${ROOM_SEEDS.length} default rooms.`);
  }

  const { cid10, ciap2 } = loadCidCiapCatalog();

  if (cid10.length > 0) {
    const cidInsertRes = await client.query(
      `INSERT INTO cid10_codes (code, description_pt, category, is_active)
       SELECT code, description_pt, category, TRUE
       FROM UNNEST($1::varchar[], $2::text[], $3::varchar[]) AS t(code, description_pt, category)
       ON CONFLICT (code) DO NOTHING`,
      [
        cid10.map((item) => item.code),
        cid10.map((item) => item.descriptionPt),
        cid10.map((item) => item.category ?? item.code.slice(0, 3)),
      ],
    );
    logInfo(
      `Synced CID-10 catalog: ${cidInsertRes.rowCount ?? 0} new codes inserted (${cid10.length} in catalog).`,
    );
  }

  if (ciap2.length > 0) {
    const ciapInsertRes = await client.query(
      `INSERT INTO ciap2_codes (code, description_pt, chapter, component, is_active)
       SELECT code, description_pt, chapter, component, TRUE
       FROM UNNEST($1::varchar[], $2::text[], $3::char(1)[], $4::smallint[]) AS t(code, description_pt, chapter, component)
       ON CONFLICT (code) DO NOTHING`,
      [
        ciap2.map((item) => item.code),
        ciap2.map((item) => item.descriptionPt),
        ciap2.map((item) => item.chapter),
        ciap2.map((item) => item.component),
      ],
    );
    logInfo(
      `Synced CIAP-2 catalog: ${ciapInsertRes.rowCount ?? 0} new codes inserted (${ciap2.length} in catalog).`,
    );
  }
}

async function ensureBootstrapAdmin(client) {
  const adminPassword = process.env.BOOTSTRAP_ADMIN_PASSWORD?.trim() ?? "";
  if (adminPassword.length === 0) {
    logInfo("BOOTSTRAP_ADMIN_PASSWORD not set; skipping initial admin bootstrap.");
    return;
  }

  const rawEmail = process.env.BOOTSTRAP_ADMIN_EMAIL?.trim() || "adalfa@clinicachang.cloud";
  const adminEmail = rawEmail.includes("@")
    ? rawEmail.toLowerCase()
    : `${rawEmail.toLowerCase()}@clinicachang.cloud`;
  const adminName = process.env.BOOTSTRAP_ADMIN_NAME?.trim() || "Adalfa Chang Gomez";
  const configuredAdminCrm = process.env.BOOTSTRAP_ADMIN_CRM?.trim() ?? "";
  const adminCrm = configuredAdminCrm || "30656";
  const adminSignatureTitle =
    process.env.BOOTSTRAP_ADMIN_SIGNATURE_TITLE?.trim() || "Dra. Adalfa Chang Gomez";

  const existingRes = await client.query(
    "SELECT id FROM users WHERE lower(email) = $1 LIMIT 1",
    [adminEmail],
  );
  if (existingRes.rows.length > 0) {
    const existingUserId = existingRes.rows[0].id;
    if (configuredAdminCrm.length > 0) {
      await client.query("BEGIN");
      try {
        const userUpdateRes = await client.query(
          `UPDATE users
           SET full_name = $1, updated_at = NOW()
           WHERE id = $2 AND full_name IS DISTINCT FROM $1`,
          [adminName, existingUserId],
        );
        const profUpdateRes = await client.query(
          `UPDATE professionals
           SET council_number = $1,
               council_uf = 'BA',
               signature_title_pt = $2,
               updated_at = NOW()
           WHERE user_id = $3
             AND (
               council_number IS DISTINCT FROM $1
               OR council_uf IS DISTINCT FROM 'BA'
               OR signature_title_pt IS DISTINCT FROM $2
             )`,
          [adminCrm, adminSignatureTitle, existingUserId],
        );
        await client.query("COMMIT");

        if ((userUpdateRes.rowCount ?? 0) > 0 || (profUpdateRes.rowCount ?? 0) > 0) {
          logInfo(
            `Synced bootstrap admin profile (${adminEmail}): ${adminName} / CRM-BA ${adminCrm}.`,
          );
        } else {
          logInfo(`Initial admin user already up to date (${adminEmail}); skipping sync.`);
        }
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      }
    } else {
      logInfo(`Initial admin user already exists (${adminEmail}); skipping creation.`);
    }
    return;
  }

  const passwordHash = await hashPassword(adminPassword);
  const userId = generateUuidV7();
  const professionalId = generateUuidV7();

  await client.query("BEGIN");
  try {
    await client.query(
      `INSERT INTO users (id, email, password_hash, full_name, is_active)
       VALUES ($1, $2, $3, $4, TRUE)`,
      [userId, adminEmail, passwordHash, adminName],
    );

    for (const role of ["ADMIN", "DOCTOR"]) {
      await client.query(
        `INSERT INTO user_roles (id, user_id, role)
         VALUES ($1, $2, $3)
         ON CONFLICT (user_id, role) DO NOTHING`,
        [generateUuidV7(), userId, role],
      );
    }

    const roomRes = await client.query(
      "SELECT id FROM rooms WHERE code = $1 LIMIT 1",
      ["CONS-01"],
    );
    const defaultRoomId = roomRes.rows[0]?.id ?? null;

    await client.query(
      `INSERT INTO professionals (
         id, user_id, council_type, council_number, council_uf,
         cbo_code, default_room_id, signature_title_pt, is_active
       )
       VALUES ($1, $2, 'CRM', $3, 'BA', '225125', $4, $5, TRUE)`,
      [
        professionalId,
        userId,
        adminCrm,
        defaultRoomId,
        adminSignatureTitle,
      ],
    );

    const specRes = await client.query(
      "SELECT id, code FROM specialties WHERE code IN ('GENERAL_MEDICINE', 'ALLERGY_IMMUNOLOGY')",
    );
    for (const row of specRes.rows) {
      await client.query(
        `INSERT INTO professional_specialties (professional_id, specialty_id, is_primary)
         VALUES ($1, $2, $3)
         ON CONFLICT (professional_id, specialty_id) DO NOTHING`,
        [professionalId, row.id, row.code === "GENERAL_MEDICINE"],
      );
    }

    await client.query(
      `INSERT INTO audit_logs (id, actor_id, actor_role, action, resource_type, resource_id, metadata)
       VALUES ($1, $2, 'ADMIN', 'BOOTSTRAP_ADMIN_CREATED', 'users', $2, $3::jsonb)`,
      [
        generateUuidV7(),
        userId,
        JSON.stringify({ roles: ["ADMIN", "DOCTOR"], source: "docker/bootstrap.mjs" }),
      ],
    );

    await client.query("COMMIT");
    logInfo(`Initial admin user created successfully (${adminEmail}).`);
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  }
}

async function runBootstrap() {
  const databaseUrl = process.env.DATABASE_URL?.trim();
  if (!databaseUrl) {
    logError("DATABASE_URL is not set. Aborting bootstrap.");
    process.exit(1);
  }

  const pool = new Pool({
    connectionString: databaseUrl,
    max: 1,
  });

  const client = await pool.connect();
  try {
    await ensureCatalogs(client);
    await ensureBootstrapAdmin(client);
    logInfo("Production bootstrap completed.");
  } finally {
    client.release();
    await pool.end();
  }
}

runBootstrap().catch((error) => {
  const detail = error instanceof Error ? error.message : String(error);
  logError(`Bootstrap failed: ${detail}`);
  process.exit(1);
});
