// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, test, vi } from "vitest";
import { type Api, MachineContext } from "./api";
import { MachineGauges, MachineUsage, useReadings } from "./machine";
import { MachineScreen } from "./screens/machine";

function Probe() {
  const readings = useReadings();
  return (
    <>
      <MachineGauges readings={readings} />
      <MachineUsage readings={readings} />
      <MachineScreen readings={readings} open={() => {}} busy={false} />
    </>
  );
}

test("machine readings show only CPU, memory and disk", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.createElement("div");
  const root = createRoot(host);
  const api = { resources: async () => ({ hostname: "studio", cpu: 25, memory: null, disk: null }) } as unknown as Api;
  await act(async () => root.render(<MachineContext.Provider value={{ session: 0, api, destination: null }}><Probe /></MachineContext.Provider>));
  const links = [...host.querySelectorAll("a")].map((a) => a.getAttribute("href"));
  const text = host.textContent ?? "";
  act(() => root.unmount());
  vi.unstubAllGlobals();
  expect(links).toEqual(["#/machine", "#/machine", "#/compare"]);
  expect(text).toContain("studio");
  expect(text).toContain("25%");
  expect(text).not.toMatch(/token/i);
});
