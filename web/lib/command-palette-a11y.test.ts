import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

// There is no DOM environment in this repo's vitest (node, no jsdom/Playwright), so the
// palette's accessibility contract is checked in the component's source code.
const src = readFileSync(
  fileURLToPath(new URL("../app/components/CommandPalette.tsx", import.meta.url)),
  "utf8",
);

describe("CommandPalette: combobox/listbox semantics (#68)", () => {
  it("input is a combobox tied to the list and the active option", () => {
    expect(src).toContain('role="combobox"');
    expect(src).toContain('aria-label="Search group or action"');
    expect(src).toContain("aria-expanded={true}");
    expect(src).toContain("aria-controls={listboxId}");
    expect(src).toContain("aria-activedescendant=");
  });

  it("list is a listbox and each item is an option with aria-selected and a stable id", () => {
    expect(src).toContain('role="listbox"');
    expect(src).toContain('role="option"');
    expect(src).toContain("aria-selected={isActive}");
    expect(src).toContain("id={optionId(c.id)}");
  });

  it("returns focus to the trigger on close, except when a command navigates", () => {
    expect(src).toContain("devolverFoco.current = false");
    expect(src).toContain("if (devolverFoco.current && opener?.isConnected) opener.focus();");
  });
});
