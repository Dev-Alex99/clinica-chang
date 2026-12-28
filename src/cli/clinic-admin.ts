import { parseArgs } from "node:util";
import { ZodError } from "zod";
import type { PlatformDb } from "@/db";
import {
  findClinic,
  listClinics,
  setClinicStatus,
  updatePlatformAccount,
} from "@/lib/platform/clinic-operations";
import { ClinicProvisioningError, provisionClinic } from "@/lib/platform/clinic-provisioning";
import { AdminUserConflictError, AdminUserValidationError } from "@/lib/admin/admin-user-schemas";
import { resetPlatformAccountMfa } from "@/lib/platform/account-mfa-reset";
import {
  forceLinkClinicMember,
  inviteClinicMemberAsOperator,
} from "@/lib/platform/clinic-member-operations";
import { RehearsalClinicError } from "@/lib/platform/rehearsal-clinic";
import type { RehearsalTarget } from "@/lib/platform/rehearsal-clinic-profile";
import { ClinicExportError, exportClinicData } from "@/lib/platform/clinic-export";
import { ClinicDeletionError, deleteSuspendedClinic } from "@/lib/platform/clinic-deletion";
import { PsychologyCryptoError } from "@/lib/psychology/crypto";
import { resolveAttachmentStorageDir } from "@/lib/storage/attachment-object-store";
import { resolveDocumentStorageDir } from "@/lib/storage/document-object-store";
import { runRehearsalProvision, runRehearsalTeardown } from "./clinic-admin-rehearsal";

export interface TextSink {
  write(text: string): void;
}

export interface ClinicAdminDependencies {
  /** The schema owner's handle (`MIGRATION_DATABASE_URL`); the web server never holds it. */
  readonly owner: PlatformDb;
  readonly stdout: TextSink;
  readonly stderr: TextSink;
  /** The whole of stdin: only `rehearsal-provision` reads it (its secrets never go in argv). */
  readonly readInput?: () => Promise<string>;
  /** Tests only: their own rehearsal slug and e-mail domain instead of the real ones. */
  readonly rehearsalTarget?: RehearsalTarget;
  /** Directory of stored PDFs (`DOCUMENT_STORAGE_DIR`); defaults to the environment setting. */
  readonly documentStorageDir?: string;
  /** Directory of stored attachments (`ATTACHMENT_STORAGE_DIR`); defaults to the environment setting. */
  readonly attachmentStorageDir?: string;
}

export const CLINIC_ADMIN_USAGE = `Usage:
  clinic-admin create --slug <slug> --display-name <name> --legal-name <name>
                      --cnpj <cnpj> --cnes <7 digits> --prefix <2-4 letters>
                      --admin-email <e-mail> [--admin-name <full name>]
      Creates a clinic with the template specialties and rooms and its first ADMIN.
      A new account gets a temporary password, shown once, to replace at first login;
      an existing account is linked and keeps its password. Sign the clinic's DPA first.
  clinic-admin add-member --clinic <id|slug> --email <e-mail> [--name <full name>]
                          --role <SECRETARY|DOCTOR|PSYCHOLOGIST|ADMIN>... [--force-link]
      Issues an invitation code (shown once, valid 72 h) that the account's holder accepts
      under "Convites" after signing in; a new e-mail gets its account (temporary password,
      --name required). With --force-link the account is linked at once instead, and an
      existing account gets a temporary password and must enroll MFA anew at the next login.
  clinic-admin suspend --clinic <id|slug>
  clinic-admin reactivate --clinic <id|slug>
      A suspended clinic has no working sessions, public links or TVs until reactivated.
  clinic-admin update-account --email <e-mail> [--name <full name>] [--new-email <e-mail>]
                             [--reset-password]
      Renames an account, changes its login e-mail or gives it a temporary password (a new
      e-mail or password revokes its sessions): the global data no clinic's ADMIN may edit on
      an account shared between clinics. An e-mail another account uses is refused.
  clinic-admin reset-mfa --email <e-mail>
      Clears an account's second factor and recovery codes and revokes its sessions: the
      only way for an account shared between clinics, whose factor no clinic's ADMIN may reset.
      Audited in every clinic of the account.
  clinic-admin list
      Lists every clinic with its id, slug and status.
  clinic-admin export --slug <slug> --out <dir> [--decrypt-psychology-for <professionalId>]
      Exports every clinic-scoped table, non-sensitive member metadata and referenced binary
      files (documents and attachments) into <dir> with a SHA-256 manifest.json (DPA Clause 10).
      Psychology records stay ciphertext-only by default; pass --decrypt-psychology-for to write
      a separate decrypted bundle strictly for one CRP psychologist of that clinic.
  clinic-admin delete --slug <slug> --confirm-slug <slug> --certificate-out <path>
      Irreversibly purges a SUSPENDED clinic from PostgreSQL (including signed records and
      clinic-scoped audit logs) and unlinks its binary files, leaving other clinics and shared
      accounts intact. Writes a verifiable SHA-256 deletion certificate JSON to <path>.
  clinic-admin rehearsal-provision < payload
      Creates or reactivates the rehearsal clinic (docs/14) and sets its four accounts'
      passwords and authenticators from the JSON on stdin, made on the operator's machine by
      "pnpm rehearsal:credentials payload". Touches no other clinic or account.
  clinic-admin rehearsal-teardown
      Suspends the rehearsal clinic and deactivates its accounts; nothing is deleted.
`;

