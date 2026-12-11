/**
 * The cookie of a remembered browser. Over HTTPS (production) it carries the `__Host-` prefix, so
 * the browser only accepts it `Secure`, for `/` and without `Domain`: no subdomain can plant or
 * overwrite it. In development over plain HTTP that prefix would be refused, so it goes without.
 */
function isSecureEnvironment(): boolean {
  return process.env.NODE_ENV === "production";
}

export function getRememberedDeviceCookieName(): string {
  return isSecureEnvironment() ? "__Host-cc_mfa_device" : "cc_mfa_device";
}

export function getRememberedDeviceCookieOptions(expiresAt: Date): {
  readonly httpOnly: true;
  readonly sameSite: "lax";
  readonly secure: boolean;
  readonly path: "/";
  readonly expires: Date;
} {
  return {
    httpOnly: true,
    sameSite: "lax",
    secure: isSecureEnvironment(),
    path: "/",
    expires: expiresAt,
  };
}
