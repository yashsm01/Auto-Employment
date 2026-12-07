import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it } from "vitest";

import { mockApi, renderPage } from "../test/utils";
import SearchSettingsForm, { type SearchSettings } from "./SearchSettingsForm";

const settings = (search_queries: string[]): SearchSettings => ({
  search_queries,
  regions: [],
  work_rights: null,
  salary_min: null,
  avoid_keywords: [],
  shortlist_threshold: 70,
});

const words = (count: number) => Array.from({ length: count }, (_, index) => `Role ${index + 1}`);

function Harness({ initial }: { initial: SearchSettings }) {
  const [value, setValue] = useState(initial);
  const [onlyThese, setOnlyThese] = useState(false);
  return (
    <SearchSettingsForm
      value={value}
      onChange={setValue}
      onlyThese={onlyThese}
      onOnlyTheseChange={setOnlyThese}
    />
  );
}

function renderForm(initial: SearchSettings) {
  mockApi({ "GET /profile/places": () => ({ body: [] }) });
  return renderPage(<Harness initial={initial} />);
}

describe("SearchSettingsForm", () => {
  it("counts search words out of 20", async () => {
    const user = userEvent.setup();
    renderForm(settings(words(12)));

    expect(screen.getByText("12 of 20")).toBeInTheDocument();
    await user.type(screen.getByLabelText("Add a search"), "Driver{Enter}");
    expect(screen.getByText("13 of 20")).toBeInTheDocument();
  });

  it("refuses a 21st search word with a message", async () => {
    const user = userEvent.setup();
    renderForm(settings(words(20)));

    await user.type(screen.getByLabelText("Add a search"), "Driver{Enter}");

    expect(await screen.findByRole("alert")).toHaveTextContent("You can have up to 20 search words");
    expect(screen.getByText("20 of 20")).toBeInTheDocument();
    expect(screen.queryByText("Driver")).not.toBeInTheDocument();
  });
});
