import path from "node:path";
import { ESLint, RuleTester } from "eslint";
import { describe, expect, it } from "vitest";
import { noUnlockedCheckThenInsert } from "./no-unlocked-check-then-insert.mjs";

RuleTester.describe = describe;
RuleTester.it = it;
RuleTester.itOnly = it.only;

const repoRoot = path.resolve(__dirname, "..");
const eslint = new ESLint({ cwd: repoRoot });

const RULE = "clinica/no-unlocked-check-then-insert";
const servicePath = "src/lib/example/example-service.ts";

async function findings(code: string, filePath = servicePath): Promise<number> {
  const [result] = await eslint.lintText(code, { filePath: path.join(repoRoot, filePath) });
  return (result?.messages ?? []).filter((message) => message.ruleId === RULE).length;
}

const header = [
  'import { eq, sql } from "drizzle-orm";',
  'import { lockEncounter, type LockedEncounter } from "@/db/row-locks";',
  'import { encounters, encounterTriages } from "@/db/schema";',
  'import type { TenantScope, TenantTx } from "@/db/tenant-scope";',
  "",
].join("\n");

/** The shape of the first `recordTriage` (spec 03, ticket 07): read the row, insert when missing. */
const checkThenInsert = [
  "    const [existing] = await tx.select().from(encounterTriages).where(eq(encounterTriages.encounterId, id));",
  "    if (existing === undefined) {",
  "      await tx.insert(encounterTriages).values({ encounterId: id });",
  "    }",
].join("\n");

function inRun(body: string): string {
  return [
    header,
    "export async function save(scope: TenantScope, id: string): Promise<void> {",
    "  await scope.run(async (tx) => {",
    body,
    "  });",
    "}",
    "",
  ].join("\n");
}

describe("no unlocked check-then-insert on one transaction", () => {
  it("fails on a read of a table followed by an insert into it in scope.run", async () => {
    expect(await findings(inRun(checkThenInsert))).toBe(1);
  });

  it("fails on the same shape in db.transaction, on a typed TenantTx and with tx.query / $count reads", async () => {
    const transaction = [
      header,
      "declare const db: { transaction<T>(fn: (tx: TenantTx) => Promise<T>): Promise<T> };",
      "export async function save(id: string): Promise<void> {",
      "  await db.transaction(async (tx) => {",
      checkThenInsert,
      "  });",
      "}",
      "",
    ].join("\n");
    const typedClient = [
      header,
      "export async function save(tx: TenantTx, id: string): Promise<void> {",
      "  const existing = await tx.query.encounterTriages.findFirst({ where: eq(encounterTriages.encounterId, id) });",
      "  if (existing === undefined) await tx.insert(encounterTriages).values({ encounterId: id });",
      "}",
      "",
    ].join("\n");
    const counted = inRun(
      [
        "    const n = await tx.$count(encounterTriages, eq(encounterTriages.encounterId, id));",
        "    if (n === 0) await tx.insert(encounterTriages).values({ encounterId: id });",
      ].join("\n"),
    );

    expect(await findings(transaction)).toBe(1);
    expect(await findings(typedClient)).toBe(1);
    expect(await findings(counted)).toBe(1);
  });

  it("does not count FOR UPDATE on the checked table itself: a missing row locks nothing", async () => {
    const body = [
      '    const [existing] = await tx.select().from(encounterTriages).where(eq(encounterTriages.encounterId, id)).for("update");',
      "    if (existing === undefined) await tx.insert(encounterTriages).values({ encounterId: id });",
    ].join("\n");

    expect(await findings(inRun(body))).toBe(1);
  });

  it("fails when the lock is only taken after the read", async () => {
    const body = [
      checkThenInsert.split("\n")[0],
      "    await lockEncounter(tx, id);",
      ...checkThenInsert.split("\n").slice(1),
    ].join("\n");

    expect(await findings(inRun(body))).toBe(1);
  });

  it("allows the read after a lock helper, a parent row FOR UPDATE or an advisory lock", async () => {
    const helper = ["    await lockEncounter(tx, id);", checkThenInsert].join("\n");
    const parentRow = [
      '    await tx.select().from(encounters).where(eq(encounters.id, id)).for("no key update");',
      checkThenInsert,
    ].join("\n");
    const advisory = [
      "    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${id}, 0))`);",
      checkThenInsert,
    ].join("\n");

    expect(await findings(inRun(helper))).toBe(0);
    expect(await findings(inRun(parentRow))).toBe(0);
    expect(await findings(inRun(advisory))).toBe(0);
  });

  it("allows an insert that resolves the conflict with ON CONFLICT", async () => {
    const body = [
      "    const [existing] = await tx.select().from(encounterTriages).where(eq(encounterTriages.encounterId, id));",
      "    if (existing === undefined) await tx.insert(encounterTriages).values({ encounterId: id }).onConflictDoNothing();",
    ].join("\n");

    expect(await findings(inRun(body))).toBe(0);
  });

  it("allows an optimistic version bump between the read and the insert", async () => {
    const body = [
      "    const [existing] = await tx.select().from(encounterTriages).where(eq(encounterTriages.encounterId, id));",
      "    await tx.update(encounters).set({ version: sql`${encounters.version} + 1` }).where(eq(encounters.id, id));",
      "    if (existing === undefined) await tx.insert(encounterTriages).values({ encounterId: id });",
    ].join("\n");

    expect(await findings(inRun(body))).toBe(0);
  });

  it("allows a helper that receives the lock proof (LockedEncounter) from its caller", async () => {
    const code = [
      header,
      "export async function save(tx: TenantTx, locked: LockedEncounter): Promise<void> {",
      "  const id = locked.row.id;",
      checkThenInsert,
      "}",
      "",
    ].join("\n");

    expect(await findings(code)).toBe(0);
  });

  it("ignores reads and inserts of different tables, and other functions' reads", async () => {
    const otherTable = [
      "    await tx.select().from(encounters).where(eq(encounters.id, id));",
      "    await tx.insert(encounterTriages).values({ encounterId: id });",
    ].join("\n");
    const otherFunction = [
      header,
      "async function load(tx: TenantTx, id: string) {",
      "  return tx.select().from(encounterTriages).where(eq(encounterTriages.encounterId, id));",
      "}",
      "export async function save(tx: TenantTx, id: string): Promise<void> {",
      "  await load(tx, id);",
      "  await tx.insert(encounterTriages).values({ encounterId: id });",
      "}",
      "",
    ].join("\n");

    expect(await findings(inRun(otherTable))).toBe(0);
    expect(await findings(otherFunction)).toBe(0);
  });

  it("leaves tests alone", async () => {
    expect(await findings(inRun(checkThenInsert), "src/lib/example/example-service.test.ts")).toBe(
      0,
    );
  });
});

