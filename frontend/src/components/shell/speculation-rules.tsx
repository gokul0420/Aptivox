/** Prerenders admin and reviewer pages on hover intent in browsers that support Speculation Rules. */
export function SpeculationRules({ patterns }: { patterns: string[] }) {
  const where = { or: patterns.map((p) => ({ href_matches: p })) };
  const rules = {
    prerender: [{ where, eagerness: "moderate" }],
    prefetch: [{ where, eagerness: "conservative" }],
  };
  return <script type="speculationrules" dangerouslySetInnerHTML={{ __html: JSON.stringify(rules) }} />;
}
