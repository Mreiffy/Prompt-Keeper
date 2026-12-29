# Design System - Prompt Keeper

## Product Context
- **What this is:** A local prompt workbench for storing, tagging, editing, rendering, and calling prompts through Codex or Claude.
- **Who it's for:** Builders who reuse prompts as working tools, not as inspirational snippets.
- **Space:** Developer productivity, local-first AI tooling, prompt libraries.
- **Project type:** Local web app / internal tool.

## Memorable Thing
This should feel like a native Mac split-view workbench for people who treat prompts as reusable instruments.

## Aesthetic Direction
- **Direction:** Native split-view productivity app: source list, prompt list, editor canvas.
- **Decoration level:** Minimal. Separators, selected rows, system blue, and subtle depth do the work.
- **Mood:** Calm, premium, and direct. The UI should feel like a capable Mac utility, not a SaaS dashboard or a form generator.

## Typography
- **Display / UI:** SF Pro Display/Text where available, then the native Apple system stack. Use weights 500-710 with restrained contrast.
- **Prompt text:** Native system sans-serif in both reading and editing views. SF Mono is reserved for shell commands, paths, and run output.
- **Scale:** 11-12px meta, 13px labels, 14-16px body, 16px list titles, 27px editor title on desktop.

## Color
- A personal label pairs a named swatch with each colored item in the list. Keep the collection dot, favorite star and selected row treatment independent. Preserve the full accessible name when a compact detail view has room for only the swatch.
- The palette offers eight named colors and a **No color** action. Mark the current choice with a check, support arrow keys and return focus on dismissal. Keep **Colors** out of the sidebar until there are labels to filter.
- **Approach:** Native Apple neutrals with system blue as the primary action color.
- **Shell:** #f8fafb with #e6eaee separators.
- **Surface:** #ffffff, #f5f7f9, #eff5ff for selected rows.
- **Ink:** #20252b and #44505d; muted text uses #69747f or a contrast-checked equivalent.
- **Signal:** #1769e0 for primary action and focus. Green signals readiness; collection dots use blue, green, violet, and ochre.
- **Secondary:** #34c759 and #0a8f72 for stable system accents.
- **Risk accents:** #5856d6 indigo, #e85d3f oxide, #ff3b30 destructive, #b66f00 amber warnings.
- **Lines:** #dedee3, #c9c9d0, rgba(60,60,67,0.16).

## Spacing
- **Base unit:** 4px.
- **Density:** Compact.
- **Scale:** xs 4, sm 8, md 12, lg 16, xl 24, 2xl 32.

## Layout
- **Approach:** Native split view with vertical separators and a clear editor-first reading path.
- **Desktop:** Three panes: 200px source filters, 328px prompt index, and a broad document workspace. The index progressively renders 60 prompts at a time while search covers the full library.
- On narrow screens, open the library first with horizontal view navigation. Selecting a prompt opens a dedicated workspace with a back action. Collection, color and tag filters expand on demand.
- Keep the compact title on its own line, use 16px text fields to avoid iPhone focus zoom, and give frequent touch actions a 44px target. At the narrowest widths the plus button keeps its accessible name.
- The paired iPhone view has one reading column. Keep the name, preview, collection and named color together. Pin Copy within thumb reach in portrait. Use the native share sheet when available. Put pairing in Workspace settings and show its toolbar shortcut only while access is active.
- Guide iPhone setup where access is granted. Show one desktop step at a time and distinguish computer readiness from a paired phone. In Safari, explain the Home Screen before saving. Let people skip the guide and reopen it from settings. Show saved status only after the encrypted copy is written.
- Keep offline use in the same library. Show the save time and Reconnect above the list and reader. Keep Lock within reach. Offer the offline controls in settings only after explicit desktop approval. State the fixed expiry and limits of remote removal before someone grants access.
- **Radius:** 4-8px. Use separators and unframed sections instead of nested cards.

## Product Rules
- **Use first:** Hide the Inputs section when there are no variables. Separate Use and Edit with accessible tabs; keep the document preview unframed.
- **Use is counted when copied or run:** Copying a prompt is a real use, not only executing it from the app.
- In the paired iPhone view, reading and copying leave the desktop database untouched. Only a deliberate Save with edit permission writes a prompt. Recheck before copying, preserve inputs by name, and offer to save a copy when edits conflict.
- An offline copy is read-only. Keep search, filters, template inputs, Copy and Share available. Never queue edits or extend offline access silently. Keep an unfinished live draft in memory across a lock in the same tab and restore it only after live permission is checked again.
- **Cards stay actionable:** Library cards can be selected from anywhere on the card and copied from the card footer.
- **Collections use familiar naming:** Existing pack data remains compatible, but the interface calls them collections. Navigation and Discover share collection/tag filters.
- **Tags are manipulated directly:** Tags should render as removable chips with one-keystroke add behavior and suggestions, not as a comma-field the user has to decode.
- **Versions are intentional restore points:** Keep manual history lightweight and explicit, with automatic snapshots before destructive builder or restore actions.
- **Builder output should be useful immediately:** The prompt builder creates structured prompts with goal, context, constraints, return shape, tone, and variables without requiring an external model.
- **Edits are reversible:** Refine and Builder preview changes before applying. Versions preserve original text, Trash supports Undo, and simultaneous edits cannot silently overwrite each other.
- **Dates and history are trustworthy:** Show the added and last-edited timestamps in a compact audit row. Usage never masquerades as editing. Revision history is available from either mode, includes exact timestamps, and pages older records without deleting them.
- **Restore follows comparison:** History has one Compare action per revision. A focused review shows Current and After restore, with word-level additions/removals across all editable fields. Unchanged fields stay hidden by default. Restore is explicit, preserves the current state, and is disabled for identical revisions or prompts in Trash. Narrow screens stack each field pair with repeated side labels.
- **Quick use has its own small surface:** The launcher is search-first, keyboard navigable, and presents only inputs, preview, and copy for the selected prompt. Library organization and editing stay in the main window. The native shell makes this available globally while running, with focus returned after copy.
- **Checkpoints stay complete but quiet:** Group automatic revisions from the same editing session. Show the session's starting state first; retain intermediate checkpoints behind a disclosure. Never discard them to reduce visual noise.
- **Recovery is reviewable:** Settings contains dated backup status and a deliberate Review > Restore flow. Show affected names/counts, preserve the current library before restore, and keep newer prompts in Trash. Corrupt storage must not hide the recovery entry point.

