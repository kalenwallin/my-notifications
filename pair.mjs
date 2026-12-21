import { randomBytes } from "node:crypto";
import { writeFileSync, mkdirSync } from "node:fs";
import { homedir } from "node:os";
const [host, phone] = process.argv.slice(2);
for (const ip of [host, phone])
  if (
    !/^100\.\d+\.\d+\.\d+$/.test(ip) ||
    +ip.split(".")[1] < 64 ||
    +ip.split(".")[1] > 127 ||
    ip.split(".").some((n) => +n > 255)
  )
    throw Error("Supply Mac and phone Tailscale IPv4 addresses");
const dir = homedir() + "/.my-notifications";
mkdirSync(dir, { recursive: true, mode: 0o700 });
const data = JSON.stringify({ host, phone, key: randomBytes(32).toString("hex") });
for (const path of [dir + "/pair.json", "mobile/android/app/src/main/assets/pair.json"])
  writeFileSync(path, data, { mode: 0o600 });
