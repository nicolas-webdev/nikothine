import { expect, test } from "vitest";
import { readStored } from "./stored";

test("a remembered choice is used only when it is still one of the choices", () => {
  const views = ["agent", "file"] as const;
  expect(readStored("file", views, "agent")).toBe("file");
  expect(readStored("table", views, "agent")).toBe("agent");
  expect(readStored(null, views, "agent")).toBe("agent");
});
