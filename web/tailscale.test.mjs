import test from "node:test";
import assert from "node:assert/strict";
import { recoverTunnel } from "./tailscale.mjs";

const host = "100.64.0.1";
for (const [vpn, backend, ip, expected] of [
  ["Connected", "Stopped", host, true],
  ["Disconnected", "Stopped", host, false],
  ["Connected", "Running", host, false],
  ["Connected", "Starting", host, false],
  ["Connected", "NeedsLogin", host, false],
  ["Connected", "Stopped", "100.64.0.2", false],
]) {
  test(`macOS ${vpn}, Tailscale ${backend} on ${ip}`, async () => {
    const actions = [];
    const result = await recoverTunnel(host, async (file, args) => {
      if (file.endsWith("/scutil"))
        return `* (${vpn})      UUID VPN (io.tailscale.ipn.macsys) "Tailscale 2"`;
      if (args[0] === "status")
        return JSON.stringify({ BackendState: backend, TailscaleIPs: [ip] });
      actions.push(args);
    });
    assert.equal(result, expected);
    assert.deepEqual(actions, expected ? [["up"]] : []);
  });
}
