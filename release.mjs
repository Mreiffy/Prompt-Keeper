import { readFileSync } from "node:fs";

const { version, buildNumber } = JSON.parse(readFileSync(new URL("./package.json", import.meta.url), "utf8"));
export const installedRelease = { version, build: buildNumber };
const latestEndpoint = "https://api.github.com/repos/Mreiffy/Prompt-Keeper/releases/latest";

export async function checkForUpdate(request = fetch) {
  const response = await request(latestEndpoint, {
    headers: { Accept: "application/vnd.github+json", "User-Agent": "Prompt-Keeper" },
    signal: AbortSignal.timeout(7000), redirect: "error",
  });
  if (!response.ok) throw new Error("Release information is unavailable.");
  const release = await response.json();
  const match = /^v(\d+\.\d+\.\d+)$/.exec(release.tag_name);
  if (!match || release.prerelease || release.draft) throw new Error("Expected a stable release.");
  const latest = match[1], current = version.split(".").map(Number);
  const difference = latest.split(".").map((n, i) => Number(n) - current[i]).find(n => n !== 0);
  return { latest, available: (difference || 0) > 0 };
}