const EXIT_OK = 0;
const EXIT_REFUSED = 1;
const EXIT_USAGE = 2;

const OPTIONS = {
  slug: { type: "string" },
  "display-name": { type: "string" },
  "legal-name": { type: "string" },
  cnpj: { type: "string" },
  cnes: { type: "string" },
  prefix: { type: "string" },
  "admin-email": { type: "string" },
  "admin-name": { type: "string" },
  clinic: { type: "string" },
  email: { type: "string" },
  "new-email": { type: "string" },
  name: { type: "string" },
  role: { type: "string", multiple: true },
  "reset-password": { type: "boolean" },
  "force-link": { type: "boolean" },
  out: { type: "string" },
  "decrypt-psychology-for": { type: "string" },
  "confirm-slug": { type: "string" },
  "certificate-out": { type: "string" },
} as const;

type OptionName = keyof typeof OPTIONS;

/** Options each command accepts; any other option is a usage error. */
const COMMAND_OPTIONS: Readonly<Record<string, readonly OptionName[]>> = {
  create: [
    "slug",
    "display-name",
    "legal-name",
    "cnpj",
    "cnes",
    "prefix",
    "admin-email",
    "admin-name",
  ],
  "add-member": ["clinic", "email", "name", "role", "force-link"],
  suspend: ["clinic"],
  reactivate: ["clinic"],
  "update-account": ["email", "name", "new-email", "reset-password"],
  "reset-mfa": ["email"],
  list: [],
  export: ["slug", "out", "decrypt-psychology-for"],
  delete: ["slug", "confirm-slug", "certificate-out"],
  "rehearsal-provision": [],
  "rehearsal-teardown": [],
};

class UsageError extends Error {
  constructor() {
    super("Invalid clinic admin arguments");
    this.name = "UsageError";
  }
}

type ParsedValues = ReturnType<typeof parseCommandArgs>["values"];

function parseCommandArgs(argv: readonly string[]) {
  try {
    return parseArgs({ args: [...argv], allowPositionals: true, strict: true, options: OPTIONS });
  } catch {
    throw new UsageError();
  }
}

function required(
  values: ParsedValues,
  name: Exclude<OptionName, "role" | "reset-password" | "force-link">,
): string {
  const value = values[name];
  if (value === undefined) {
    throw new UsageError();
  }
  return value;
}

async function runCreate(values: ParsedValues, deps: ClinicAdminDependencies): Promise<number> {
  const adminName = values["admin-name"];
  const result = await provisionClinic(deps.owner, {
    slug: required(values, "slug"),
    displayName: required(values, "display-name"),
    legalName: required(values, "legal-name"),
    cnpj: required(values, "cnpj"),
    cnes: required(values, "cnes"),
    verificationPrefix: required(values, "prefix"),
    admin: {
      email: required(values, "admin-email"),
      ...(adminName === undefined ? {} : { fullName: adminName }),
    },
    source: "cli",
  });
  deps.stdout.write(
    `Clinic created: id=${result.clinicId} slug=${result.slug} prefix=${result.verificationPrefix}\n`,
  );
  if (result.admin !== null) {
    const how =
      result.admin.kind === "CREATED"
        ? "new account"
        : "existing account linked; its password and second factor were reset";
    deps.stdout.write(
      `First ADMIN: ${how}; temporary password (shown once): ${result.admin.temporaryPassword}\n` +
        "Hand it over in person; the account must replace it and enroll MFA at first login.\n",
    );
  }
  return EXIT_OK;
}

