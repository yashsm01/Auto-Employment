import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it } from "vitest";

import type { Shortlist, ShortlistItem } from "../api/pipeline";
import { mockApi } from "../test/utils";
import { useDecision } from "./useShortlist";

const TARGET = "00000000-0000-0000-0000-00000000000a";
const OTHER = "00000000-0000-0000-0000-00000000000b";

function job(id: string): ShortlistItem {
  return {
    id,
    score: 88,
    title: "Example Role",
    company: "Example Freight Tech",
    city: "Timaru",
    salary: "",
    source: "Example",
    source_group: "Example",
    matched_skills: [],
    missing_skills: [],
    reason: "",
    url: null,
    is_example: true,
    required_covered: 0,
    required_total: 0,
    requirements_split: false,
  };
}

function page(items: ShortlistItem[], total: number): Shortlist {
  return { items, total, page: 1, page_size: 25, options: {} };
}

/** A client holding the given shortlist pages, and the decision hook on top of it. */
function setup(seed: [unknown[], Shortlist][]) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  for (const [key, data] of seed) client.setQueryData(key, data);
  mockApi({ [`POST /applications/${TARGET}/decision`]: () => ({ body: { ok: true } }) });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  const { result } = renderHook(() => useDecision(), { wrapper });
  return { client, result };
}

describe("useDecision", () => {
  it("removes the job and lowers the total only in cached pages that held it", async () => {
    const { client, result } = setup([
      [["shortlist", { q: "welder" }], page([job(TARGET), job(OTHER)], 2)],
      [["shortlist", { q: "driver" }], page([job(OTHER)], 3)],
    ]);

    await act(async () => {
      await result.current.mutateAsync({ item: job(TARGET), action: "approve" });
    });

    expect(client.getQueryData<Shortlist>(["shortlist", { q: "welder" }])).toEqual(
      page([job(OTHER)], 1),
    );
    expect(client.getQueryData<Shortlist>(["shortlist", { q: "driver" }])).toEqual(
      page([job(OTHER)], 3),
    );
  });

  it("the unfiltered badge count drops by one even when its page does not hold the job", async () => {
    const { client, result } = setup([[["shortlist", {}], page([job(OTHER)], 5)]]);

    await act(async () => {
      await result.current.mutateAsync({ item: job(TARGET), action: "approve" });
    });

    expect(client.getQueryData<Shortlist>(["shortlist", {}])).toEqual(page([job(OTHER)], 4));
  });
});
