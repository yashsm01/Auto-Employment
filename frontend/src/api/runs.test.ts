import { describe, expect, it } from "vitest";

import type { ProfileView } from "./profile";
import { savedNote } from "./runs";

const view = (changes: { closed_outside_areas?: number; reopened?: number }) =>
  ({ closed_outside_areas: 0, reopened: 0, ...changes }) as ProfileView;

describe("savedNote", () => {
  it("says only Saved. when nothing was closed or reopened", () => {
    expect(savedNote(view({}))).toBe("Saved.");
  });

  it("says how many jobs were reopened by the new shortlist score", () => {
    expect(savedNote(view({ reopened: 1 }))).toBe(
      "Saved. 1 job reopened by your new shortlist score.",
    );
    expect(savedNote(view({ reopened: 2 }))).toBe(
      "Saved. 2 jobs reopened by your new shortlist score.",
    );
  });

  it("gives both parts together, in order", () => {
    expect(savedNote(view({ closed_outside_areas: 1, reopened: 2 }))).toBe(
      "Saved. 1 open job outside your places was closed. 2 jobs reopened by your new shortlist score.",
    );
  });
});
