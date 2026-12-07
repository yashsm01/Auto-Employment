import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook } from "@testing-library/react";
import { createElement, type ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";

import type { SearchSettingsUpdate } from "../api/profile";
import { mockApi } from "../test/utils";
import { useSaveSearchSettings } from "./useProfile";

describe("useSaveSearchSettings", () => {
  it("refreshes the jobs list along with the other views that show places", async () => {
    mockApi({ "PUT /profile/search": () => ({ body: {} }) });
    const client = new QueryClient();
    const invalidate = vi.spyOn(client, "invalidateQueries");
    const wrapper = ({ children }: { children: ReactNode }) =>
      createElement(QueryClientProvider, { client }, children);
    const { result } = renderHook(() => useSaveSearchSettings(), { wrapper });

    await result.current.mutateAsync({ regions: [] } as unknown as SearchSettingsUpdate);

    const keys = invalidate.mock.calls.map(([filters]) => filters?.queryKey?.[0]);
    expect(keys).toEqual(expect.arrayContaining(["profile", "search-plan", "pipeline", "shortlist", "jobs"]));
  });
});
