import { expect, test } from "vitest";
import { address, destination, recent, separate, space, sshCommand, syncPeers } from "./machines";

test("a recent connection never opts a host or another port into management", () => {
  const pinned = [{ host: "lab", port: 22 }];
  const history = [...pinned, { host: "lab", port: 2222 }, { host: "visitor", port: null }];
  expect(separate(pinned, history)).toEqual(history.slice(1));
  expect(separate([], history)).toEqual(history);
  expect(pinned).toHaveLength(1);
});

test("Sync and Compare agree on peers and exclude the active machine", () => {
  const lab = { host: "lab", port: 22 };
  const spare = { host: "lab", port: 2222 };
  expect(syncPeers(null, [lab], [lab, spare])).toEqual([lab, spare]);
  expect(syncPeers(lab, [lab], [lab, spare])).toEqual([null, spare]);
  expect(syncPeers(spare, [], [])).toEqual([null]);
});

test("remembers addresses without accepting SSH switches or invalid ports", () => {
  expect(destination(" alice@lab ", "")).toEqual({ host: "alice@lab", port: null });
  expect(address(destination("alice@::1", "2222")!)).toBe("alice@[::1]:2222");
  expect(destination("-oProxyCommand=bad", "")).toBeNull();
  expect(destination("lab", "65536")).toBeNull();
  expect(destination("a@b@c", "22")).toBeNull();
  expect(destination("lab:22", "")).toBeNull();
  expect(recent("broken")).toEqual([]);
  expect(recent('[null,{"host":"lab","port":22,"extra":"discard"},{"host":"host name","port":null}]'))
    .toEqual([{ host: "lab", port: 22 }]);
});

test("reports a real zero and leaves an unmeasured capacity unknown", () => {
  expect(space(null)).toBeNull();
  expect(space({ used: 0, total: 0 })).toBeNull();
  expect(space({ used: 0, total: 36 * 1024 ** 3 })).toEqual({ text: "0.0 / 36.0 GiB", percent: 0 });
});

test("the SSH test command never waits for a password, and keeps a chosen port", () => {
  expect(sshCommand({ host: "me@studio", port: null })).toBe("ssh -o BatchMode=yes me@studio true");
  expect(sshCommand({ host: "studio", port: 2222 })).toBe("ssh -o BatchMode=yes -p 2222 studio true");
});
