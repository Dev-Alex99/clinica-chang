import { z } from "zod";
import { isJsonObject, jsonAt, jsonEqual, jsonSchema, mergeJson } from "./json-merge";
import type { Json, JsonObject, JsonPath } from "./json-merge";
import { sqlObjects } from "./migration-sql-objects";

/** Read access to a Drizzle migrations folder (`drizzle/`), by path relative to it. */
export interface MigrationFolder {
  /** The file's bytes, or undefined when it does not exist. */
  read(relativePath: string): Buffer | undefined;
}

/** A migrations folder at another revision, whose full file list is known. */
export interface MigrationFolderSnapshot extends MigrationFolder {
  readonly name: string;
  readonly files: readonly string[];
}

/** The branch would lose or corrupt migrations if rebased automatically; nothing was written. */
export class MigrationRebaseError extends Error {
  override readonly name = "MigrationRebaseError";
}

export interface MigrationRename {
  readonly from: string;
  readonly to: string;
}

export type MigrationRebasePlan =
  | { readonly kind: "no-branch-migrations" }
  | {
      readonly kind: "rebase";
      readonly renames: readonly MigrationRename[];
      /** Files to create or overwrite, by path relative to the migrations folder. */
      readonly writes: ReadonlyMap<string, Buffer>;
      readonly deletes: readonly string[];
    };

export const JOURNAL_PATH = "meta/_journal.json";

const journalEntrySchema = z
  .object({
    idx: z.number().int().nonnegative(),
    version: z.string(),
    when: z.number().int(),
    tag: z.string().regex(/^\d+_.+$/),
    breakpoints: z.boolean(),
  })
  .passthrough();

const journalSchema = z
  .object({ version: z.string(), dialect: z.string(), entries: z.array(journalEntrySchema) })
  .passthrough();

type JournalEntry = z.infer<typeof journalEntrySchema>;
type Journal = z.infer<typeof journalSchema>;

const snapshotIdsSchema = z.object({ id: z.string().min(1), prevId: z.string().min(1) });

interface Snapshot {
  readonly id: string;
  readonly content: JsonObject;
}

function migrationNumber(idx: number): string {
  return String(idx).padStart(4, "0");
}

function snapshotPath(idx: number): string {
  return `meta/${migrationNumber(idx)}_snapshot.json`;
}

function sqlPath(tag: string): string {
  return `${tag}.sql`;
}

/** Drizzle writes its JSON files with two-space indentation and no final newline. */
function drizzleJson(value: unknown): Buffer {
  return Buffer.from(JSON.stringify(value, null, 2));
}

function readRequired(folder: MigrationFolder, relativePath: string, where: string): Buffer {
  const content = folder.read(relativePath);
  if (content === undefined) {
    throw new MigrationRebaseError(`${where}: ${relativePath} is missing.`);
  }
  return content;
}

function parseJsonFile(content: Buffer, description: string): Json {
  try {
    return jsonSchema.parse(JSON.parse(content.toString("utf8")));
  } catch {
    throw new MigrationRebaseError(`${description} is not valid JSON.`);
  }
}

function readJournal(folder: MigrationFolder, where: string): Journal {
  const parsed = journalSchema.safeParse(
    parseJsonFile(readRequired(folder, JOURNAL_PATH, where), `${where}: ${JOURNAL_PATH}`),
  );
  if (!parsed.success) {
    throw new MigrationRebaseError(`${where}: ${JOURNAL_PATH} is not a Drizzle journal.`);
  }
  for (const [index, entry] of parsed.data.entries.entries()) {
    if (entry.idx !== index || !entry.tag.startsWith(`${migrationNumber(index)}_`)) {
      throw new MigrationRebaseError(
        `${where}: journal entry ${index} (${entry.tag}) is out of sequence.`,
      );
    }
  }
  return parsed.data;
}

function readSnapshot(folder: MigrationFolder, idx: number, where: string): Snapshot {
  const path = snapshotPath(idx);
  const content = parseJsonFile(readRequired(folder, path, where), `${where}: ${path}`);
  const ids = snapshotIdsSchema.safeParse(content);
  if (!isJsonObject(content) || !ids.success) {
    throw new MigrationRebaseError(`${where}: ${path} is not a Drizzle snapshot.`);
  }
  return { id: ids.data.id, content };
}

/** The snapshot with its chain links replaced, so they never take part in a merge. */
function withChain(content: JsonObject, id: string, prevId: string): JsonObject {
  return { ...content, id, prevId };
}

/** Postgres enum values: both sides may append (`ALTER TYPE ... ADD VALUE`) without a conflict. */
function isEnumValues(path: JsonPath): boolean {
  return path.length === 3 && path[0] === "enums" && path[2] === "values";
}

function describePath(path: JsonPath): string {
  return path.join(" > ");
}

interface RebaseInputs {
  readonly local: MigrationFolder;
  readonly integration: MigrationFolderSnapshot;
}

/**
 * Plans how to put the branch's own migrations (those the integration branch lacks) after the
 * integration's journal: their SQL is kept byte for byte under the next free numbers, and each
 * snapshot becomes the integration's latest schema plus the branch's own changes (three-way merge
 * against the last shared snapshot). Throws MigrationRebaseError, before anything is written, when
 * both sides changed the same schema object differently.
 */
