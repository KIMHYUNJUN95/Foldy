import { describe, expect, it } from "vitest";
import { memberSearch } from "../member-search";

const staff = [
  { name: "Alex", email: "alex12@example.com", phone: "080-3333-5555" },
  { name: "Kim", email: "kim@example.com", phone: "+81 (90) 1234-0000" },
];

describe("PC 직원 검색", () => {
  it.each([
    [" ALEX12@example.com ", ["Alex"]],
    ["alex12", ["Alex"]],
    ["Kim12", []],
    ["+81 (90) 12", ["Kim"]],
    ["90-12", ["Kim"]],
    ["34", ["Kim"]],
    ["3", []],
    [" ", ["Alex", "Kim"]],
  ] as const)("검색어 %s", (query, names) => {
    expect(staff.filter(memberSearch(query)).map((m) => m.name)).toEqual(names);
  });
});