describe("no-unlocked-check-then-insert only counts a lock on the same transaction that always runs (RuleTester)", () => {
  const tester = new RuleTester({
    languageOptions: { ecmaVersion: "latest", sourceType: "module" },
  });
  const lines = (...source: string[]) => source.join("\n");
  const read =
    "    const [existing] = await tx.select().from(triages).where(eq(triages.encounterId, id));";
  const insert =
    "    if (existing === undefined) await tx.insert(triages).values({ encounterId: id });";
  /** A `scope.run` transaction whose body is `body`, with `other` a second transaction in scope. */
  const inRun = (...body: string[]) =>
    lines(
      'import { lockEncounter } from "@/db/row-locks";',
      "export async function save(scope, other, id, flag) {",
      "  await scope.run(async (tx) => {",
      ...body,
      "  });",
      "}",
    );
  const unlocked = [{ messageId: "unlocked" }];

  tester.run("no-unlocked-check-then-insert", noUnlockedCheckThenInsert, {
    valid: [
      inRun("    await lockEncounter(tx, id);", read, insert),
      inRun(
        '    await tx.select().from(encounters).where(eq(encounters.id, id)).for("no key update");',
        read,
        insert,
      ),
      inRun(
        "    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${id}, 0))`);",
        read,
        insert,
      ),
      inRun("    const t = tx;", "    await lockEncounter(t, id);", read, insert),
      inRun("    for (const each of [id]) await lockEncounter(tx, each);", read, insert),
      inRun(
        "    for (const each of [id]) {",
        "      await lockEncounter(tx, each);",
        "    }",
        read,
        insert,
      ),
      lines(
        "export async function checkIn(scope, id, flag) {",
        "  await scope.run(async (tx) => {",
        "    if (flag) {",
        "      const [existing] = await tx.select().from(triages).where(eq(triages.encounterId, id));",
        "      if (existing) throw new Error('conflict');",
        "      await tx.update(encounters).set({ version: 2 }).where(eq(encounters.id, id));",
        "    }",
        "    await tx.insert(triages).values({ encounterId: id });",
        "  });",
        "}",
      ),
      inRun("    if (flag) {", "      await lockEncounter(tx, id);", read, insert, "    }"),
    ],
    invalid: [
      // A lock on another transaction, or on a value that is not a transaction.
      { code: inRun("    await lockEncounter(other, id);", read, insert), errors: unlocked },
      { code: inRun("    await lockPatient(id);", read, insert), errors: unlocked },
      {
        code: inRun(
          '    await other.select().from(encounters).where(eq(encounters.id, id)).for("update");',
          read,
          insert,
        ),
        errors: unlocked,
      },
      {
        code: inRun(
          "    await other.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${id}, 0))`);",
          read,
          insert,
        ),
        errors: unlocked,
      },
      {
        code: inRun(
          read,
          "    await other.update(encounters).set({ version: 2 }).where(eq(encounters.id, id));",
          insert,
        ),
        errors: unlocked,
      },
      // A lock taken on only some paths to the read.
      { code: inRun("    if (flag) await lockEncounter(tx, id);", read, insert), errors: unlocked },
      {
        code: inRun("    if (flag) { await lockEncounter(tx, id); }", read, insert),
        errors: unlocked,
      },
      { code: inRun("    flag && (await lockEncounter(tx, id));", read, insert), errors: unlocked },
      {
        code: inRun("    await (flag ? lockEncounter(tx, id) : undefined);", read, insert),
        errors: unlocked,
      },
      {
        code: inRun(
          read,
          "    if (flag) await tx.update(encounters).set({ version: 2 }).where(eq(encounters.id, id));",
          insert,
        ),
        errors: unlocked,
      },
      // A `const` alias of the transaction is followed.
      {
        code: inRun("    const t = tx;", read.replace("await tx.", "await t."), insert),
        errors: unlocked,
      },
    ],
  });
});
