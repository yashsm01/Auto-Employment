import { act, renderHook } from "@testing-library/react";
import { createElement, type ReactNode } from "react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { describe, expect, it } from "vitest";

import { pick, useListParams } from "./useListParams";

function setup(route: string) {
  return renderHook(() => ({ list: useListParams(), location: useLocation() }), {
    wrapper: ({ children }: { children: ReactNode }) =>
      createElement(MemoryRouter, { initialEntries: [route] }, children),
  });
}

describe("useListParams", () => {
  it("update sets a value and removes page", () => {
    const { result } = setup("/jobs?page=3");
    act(() => result.current.list.update({ source: "trademe" }));
    expect(result.current.location.search).toBe("?source=trademe");
  });

  it("update with an empty value removes the key", () => {
    const { result } = setup("/jobs?source=trademe&page=2");
    act(() => result.current.list.update({ source: "" }));
    expect(result.current.location.search).toBe("");
  });

  it("treats a page that is not a whole number of at least 1 as page 1", () => {
    const abc = setup("/jobs?page=abc");
    expect(abc.result.current.list.page).toBe(1);
    const zero = setup("/jobs?page=0");
    expect(zero.result.current.list.page).toBe(1);
  });

  it("sortBy writes sort and dir and removes page", () => {
    const { result } = setup("/jobs?page=2");
    act(() => result.current.list.sortBy("score", "asc"));
    const params = new URLSearchParams(result.current.location.search);
    expect(params.get("sort")).toBe("score");
    expect(params.get("dir")).toBe("asc");
    expect(params.has("page")).toBe(false);
  });

  it("clear keeps only the listed keys", () => {
    const { result } = setup("/jobs?tab=new&source=trademe&q=welder");
    act(() => result.current.list.clear(["tab"]));
    expect(result.current.location.search).toBe("?tab=new");
  });

  it("pick returns undefined for a value that is not allowed", () => {
    expect(pick("x", ["a", "b"])).toBeUndefined();
    expect(pick("b", ["a", "b"])).toBe("b");
  });
});
