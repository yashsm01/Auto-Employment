import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import Pager from "./Pager";

describe("Pager", () => {
  it("shows the range and the total", () => {
    render(<Pager page={2} pageSize={25} total={216} shown={25} onPage={vi.fn()} />);
    expect(screen.getByText("Showing 26–50 of 216")).toBeInTheDocument();
  });

  it("disables Next on the last page", () => {
    render(<Pager page={9} pageSize={25} total={216} shown={16} onPage={vi.fn()} />);
    expect(screen.getByRole("button", { name: "Next" })).toBeDisabled();
  });

  it("shows the first, last and current pages with gaps, and marks the current page", () => {
    render(<Pager page={2} pageSize={25} total={216} shown={25} onPage={vi.fn()} />);
    const pageButtons = screen.getAllByRole("button", { name: /^Page \d+$/ });
    expect(pageButtons.map((button) => button.getAttribute("aria-label"))).toEqual([
      "Page 1",
      "Page 2",
      "Page 3",
      "Page 9",
    ]);
    expect(screen.getByText("…")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Page 2" })).toHaveAttribute("aria-current", "page");
  });

  it("renders nothing when there are no results", () => {
    const { container } = render(
      <Pager page={1} pageSize={25} total={0} shown={0} onPage={vi.fn()} />,
    );
    expect(container).toBeEmptyDOMElement();
  });

  it("explains a page past the end and offers page 1", async () => {
    const user = userEvent.setup();
    const onPage = vi.fn();
    render(<Pager page={5} pageSize={25} total={10} shown={0} onPage={onPage} />);
    expect(screen.getByText("This page is past the end of the list.")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Go to page 1" }));
    expect(onPage).toHaveBeenCalledWith(1);
  });
});
