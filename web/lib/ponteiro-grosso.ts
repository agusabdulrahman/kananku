// Touch device (coarse pointer, e.g.: phone keyboard): there Enter
// has no Shift+Enter nearby, so Enter breaks the line and the Send button sends.
// Checked at keydown time (not at render), so it is safe in SSR.
export function ehPonteiroGrosso(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(pointer: coarse)").matches
  );
}
