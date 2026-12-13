"use client";

import { usePathname, useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import { z } from "zod";
import { ProductTour } from "@/components/ui/product-tour";
import { homePathFor } from "@/lib/auth/home-path";
import type { AuthActor } from "@/lib/auth/roles";
import { apiFetch } from "@/lib/client/api-fetch";
import { PRODUCT_TOUR_OUTCOMES } from "@/lib/product-tour/product-tour-outcomes";
import type { ProductTourOutcome } from "@/lib/product-tour/product-tour-outcomes";
import { ProductTourOffer } from "./product-tour-offer";
import { productTourSteps } from "./product-tour-steps";

const ENDPOINT = "/api/v1/product-tour";

const tourStateResponseSchema = z.object({
  data: z.object({
    shouldOffer: z.boolean(),
    outcome: z.enum(PRODUCT_TOUR_OUTCOMES).nullable(),
    version: z.number().int(),
    platformName: z.string().min(1),
  }),
});

/**
 * The step a running tour is on, kept for the tab's life only: a step on another page reloads the
 * app shell there, and the tour resumes from it. Whether the tour was completed or skipped is the
 * server's (per account and clinic), never the browser's.
 */
const resumeSchema = z.object({
  step: z.number().int().min(0),
  /** The step the tour changed page for, so a redirect skips it instead of looping. */
  arrivedFor: z.number().int().min(0).nullable(),
  /** The platform's name the tour was showing, so its title does not change with the page. */
  platformName: z.string().min(1).nullable().default(null),
});

type Resume = z.output<typeof resumeSchema>;

type Phase =
  | { readonly kind: "idle" }
  | { readonly kind: "offer" }
  | { readonly kind: "touring"; readonly run: number; readonly resume: Resume };

function readResume(key: string): Resume | null {
  try {
    const raw = window.sessionStorage.getItem(key);
    if (raw === null) {
      return null;
    }
    const parsed = resumeSchema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

function writeResume(key: string, resume: Resume | null): void {
  try {
    if (resume === null) {
      window.sessionStorage.removeItem(key);
    } else {
      window.sessionStorage.setItem(key, JSON.stringify(resume));
    }
  } catch {
    // Storage unavailable: a tour that changes page starts over there.
  }
}

async function saveOutcome(outcome: ProductTourOutcome): Promise<void> {
  try {
    await apiFetch(ENDPOINT, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ outcome }),
    });
  } catch {
    // Offline: the offer comes back on the next page, which is the honest outcome.
  }
}

export interface ProductTourHost {
  /** "Rever o tour" in the account menu. */
  readonly review: () => void;
  /** The offer or the running tour, to render inside the app shell. */
  readonly node: ReactNode;
}

/**
 * The first-run tour of the app shell (spec 07, ticket 03). On the account's landing page (where
 * the login takes it) in a clinic where it has neither completed nor skipped the tour, it offers
 * "Conhecer o CuraDesk" (never forced, and never over a working screen such as an encounter);
 * completing or skipping it is saved on the server, so it is not offered again on any device.
 * `review` starts it again at any time.
 */
export function useProductTourHost(actor: AuthActor, clinicId: string): ProductTourHost {
  const router = useRouter();
  const pathname = usePathname();
  const storageKey = `curadesk:product-tour:${actor.userId}:${clinicId}`;
  const steps = useMemo(() => productTourSteps(actor.roles), [actor.roles]);
  const [phase, setPhase] = useState<Phase>({ kind: "idle" });
  const [platformName, setPlatformName] = useState<string | null>(null);
  // The same name, for the resume written on each step without re-creating the callbacks.
  const platformNameRef = useRef<string | null>(null);

  useEffect(() => {
    const resumed = readResume(storageKey);
    if (resumed !== null) {
      platformNameRef.current = resumed.platformName;
      setPlatformName(resumed.platformName);
      setPhase({ kind: "touring", run: 0, resume: resumed });
    }
    let isCurrent = true;
    void (async () => {
      try {
        const response = await apiFetch(ENDPOINT);
        if (!response.ok || !isCurrent) {
          return;
        }
        const parsed = tourStateResponseSchema.safeParse(await response.json());
        if (!parsed.success || !isCurrent) {
          return;
        }
        platformNameRef.current = parsed.data.data.platformName;
        setPlatformName(parsed.data.data.platformName);
        if (parsed.data.data.shouldOffer) {
          setPhase((current) => (current.kind === "idle" ? { kind: "offer" } : current));
        }
      } catch {
        // No offer this time; the next page asks again.
      }
    })();
    return () => {
      isCurrent = false;
    };
  }, [storageKey]);

  const start = useCallback((): void => {
    const resume: Resume = { step: 0, arrivedFor: null, platformName: platformNameRef.current };
    writeResume(storageKey, resume);
    setPhase((current) => ({
      kind: "touring",
      run: current.kind === "touring" ? current.run + 1 : 1,
      resume,
    }));
  }, [storageKey]);

  const finish = useCallback(
    (outcome: ProductTourOutcome): void => {
      writeResume(storageKey, null);
      setPhase({ kind: "idle" });
      void saveOutcome(outcome);
    },
    [storageKey],
  );

  const onNavigate = useCallback(
    (route: string, index: number): void => {
      writeResume(storageKey, {
        step: index,
        arrivedFor: index,
        platformName: platformNameRef.current,
      });
      router.push(route);
    },
    [router, storageKey],
  );

  const onStepChange = useCallback(
    (index: number): void => {
      writeResume(storageKey, {
        step: index,
        arrivedFor: null,
        platformName: platformNameRef.current,
      });
    },
    [storageKey],
  );

  const label = `Conhecer o ${platformName ?? "sistema"}`;
  let node: ReactNode = null;
  if (phase.kind === "offer" && pathname === homePathFor(actor.roles)) {
    node = (
      <ProductTourOffer
        title={label}
        stepCount={steps.length}
        onStart={start}
        onDismiss={() => {
          finish("DISMISSED");
        }}
      />
    );
  } else if (phase.kind === "touring" && steps.length > 0) {
    node = (
      <ProductTour
        key={phase.run}
        label={label}
        steps={steps}
        startAt={Math.min(phase.resume.step, steps.length - 1)}
        arrivedFor={phase.resume.arrivedFor}
        pathname={pathname}
        onNavigate={onNavigate}
        onStepChange={onStepChange}
        onFinish={finish}
      />
    );
  }
  return { review: start, node };
}
