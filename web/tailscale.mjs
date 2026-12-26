import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { networkInterfaces } from "node:os";

const cli = "/Applications/Tailscale.app/Contents/MacOS/Tailscale";
const run = async (file, args) =>
  (await promisify(execFile)(file, args, { timeout: 15000, maxBuffer: 4194304 })).stdout;

export function hasAddress(host) {
  return Object.values(networkInterfaces()).some((addresses) =>
    addresses?.some(({ address }) => address === host),
  );
}

// At login macOS can report a connected tunnel while the backend is stopped.
// Respect disconnected VPNs and other profiles. Bare 'up' preserves preferences.
export async function recoverTunnel(host, command = run) {
  const vpn = await command("/usr/sbin/scutil", ["--nc", "list"]);
  if (!/^\s*\* \(Connected\).* VPN \(io\.tailscale\.ipn\.macsys\)/m.test(vpn)) return false;
  const status = JSON.parse(await command(cli, ["status", "--json"]));
  if (status.BackendState !== "Stopped" || !status.TailscaleIPs?.includes(host)) return false;
  await command(cli, ["up"]);
  return true;
}
