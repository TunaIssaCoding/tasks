# Tasks
Static PWA. Tasks remain in the private `TunaIssaCoding/tasks-data` repository, `tasks.json`. The app reads and writes schema 2 or schema 3 without migrating the document. The public site contains only the app shell and, after setup, an encrypted `vault.json`.

## Unlock and setup

Open the board and unlock with a passkey or the password backup. “Remember this device” is checked by default: only use it in a trusted browser profile. The token is held in memory and, when remembered, in an encrypted IndexedDB record—not plaintext localStorage or sessionStorage.

Open `./#setup` to create the vault with a fine-grained GitHub token and a password of at least 12 characters; prefer 4 or 5 random words. Grant Contents read/write on **tasks-data** and **tasks**. Setup verifies that the data repository is private and commits the encrypted vault to `tasks/vault.json` on `main`. The lock screen's collapsed **Other options** links to setup and the separate `./#replace` screen. Replacement requires typing `REPLACE` exactly and checking the explicit replacement checkbox; existing passkeys stop working. GitHub Pages publication can lag behind the commit.

Settings → Security adds/removes passkeys and changes the password after checking the current password. When no vault exists, Settings also offers **Advanced: connect with a token**, which is memory-only and lasts until Lock or reload.

Settings lists Security, then Connection, then the collapsed token fallback. Removing a passkey requires two clicks within five seconds; the second click applies the security change immediately.

Lock gives sync at most 1.5 seconds, cancels stale requests, encrypts the task document with its merge baseline and pending decisions, then removes plaintext caches and task UI. Offline edits return after the next unlock and merge through the SHA-aware Contents API sync. If encrypted storage fails while edits need preservation, Lock is refused and the board stays unlocked; do not leave a shared device until Lock succeeds. Legacy caches are encrypted before the login flow starts.

## Working from the board

Open [Tasks](https://tunaissacoding.github.io/tasks/) or try the [fictional demo](https://tunaissacoding.github.io/tasks/#demo). The [design rationale](DESIGN.md) explains the research and tradeoffs.

- **My move** shows work you can act on. Genuine deadlines that are due or late come first. Open a task for its full instructions, working links, owner and intended recipient. If you need to chase someone, the action names them and the brief distinguishes their ownership of the deliverable.
- **Open 48h+** is a persistent reminder on the board. The browser tab counts these items. The clock starts at first logging and survives edits. If only a date is available, two local calendar days are used. The board updates at the boundary and checks again on return. It sends no push alerts.
- **Review 48h+ promises** takes you through one promise at a time. Keep leaves the promise as-is and moves to the next one in this review. You can also defer to a date, record who is responsible while you wait, or mark the promise obsolete. Deferring or waiting does not remove a deadline; it still appears in My move when due or overdue.
- Long queues show three stale items at a time initially, with new arrivals at the threshold first after explicit deadlines. Switch to oldest first or expand the list. Large queues separate follow-ups so older promises cannot bury fresh work.
- **Waiting** holds other people's work. A dated partner check returns to My move on that day. **Later** holds scheduled work, triggers, deferred tasks and ideas. A wake date never becomes an invented deadline.
- Check a circle to complete a task. Open its brief to mark an unnecessary promise obsolete or delete a mistaken capture. Each decision offers Undo. **History** keeps the outcomes separate and lets you restore a task, including deleted entries under Show deleted tasks. Deletion is a sync tombstone, not erasure from repository history.
- **+** captures a new task. Name the action and add a recipient or delivery requirements if they matter. Search spans all lists and uses the displayed information. Deleted records stay hidden until explicitly shown. Use / for search, J and K to move, Enter to open and Escape to close.

The demo runs locally in separate storage. Reset it from the board menu. `#local` opens an empty personal board on first use; it does not connect to GitHub or sync. Its data is not encrypted by Tasks, and clearing site data removes it. The menu also contains sync status, settings and, on the vault board, Lock.

Reading Terminal can open `#new?title=…&source=…` to offer a draft with a public article title and optional public HTTP(S) link. Review and edit the action before choosing Save task. No task is created by opening the link, and the draft does not carry reading notes or quotes.

Choose **Propose closure** in a task to record what confirms that it is completed or no longer needed. Review the outcome and evidence, then accept or cancel. Only accepting changes the task; it stores the evidence in History but sends no message. The board does not verify the evidence independently.

## Collection and sync

The existing private schema stays intact. Collectors can provide the following optional fields.

| Field | Meaning |
|---|---|
| action | A short verb-led deliverable |
| requirements | Necessary contents, constraints and working links |
| recipient | Confirmed person or team receiving the result |
| ownerName | Executor, interpreted alongside the existing who field |
| dueDate | Explicit delivery deadline as YYYY-MM-DD |
| loggedAt | First logging time in epoch milliseconds |

The collector retains evidence privately. Structured tasks display the brief directly. Older records use a conservative text cleanup that can leave ambiguous context. Unknown recipients stay blank. Collectors should preserve decisions, skip deleted or obsolete tasks and refresh the brief when the underlying promise changes. Obsolete records carry deleted and obsolete flags, with done false.

Sync merges independent collector changes and lifecycle decisions against the acknowledged version. Competing changes use the existing timestamp and device tie-break. The app preserves unrecognized fields, handles simultaneous numeric ID allocation, and can carry offline schema 2 decisions into a remotely upgraded schema 3 board.

An unchanged GitHub file skips another decode, cache write and list rebuild. The local cache stores identical baseline rows once and keeps separate copies for pending changes. Older full baselines still load. Lock encrypts the pending session and clears the visible board. [REPORT.md](REPORT.md) describes a historical release.

## Generate a vault locally

Node 24, no dependencies or build step:

```sh
TOKEN_FILE=/secure/token-input PASSWORD_FILE=/secure/password-input \
  node tools/make-vault.mjs vault.json
```

The token input is a raw single line. For `KEY=value` input, also set `TOKEN_KEY` to the desired key name. The password input is a raw single line. Do not put credentials in command arguments, this repository, or shell history. The script prints only `ok slots=N vault_id=...`; failures are sanitized. The output is encrypted, but a weak password remains vulnerable to offline guessing. No production vault is included in this change.

## Verification

```sh
node --test --test-timeout=15000 tests/*.test.mjs
```

The Node tests need no dependencies. For browser checks, serve this directory locally, install Playwright with Chromium and WebKit, and set BASE_URL to the site root including the trailing slash. Tests use fictional records and mock private API calls.

```sh
node tests/board.browser.mjs
node tests/backlog.browser.mjs
node tests/session.browser.mjs
node tests/offline.browser.mjs
```