async function runAddMember(values: ParsedValues, deps: ClinicAdminDependencies): Promise<number> {
  const roles = values.role;
  if (roles === undefined) {
    throw new UsageError();
  }
  const input = {
    clinic: required(values, "clinic"),
    email: required(values, "email"),
    ...(values.name === undefined ? {} : { fullName: values.name }),
    roles,
    source: "cli" as const,
  };
  if (values["force-link"] === true) {
    const member = await forceLinkClinicMember(deps.owner, input);
    deps.stdout.write(
      `Member linked: roles ${member.grantedRoles.join(", ")}\n` +
        `Temporary password (shown once): ${member.temporaryPassword}\n` +
        "It must be replaced, and MFA enrolled anew, at the next login; every open session was revoked.\n",
    );
    return EXIT_OK;
  }
  const invitation = await inviteClinicMemberAsOperator(deps.owner, input);
  deps.stdout.write(
    `Invitation code (shown once): ${invitation.code}\nExpires at ${invitation.expiresAt.toISOString()}. ` +
      'Hand it over in person; the holder accepts it under "Convites" after signing in.\n',
  );
  if (invitation.temporaryPassword !== null) {
    deps.stdout.write(
      `New account; temporary password (shown once): ${invitation.temporaryPassword}\n`,
    );
  }
  return EXIT_OK;
}

async function runResetMfa(values: ParsedValues, deps: ClinicAdminDependencies): Promise<number> {
  const reset = await resetPlatformAccountMfa(deps.owner, {
    email: required(values, "email"),
    source: "cli",
  });
  const clinics = reset.clinicIds.length === 1 ? "1 clinic" : `${reset.clinicIds.length} clinics`;
  deps.stdout.write(
    `Second factor reset in ${clinics}; every open session of the account was revoked.\n`,
  );
  return EXIT_OK;
}

async function runSetStatus(
  values: ParsedValues,
  status: "ACTIVE" | "SUSPENDED",
  deps: ClinicAdminDependencies,
): Promise<number> {
  const clinic = await findClinic(deps.owner, required(values, "clinic"));
  const { changed } = await setClinicStatus(deps.owner, {
    clinic: clinic.clinicId,
    status,
    source: "cli",
  });
  deps.stdout.write(
    changed
      ? `Clinic ${clinic.slug} is now ${status}.\n`
      : `Clinic ${clinic.slug} was already ${status}; nothing changed.\n`,
  );
  return EXIT_OK;
}

async function runUpdateAccount(
  values: ParsedValues,
  deps: ClinicAdminDependencies,
): Promise<number> {
  const resetPassword = values["reset-password"] === true;
  const newEmail = values["new-email"];
  const result = await updatePlatformAccount(deps.owner, {
    email: required(values, "email"),
    ...(values.name === undefined ? {} : { fullName: values.name }),
    ...(newEmail === undefined ? {} : { newEmail }),
    resetPassword,
    source: "cli",
  });
  const changes = [
    values.name === undefined ? null : "name changed",
    newEmail === undefined ? null : "e-mail changed",
    resetPassword ? "password reset" : null,
  ];
  deps.stdout.write(
    `Account updated: ${changes.filter((change) => change !== null).join(", ")}.\n`,
  );
  if (result.temporaryPassword !== null) {
    deps.stdout.write(`Temporary password (shown once): ${result.temporaryPassword}\n`);
  }
  if (result.temporaryPassword !== null || newEmail !== undefined) {
    deps.stdout.write("Every open session of the account was revoked.\n");
  }
  return EXIT_OK;
}

async function runList(deps: ClinicAdminDependencies): Promise<number> {
  for (const clinic of await listClinics(deps.owner)) {
    deps.stdout.write(`${clinic.clinicId}  ${clinic.slug}  ${clinic.status}\n`);
  }
  return EXIT_OK;
}

async function runExport(values: ParsedValues, deps: ClinicAdminDependencies): Promise<number> {
  const decryptFor = values["decrypt-psychology-for"];
  const result = await exportClinicData(deps.owner, {
    slug: required(values, "slug"),
    outDir: required(values, "out"),
    documentStorageDir: deps.documentStorageDir ?? resolveDocumentStorageDir(),
    attachmentStorageDir: deps.attachmentStorageDir ?? resolveAttachmentStorageDir(),
    ...(decryptFor === undefined ? {} : { decryptPsychologyFor: decryptFor }),
    source: "cli",
  });
  deps.stdout.write(
    `Clinic exported: id=${result.clinicId} slug=${result.clinicSlug} ` +
      `rows=${result.totalRows} files=${result.totalFiles} missingFiles=${result.missingFilesCount} ` +
      `psychologyMode=${result.psychologyMode}\n` +
      `Manifest SHA-256: ${result.manifestSha256}\n` +
      `Audit event: ${result.auditEventId}\n` +
      `Output directory: ${result.outDir}\n`,
  );
  return EXIT_OK;
}

