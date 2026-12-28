import { createHash, randomBytes } from "node:crypto";
import { access, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { eq } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { runClinicAdmin } from "@/cli/clinic-admin";
import type { ClinicAdminDependencies } from "@/cli/clinic-admin";
import { LEGACY_CLINIC_ID } from "@/db/clinic-id";
import {
  attachments,
  auditLogs,
  clinicalDocumentFiles,
  clinics,
  encounters,
  professionals,
  userRoles,
  users,
} from "@/db/schema";
import { generateUuidV7 } from "@/db/uuid";
import { createPsychologyRecord } from "@/lib/psychology/psychology-service";
import type { AuthActor } from "@/lib/auth/roles";
import { buildClinicGraph, GRAPH_CLIENT_META } from "@/test/isolation/clinic-graph";
import { createTestClinic, openTestDatabases } from "@/test/test-clinic";
import type { TestDatabases } from "@/test/test-clinic";
import { CLINIC_EXPORT_TABLES, exportClinicData } from "./clinic-export";
import type { ClinicExportManifest } from "./clinic-export";
import type { ClinicDeletionCertificate } from "./clinic-deletion";

function sha256Hex(data: Buffer | string): string {
  return createHash("sha256").update(data).digest("hex");
}

async function writeStorageFile(
  rootDir: string,
  storageKey: string,
  content: Buffer,
): Promise<void> {
  const target = join(rootDir, storageKey);
  await mkdir(dirname(target), { recursive: true });
  await writeFile(target, content);
}

async function walkFiles(dir: string): Promise<string[]> {
  const results: string[] = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...(await walkFiles(full)));
    } else {
      results.push(full);
    }
  }
  return results;
}

async function clinicSlugOf(owner: TestDatabases["owner"], clinicId: string): Promise<string> {
  const [row] = await owner
    .select({ slug: clinics.slug })
    .from(clinics)
    .where(eq(clinics.id, clinicId))
    .limit(1);
  if (row === undefined) {
    throw new Error(`Test clinic ${clinicId} not found`);
  }
  return row.slug;
}

