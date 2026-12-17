import type { MetadataRoute } from "next";

// Strumento interno: nessuna pagina va indicizzata.
export default function robots(): MetadataRoute.Robots {
  return { rules: { userAgent: "*", disallow: "/" } };
}