async function runDelete(values: ParsedValues, deps: ClinicAdminDependencies): Promise<number> {
  const result = await deleteSuspendedClinic(deps.owner, {
    slug: required(values, "slug"),
    confirmSlug: required(values, "confirm-slug"),
    certificateOut: required(values, "certificate-out"),
    documentStorageDir: deps.documentStorageDir ?? resolveDocumentStorageDir(),
    attachmentStorageDir: deps.attachmentStorageDir ?? resolveAttachmentStorageDir(),
    source: "cli",
  });
  deps.stdout.write(
    `Clinic deleted: id=${result.clinicId} slug=${result.clinicSlug} ` +
      `rows=${result.totalDeletedRows} files=${result.deletedFilesCount} ` +
      `missingFiles=${result.missingFilesCount}\n` +
      `Certificate SHA-256: ${result.certificateSha256}\n` +
      `Audit event: ${result.auditEventId}\n` +
      `Certificate file: ${result.certificatePath}\n`,
  );
  return EXIT_OK;
}

function runCommand(
  command: string,
  values: ParsedValues,
  deps: ClinicAdminDependencies,
): Promise<number> {
  switch (command) {
    case "create":
      return runCreate(values, deps);
    case "add-member":
      return runAddMember(values, deps);
    case "suspend":
      return runSetStatus(values, "SUSPENDED", deps);
    case "reactivate":
      return runSetStatus(values, "ACTIVE", deps);
    case "update-account":
      return runUpdateAccount(values, deps);
    case "reset-mfa":
      return runResetMfa(values, deps);
    case "list":
      return runList(deps);
    case "export":
      return runExport(values, deps);
    case "delete":
      return runDelete(values, deps);
    case "rehearsal-provision":
    case "rehearsal-teardown": {
      const { readInput } = deps;
      if (readInput === undefined) {
        throw new UsageError();
      }
      const rehearsal = {
        owner: deps.owner,
        stdout: deps.stdout,
        stderr: deps.stderr,
        readInput,
        ...(deps.rehearsalTarget === undefined ? {} : { target: deps.rehearsalTarget }),
      };
      return command === "rehearsal-provision"
        ? runRehearsalProvision(rehearsal)
        : runRehearsalTeardown(rehearsal);
    }
    default:
      throw new UsageError();
  }
}

/**
 * Operator commands that provision and manage clinics (spec 02, D15), run from the production
 * image (`node /app/docker/clinic-admin.cjs <command>`) or with `pnpm clinic:<command>`. Prints
 * technical ids, slugs and statuses; a temporary password only once, for a new account. Returns
 * the process exit code: 0 done, 1 refused (contract missing, duplicate, not found), 2 usage.
 */
export async function runClinicAdmin(
  argv: readonly string[],
  deps: ClinicAdminDependencies,
): Promise<number> {
  try {
    const { values, positionals } = parseCommandArgs(argv);
    const [command] = positionals;
    const allowed = command === undefined ? undefined : COMMAND_OPTIONS[command];
    if (positionals.length !== 1 || command === undefined || allowed === undefined) {
      throw new UsageError();
    }
    if (Object.keys(values).some((name) => !allowed.some((option) => option === name))) {
      throw new UsageError();
    }
    return await runCommand(command, values, deps);
  } catch (error: unknown) {
    if (error instanceof UsageError) {
      deps.stderr.write(CLINIC_ADMIN_USAGE);
      return EXIT_USAGE;
    }
    if (error instanceof ZodError) {
      for (const issue of error.issues) {
        deps.stderr.write(`${issue.path.join(".") || "input"}: ${issue.message}\n`);
      }
      return EXIT_USAGE;
    }
    if (
      error instanceof ClinicProvisioningError ||
      error instanceof ClinicExportError ||
      error instanceof ClinicDeletionError ||
      error instanceof PsychologyCryptoError ||
      error instanceof AdminUserConflictError ||
      error instanceof AdminUserValidationError ||
      error instanceof RehearsalClinicError
    ) {
      deps.stderr.write(`${error.message}\n`);
      return EXIT_REFUSED;
    }
    throw error;
  }
}
