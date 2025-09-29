# 🧹 GitHub Phantom Notifications Cleaner

This script helps you remove **phantom (ghost) GitHub notifications** — cases where your inbox shows unread notifications but nothing actually appears.
This often happens when repository access changes or due to GitHub UI quirks.

---

## ⚙️ Prerequisites

- Node.js (v18+ recommended)
- A GitHub Personal Access Token (PAT) with `notifications` scope
  (How to create one: [GitHub Docs](https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/creating-a-personal-access-token))
  - Set it via env var: `GITHUB_TOKEN` (or `GH_TOKEN`)

---

## 🚀 Usage

1. **Provide your token**

   - Option A (auto-loaded): Create a `.env` file with
     `GITHUB_TOKEN=ghp_XXXXXXXXXXXXXXXXXXXXXXXXXXXX`
   - Option B: Export env var manually
     ```bash
     export GITHUB_TOKEN=ghp_XXXXXXXXXXXXXXXXXXXXXXXXXXXX
     ```

2. **Run the script**

   ```bash
   node index.cjs <since> [--dry-run] [--unsubscribe] [--all]
   ```

   - `<since>` = ISO8601 timestamp, or shorthand like `7d` / `24h`.
   - `--dry-run` = Show what would be acted on without changing anything.
   - `--unsubscribe` = Also unsubscribe from the matching threads.
   - `--all` = Include read notifications too (default is unread-only).
   - Example:

     ```bash
     node index.cjs 2025-09-01T00:00:00Z
     node index.cjs 7d --dry-run

   Or make it executable and run directly:

   ```bash
   chmod +x index.cjs
   ./index.cjs 7d --dry-run
   ```
     ```

---

## 📌 Notes

- This only targets notifications whose repositories return 404 (phantom due to lost access).
- Save or pin important notifications before running.
- The script uses the GitHub API and may be subject to rate limits.
- Built as a personal utility — use at your own discretion.

## 🔒 Security

- Token is read from `GITHUB_TOKEN` (or `GH_TOKEN`) env var.
- Avoid committing tokens into the repository. If a token was committed previously, revoke it and rotate immediately.
