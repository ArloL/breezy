import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

interface Icon { src: string; sizes: string; purpose?: string }

test("the manifest offers Android a maskable icon, which it cuts to its own shape, in each size", () => {
  const { icons } = JSON.parse(readFileSync(new URL("../manifest.webmanifest", import.meta.url), "utf8")) as { icons: Icon[] };
  const of = (purpose: string) => icons.filter((i) => (i.purpose ?? "any") === purpose).map((i) => i.sizes);
  for (const size of ["192x192", "512x512"]) {
    assert.ok(of("maskable").includes(size), `maskable ${size}`);
    assert.ok(of("any").includes(size), `any ${size}`);
  }
});
