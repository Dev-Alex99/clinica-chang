# Lost Link Clicks After a Prefetch (2026-12-17)

## Timeline

### 2026-12-17 — Incident: `reception-to-prescription.spec.ts:18` fails now and then
- Between 00:00 and 00:40 in Bahia the spec failed in 1 of 3 full `pnpm test:e2e` runs on `develop`, and twice in a row for another agent, while passing alone. Every failure was the same: the secretary's click on "Agenda" in the app bar, right after the login landed on `/recepcao`, left the address on `/recepcao` for the whole 20 s.
- The midnight was a coincidence: the seed's times play no part. Five full runs from 00:38 passed. A probe that logs the secretary in again and again and clicks "Agenda" as soon as it shows lost 59 of 420 clicks, at any hour and with no other spec before it.
- What a lost click looks like: the `<Link>` takes the click (`defaultPrevented`), the router fetches `/recepcao/agenda` (200) and its chunk, and nothing is rendered. A React DevTools-style hook in the page showed the root afterwards with the navigation's transition lanes pending and all of them suspended, none pinged. React had stopped waiting: the navigation showed only at the next update of the page, a second click or the waiting room's 30 s clock (one lost click committed 30.0 s later, 13 ms after that clock's tick).
- Cause: the React that Next.js 15.5.29 bundles (`19.2.0-canary-0bdb9206-20250818`; the 15.5.31 backport bundles the same one) loses the wake-up of a transition that waits for data while another update renders. Right after the reception page appears, its queue, referrals and live-stream requests update the page several times in the same ~50 ms in which the test clicks. Every page is dynamic and the root `src/app/loading.tsx` is the first loading boundary, so a `<Link>`'s automatic prefetch holds only that loading shell, and a navigation from it waits for the page a second time: with the prefetch the window was about 50 times wider.
- A production bug, not only a test one: a click can do nothing until the next update of the page, up to 30 s on the reception, and the user clicks again. Rare once the prefetch is off.
- Fix: `AppLink` (`src/components/ui/app-link.tsx`) is the app's one link, a `<Link prefetch={false}>`; lint forbids importing `next/link` anywhere else in `src/`. The prefetch gave nothing but the "Carregando..." shell. Without it the probe and the E2E lost 2 clicks in about 640.
- Left: the lost wake-up itself is in React. A Next.js release that bundles a newer React should be checked with the probe (it lives in the 2026-12-17 implementer's scratch notes: log in, click at once, read `__REACT_DEVTOOLS_GLOBAL_HOOK__`'s root lanes on a loss). A spec that repeats the click many times would flake on the remaining 1 in 300, so none was added.

## Related Pages
- [E2E Dev-Server Compile Stalls](./e2e-dev-server-compile-stalls.md)
- [Intermittent 500s and the E2E Clinic Day](./intermittent-500s-and-clinic-day.md)
- [Wiki Index](../index.md)
