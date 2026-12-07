import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import ScoreRange, { scoreChipLabel } from "./ScoreRange";

describe("ScoreRange", () => {
  it("shows an error and does not apply a From above 100", async () => {
    const user = userEvent.setup();
    const onApply = vi.fn();
    render(<ScoreRange min="" max="" onApply={onApply} />);
    await user.type(screen.getByLabelText("From"), "120");
    await user.click(screen.getByRole("button", { name: "Apply" }));
    expect(screen.getByText("Use a score from 0 to 100")).toBeInTheDocument();
    expect(onApply).not.toHaveBeenCalled();
  });

  it("shows the same error for a score that is not a whole number", async () => {
    const user = userEvent.setup();
    const onApply = vi.fn();
    render(<ScoreRange min="" max="" onApply={onApply} />);
    await user.type(screen.getByLabelText("From"), "1.5");
    await user.click(screen.getByRole("button", { name: "Apply" }));
    expect(screen.getByText("Use a score from 0 to 100")).toBeInTheDocument();
    expect(onApply).not.toHaveBeenCalled();
  });

  it("applies a From with no To as a lower bound only", async () => {
    const user = userEvent.setup();
    const onApply = vi.fn();
    render(<ScoreRange min="" max="" onApply={onApply} />);
    await user.type(screen.getByLabelText("From"), "60");
    await user.click(screen.getByRole("button", { name: "Apply" }));
    expect(onApply).toHaveBeenCalledWith("60", "");
  });

  it("follows new min and max props", () => {
    const { rerender } = render(<ScoreRange min="60" max="" onApply={vi.fn()} />);
    expect(screen.getByLabelText("From")).toHaveValue(60);
    rerender(<ScoreRange min="" max="80" onApply={vi.fn()} />);
    expect(screen.getByLabelText("From")).toHaveValue(null);
    expect(screen.getByLabelText("To")).toHaveValue(80);
  });

  it("labels the score chip", () => {
    expect(scoreChipLabel("60", "100")).toBe("Score: 60–100");
    expect(scoreChipLabel("60", "")).toBe("Score: 60 and up");
    expect(scoreChipLabel("", "80")).toBe("Score: up to 80");
    expect(scoreChipLabel("", "")).toBeNull();
  });
});
