# New design: review and migration plan

Status 2026-12-04. Source: the Paper file "Envisix CNC Design" (8 artboards, 1440 × 900). The
file has no Paper tokens yet, so the values below come from the colours, radii and type sizes used
on the artboards. Compared with `apps/web` at `b16dbc8`.

This is a plan, not a decision record. Section 3 lists what the operator must decide before work
starts. Once those are answered, write the result into an ADR (next number: 0011) and the work
items into `docs/backlog.md`.

## 1. What the design contains

| Artboard | Content | Today |
|---|---|---|
| 01 Tokens and components | Ink and teal palette, axis colours, machine state chips, mode chips, DRO type, 56 px buttons, jog pad, panels, approval card in chat | `index.css` with blue primary, dark mode, system fonts |
| 02 Prepare | Setup checklist, position and jog, 3D view, assistant, workpiece form | Three columns, right panel with tabs |
| 03 Operate | Running job card, camera, compact assistant, locked jog | Same layout as Prepare |
| 04 Artwork | Full-screen workspace: tool rail, DXF canvas, properties, object table | `artwork-panel.tsx` as a right-hand tab |
| 05 Manual control | Large DRO with work and machine position, large jog pad | Compact `position-panel.tsx` |
| 06 Job library | Job list, details, four-step approval flow | `jobs-panel.tsx` as a right-hand tab |
| 07 Alarm | Red banner with Unlock and Home, alarm details, console | A state chip only |
| 08 Tools | Tool library, per-material cutting data, probe library | `tool-library.tsx` inside Workpiece and tools |

## 2. Review

### Keep as designed

- Light only, flat surfaces, no gradients. Ink `#0E1A1C`, teal `#00C2B8` for the primary action and
  focus only. This fits a shop floor with a bright screen better than the current blue and dark theme.
- Axis colours are separate from machine state colours. X `#C2410C`, Y `#6D28D9`, Z `#1D4ED8` appear
  only on the axis letter and a 4 px edge, so an axis is never mistaken for ALARM or RUNNING.
- 56 px controls for everything that moves or stops the machine.
- The execution bar is always visible. Feed hold, Resume, Software stop and Reset stay available in
  every state, and the note "Physical E-stop is hardware only" stays (AGENTS rule 8).
- Simulation and Live are visibly different at all times: dashed teal outline against filled ink.
- Jog pad with eight directions and Cancel in the centre, step chips, feed field.
- Prepare, Operate and Job library as the three top-level places.
- The approval flow as a stepper (validate, request, approve, start) with the binding text and the
  two checkboxes. It shows the safety model instead of hiding it.
- The alarm takeover: what happened, what is lost, the two next actions.

### Change

1. **Contrast.** Muted text `#7F8E94` on white is 3.4 : 1 and is used for 11 to 13 px labels (units,
   hints, table heads). That fails WCAG AA and is hard to read at arm's length. Use `#56656A`
   (6.1 : 1) for every text role. Keep `#7F8E94` for disabled controls and hairline icons only. White
   on teal is 2.2 : 1, so primary buttons keep the dark `#062F2C` label as designed (6.5 : 1).
2. **Text size.** The artboards use 11 to 13 px in about 100 places. Set the floor to 12 px for
   labels in caps and 14 px for everything else. Numbers the operator reads while the spindle runs
   keep the large sizes in the design.
3. **No duplicate homes.** Jobs and tools each appear twice in the design: a Jobs tab and the Job
   library page, a Workpiece and tools tab and the Tools page. Keep one of each. Jobs live on the Job
   library page only. The right panel on Prepare becomes Assistant and Workpiece. Tools live on the
   Tools page, reached from a link in the workpiece card and from the gear menu.
4. **Missing places.** The design has no home for the simulation panel (speed, single step, failure
   injection), the settings behind the gear, the Switch mode dialog with serial port and arming, the
   probe operations (Z, X, Y, XYZ), and the empty, disconnected and tool change states. Section 4
   places them. Console becomes a drawer opened from the `>_` button.
5. **Mode switch.** The segmented Simulation and Live control suggests one click. Today, switching to
   Live needs a serial port, the server must allow it, and the machine must be armed afterwards. The
   control opens the existing dialog; it never switches on click.
6. **Feed override label.** "Feed override" wraps to "OVERRID / E" in the bar. Give the label a fixed
   width. The slider needs 10 % steps and a 56 px hit area on touch; the server action
   `set_feed_override` takes 10 to 200 %, the design only shows 100 %.
