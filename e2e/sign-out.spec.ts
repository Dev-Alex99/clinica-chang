import { expect, test, type Request } from "./support/test";
import { resetLoginLimit } from "./support/reset-login-limit";
import { resetStaffMfa } from "./support/reset-mfa";
import { openAccountMenu, signIn } from "./support/staff-session";

// QA 06/12: "Sair" from the doctor's queue stops its polls and its live stream before the logout,
// so no request of the leaving session gets a 401 and "Sua sessão expirou" never shows. The
// fixture of every spec fails on a 401 the test did not declare, so the console is checked too.

const DOCTOR = { email: "medico.usg@clinicachang.local", password: "DevOnly!Doctor2026" };
const EXPIRED_DIALOG_SEEN = "__sessionExpiredDialogSeen";

test.afterAll(async () => {
  await resetLoginLimit([DOCTOR.email]);
});

test("Sair from the doctor's queue leaves without a 401 or the session-expired dialog", async ({
  browser,
}) => {
  await resetStaffMfa([DOCTOR.email]);
  const doctor = await signIn(browser, DOCTOR, { enrollsMfa: true, landsOn: /\/atendimento$/ });
  await expect(doctor.getByRole("heading", { level: 1, name: "Início" })).toBeVisible();
  const rejected: string[] = [];
  const inFlight = new Set<Request>();
  doctor.on("request", (request) => {
    if (new URL(request.url()).pathname.startsWith("/api/")) {
      inFlight.add(request);
    }
  });
  doctor.on("requestfailed", (request) => inFlight.delete(request));
  doctor.on("response", (response) => {
    inFlight.delete(response.request());
    if (response.status() === 401) {
      rejected.push(new URL(response.url()).pathname);
    }
  });
  // The page is not reloaded on the way to /login, so this watcher sees the whole sign-out.
  await doctor.evaluate((flag) => {
    const seen = (): boolean => (document.body.textContent ?? "").includes("Sua sessão expirou");
    new MutationObserver(() => {
      if (seen()) {
        Reflect.set(window, flag, true);
      }
    }).observe(document.body, { childList: true, subtree: true, characterData: true });
  }, EXPIRED_DIALOG_SEEN);

  const menu = await openAccountMenu(doctor);
  // The queue refreshes on focus, as when the doctor comes back to the tab to sign out.
  await doctor.evaluate(() => {
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await menu.getByRole("button", { name: "Sair", exact: true }).click();
  await expect(doctor).toHaveURL(/\/login$/);
  await expect(doctor.getByRole("button", { name: "Entrar", exact: true })).toBeVisible();
  // Every request of the leaving session (its stream included) is answered or aborted.
  await expect.poll(() => [...inFlight].map((request) => request.url())).toEqual([]);

  expect(rejected).toEqual([]);
  expect(
    await doctor.evaluate((flag) => Reflect.get(window, flag) === true, EXPIRED_DIALOG_SEEN),
  ).toBe(false);
});