export function planMigrationRebase({ local, integration }: RebaseInputs): MigrationRebasePlan {
  const branchWhere = "this branch";
  const localJournal = readJournal(local, branchWhere);
  const integrationJournal = readJournal(integration, integration.name);
  const integrationEntries = integrationJournal.entries;

  const isShared = (entry: JournalEntry): boolean => {
    const counterpart = integrationEntries[entry.idx];
    const localSql = local.read(sqlPath(entry.tag));
    const integrationSql = integration.read(sqlPath(entry.tag));
    return (
      counterpart?.tag === entry.tag &&
      localSql !== undefined &&
      integrationSql !== undefined &&
      localSql.equals(integrationSql)
    );
  };

  const firstOwn = localJournal.entries.findIndex((entry) => !isShared(entry));
  if (firstOwn === -1) {
    return { kind: "no-branch-migrations" };
  }
  const own = localJournal.entries.slice(firstOwn);
  const sharedAfterOwn = own.find(isShared);
  if (sharedAfterOwn !== undefined) {
    throw new MigrationRebaseError(
      `${sharedAfterOwn.tag} is in ${integration.name} but follows this branch's ${own[0]?.tag ?? ""}; ` +
        "the histories diverged in a way this command cannot rebase.",
    );
  }
  if (firstOwn === 0) {
    throw new MigrationRebaseError(`This branch shares no migration with ${integration.name}.`);
  }
  const integrationNew = integrationEntries.slice(firstOwn);

  const base = readSnapshot(local, firstOwn - 1, branchWhere);
  const integrationLatestIdx = integrationEntries.length - 1;
  const theirs = readSnapshot(integration, integrationLatestIdx, integration.name);
  const integrationMigrations = integrationNew.map((entry) => ({
    entry,
    snapshot: readSnapshot(integration, entry.idx, integration.name),
  }));

  const conflictLines: string[] = [];
  const ownMigrations = own.map((entry) => {
    const ours = readSnapshot(local, entry.idx, branchWhere);
    const oursPrevId = snapshotIdsSchema.parse(ours.content).prevId;
    const result = mergeJson(
      withChain(base.content, ours.id, oursPrevId),
      ours.content,
      withChain(theirs.content, ours.id, oursPrevId),
      isEnumValues,
    );
    for (const path of result.conflicts) {
      const baseValue = jsonAt(base.content, path);
      const theirTag =
        integrationMigrations.find(
          ({ snapshot }) => !jsonEqual(jsonAt(snapshot.content, path), baseValue),
        )?.entry.tag ?? integration.name;
      conflictLines.push(
        `  ${describePath(path)}: changed by ${entry.tag} (this branch) and ${theirTag} (${integration.name})`,
      );
    }
    if (!isJsonObject(result.value)) {
      throw new MigrationRebaseError(
        `${branchWhere}: snapshot of ${entry.tag} could not be merged.`,
      );
    }
    return { entry, id: ours.id, merged: result.value };
  });
  const integrationSqlObjects = integrationNew.map((entry) => ({
    tag: entry.tag,
    objects: sqlObjects(
      readRequired(integration, sqlPath(entry.tag), integration.name).toString("utf8"),
    ),
  }));
  for (const entry of own) {
    for (const object of sqlObjects(
      readRequired(local, sqlPath(entry.tag), branchWhere).toString("utf8"),
    )) {
      const theirs = integrationSqlObjects.find(({ objects }) => objects.has(object));
      if (theirs !== undefined) {
        conflictLines.push(
          `  ${object}: changed by ${entry.tag} (this branch) and ${theirs.tag} (${integration.name})`,
        );
      }
    }
  }
  const uniqueConflicts = [...new Set(conflictLines)];
  if (uniqueConflicts.length > 0) {
    throw new MigrationRebaseError(
      [
        `Migrations of this branch and of ${integration.name} change the same schema objects:`,
        ...uniqueConflicts,
        "Nothing was written. Merge those changes by hand and regenerate the branch's migration on top of " +
          `${integration.name}'s journal.`,
      ].join("\n"),
    );
  }

  const target = new Map<string, Buffer>();
  for (const file of integration.files) {
    target.set(file, readRequired(integration, file, integration.name));
  }
  const journalEntries: JournalEntry[] = [...integrationEntries];
  const renames: MigrationRename[] = [];
  let previous = { id: theirs.id, when: integrationEntries.at(-1)?.when ?? 0 };
  for (const [index, { entry, id, merged }] of ownMigrations.entries()) {
    const idx = integrationEntries.length + index;
    const tag = `${migrationNumber(idx)}_${entry.tag.replace(/^\d+_/, "")}`;
    // Drizzle's migrator only applies migrations newer than the last applied one.
    const when = Math.max(entry.when, previous.when + 1);
    journalEntries.push({ ...entry, idx, when, tag });
    target.set(sqlPath(tag), readRequired(local, sqlPath(entry.tag), branchWhere));
    target.set(snapshotPath(idx), drizzleJson({ ...merged, prevId: previous.id }));
    if (tag !== entry.tag) {
      renames.push({ from: entry.tag, to: tag });
    }
    previous = { id, when };
  }
  target.set(JOURNAL_PATH, drizzleJson({ ...integrationJournal, entries: journalEntries }));

  const writes = new Map(
    [...target].filter(([path, content]) => !(local.read(path)?.equals(content) ?? false)),
  );
  const deletes = own
    .flatMap((entry) => [sqlPath(entry.tag), snapshotPath(entry.idx)])
    .filter((path) => !target.has(path) && local.read(path) !== undefined);
  return { kind: "rebase", renames, writes, deletes };
}