describe("operator CLI clinic export and verifiable deletion (DPA Clause 10)", () => {
  let databases: TestDatabases;
  let tempRoot: string;
  let documentStorageDir: string;
  let attachmentStorageDir: string;
  let stdout: string[];
  let stderr: string[];

  function deps(): ClinicAdminDependencies {
    return {
      owner: databases.owner,
      stdout: { write: (text) => stdout.push(text) },
      stderr: { write: (text) => stderr.push(text) },
      documentStorageDir,
      attachmentStorageDir,
    };
  }

  beforeAll(() => {
    databases = openTestDatabases();
  });

  afterAll(async () => {
    await databases.end();
  });

  afterEach(async () => {
    if (tempRoot !== undefined) {
      await rm(tempRoot, { recursive: true, force: true });
    }
  });

  async function initTempDirs(): Promise<void> {
    stdout = [];
    stderr = [];
    tempRoot = await mkdtemp(join(tmpdir(), "curadesk-clinic-lifecycle-"));
    documentStorageDir = join(tempRoot, "documents");
    attachmentStorageDir = join(tempRoot, "attachments");
    await mkdir(documentStorageDir, { recursive: true });
    await mkdir(attachmentStorageDir, { recursive: true });
  }

  it("exports every clinic-scoped table, non-sensitive members, referenced files, ciphertext-only psychology, deterministic manifest, and CLINIC_EXPORTED audit event", async () => {
    await initTempDirs();
    const clinicA = await createTestClinic(databases);
    const slugA = await clinicSlugOf(databases.owner, clinicA.clinicId);
    const graphA = await buildClinicGraph(clinicA);
    const clinicB = await createTestClinic(databases);
    const graphB = await buildClinicGraph(clinicB);

    // Put real bytes on disk for both Clinic A and Clinic B files.
    const [docFileA] = await databases.owner
      .select({ storageKey: clinicalDocumentFiles.storageKey })
      .from(clinicalDocumentFiles)
      .where(eq(clinicalDocumentFiles.clinicId, clinicA.clinicId));
    const [attFileA] = await databases.owner
      .select({ storageKey: attachments.storageKey })
      .from(attachments)
      .where(eq(attachments.clinicId, clinicA.clinicId));
    const [docFileB] = await databases.owner
      .select({ storageKey: clinicalDocumentFiles.storageKey })
      .from(clinicalDocumentFiles)
      .where(eq(clinicalDocumentFiles.clinicId, clinicB.clinicId));
    const [attFileB] = await databases.owner
      .select({ storageKey: attachments.storageKey })
      .from(attachments)
      .where(eq(attachments.clinicId, clinicB.clinicId));

    expect(docFileA).toBeDefined();
    expect(attFileA).toBeDefined();
    expect(docFileB).toBeDefined();
    expect(attFileB).toBeDefined();

    const docBytesA = Buffer.from(`%PDF-1.7 clinic A ${graphA.tag}`);
    const attBytesA = Buffer.from(`attachment clinic A ${graphA.tag}`);
    const docBytesB = Buffer.from(`%PDF-1.7 clinic B ${graphB.tag}`);
    const attBytesB = Buffer.from(`attachment clinic B ${graphB.tag}`);

    await writeStorageFile(documentStorageDir, docFileA!.storageKey, docBytesA);
    await writeStorageFile(attachmentStorageDir, attFileA!.storageKey, attBytesA);
    await writeStorageFile(documentStorageDir, docFileB!.storageKey, docBytesB);
    await writeStorageFile(attachmentStorageDir, attFileB!.storageKey, attBytesB);

    const outDir = join(tempRoot, "export-a");
    const exitCode = await runClinicAdmin(["export", "--slug", slugA, "--out", outDir], deps());
    expect(exitCode, stderr.join("")).toBe(0);
    expect(stdout.join("")).toContain(`Clinic exported: id=${clinicA.clinicId} slug=${slugA}`);
    expect(stdout.join("")).toContain("psychologyMode=ciphertext");

    // 1. Validate manifest.json structure and every SHA-256 checksum on disk.
    const manifestRaw = await readFile(join(outDir, "manifest.json"), "utf8");
    const manifest = JSON.parse(manifestRaw) as ClinicExportManifest;
    expect(manifest.schemaVersion).toBe("1.0");
    expect(manifest.clinicId).toBe(clinicA.clinicId);
    expect(manifest.clinicSlug).toBe(slugA);
    expect(manifest.psychologyMode).toBe("ciphertext");
    expect(manifest.decryptedPsychologyProfessionalId).toBeNull();
    expect(manifest.fileCounts).toEqual({ documents: 1, attachments: 1, total: 2, missing: 0 });
    expect(manifest.missingFiles).toEqual([]);

    for (const table of CLINIC_EXPORT_TABLES) {
      expect(manifest.tableRowCounts[table], `missing count for ${table}`).toBeGreaterThanOrEqual(
        1,
      );
    }

    for (const entry of manifest.files) {
      const bytes = await readFile(join(outDir, entry.path));
      expect(bytes.byteLength).toBe(entry.byteSize);
      expect(sha256Hex(bytes)).toBe(entry.sha256);
    }

    // 2. Verify non-sensitive member metadata contains zero credential material.
    const membersRaw = await readFile(join(outDir, "members.json"), "utf8");
    expect(membersRaw).toContain(graphA.ids.doctorEmail);
    expect(membersRaw).not.toContain("passwordHash");
    expect(membersRaw).not.toContain("password_hash");
    expect(membersRaw).not.toContain("scrypt$");
    expect(membersRaw).not.toContain("mfaSecretEnc");
    expect(membersRaw).not.toContain("mfa_secret_enc");
    expect(membersRaw).not.toContain("mfaRecoveryCodes");

    // 3. Verify psychology segregation: zero plaintext in export, ciphertext envelopes present, no psychology/ dir.
    const allExportedPaths = await walkFiles(outDir);
    expect(allExportedPaths.some((p) => p.includes("/psychology/"))).toBe(false);
    for (const filePath of allExportedPaths) {
      const content = await readFile(filePath, "utf8");
      expect(content, `psychology plaintext leaked in ${filePath}`).not.toContain(
        `Demanda ${graphA.tag}`,
      );
      expect(content, `psychology plaintext leaked in ${filePath}`).not.toContain(
        `Evolução ${graphA.tag}`,
      );
      expect(content, `psychology addendum plaintext leaked in ${filePath}`).not.toContain(
        `Adendo psicológico ${graphA.tag}`,
      );
    }
    const psyTableRaw = await readFile(join(outDir, "tables/psychology_records.jsonl"), "utf8");
    expect(psyTableRaw).toContain("encrypted_payload");
    expect(psyTableRaw).toContain("encryption_key_id");

    // 4. Verify Clinic A binary files copied and Clinic B files never copied.
    const copiedDoc = await readFile(join(outDir, "files/documents", docFileA!.storageKey));
    const copiedAtt = await readFile(join(outDir, "files/attachments", attFileA!.storageKey));
    expect(copiedDoc.equals(docBytesA)).toBe(true);
    expect(copiedAtt.equals(attBytesA)).toBe(true);
    expect(allExportedPaths.some((p) => p.includes(clinicB.clinicId))).toBe(false);

    // 5. Verify platform audit event CLINIC_EXPORTED with clinic_id = NULL and zero PHI.
    const [auditRow] = await databases.owner
      .select()
      .from(auditLogs)
      .where(eq(auditLogs.resourceId, clinicA.clinicId))
      .then((rows) => rows.filter((row) => row.action === "CLINIC_EXPORTED"));
    expect(auditRow).toBeDefined();
    expect(auditRow?.clinicId).toBeNull();
    expect(auditRow?.actorRole).toBe("PLATFORM");
    expect(auditRow?.metadata).toMatchObject({
      source: "cli",
      targetClinicId: clinicA.clinicId,
      targetClinicSlug: slugA,
      totalRows: manifest.totalRows,
      totalFiles: 2,
      psychologyMode: "ciphertext",
      manifestSha256: sha256Hex(manifestRaw),
    });

    // Refuses overwriting a non-empty output directory.
    stderr = [];
    const secondRun = await runClinicAdmin(["export", "--slug", slugA, "--out", outDir], deps());
    expect(secondRun).toBe(1);
    expect(stderr.join("")).toContain("not empty");
  });

  it("decrypts psychology strictly for one CRP psychologist of that clinic with --decrypt-psychology-for, refusing doctors and other clinics", async () => {
    await initTempDirs();
    const clinicA = await createTestClinic(databases);
    const slugA = await clinicSlugOf(databases.owner, clinicA.clinicId);
    const graphA = await buildClinicGraph(clinicA);
    const clinicB = await createTestClinic(databases);
    const graphB = await buildClinicGraph(clinicB);

    // Add a second CRP psychologist in Clinic A with their own confidential session note.
    const secondPsyUserId = generateUuidV7();
    const secondPsyProfId = generateUuidV7();
    const secondPsyEncounterId = generateUuidV7();
    const secondSecret = `SEGREDO_PSICOLOGA_2_${randomBytes(4).toString("hex")}`;

    await clinicA.scope.run(async (tx) => {
      await tx.insert(users).values({
        id: secondPsyUserId,
        email: `psy2.${randomBytes(4).toString("hex")}@clinicachang.local`,
        passwordHash:
          "scrypt$N=16384,r=8,p=1$00112233445566778899aabbccddeeff$00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff",
        fullName: "Psicóloga Segunda",
      });
      await tx.insert(userRoles).values({ userId: secondPsyUserId, role: "PSYCHOLOGIST" });
      await tx.insert(professionals).values({
        id: secondPsyProfId,
        userId: secondPsyUserId,
        councilType: "CRP",
        councilNumber: `P2${randomBytes(3).toString("hex")}`,
        cboCode: "251510",
        signatureTitlePt: "Psicóloga Segunda",
      });
      await tx.insert(encounters).values({
        id: secondPsyEncounterId,
        patientId: graphA.ids.patientId,
        professionalId: secondPsyProfId,
        specialtyId: graphA.ids.psychologySpecialtyId,
        roomId: graphA.ids.roomId,
        queueNumber: "P999",
        checkedInBy: graphA.ids.secretaryUserId,
        status: "IN_PROGRESS",
      });
    });

    const secondPsyActor: AuthActor = {
      userId: secondPsyUserId,
      roles: ["PSYCHOLOGIST"],
      activeRole: "PSYCHOLOGIST",
      isActive: true,
      professionalId: secondPsyProfId,
      councilType: "CRP",
      councilNumber: "CRP-2",
      councilActive: true,
    };
    await createPsychologyRecord(
      clinicA.scope,
      secondPsyActor,
      graphA.ids.patientId,
      {
        encounterId: secondPsyEncounterId,
        content: {
          schemaVersion: 1,
          demandOrComplaint: secondSecret,
          sessionEvolution: secondSecret,
        },
      },
      GRAPH_CLIENT_META,
    );

    // 1. Refuse CRM doctor.
    const doctorOut = join(tempRoot, "export-doctor-refused");
    expect(
      await runClinicAdmin(
        [
          "export",
          "--slug",
          slugA,
          "--out",
          doctorOut,
          "--decrypt-psychology-for",
          graphA.ids.doctorProfessionalId,
        ],
        deps(),
      ),
    ).toBe(1);
    expect(stderr.join("")).toContain("CRP");

    // 2. Refuse CRP psychologist from Clinic B.
    stderr = [];
    const otherClinicOut = join(tempRoot, "export-other-clinic-refused");
    expect(
      await runClinicAdmin(
        [
          "export",
          "--slug",
          slugA,
          "--out",
          otherClinicOut,
          "--decrypt-psychology-for",
          graphB.ids.psychologistProfessionalId,
        ],
        deps(),
      ),
    ).toBe(1);
    expect(stderr.join("")).toContain("does not belong to this clinic");

    // 3. Succeed for Psychologist 1 of Clinic A only.
    stderr = [];
    stdout = [];
    const psyOut = join(tempRoot, "export-psy1");
    expect(
      await runClinicAdmin(
        [
          "export",
          "--slug",
          slugA,
          "--out",
          psyOut,
          "--decrypt-psychology-for",
          graphA.ids.psychologistProfessionalId,
        ],
        deps(),
      ),
    ).toBe(0);

    const bundlePath = join(psyOut, `psychology/${graphA.ids.psychologistProfessionalId}.json`);
    const bundleRaw = await readFile(bundlePath, "utf8");
    expect(bundleRaw).toContain(`Demanda ${graphA.tag}`);
    expect(bundleRaw).toContain(`Adendo psicológico ${graphA.tag}`);
    // Psychologist 2's record MUST NOT be decrypted or included in Psychologist 1's bundle!
    expect(bundleRaw).not.toContain(secondSecret);

    // The tables/psychology_records.jsonl export MUST remain ciphertext-only.
    const psyTableRaw = await readFile(join(psyOut, "tables/psychology_records.jsonl"), "utf8");
    expect(psyTableRaw).not.toContain(`Demanda ${graphA.tag}`);
    expect(psyTableRaw).not.toContain(secondSecret);

    const manifest = JSON.parse(
      await readFile(join(psyOut, "manifest.json"), "utf8"),
    ) as ClinicExportManifest;
    expect(manifest.psychologyMode).toBe("decrypted_for_professional");
    expect(manifest.decryptedPsychologyProfessionalId).toBe(graphA.ids.psychologistProfessionalId);
    expect(
      manifest.files.some(
        (file) => file.path === `psychology/${graphA.ids.psychologistProfessionalId}.json`,
      ),
    ).toBe(true);
  });

  it("refuses out-of-scope legacy unprefixed storage keys for non-legacy clinics", async () => {
    await initTempDirs();
    const clinicA = await createTestClinic(databases);
    const slugA = await clinicSlugOf(databases.owner, clinicA.clinicId);
    const graphA = await buildClinicGraph(clinicA);

    // Insert an unprefixed legacy key into non-legacy clinic A (only LEGACY_CLINIC_ID may read unprefixed keys).
    expect(clinicA.clinicId).not.toBe(LEGACY_CLINIC_ID);
    const legacyKey = `external_exam/${generateUuidV7()}.pdf`;
    await clinicA.scope.run((tx) =>
      tx.insert(attachments).values({
        patientId: graphA.ids.patientId,
        category: "EXTERNAL_EXAM",
        fileName: "legacy.pdf",
        mimeType: "application/pdf",
        sizeBytes: 128,
        storageBucket: "attachments",
        storageKey: legacyKey,
        sha256Checksum: sha256Hex("legacy"),
        uploadedBy: graphA.ids.secretaryUserId,
      }),
    );

    await expect(
      exportClinicData(databases.owner, {
        slug: slugA,
        outDir: join(tempRoot, "export-refused-key"),
        documentStorageDir,
        attachmentStorageDir,
        source: "test",
      }),
    ).rejects.toThrow("does not belong to the target clinic");
  });

  it("deletes a SUSPENDED clinic irreversibly with verifiable SHA-256 certificate and CLINIC_DELETED audit event while leaving other clinics and their files intact", async () => {
    await initTempDirs();
    const clinicA = await createTestClinic(databases);
    const slugA = await clinicSlugOf(databases.owner, clinicA.clinicId);
    const graphA = await buildClinicGraph(clinicA);
    const clinicB = await createTestClinic(databases);
    const graphB = await buildClinicGraph(clinicB);

    const [docFileA] = await databases.owner
      .select({ storageKey: clinicalDocumentFiles.storageKey })
      .from(clinicalDocumentFiles)
      .where(eq(clinicalDocumentFiles.clinicId, clinicA.clinicId));
    const [attFileA] = await databases.owner
      .select({ storageKey: attachments.storageKey })
      .from(attachments)
      .where(eq(attachments.clinicId, clinicA.clinicId));
    const [docFileB] = await databases.owner
      .select({ storageKey: clinicalDocumentFiles.storageKey })
      .from(clinicalDocumentFiles)
      .where(eq(clinicalDocumentFiles.clinicId, clinicB.clinicId));
    const [attFileB] = await databases.owner
      .select({ storageKey: attachments.storageKey })
      .from(attachments)
      .where(eq(attachments.clinicId, clinicB.clinicId));

    await writeStorageFile(documentStorageDir, docFileA!.storageKey, Buffer.from("pdf-a"));
    await writeStorageFile(attachmentStorageDir, attFileA!.storageKey, Buffer.from("att-a"));
    await writeStorageFile(documentStorageDir, docFileB!.storageKey, Buffer.from("pdf-b"));
    await writeStorageFile(attachmentStorageDir, attFileB!.storageKey, Buffer.from("att-b"));

    const certPath = join(tempRoot, "certs", `deletion-${slugA}.json`);

    // 1. Refuses mismatched --confirm-slug.
    expect(
      await runClinicAdmin(
        ["delete", "--slug", slugA, "--confirm-slug", "wrong-slug", "--certificate-out", certPath],
        deps(),
      ),
    ).toBe(1);
    expect(stderr.join("")).toContain("--confirm-slug must match --slug");

    // 2. Refuses ACTIVE clinic.
    stderr = [];
    expect(
      await runClinicAdmin(
        ["delete", "--slug", slugA, "--confirm-slug", slugA, "--certificate-out", certPath],
        deps(),
      ),
    ).toBe(1);
    expect(stderr.join("")).toContain("must be SUSPENDED");

    // 3. Suspend Clinic A, then delete it.
    expect(await runClinicAdmin(["suspend", "--clinic", slugA], deps())).toBe(0);
    stdout = [];
    stderr = [];
    expect(
      await runClinicAdmin(
        ["delete", "--slug", slugA, "--confirm-slug", slugA, "--certificate-out", certPath],
        deps(),
      ),
    ).toBe(0);
    expect(stdout.join("")).toContain(`Clinic deleted: id=${clinicA.clinicId} slug=${slugA}`);
    expect(stdout.join("")).toContain("files=2 missingFiles=0");

    // 4. Verify Clinic A's DB row and binary files are gone, Clinic B's DB row and files remain intact.
    expect(
      await databases.owner
        .select({ id: clinics.id })
        .from(clinics)
        .where(eq(clinics.id, clinicA.clinicId)),
    ).toHaveLength(0);
    expect(
      await databases.owner
        .select({ id: clinics.id })
        .from(clinics)
        .where(eq(clinics.id, clinicB.clinicId)),
    ).toHaveLength(1);

    await expect(access(join(documentStorageDir, docFileA!.storageKey))).rejects.toThrow();
    await expect(access(join(attachmentStorageDir, attFileA!.storageKey))).rejects.toThrow();
    await expect(access(join(documentStorageDir, docFileB!.storageKey))).resolves.toBeUndefined();
    await expect(access(join(attachmentStorageDir, attFileB!.storageKey))).resolves.toBeUndefined();

    // 5. Verify certificate JSON and cryptographic SHA-256 link to CLINIC_DELETED platform audit log.
    const cert = JSON.parse(await readFile(certPath, "utf8")) as ClinicDeletionCertificate;
    expect(cert.schemaVersion).toBe("1.0");
    expect(cert.clinicId).toBe(clinicA.clinicId);
    expect(cert.clinicSlug).toBe(slugA);
    expect(cert.deletedFilesCount).toBe(2);
    expect(cert.missingFilesCount).toBe(0);
    expect(cert.deletedRowCounts.clinics).toBe(1);
    expect(cert.deletedRowCounts.clinical_records).toBeGreaterThanOrEqual(1);
    expect(cert.deletedRowCounts.psychology_records).toBeGreaterThanOrEqual(1);
    expect(cert.backupRetentionNotePtBr).toContain("Cláusula 10");
    expect(cert.backupRetentionNotePtBr).toContain("cópias de segurança");

    const { auditEventId, certificateSha256, ...canonicalBody } = cert;
    expect(sha256Hex(JSON.stringify(canonicalBody))).toBe(certificateSha256);

    const [auditRow] = await databases.owner
      .select()
      .from(auditLogs)
      .where(eq(auditLogs.id, auditEventId));
    expect(auditRow).toBeDefined();
    expect(auditRow?.clinicId).toBeNull();
    expect(auditRow?.actorRole).toBe("PLATFORM");
    expect(auditRow?.action).toBe("CLINIC_DELETED");
    expect(auditRow?.resourceType).toBe("clinic");
    expect(auditRow?.resourceId).toBe(clinicA.clinicId);
    expect(auditRow?.metadata).toMatchObject({
      source: "cli",
      targetClinicId: clinicA.clinicId,
      targetClinicSlug: slugA,
      deletedFilesCount: 2,
      missingFilesCount: 0,
      certificateSha256,
    });

    // Ensure no PHI leaked into audit metadata (no patient name or clinical tag from graphA).
    const metadataStr = JSON.stringify(auditRow?.metadata);
    expect(metadataStr).not.toContain(graphA.tag);
    expect(metadataStr).not.toContain(graphB.tag);
  });
});
