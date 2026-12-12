import { expect, test } from "./support/test";
import { resetLoginLimit } from "./support/reset-login-limit";

// QA 06/10: a form sent before React hydrates is the browser's own submission. As a GET it put the
// e-mail and the password in the URL (and so in the history, the proxy's logs and the Referer).

const SECRETARY = { email: "secretaria@clinicachang.local", password: "DevOnly!Secretary2026" };

test.afterAll(async () => {
  await resetLoginLimit([SECRETARY.email]);
});

test("a login sent as soon as the page arrives never puts the credentials in the URL", async ({
  page,
}) => {
  const visited: string[] = [];
  page.on("framenavigated", (frame) => {
    if (frame === page.mainFrame()) visited.push(frame.url());
  });

  // `commit`: the HTML has only started to arrive, long before React hydrates it.
  await page.goto("/login?next=%2Frecepcao", { waitUntil: "commit" });
  await page.getByLabel("E-mail", { exact: true }).fill(SECRETARY.email);
  await page.getByLabel("Senha", { exact: true }).fill(SECRETARY.password);
  await page.getByLabel("Senha", { exact: true }).press("Enter");

  await expect(page).toHaveURL(/\/recepcao$/);
  for (const url of visited) {
    expect(url).not.toContain("password");
    expect(url).not.toContain("secretaria");
  }
});

test("the login page answers a native POST by rendering itself again, empty", async ({ page }) => {
  const response = await page.request.post("/login?next=%2Frecepcao", {
    form: { email: SECRETARY.email, password: SECRETARY.password },
    maxRedirects: 0,
  });

  expect(response.status()).toBe(200);
  const html = await response.text();
  expect(html).toContain("Entrar");
  expect(html).not.toContain(SECRETARY.password);
});
