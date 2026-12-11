import { randomBytes } from "node:crypto";
import { Client } from "pg";

/** A throwaway cluster role; roles are global to the server, so every test drops its own. */
export interface DisposableRole {
  readonly name: string;
  drop(): Promise<void>;
}

/** The same database, acting as `role` after connecting (like the E2E and dev app role URL). */
export function withSessionRole(databaseUrl: string, role: string): string {
  const url = new URL(databaseUrl);
  url.searchParams.set("options", `-c role=${role}`);
  return url.toString();
}

async function asOwner<T>(ownerUrl: string, work: (client: Client) => Promise<T>): Promise<T> {
  const client = new Client({ connectionString: ownerUrl });
  await client.connect();
  try {
    return await work(client);
  } finally {
    await client.end();
  }
}

/**
 * Creates a non-superuser role with BYPASSRLS that the owner may `SET ROLE` to: the shape of a
 * dedicated migration owner, which the running app must never use.
 */
export async function createBypassRlsRole(ownerUrl: string): Promise<DisposableRole> {
  const name = `clinica_chang_bypass_${randomBytes(6).toString("hex")}`;
  await asOwner(ownerUrl, async (client) => {
    await client.query(`CREATE ROLE ${name} NOLOGIN NOSUPERUSER BYPASSRLS`);
    await client.query(`GRANT ${name} TO CURRENT_USER`);
  });
  return {
    name,
    drop: () =>
      asOwner(ownerUrl, async (client) => {
        await client.query(`DROP ROLE IF EXISTS ${name}`);
      }),
  };
}
