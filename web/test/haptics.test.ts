import { test } from "node:test";
import assert from "node:assert/strict";
import { haptic } from "../haptics.ts";

// the iPhone's switch, which every browser is given: here it takes no focus
const label = { style: {}, firstElementChild: {}, click() {} };
Object.assign(globalThis, { document: { createElement: () => label, body: { append() {} }, activeElement: null } });

/** The vibrations one haptic() asks of a browser. */
function buzzes(userAgent: string, more: object = {}) {
  const asked: number[] = [];
  const vibrate = (ms: number) => (asked.push(ms), false);
  Object.defineProperty(globalThis, "navigator", { configurable: true, value: { userAgent, vibrate, ...more } });
  haptic();
  return asked;
}

const ANDROID = "Mozilla/5.0 (Linux; Android 10; K) Chrome/140.0 Mobile Safari/537.36";

test("Android gives one short tick", () => assert.deepEqual(buzzes(ANDROID), [10]));
test("a desktop is asked for nothing", () => assert.deepEqual(buzzes("Mozilla/5.0 (Macintosh; rv:145.0) Gecko/20100101 Firefox/145.0"), []));
test("before the first tap, when Chrome would refuse and say so, nothing is asked", () => assert.deepEqual(buzzes(ANDROID, { userActivation: { hasBeenActive: false } }), []));
test("an Android browser without the call is no error", () => assert.doesNotThrow(() => buzzes(ANDROID, { vibrate: undefined })));
