#!/usr/bin/env node
const { basename } = require("node:path");
const fs = require("node:fs");

// --- .env loader (no external deps) ---
function loadDotEnv() {
  const candidates = [".env", ".env.local"]; // .env takes precedence
  for (const file of candidates) {
    if (!fs.existsSync(file)) continue;
    try {
      const text = fs.readFileSync(file, "utf8");
      for (const rawLine of text.split(/\r?\n/)) {
        const line = rawLine.trim();
        if (!line || line.startsWith("#")) continue;
        const exportPrefix = line.startsWith("export ") ? "export " : "";
        const eqIdx = line.indexOf("=");
        if (eqIdx === -1) continue;
        const key = line.slice(exportPrefix.length, eqIdx).trim();
        let val = line.slice(eqIdx + 1).trim();

        // Strip inline comments only if not quoted
        const isDQ = val.startsWith('"') && val.endsWith('"');
        const isSQ = val.startsWith("'") && val.endsWith("'");
        if (!isDQ && !isSQ) {
          const hashIdx = val.indexOf(" #");
          if (hashIdx > -1) val = val.slice(0, hashIdx).trimEnd();
        }

        if ((isDQ && val.length >= 2) || (isSQ && val.length >= 2)) {
          val = val.slice(1, -1);
          if (isDQ) {
            val = val
              .replace(/\\n/g, "\n")
              .replace(/\\r/g, "\r")
              .replace(/\\t/g, "\t")
              .replace(/\\\\/g, "\\")
              .replace(/\"/g, '"');
          }
        }

        if (!(key in process.env)) {
          process.env[key] = val;
        }
      }
    } catch (e) {
      console.warn(`Failed to read ${file}:`, e.message);
    }
  }
}

loadDotEnv();

// --- Config & Utils ---
function getGithubToken() {
  const token = process.env.GITHUB_TOKEN || process.env.GH_TOKEN;
  if (!token) {
    throw new Error("GitHub token not found. Set GITHUB_TOKEN (or GH_TOKEN) env var.");
  }
  return token;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function parseSince(input) {
  // Accept ISO 8601 or relative shorthand like 7d, 24h
  if (!input) return null;
  const relMatch = /^([0-9]+)([dh])$/i.exec(input);
  if (relMatch) {
    const value = Number(relMatch[1]);
    const unit = relMatch[2].toLowerCase();
    const now = Date.now();
    const ms = unit === "d" ? value * 24 * 60 * 60 * 1000 : value * 60 * 60 * 1000;
    return new Date(now - ms).toISOString();
  }
  const d = new Date(input);
  if (Number.isNaN(d.getTime())) {
    throw new Error(`${input} is not a valid date. Use ISO 8601 (YYYY-MM-DDTHH:MM:SSZ) or shorthand like 7d/24h.`);
  }
  return d.toISOString();
}

function withAuthHeaders(extra = {}) {
  return {
    Accept: "application/vnd.github+json",
    Authorization: `Bearer ${getGithubToken()}`,
    "X-GitHub-Api-Version": "2022-11-28",
    ...extra,
  };
}

async function getNotifications(since, options = {}) {
  const params = new URLSearchParams();
  // By default, GitHub returns only unread notifications.
  // Respect options.all to include read ones when explicitly requested.
  if (options.all) params.set("all", "true");
  if (since) params.set("since", since);
  params.set("per_page", "100");

  const results = [];
  let page = 1;
  while (true) {
    params.set("page", String(page));
    const url = `https://api.github.com/notifications?${params.toString()}`;
    const response = await fetch(url, { headers: withAuthHeaders() });

    // Handle rate limiting with basic backoff
    if (response.status === 403) {
      const reset = Number(response.headers.get("x-ratelimit-reset"));
      const nowSec = Math.floor(Date.now() / 1000);
      const waitMs = Math.max(0, (reset - nowSec + 2) * 1000);
      if (waitMs > 0 && waitMs < 15 * 60 * 1000) {
        console.warn(`Rate limited. Sleeping ${Math.round(waitMs / 1000)}s...`);
        await sleep(waitMs);
        continue; // retry same page
      }
    }

    if (!response.ok) {
      const text = await response.text().catch(() => "");
      throw new Error(`Failed to fetch notifications: ${response.status} ${response.statusText} ${text}`);
    }

    const data = await response.json();
    results.push(...data);

    const link = response.headers.get("link");
    if (!link || !link.includes('rel="next"')) break;
    page += 1;
  }
  return results;
}

async function shouldIncludeNotificationForRemoval(notification) {
  try {
    const response = await fetch(`https://api.github.com/repos/${notification.repository.full_name}`, {
      headers: withAuthHeaders(),
    });
    return response.status === 404;
  } catch (error) {
    console.error("Repository check failed", error);
    throw error; // Bubble up to avoid accidental destructive actions
  }
}

async function markNotificationRead(notification) {
  const response = await fetch(notification.url, {
    method: "PATCH",
    headers: withAuthHeaders(),
  });
  if (!response.ok) {
    console.error(
      `Failed to mark notification with thread URL ${notification.url} from repo ${notification.repository.full_name} as read: ${response.status} ${response.statusText}`
    );
  }
}
// There is no API to "delete" a notification thread; we can unsubscribe to stop future pings.

async function unsubscribe(notification) {
  const response = await fetch(notification.subscription_url, {
    method: "DELETE",
    headers: withAuthHeaders(),
  });
  if (!response.ok) {
    console.error(
      `Failed to unsubscribe from notification with thread URL ${notification.url} from repo ${notification.repository.full_name}: ${response.status} ${response.statusText}`
    );
  }
}

async function main() {
  const args = process.argv.slice(2);
  const help = args.includes("-h") || args.includes("--help");
  const dryRun = args.includes("--dry-run");
  const alsoUnsubscribe = args.includes("--unsubscribe");
  const includeAll = args.includes("--all");
  const sinceArg = args.find((a) => !a.startsWith("-"));

  if (help || !sinceArg) {
    console.log(`Usage: ${basename(process.argv[0])} ${basename(process.argv[1])} <since> [--dry-run] [--unsubscribe] [--all]`);
    console.log("  <since>: ISO 8601 (YYYY-MM-DDTHH:MM:SSZ) or shorthand like 7d / 24h");
    console.log("  --all: Include read notifications (default is unread-only)");
    process.exit(help ? 0 : 1);
  }

  let sinceISO;
  try {
    sinceISO = parseSince(sinceArg);
  } catch (error) {
    console.error(String(error.message || error));
    process.exit(1);
  }

  const notifications = await getNotifications(sinceISO, { all: includeAll });
  let processed = 0;

  for (const notification of notifications) {
    // Skip already-read notifications unless --all is used
    if (!includeAll && notification.unread === false) continue;

    // Only target phantom notifications (repo no longer accessible)
    const phantom = await shouldIncludeNotificationForRemoval(notification);
    if (!phantom) continue;

    if (dryRun) {
      console.log(`[DRY RUN] Would mark read${alsoUnsubscribe ? " and unsubscribe" : ""}: ${notification.url} (${notification.repository.full_name})`);
      processed++;
      continue;
    }

    if (notification.unread) {
      console.log(`Marking read: ${notification.url} (${notification.repository.full_name})`);
      await markNotificationRead(notification);
    }
    if (alsoUnsubscribe) {
      console.log(`Unsubscribing: ${notification.url} (${notification.repository.full_name})`);
      await unsubscribe(notification);
    }
    processed++;
  }
  console.log(`Done. Processed ${processed} phantom notifications since ${sinceISO}.`);
}

main().catch(console.error);
