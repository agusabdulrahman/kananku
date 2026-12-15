/**
 * System reduced-motion preference (`prefers-reduced-motion`).
 * Pure and with no React dependency: outside the browser (SSR, tests) it counts as "no reduction".
 */

/** true when the user asked for reduced motion in the operating system. */
export function reduzirMovimento(): boolean {
  return typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/** Behavior of `scrollTo`/`scrollIntoView`: "instant" with reduced motion, "smooth" otherwise. */
export function comportamentoDeRolagem(): "instant" | "smooth" {
  return reduzirMovimento() ? "instant" : "smooth";
}
