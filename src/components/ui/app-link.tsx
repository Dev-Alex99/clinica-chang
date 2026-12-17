import Link from "next/link";
import type { ComponentProps } from "react";

export type AppLinkProps = Omit<ComponentProps<typeof Link>, "prefetch">;

/**
 * The app's one client-side link: a Next.js `<Link>` that never prefetches.
 *
 * The React that Next.js 15.5 bundles sometimes loses the wake-up of a navigation that waits for
 * data while another update renders: the click is taken, the page is fetched, and nothing shows
 * until some later update of the page. Every page here is dynamic and the root `loading.tsx` is
 * the first loading boundary, so a prefetch only holds the "Carregando..." shell, and navigating
 * from it waits for the page a second time. With the prefetch, 6 to 13 of 60 clicks made right
 * after the login were lost; without it, 2 of about 640 (wiki
 * environment/lost-link-clicks-after-prefetch).
 */
export function AppLink(props: AppLinkProps) {
  return <Link {...props} prefetch={false} />;
}
