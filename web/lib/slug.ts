// Same logic as the collector slug (src/storage/paths.ts) — it must match in order to
// open the right group folder (data/<slug>/).
const COMBINING_MARKS = /[̀-ͯ]/g;

export function slugify(value: string): string {
  const slug = value
    .normalize("NFKD")
    .replace(COMBINING_MARKS, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "") // after the previous step no "--" is left
    .slice(0, 80);
  return slug || "sem-nome";
}