7. **Alarm text.** "ALARM:1 [TBD]" and "cause [TBD]" need real content. Add a lookup table for the
   GRBL alarm codes 1 to 10 in `packages/shared`, with a cause and the recovery step each. Code
   stays the source of truth, not the design copy. Verify the GRBL version first
   (`docs/open-questions.md`).
8. **Alarm layout.** The position card is clipped on the alarm artboard and "Console disabled in this
   state" is an unverified claim. Check `docs/machine-state-model.md` before copying it.
9. **Vertical space.** Header 72 px plus bar 88 px leave 740 px at 900 px height and 608 px on a
   1366 × 768 laptop. Add a compact density below 820 px height: header 56 px, bar 72 px, controls
   still 56 px.
10. **No responsive spec.** Only 1440 × 900 exists. The current app has `md` and `xl` breakpoints.
    Proposal: three widths. At 1280 and above, the layout of the artboards. From 900 to 1279, the right
    panel becomes a drawer. Below 900, one column with the execution bar fixed at the bottom. Needs
    one more Paper artboard (see section 3).
11. **Proposal markers.** "PROPOSAL", "IDEA" and "TBD" chips on the artboards mark things that are
    not decided. Do not build the IDEA items: Layers, Start point, Drill, per-part tool. Remove the
    chips from the implementation.
12. **Commands ⌘K.** A command palette needs a list of actions. AGENTS forbids a client-side tool
    list, so a palette may only be generated from `packages/actions`. Defer; it adds no capability the
    chat does not have.
13. **Navigation state.** The design shows Operate as a peer of Prepare. Treat it as a view, not a
    mode: the app opens Operate when a job starts and shows a banner when the operator leaves it while
    a job runs. It never blocks navigation, and Stop and Hold work on every page.
14. **Agent chat styling.** The chat is Agent-Native's own UI in an iframe. The mint user bubble, grey
    reply bubble and amber approval card in the design are not ours to restyle by CSS. Spike first (UI-02):
    which theme variables the `agent-native-theme-update` message accepts. If it takes only light and
    dark, ship the default look and match the page around it, instead of forking the chat (ADR-0009).
15. **Fonts.** The design names Inter and JetBrains Mono, and the sheet says "Aptos substitute".
    Aptos is not freely redistributable and the app runs offline in Docker. Ship Inter and JetBrains
    Mono, self-hosted with `@fontsource`, no CDN.

### Not covered by the design, kept from today

Toasts, the stale-connection state, artwork drop zone, job bundle import and export dialogs, the
camera capture dialog, the probe type forms. They get the new tokens and primitives and no new layout.

## 3. Decisions needed

1. Drop dark mode? Recommended: yes. The design is light only, and removing it halves the token and
   test surface. The iframe theme message changes to light.
2. Target screens. A shop touch screen at 1280 × 800 or 1920 × 1080, or a laptop at 1366 × 768? This
   sets the compact density and the breakpoints.
3. Remove the Jobs tab and the Workpiece and tools tab from the right panel (change 3)? Recommended: yes.
4. Open Operate automatically when a job starts (change 13)? Recommended: yes, with the banner.
5. Font: Inter as shipped (change 15), or a licensed Aptos?
6. Should I add the missing artboards in Paper first: settings, Switch mode dialog, simulation panel,
   tool change, disconnected, 1024 px width? Recommended: three of them (Switch mode, simulation and
   console drawer, 1024 px), the rest while building.

## 4. Target structure

```
apps/web/src
  app/            shell.tsx (header, outlet, execution bar), router.ts, pages/
    pages/        prepare.tsx  operate.tsx  manual.tsx  jobs.tsx  artwork.tsx  tools.tsx
  design/         tokens.css, fonts.css; ui/ primitives (button, chip, panel, field, segmented, stat)
  features/       setup, position (dro, jog-pad), workspace-3d, execution, jobs, artwork, tools,
                  probes, camera, assistant, console, simulation, alarm
```

- **Router.** Six routes on `location.hash` (`#/prepare`, `#/operate`, `#/manual`, `#/jobs`,
  `#/artwork`, `#/tools`), about 40 lines, no dependency. A reload keeps the page and the
  agent can navigate.
- **Contract.** `set_ui_context` and `navigate_ui` carry `tab` today
  (`packages/actions/src/contract.ts:137`, store `RightTab`). Replace it with `page` using the six
  routes, keep `jobId`, and keep `tab` accepted for one release so the agent prompt and the offline
  planner keep working. `view_screen` reports the page. This is the only server and agent change.
- **Tokens.** One `tokens.css` with the design values as CSS variables and the Tailwind `@theme`
  mapping. Same names as the shadcn variables where they exist (`--background`, `--primary`,
  `--border`), so `components/ui` keeps working during the migration. Add `--axis-x|y|z`,
  `--state-*`, `--teal-ink`, `--mint`, `--on-teal`. Radii 8 px controls, 12 px panels, 999 px chips.
