import { expect, test } from "vitest";
import { createCache } from "../src/cache";
import { createFakeStorage } from "./support/fake-backend";

test("values expire, null is a value, and clear removes only Power Crunch keys", () => {
  const storage = createFakeStorage();
  storage.setItem("someoneElse", "keep");
  const clock = { now: 1000 };
  const cache = createCache(storage, () => clock.now);

  cache.set("a", { n: 1 });
  cache.set("none", null);
  expect(cache.get("a", 500)).toStrictEqual({ n: 1 });
  expect(cache.get("none", 500)).toBeNull();
  expect(cache.get("missing", 500)).toBeUndefined();
  expect(cache.writtenAt("a")).toBe(1000);

  clock.now = 1600;
  expect(cache.get("a", 500)).toBeUndefined();

  cache.clear();
  expect(storage.length).toBe(1);
  expect(storage.getItem("someoneElse")).toBe("keep");
});

test("a full or broken storage does not throw", () => {
  const broken = {
    length: 0,
    key: () => null,
    getItem: () => "{not json",
    setItem: () => {
      throw new Error("QuotaExceededError");
    },
    removeItem: () => undefined,
  };
  const cache = createCache(broken);
  cache.set("a", 1);
  expect(cache.get("a", 1000)).toBeUndefined();
});

test("entries written by an older version are dropped, not misread", () => {
  const storage = createFakeStorage();
  storage.setItem(
    "powerCrunch:catalog",
    JSON.stringify({ at: 0, value: [{ id: "OLD" }] }),
  );
  storage.setItem("powerCrunchPref:useHistory", "yes");
  const cache = createCache(storage, () => 0);

  expect(cache.get("catalog", 1000)).toBeUndefined();
  expect(storage.getItem("powerCrunch:catalog")).toBeNull();
  expect(storage.getItem("powerCrunchPref:useHistory")).toBe("yes");
});

test("an entry keeps the write time that the caller passes", () => {
  const cache = createCache(createFakeStorage(), () => 5000);
  cache.set("extended", "value", 1200);
  expect(cache.writtenAt("extended")).toBe(1200);
  expect(cache.get("extended", 3000)).toBeUndefined();
  expect(cache.get("extended", 4000)).toBe("value");
});
