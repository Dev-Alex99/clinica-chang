import type { MetadataRoute } from "next";

/**
 * `/robots.txt`: nothing here is for search engines. The pages already say `noindex`
 * (`layout.tsx`); this also keeps crawlers from walking the public links (a clinic's privacy
 * notice, pré-cadastro, documents) and there is no sitemap that could list the clinics.
 */
export default function robots(): MetadataRoute.Robots {
  return { rules: { userAgent: "*", disallow: "/" } };
}
