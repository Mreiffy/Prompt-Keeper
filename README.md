# Prompt Keeper

[![Latest stable release of Prompt Keeper](https://img.shields.io/github/v/release/Mreiffy/Prompt-Keeper?label=Latest%20release)](https://github.com/Mreiffy/Prompt-Keeper/releases/latest)

A local library for reusable prompts and terminal commands, with optional shared banks for friends and teammates. Find a prompt, fill in its inputs, and copy it anywhere. Your personal library stays on your computer.

## Getting started

Download the [latest release](https://github.com/Mreiffy/Prompt-Keeper/releases/latest). On **macOS**, unzip the universal app and open **Prompt Keeper.app**. On **Windows x64**, extract the entire ZIP to a folder you’ll keep and open **Prompt Keeper.exe**. Both downloads include Node.js. The Mac app is ad-hoc signed and the Windows launcher is unsigned.

The bottom-right corner shows the installed version. Turn on **Check GitHub daily for updates** for an optional indicator on the settings button. Automatic checks start off. Open **Workspace settings → Check for updates** to compare it with the latest release. The Windows download keeps your library in `%LOCALAPPDATA%\Prompt Keeper\data`. Choose **Quit Prompt Keeper** in Settings before replacing that download. When moving from a source checkout to the Windows download, export your regular library and encrypted vault from the old copy and import them into the new one.

To run from source on **Linux, macOS, or Windows**, install Node.js 22.13 or newer, clone or download this repository, and run `npm start -- --open` in its folder. On Windows you can also double-click **desktop/Start Prompt Keeper.cmd**. Use `npm start` for a terminal-only launch. Run the same command with `-- --open` in another terminal to open its authorized browser window.

On macOS, `npm run build:mac` builds **build/Prompt Keeper.app** with Xcode Command Line Tools. The native app includes a floating launcher, a global shortcut, and a monochrome terminal logo in the menu bar.

The desktop opens automatically. To use a different browser profile or the chat extension for the first time, choose **Workspace settings → Browser access → Get code** in the open app. Paste it into **Connect this browser** on the same computer. A code works once for five minutes. Connected profiles expire after 90 days. **Forget browsers** revokes active browser sessions and unused codes immediately.

Choose **Workspace settings → Appearance** for Day, Dark, or System. System follows your device as its appearance changes. Each browser profile and the Mac app remember their own choice.

## Connect an iPhone

Start on the computer in **Workspace settings → iPhone access → Connect iPhone**. The guide opens only when you ask for it. You can back out before pairing without granting access. Your computer needs to be awake for setup and live use. An optional encrypted copy works with your computer off.

1. **Connect.** Install [Tailscale](https://tailscale.com/download) on the computer and get the iPhone app from the App Store. Sign in to the **same personal account**, allow the VPN on the iPhone and turn Tailscale on in both places. Tailscale offers a [free Personal plan for non-commercial use](https://tailscale.com/pricing). The guide checks this computer only. Follow the displayed fix and choose **Check again** if needed. The computer needs the Tailscale CLI, MagicDNS and [HTTPS certificates](https://tailscale.com/kb/1153/enabling-https).
2. **Prompts.** Choose individual prompts or explicitly choose **All regular prompts**, which includes future prompts. The current regular prompt is preselected. Choose 24 hours (the default) or 7 days. Editing and saving offline each require separate permission. To read prompts with your computer off, check **Allow an encrypted offline copy**. **Back** keeps your selections.
3. **Pair.** Choose **Start pairing**. HTTPS certificates list the computer’s Tailscale DNS name in public certificate logs. Prompt text is never part of the certificate. Scan the QR with the iPhone Camera and open the link in Safari. Alternatively, choose **Enter a code instead**, open the address in Safari and enter the eight digits. Keep the QR and digits private. They work once and expire after five minutes or five incorrect attempts. If you closed the code, reopen iPhone access and choose **New code**.
4. **Finish on the iPhone.** After the first successful connection, the guide opens once. Choose **Continue in Safari**, or tap **Share → Add to Home Screen**, turn on **Open as Web App** if shown, tap **Add** and open the new icon before saving offline. iOS can give the icon separate storage. If it asks for a code, choose **Manage iPhone → Replace phone → Enter a code instead** on the computer. Enter that new code in the app. This ends the earlier browser’s live access.
5. **Choose how to use the library.** Tap **Save offline** if approved, or use **Skip** or **Done** for live access. Reopen **Setup guide** from the settings button in the iPhone library whenever you want. With an existing pairing, the computer opens the access controls directly.

Search names, collections and previews, filter by favorite or color, fill inputs, and copy or share the finished text. Copying on the phone leaves desktop use counters unchanged. **Allow creating and editing prompts** also lets this phone save names, text, colors and favorites. New items go in General and follow the desktop’s agent access settings. If both devices edit a prompt, review the desktop version or save a separate copy.

**Manage access** with the phone icon on the computer. Use **Save access** to change the selection or permissions, **Replace phone** to revoke the old key and pair again, or **Turn off** to end the connection. On the iPhone, open settings and choose **Disconnect iPhone**. If the computer is unreachable, **Forget this computer** clears the local key. Also turn off access on the computer. Closing a tab or minimizing a window does not end the connection.

Only one phone browser profile can be paired. Its non-exportable signing key stays in that profile. The computer keeps the pairing in memory. Private prompts, terminal commands, Trash, notes, tags, revision history, backups, tools, bank management and agent settings stay outside the phone API.

**If pairing stalls**, make sure the computer is awake, Tailscale is connected on both devices and the desktop app is running. Choose **Check again** or **New code**. The phone connection uses a temporary [Tailscale Serve](https://tailscale.com/kb/1312/serve) HTTPS route on port 8443 or 9443, restricted to the same account and a paired browser. Existing rules are left in place. There is no need for Funnel, router port forwarding, or a public app URL. Quitting the Mac app normally, choosing Quit in the Windows app, or stopping the source server closes the phone connection.

### Use prompts while your computer is off

1. On the computer, select the regular prompts you want under **iPhone access** and check **Allow an encrypted offline copy**. Choose **Save access** for a paired phone or **Start pairing** for a new one. Editing can stay off.
2. On the iPhone, open Prompt Keeper from the Home Screen or a regular Safari tab. In the guide or the app’s settings, tap **Save offline**. If you just enabled this permission, tap **Check again** in the guide. Use a passkey available on this iPhone if offered, or a separate, long, unique password. Wait for **Offline copy saved** in the guide or **Saved on this iPhone** in settings. A password is the safest choice for offline availability if your passkey uses another device.
3. To test it, choose **Lock now** in the guide, turn on Airplane Mode and turn off Wi-Fi. Open the same icon or Safari address, unlock, search, filter, fill inputs, copy or share. Restore connectivity when you finish. **Offline copy** shows the save time. No computer, VPN, hosting plan or network connection is needed to read it. Check the destination when sharing. The clipboard and other apps can keep any text you send them.
4. With your computer awake and Tailscale on, tap **Reconnect** or let the app reconnect. Create and edit only while connected. Choose **Update copy** to replace the saved prompts with the current selection. The deadline stays fixed. After a restart of the computer app, pair again.

**Expiry and removal.** The copy locks on leaving the app, after five minutes without interaction or when you tap **Lock**. It expires with the pairing, even if saved later. Use **Remove copy** to keep live pairing, or **Forget this computer** to remove the local key too. A disconnected phone cannot receive a remote wipe. Turning access off stops new requests. A saved copy can still be used until its deadline or until the phone learns access was revoked. A smaller selection or a deleted prompt invalidates the old copy on contact. Clear any copies from other Safari profiles separately. Expiry is enforced by the app and device clock on use. It cannot recall exported text or guarantee erasure on a compromised device.

**Storage.** Prompt Keeper caches only its app files. The approved prompts, titles, collections, colors and favorites are encrypted together in the local browser database. The save time, expiry, type of protection and key-wrapping metadata are visible. Template answers and unsaved edits aren’t part of the copy. A random AES-256-GCM key protects the data. It is wrapped using PBKDF2-SHA-256 (600,000 iterations) or a user-verified WebAuthn PRF passkey. Your system chooses how to verify you, which can include Face ID, Touch ID or device passcode. Prompt Keeper never sends your offline password to the computer. Your password manager may sync credentials. If storage is cleared or evicted, you lose the credential, or the selection exceeds 8 MB, reconnect to save a new or smaller copy. Keep the original library and backups on the computer.

## Shared banks

Open **Shared banks → Get connection code**. Sign in with ChatGPT in your browser, choose the name your teammates will see, and paste the ten-minute connection code back into the app. Use the same account to reconnect on another computer.

- **Start a bank.** Choose **New bank**, give it a name, then choose **Invite people → Create invitation code**. Send that code to one person. They can join through **Shared banks → Use invitation code**. Invitation codes are single-use and expire after seven days.
- **Choose access.** New invitations start as Viewer in the app. Viewers can read, copy and save personal copies. Editors can also add, change and remove prompts. Existing members and outstanding invitations keep editing rights. Only the owner can change a role in **Members**, invite people, pause sharing or delete a bank.
- **Keep a list of teammates.** Use **People → Invite a person** to connect before sharing a bank. Once connected, invite them by name from any bank you own. They can accept or decline in **Shared banks**.
- **Share a prompt or command.** Open a regular library item’s **Prompt actions → Share to bank**, choose a bank, review the title and text, and choose **Add to bank**. You can also write directly in a bank. Members can fill inputs, copy and save a personal copy. Editors and owners can change the shared item. When two people edit the same revision, the second writer can keep their draft as a separate prompt.
- **Manage access.** Under **Members**, the owner can **Pause sharing** to immediately block other members and cancel outstanding invitations. **Resume sharing** restores access for current members. You can also remove individual members or delete the bank. Personal copies already saved by a member stay in their library.

Choose **Disconnect** to turn off collaboration on this computer. Disconnecting offline immediately erases the local credential. Reopen Shared banks when online to finish revoking it on the service. On the signed-in connection page, **Manage connected computers → Disconnect all my computers** revokes every device credential and unused connection code on your account. Device credentials expire after 90 days.

The sharing service can read published bank text and enforces access for invited members. It stores published titles, text, display names, and memberships. Library notes, usage, revision history, and encrypted vault entries stay on your device. Shared prompts become available to your local launcher and MCP clients when you choose **Save to my library**.

The service operator can shut off all hosted bank access by setting the sharing Site’s `SHARING_ENABLED` environment variable to `0` and redeploying its current version. An absent value also disables sharing. Set it to `1` and redeploy to resume. Switching the Site audience to owner-only also closes public access.

## Use prompts in chat

**Agents with local MCP support.** Choose **Use in chat → Copy MCP config** beside a prompt and add the copied server to your MCP client. Claude Desktop and Gemini CLI accept the `mcpServers` JSON shape. For Codex, use `codex mcp add prompt-keeper --env PROMPT_KEEPER_DATA_DIR="<data directory>" -- "<node executable>" "<path to mcp.mjs>"` with the values from that same configuration. Restart the client, then ask it to “find my company brief prompt and fill it for Acme.” The server provides `search_prompts`, `get_prompt`, and MCP prompt templates with named inputs. It reads the regular library directly and can run while the app is closed.

**Control agent access.** Under **Workspace settings → Agent access**, choose **Off**, **All regular prompts**, or **Only items I select**. Regular prompts are available by default. To include a terminal command you must select it explicitly. Restart existing agents after upgrading from an older release to load the new MCP server. Once upgraded, the server checks preferences on each request. This setting controls Prompt Keeper’s MCP answers. It cannot revoke text already received by an agent or limit its independent filesystem access.

**ChatGPT, Grok, Claude, and Gemini.** Select a prompt and fill in any inputs. Choose **Use in chat**, pick a provider, and click **Copy and open chat**. Paste into the chat, review, and send when ready.

**Insert directly into a conversation in Chrome or Edge.** Open **Use in chat → Install extension**. Download and extract the extension ZIP, or use the bundled extension folder on a Mac. On the browser’s extensions page, enable **Developer mode**, choose **Load unpacked**, and select the folder containing `manifest.json`. With Prompt Keeper running, click the chat’s message box, then the extension toolbar icon (or press **Alt/Option+Shift+P**). Select a prompt, fill in any inputs, and choose **Insert in chat**. The extension’s options let you change the default local port, 5179.

**Save a selection.** Highlight text on a regular web page, right-click and choose **Save to Prompt Keeper**. Check the name, text and type before saving. The extension sends the selection to your local capture window without putting it in the URL. If you already installed the unpacked extension, update its folder, reload it and approve the context-menu permission if prompted. Reopen any existing picker.

Wait for **Insert in chat** to appear before using Cmd/Ctrl+Enter in the extension. The picker verifies the chosen text before inserting it. If the prompt changed while the picker was open, review the new preview and choose **Insert in chat** again. After an app upgrade, update and reload the unpacked extension as well. The MCP tools read regular prompts and exclude Trash, revision history, notes, and the encrypted vault. Neither integration needs a public server or a model-provider API key.

**Check an item’s visibility.** The label beside the collection shows whether connected MCP agents can read the item. Select it to manage access. Quick launcher and the save dialog also show visibility. Changing access affects future requests and does not send a chat message or recall a previous response.

## Private prompts

To save a selection directly to Private, choose **Save as → Private prompt** in the browser capture window or **New prompt**. Select **Continue to Private**, unlock or set up your vault, review the text and choose **Save private prompt**. Closing before unlock clears the selection. After unlock, closing keeps a separate encrypted draft on this device. Choose **Discard draft** to remove it. The selection stays out of the regular library, exports, shared banks and MCP.

Open **Private prompts** in the library navigation. Choose a nonempty password or a PIN of 8–16 digits. The eye beside each field shows or hides what you type. Use **New private prompt** to create an entry, then choose **Save private prompt**. Closing the vault or leaving it idle for five minutes locks it. As you type, an encrypted draft is saved in the current app or browser profile. Unlock again to resume it, then save or discard your changes.

After creating your vault, choose **Use Touch ID on this Mac** or **Use a passkey on this device** on supported hardware. You can also enroll later inside the vault. Device unlock is the first option the next time you open it. The native Mac app uses Touch ID and the Secure Enclave. At `localhost`, supported browsers can use a device or nearby-phone passkey with user verification and the WebAuthn PRF extension, including Face ID, fingerprint, and Windows Hello configurations.

Inside the unlocked vault, choose **Change password or PIN** and enter your current credential. Your prompts and enrolled device unlock continue to work. Backups created before the change still open with their original password or PIN.

**Clipboard.** Inside Private prompts you can opt to clear private copies after 60 seconds. Keep the app open. The Mac app checks that the clipboard has not changed. Browser windows need focus and clipboard read permission to clear matching text. Clipboard managers and device history may keep copies.

Titles and text are encrypted with AES-256-GCM before being sent to the local server. PBKDF2-SHA-256 with a random salt and 600,000 iterations protects the vault key. Device enrollment uses a separate hardware- or passkey-protected copy of that key. Search, quick launch, JSON exports, and ordinary library backups contain only regular prompts. Inside **Private prompts → Backup and restore**, choose **Back up encrypted vault** to export saved private prompts. Drafts stay in the current profile. To restore, select **Restore from backup** in the vault or on its initial setup screen, then enter the backup’s original password or PIN. Restoring into an existing vault keeps its prompts and skips repeat imports.

## Library

**Color a prompt or command.** Choose the palette beside its name, or hover over a library row and click the palette. Choose one of eight named colors. Select the label again to change it or choose **No color** to remove it. The same choice is available when creating a prompt and when editing an unlocked private prompt.

**Find a color.** After you add a label, open **Colors** in the sidebar. In narrow windows, open **Filter prompts** first. Select a color or **No color** to narrow the list. Counts reflect the current search, collection, tags and view. Select the same filter again to see every color. When an unlocked vault has more than one color group, use **All colors** in **Private prompts** to filter that list separately.

Colors are personal. The library and Quick Launcher show them, and library exports and backups preserve them. Changing a color leaves the text, revision history and **Last edited** date alone. Private colors stay inside the encrypted vault and its encrypted drafts. Copied text, MCP responses and shared-bank posts omit labels. To label a bank prompt for yourself, choose **Save to my library** first.

Choose **Terminal commands → New command** to save a command. Use **Copy command** to paste it into your own terminal. You can file a command in any collection and still find it under **Terminal commands**. Copying preserves shell brackets, double braces, and line breaks. Library notes appear below the command preview. New libraries include **Reconnect Desktop Commander**. In an existing library, add it from the empty Commands view or Discover.

- New libraries include four prompts in **Essentials**. Use them to deepen a task, weigh a decision, check a claim, or rewrite a draft for its reader. In an existing library, search **Discover** for “Essentials” and add the ones you want.
- Choose a prompt, fill its blanks, and copy the finished text.
- Both `{{company}}` and `[COMPANY]` work. Matching names share one input, regardless of case. Square-bracket names must be uppercase; Markdown links remain literal. `[COMPANY's]` uses the same company input and adds the possessive.
- Use `{{name=Sam}}` for an editable default and `{{tone=Friendly|Formal}}` for a dropdown. The first choice is the default. Reset reapplies defaults. These work in regular prompts, shared banks, Quick Launcher and MCP. Commands stay literal.
- In **Edit → Organization & notes**, enter a shortcut like `/brief` or pin the item in Quick Launcher. Search by shortcut in the library or extension picker, or ask an MCP agent for `/brief`. An alias is local to Prompt Keeper. Typing one into a chat website on its own does not expand it.
- When creating a prompt, identical or similar text offers a link to the original and the option to save another copy. Commands only use an exact text check after trimming outer whitespace.
- Missing inputs are listed and must be filled before copying or running.
- New prompt opens a small name-and-paste form. Collections, tags, and notes are available in the Edit tab. Existing packs are now called collections; their data is unchanged.
- Favorites and Recent are at the top of navigation. The default library sort favors favorites, then recent use. Recent always sorts by last use.
- Use prompt and Edit are separate tabs. On smaller screens, selecting a prompt opens its workspace; the back button returns to the library. Filters remain available beside the library heading.
- Date added is immutable for existing prompts. Last edited tracks changes to the name, prompt, collection, tags, or notes, not copying, running, favoriting, checkpoints, or Trash actions. Both full timestamps are visible below the prompt.
- Revision history is accessible from Use and Edit. The server saves the previous revision on persisted edits, including organization/notes changes. Builder, Refine, and Restore also keep a prior version. Editing sessions group their checkpoints without deleting them; expand a session to compare intermediate states. A new session starts in a new window or after five minutes without editing. Older groups are paged, not silently deleted. Recorded dates and complete history remain in exports and backups.
- Quick launcher is available from the header and Cmd/Ctrl+K. Search across names, tags, collections, and text; fill inputs; copy. The native macOS app also offers Control+Option+Space and a menu-bar entry while it is running. Copying from its floating launcher returns focus to the previous app. The shortcut does not require Accessibility access; if registration fails, the menu reports it as unavailable.
- Compare any saved revision with the current prompt before restoring. The review highlights removed and added words across the name, prompt, collection, tags, and library notes. Whitespace-only changes have visible markers. Unchanged fields are hidden by default; identical revisions cannot be restored. Current content is kept in history on restore.
- Move to Trash preserves the prompt and history. Restore it from Trash. There is no permanent-delete action.
- Refine and Builder show a reviewable preview before changing any text. They use local templates, not an AI model. Refine does not repeatedly nest an already-structured prompt.
- Discover searches a bundled curated template catalog, not the live internet. It shows which templates are already saved and avoids duplicates.
- Tools & integrations contains command copying and local Codex/Claude execution. Run is disabled when a CLI is missing, requires confirmation, and uses the CLI's existing authentication. Provider usage may apply. Runs are serialized and limited to 10 minutes and 1 MB of output.
- Moving a prompt to Trash offers Undo. History is kept; there is no permanent-delete action.
- **Workspace settings → Import** validates JSON up to 5 MB, previews the count, skips duplicates and adds items without replacing the library. Individual library saves are limited to 8 MB. History can grow beyond that limit.
- **Export** includes regular items, Trash and history. Above the 5 MB JSON import limit, choose **Save encrypted backup** for a one-time .pkbackup file. Set a password and keep it safe. This leaves your daily backup settings alone. Restore it under **Backups → Encrypted folder backups → Open an encrypted backup**. **Export plain JSON** is available for other tools, but the file is unencrypted and too large to import here.

Shortcuts: Cmd/Ctrl+K for Quick launcher, Cmd/Ctrl+N for capture, Cmd/Ctrl+S to save, Cmd/Ctrl+Enter to copy from Use or the launcher, Escape to close the launcher or exit Focus. Launcher results also support Up/Down and Enter.

Run `node server.mjs --open` to open an authorized browser. `PORT` or `PROMPT_KEEPER_PORT` selects the port, `PROMPT_KEEPER_DATA_DIR` selects the data directory, and `PROMPT_KEEPER_WORKDIR` selects the default CLI working directory. The installed desktop app uses `~/Library/Application Support/Prompt Keeper/data`.

## Reliability And Privacy

- Autosave queues edits made during a pending request. Failed edits remain in the window and in browser recovery storage when available. Reloading offers a recovery draft. Recovery data stays local to that browser profile and origin.
- Idle library windows refresh when you return. Before copying, inserting into chat or running a saved item, Prompt Keeper checks its latest version on the local server. If the text changed, review the updated preview and try again. Filled inputs with matching names are retained.
- Simultaneous copies count separately. Edits to different prompts merge. Competing edits to the same prompt offer **Keep both versions** so you can recover a copy.
- A shortcut belongs to one item, including items in Trash. If two windows claim the same shortcut, the first save keeps it and the other window offers **Edit shortcut**. For duplicates from earlier releases, choose the intended item by title in Quick launcher or use its ID in MCP. Rename one shortcut in **Edit → Organization & notes**.
- Backup review lists any conflicting shortcuts a full restore will skip. An existing owner keeps its shortcut, including in Trash. An item that cannot regain its archived shortcut keeps its current one when available. If an older backup assigns the same shortcut to several new prompts, they are restored without the duplicate shortcut. Restoring only history leaves shortcuts alone.
- Storage uses a private SQLite database (`library.sqlite`) with transactional writes, WAL, and full synchronization. Autosave and local recovery drafts include only edited prompts. They refer to saved revisions by ID so the full history stays available without copying it on every edit. Quick Launcher skips downloading the library when its revision is current.
- On the first launch after upgrading, the original `prompts.json` is read without modifying it. A verified compressed migration backup is created before database initialization. An incomplete or unreadable existing database is never silently replaced by a starter library.
- Backups are created automatically on launch and at most once per UTC day while running, checked hourly and before saves. They are compressed, checksum-verified on review, and stored under the data directory in `backups/`. **Back up regular prompts** creates an additional manual snapshot. No dated backups are automatically deleted.
- **Backups → Review** shows affected prompts and missing revision counts. Choose **Restore history** when only revisions are missing, or **Restore history only** to recover revisions for existing prompts without changing current text or moving items to Trash. Repeating the restore skips known revision IDs.
- A full restore backs up a healthy current library first. Prompts absent from the selected backup remain recoverable in Trash and existing revision history is retained. If the database is unreadable, recovery preserves the damaged database files in a separate `recovery-original-*` directory. A stale review cannot overwrite newer changes.
- Default backups stay on this device. In **Backups → Encrypted folder backups**, choose an existing folder on another drive or a synced folder, and set a separate password. On Windows or Linux, paste the full path. The app writes a copy immediately and once per UTC day while the local server runs. Your provider handles syncing. No account is required by Prompt Keeper. Turning backups off keeps previous files.
- Keep your backup password safe. Each `.pkbackup` file contains the regular library and history encrypted with AES-256-GCM. A local public key wraps the file key with RSA-OAEP. The matching private key is encrypted with a password-derived key using scrypt and AES-256-GCM. The password stays out of saved settings. To restore, use **Open an encrypted backup** with the original password and review the changes before confirming. Review saves a local recovery snapshot. The encrypted file limit is 120 MB and the uncompressed limit is 512 MB.
- **Also save a separate encrypted vault file** is optional. Restore the resulting private JSON file under **Private prompts → Backup and restore** with the vault password or PIN used at the time. Backups exclude device unlock, drafts, MCP access settings and shared-bank credentials.
- Saved revision records cannot be overwritten or omitted by an incomplete client. Legacy revisions without an original edit timestamp retain their recorded save date; unknown dates are not fabricated.
- The server binds only to loopback. It checks request Host/Origin, requires an in-memory mutation token, validates payloads, and serves only an explicit public asset list. Prompt data and server source are not static public files.
- Icons are vendored from Lucide 0.468.0; revision comparisons use vendored jsdiff 9.0.0, with licenses included. No third-party script or font is fetched at runtime.
- The desktop server listens on loopback. Optional collaboration uses a separate HTTPS service with per-bank membership and revocable device credentials. The native AppKit/WebKit shell is locally signed. The native launcher verifies the local server and main document using a secret in your OS account’s data directory. Library, backup, vault, and shared-bank APIs require an authorized desktop or browser session. Browsers prove possession of a non-exportable signing key when reconnecting. CLI accounts and provider behavior must be configured separately.

## Native Desktop Build

`npm run build:mac` assembles and locally signs the app. To choose its output directory, run `zsh desktop/package-macos.zsh OUTPUT_DIRECTORY`. Closing windows leaves the app and shortcut available. Quit unregisters the shortcut and leaves the local server running for other open clients.

For isolated previews, the native app honors `PROMPT_KEEPER_PORT`, `PROMPT_KEEPER_DATA_DIR`, `--url-port`, and the optional plist keys `PromptKeeperPort` / `PromptKeeperDataDirectory`. Release bundles should omit preview-only plist keys.

## Release signing

For certificate-backed builds, run `python3 desktop/release.py macos` on a Mac with a Developer ID Application identity and a notarytool keychain profile. Set `PROMPT_KEEPER_DEVELOPER_ID` and `PROMPT_KEEPER_NOTARY_PROFILE` to their names. The build signs the runtime and bundle, submits for notarization, staples the ticket and checks Gatekeeper. On Windows run `python desktop/release.py windows` with SignTool on PATH and `PROMPT_KEEPER_WINDOWS_CERT_SHA1` set to the thumbprint of your code-signing certificate in the current user's certificate store. Signing failures stop packaging. The default GitHub-hosted builds have no publisher credentials configured.

## Verification

For a staging review, use a fresh checkout of `develop` and a separate browser profile. Run `npm start -- --open` from the checkout with `PROMPT_KEEPER_PORT` set to an unused port such as `5189` and `PROMPT_KEEPER_DATA_DIR` set to an empty directory. Confirm the build in **Workspace settings**. Load the checkout’s `extension` folder in the test profile, set the same port in its options and use a browser code from that staging window. Use sample prompts and a disposable vault. The installed desktop library can stay on its usual port.

Before building downloads, check the version in `package.json`, the lockfile, the extension manifest and the macOS plist. The integration test checks that these agree, including the macOS build number. The hosted banks service has its own release cycle.

`npm test` runs isolated server/security/storage/backup regressions using only Node. For browser QA, run `npm ci`, `npx playwright install chromium`, then `npm run test:browser`. Dev-only dependencies are pinned in the lockfile; the app itself still starts with plain Node. Node 22 may print an experimental SQLite API warning; its SQLite module is unflagged starting with [Node 22.13](https://nodejs.org/en/blog/release/v22.13.0).

Tests use disposable stores and fake CLI executables. They never run paid models or modify the installed prompt library. Browser tests cover reload persistence, actual browser clipboard copying, import/export, history, builder/refinement, Trash, save failures, conflicting windows, responsive layouts, and automated accessibility checks. Screenshots default to `/tmp/prompt-keeper-qa`.

Phone tests substitute a local test proxy for Tailscale. They exercise the packaged files, identity and origin checks, setup and retry paths, Safari and Home Screen guidance, pairing, expiry, revocation, overlapping permission checks and concurrent edits against real temporary SQLite libraries. The offline suite opens a fresh tab after stopping the test server and checks storage, lock, credential, template and reconnect behavior. The desktop generates QR codes locally via [uqr 0.1.3](vendor/uqr-LICENSE).

For a device check use the staging setup above. Pair with sample prompts, verify read-only access, then enable editing and save a change. Save an offline copy from the Home Screen. Close the app, disconnect the phone’s networks and open the icon again. Unlock, fill and copy a template. Restore connectivity, change the selection on the computer and confirm the old copy is removed on reconnect. Turn off access and verify that the iPhone can no longer fetch a prompt.

For a bundled existing test runtime, `PROMPT_KEEPER_PLAYWRIGHT_MODULE` may point to a Playwright ESM entry and `PROMPT_KEEPER_AXE_PATH` to `axe.min.js`. `PROMPT_KEEPER_QA_DIR` sets the screenshot directory.