## Motion
- **Approach:** Minimal-functional.
- **Durations:** 120ms for hover/focus/press states.
- **Rule:** No expressive animation. This app should feel fast, not theatrical.

## Decisions Log
| Date | Decision | Rationale |
|------|----------|-----------|
| 2026-07-03 | Replaced soft green SaaS styling with industrial prompt workbench | The product is a power-user prompt tool. The old visual system looked generic and wasted space. |
| 2026-07-03 | Used dark navigation plus light editor surface | The user's eye needs to move from library to editing to command execution without hunting. |
| 2026-07-03 | Used Source Sans 3 and JetBrains Mono | Source Sans 3 is compact and legible for UI; JetBrains Mono makes prompts, paths, and shell output feel intentional. |
| 2026-07-03 | Added Foundry as a separate discovery mode | Suggested prompts should be searchable and previewable without polluting the user's saved library until explicitly imported. |
| 2026-07-03 | Shifted from neon workbench to a quieter premium system | The previous chartreuse treatment felt powerful but raw. Instrument Sans and softer material depth made the tool feel more expensive without losing density. |
| 2026-07-03 | Shifted to brighter premium SaaS | The user wanted a brighter premium SaaS color system. Navy shell, blue-white panels, blue/cyan primary actions, and teal/coral support accents preserve workbench density while making the app feel more polished and current. |
| 2026-07-03 | Tightened layout for a sleeker workbench | The prior layout had the right palette but too much chunky chrome. Smaller header, narrower filters, tighter gutters, flatter panes, and denser cards make the app feel more like polished productivity software. |
| 2026-07-03 | Added live prompt quality and quick-copy use tracking | Prompt Keeper should improve prompts while storing them. Compact quality signals and card-level copy actions make the library more useful without requiring an AI service. |
| 2026-07-03 | Added packs, prompt versions, and local builder | The app needed to move from storage into prompt operations: organize by collection, generate strong prompt drafts, and restore prior states without friction. |
| 2026-07-03 | Added native desktop wrapper and icon | Frequent prompt reuse should not require finding a terminal tab. The desktop app launches the local server and opens the workspace directly. |
| 2026-07-04 | Replaced comma-separated tag editing with a chip editor | Tags are a primary retrieval tool. Direct add/remove controls, Enter/comma add behavior, and quick suggestions make tagging discoverable and hard to mess up. |
| 2026-07-04 | Approved and implemented Command Deck | Design-shotgun selected variant A. The app now uses a darker command shell, compact header, library-local search, a narrower dark rail, tighter prompt cards, and stronger console contrast. |
| 2026-07-04 | Added prompt optimizer | Users should not have to know prompt engineering patterns by memory. The optimizer rewrites rough prompts into structured best-practice prompts and saves a restore point before changing content. |
| 2026-07-04 | Shifted visual system toward Apple-like product polish | The user wanted the app to feel like an Apple product. The UI now uses system fonts, translucent light materials, softer elevation, system blue controls, calmer rail styling, and less command-console aggression. |
| 2026-07-04 | Rebuilt the Apple pass as a native split-view app | The first Apple pass was just pale cards and weak hierarchy. The current pass uses source-list navigation, a compact prompt index, a stronger editor canvas, quieter typography, and mobile-safe touch targets. |
| 2026-07-04 | Tightened source-list density | Views, packs, and tags were taking too much screen real estate. The source rail is now narrower, rows are shorter, section gaps are tighter, counters are smaller, and mobile caps the source panel height. |
| 2026-08-22 | Collapsed secondary controls into drawers | The default app should expose the create, edit, tag, improve, and use loop first. Packs, tags, variables, notes, and versions stay one click away without dominating the first viewport. |
| 2026-10-27 | Approved private desktop workspace redesign | User confirmed private desktop scope and approved the working local preview. Compact source navigation, dense index, separate Use/Edit tabs, unframed document preview, settings for backups, reviewable rewrites, and library-first mobile navigation replace the accumulated styling layers. |
| 2026-10-27 | Refined the approved layout and exposed revision metadata | Preserved the split-view layout while improving reading/editing typography, selection and copy feedback, consistent collection colors, full added/edited dates, and revision access from both modes. Revision retention and timestamp meaning are enforced in saved data, not just presentation. |
