import assert from "node:assert/strict";
import test from "node:test";
import { gridLineColor } from "../src/domain/grid.ts";

test("grid color preserves arbitrary RGB choices and falls back safely for malformed settings", () => {
  for (const color of ["#000000", "#f083aB", "#67c9ef"]) assert.equal(gridLineColor(color), color);
  for (const color of ["", "red", "#fff", "#ffffff00", "url(#foreign)", "#12xz56"]) assert.equal(gridLineColor(color), "#ffffff");
});