- **Machine state chips** come from one table in `lib/health.ts` (state, label, tone, icon), used
  by the header, the 3D overlay and the alarm banner. The design shows 13 states; the table is
  checked against `machine-state-model.md`.
- **Execution bar** stays one component. Only its layout, sizes and the fixed-width label change. No
  logic changes, so the safety behaviour in `docs/safety.md` is untouched.
- **3D view.** `workspace-3d.tsx` keeps its Three.js scene. The design changes the overlay chips, the
  view buttons (3D, Top, Fit), the stock label and the axis colours of the gizmo.

## 5. Phases

Each phase is one reviewable change, ends green on `pnpm check`, and leaves the app usable. Screens
are built behind the existing layout until phase 2 swaps the shell.

| ID | Phase | Work | Done when |
|---|---|---|---|
| UI-01 | Tokens and fonts | `design/tokens.css`, self-hosted fonts, restyle `components/ui` (button 56 px variant, chip, segmented, field), remove dark mode | App looks like the token artboard, contrast check script passes for every text and background pair |
| UI-02 | Chat spike | Find what the embedded chat accepts for theming; document in the ADR | Result written down, no code in `apps/agent` forked |
| UI-03 | Shell and routing | Header (logo, nav, mode chip, server, state, ready, gear), router, bottom execution bar, `page` in the contract, chat stays mounted across pages | Six routes load, reload keeps the page, agent `navigate_ui` changes the page |
| UI-04 | Prepare | Setup card, compact position and jog, 3D with overlays, assistant and workpiece panel | JONAS E2E passes on the new page |
| UI-05 | Operate | Job card with progress and remaining time, camera, compact assistant, locked jog, leave-while-running banner | A running simulated job shows 64 % style header, jog is disabled with the reason |
| UI-06 | Manual control | Large DRO with work and machine columns, large jog pad, step, feed, keys, go to X0 Y0, home | Jog E2E passes; keyboard jogging unchanged |
| UI-07 | Job library | List, details, stepper, approvals card; remove the Jobs tab | Validate, request, approve, start works as before; approval invalidation tests unchanged |
| UI-08 | Alarm and states | Alarm takeover, GRBL alarm table, disconnected and unknown states, console drawer, simulation panel | Injected alarm in simulation shows the banner with Unlock and Home; no motion control other than Unlock and Home is offered |
| UI-09 | Tools page | Tool library, per-material table, tool setter, probe library, link from workpiece card | Tool and probe E2E pass; B-20 behaviour unchanged |
| UI-10 | Artwork workspace | Full-screen page, split `artwork-panel.tsx` (1014 lines) into rail, canvas, properties, table; no IDEA items | Open DXF, change mode of a shape, create a job, all as today |
| UI-11 | Responsive and polish | Compact density, drawer layouts at 900 to 1279 px, below 900 px, focus rings, touch targets, reduced motion | Screenshots at 1920, 1440, 1366 × 768, 1024 and 800 px reviewed; keyboard-only run of the JONAS flow |
| UI-12 | Cleanup | Delete old panels and dead tokens, update README screenshots, `docs/architecture.md`, roadmap | No imports of removed files, docs match |

Order rationale: UI-01 to UI-04 deliver the main flow and carry the JONAS E2E. UI-05 and UI-08 touch
safety-relevant display, so they go before the secondary pages. UI-10 is last among screens because it
is the largest file and independent.

## 6. Tests

- Playwright selectors use roles and names. These change: `tab Jobs` in `jonas.spec.ts`,
  `tab Workpiece & tools` in `probe.spec.ts`, and the tab list in `workspace.spec.ts`. Update them in
  the phase that moves the element, not at the end.
- Add one visual smoke per page (screenshot at 1440 × 900, no pixel diff, only "renders without
  console errors and shows the page heading").
- A unit test over `tokens.css` checks the contrast ratio of the listed text and background pairs, so
  the numbers in change 1 cannot regress.
- Safety regression: an E2E that starts a job, navigates to every page, and checks Feed hold and
  Software stop are visible and enabled on each.

## 7. Risks

- The chat iframe may not follow the new look (change 14). The page around it still matches.
- Moving jobs to a page changes where approvals appear. The header badge for pending approvals must
  stay, otherwise an approval request from the agent can go unnoticed.
- `artwork-panel.tsx` is 1014 lines with canvas hit testing. Split it without behaviour changes first,
  restyle second.
- The design is a single viewport. Phase UI-11 may find layouts that need a Paper revision.
