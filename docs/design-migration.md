# New design: review and migration plan

Status 2026-12-04, third pass. Source: the Paper file "Envisix CNC Design". Compared with
`apps/web` at `b16dbc8`. The decisions in section 2 come from the operator. The workspace moves into
the Agent-Native app: [ADR-0011](adr/0011-workspace-inside-the-agent-native-app.md), proposed until
the spike UI-00 passes. Copy the work items into `docs/backlog.md` when work starts.

## 1. What the design contains

| Artboard | Content | Today |
|---|---|---|
| 01 Tokens and components | Ink and teal palette, axis colours, machine state chips, mode chips, DRO type, buttons, jog pad, panels, approval card in chat | `index.css` with blue primary, dark mode, system fonts |
| 02 Prepare | Setup checklist, position and jog, 3D view, assistant, workpiece form | Three columns, right panel with tabs |
| 03 Operate | Running job card, camera, compact assistant, locked jog | Same layout as Prepare |
| 04 Artwork | Full-screen workspace: tool rail, DXF canvas, properties, object table | `artwork-panel.tsx` as a right-hand tab |
| 05 Manual control | Large DRO with work and machine position, large jog pad | Compact `position-panel.tsx` |
| 06 Job library | Job list, details, four-step approval flow | `jobs-panel.tsx` as a right-hand tab |
| 07 Alarm | Red banner with Unlock and Home, alarm details, console | A state chip only |
| 08 Tools | Tool library, per-material cutting data, probe library | `tool-library.tsx` inside Workpiece and tools |
| 09 Prepare, laptop 1280 × 680 | Added in this pass: the Prepare page at the target size | |

All artboards 01 to 08 are 1440 × 900.

## 2. Decisions

| # | Question | Decision |
|---|---|---|
| 1 | Dark mode | Drop it. Light only. B-14 loses its light and dark switch. |
| 2 | Target screen | 16 inch ThinkPad laptop. See section 3. |
| 3 | Jobs tab and Workpiece and tools tab in the right panel | Remove them. Jobs, CAM and Tools become pages in the main navigation. |
| 4 | Open Operate when a job starts | Yes, with a banner when the operator leaves Operate during a job. |
| 5 | Font | Nothing licensed: Inter and JetBrains Mono, both SIL OFL, self-hosted. |
| 6 | Missing artboards | Build them in Paper. Prepare at laptop size is done; see section 9 for the rest. |
| 7 | Chat | Match the design as far as the chat allows. See section 6. |
| 8 | One app instead of iframe and several ports | Move the workspace into `apps/agent`, keep the machine server separate, one URL for the operator. ADR-0011, after spike UI-00. |

## 3. Target screen: 16 inch ThinkPad

The 16 inch ThinkPads ship with 1920 × 1200 panels, some with 2560 × 1600. Windows recommends
125 % or 150 % scaling for these panels; check the setting on the machine. At 150 % on 1920 × 1200
the browser reports 1280 × 800 CSS pixels for the whole screen. The
Windows taskbar and the Chrome tab and address bars take about 120 of them. The page gets about
**1280 × 680**. At 125 % scaling it gets about 1536 × 830.

Consequences:

- Design and test at 1280 × 680 as the minimum, 1536 × 830 as the common case. The artboards at
  1440 × 900 are larger than the minimum in both directions.
- Header 52 px and execution bar 64 px leave 564 px for content. The 1440 × 900 artboards spend
  72 + 88 px on them.
- The laptop is used with a touchpad, mouse and keyboard, not gloves on a touchscreen. Controls are
  40 px high (`--spacing-control`). Buttons that move or stop the machine stay larger: jog, Feed hold,
  Resume, Software stop, Start job at 48 px (`--spacing-motion`).
- Keyboard use matters more. Keyboard jogging stays opt-in with the Keys button and already ignores
  keys typed into fields (`typingTarget` in `position-panel.tsx`).
- Recommend running the app full screen (F11) or as an installed browser app window. That gives back
  about 80 px of height.
- Playwright runs at 1600 × 950 today (`playwright.config.ts`). Add a project at 1280 × 680 and run
  the page smoke tests there.
- Artboard 09 shows that Prepare fits at 1280 × 680 with three columns of 300, flexible and 360 px.
  This needs two changes against artboard 02: done setup steps collapse into "Show done steps", and
  the workpiece form becomes a one-line summary with an Edit button.

## 4. Review of the design, second pass

### Keep as designed

- Ink `#0E1A1C`, teal `#00C2B8` only for the primary action and focus, flat surfaces.
- Axis colours separate from machine state colours. X `#C2410C`, Y `#6D28D9`, Z `#1D4ED8` appear on
  the axis letter and a 3 to 4 px edge only.
- The execution bar is visible on every page. Feed hold, Resume, Software stop and Reset keep their
  place, and the note "Physical E-stop is hardware only" stays (AGENTS rule 8).
- Simulation and Live stay visibly different: dashed teal outline against filled ink.
- Jog pad with eight directions and Cancel in the centre.
- The approval flow as a stepper with the binding text and the two checkboxes.
- The alarm takeover with the two next actions.

### Corrected in this pass

The first pass claimed two problems that do not hold:

- **Contrast.** `#7F8E94` (3.4 : 1 on white) appears on 58 nodes. All of them are disabled buttons, the
  unknown position placeholder in the alarm, and the delete icons in the tools table. Readable text
  uses `#56656A` (6.1 : 1). The palette is fine. The tokens now say so: `--color-muted` for text,
  `--color-disabled` for disabled controls only.
- **Text size.** 11 px appears on 30 nodes: the PROPOSAL chips and the labels on the Artwork
  artboard. Paper now has the Artwork labels at 12 px. 12 px is the floor.

### Change

1. **Navigation.** Five places: Prepare, Operate, Jobs, CAM, Tools. Jobs carries a badge with the
   number of pending approvals, so an approval requested from the chat is visible on every page.
   Manual control opens from the enlarge button of the position panel and has its own route.
2. **Mode switch.** The Simulation and Live control is a menu, not a toggle. Choosing Live opens the
   existing dialog with serial port, server permission and the arming step. It never switches on click.
3. **Feed override.** The label wrapped to "OVERRID / E". Fixed in Paper. At laptop size the slider
   becomes a minus and plus stepper in 10 % steps with the value between them (artboard 09). The
   server action `set_feed_override` takes 10 to 200 %.
4. **Alarm text.** The server already sends `alarm.code` and `alarm.message` from `GRBL_ALARMS`
   (`packages/grbl-adapter/src/protocol.ts`, codes 1 to 9). Only the next step per code is new, for
   example "Hard limit: jog away from the switch at reduced speed, then unlock and home". Put it next
   to the messages and send it with the state. Check the GRBL version for code 10 first
   (`docs/open-questions.md`).
5. **Alarm console.** The artboard said "Console disabled in this state". `docs/machine-state-model.md`
   allows console commands in `ALARM`. Fixed in Paper. Unlock must keep the operator
   acknowledgement the state model asks for.
6. **Proposal markers.** Remove the PROPOSAL chips and "Example values" notes in the implementation.
   The IDEA items on the Artwork artboard are no longer dropped: they move to the CAM backlog in
   section 5.
7. **Commands ⌘K.** Deferred. If it comes, it lists the actions from `packages/actions`, never a
   second list in the client.
8. **Operate is a view.** The app opens Operate when a job starts. It never blocks navigation, and Hold
   and Stop work on every page because they sit in the execution bar.
9. **Logo.** The mark is an SVG with a gradient. It did not render in the screenshots. Export it from
   Paper as a file and check it in the browser.

### Not covered by the design, kept from today

Toasts, the stale-connection state, the artwork drop zone, job bundle import and export, the camera
capture dialog, the probe type forms. They get the new tokens and primitives, no new layout.

## 5. CAM page: Artwork, DXF import and Estlcam-style planning

The Artwork tab becomes the CAM page. It keeps everything the tab does today: image and SVG import,
DXF import (B-19), shape modes outline, pocket, V-carve, part, part with holes as contour, cut-out
and skip, tabs, overcut, depth, and the job override of feed and depth per pass (B-20). It adds the
layout of artboard 04: tool rail on the left, canvas in the middle, properties of the selection on the
right, object table below.

At 1280 × 680 the object table and the canvas compete for height. The table becomes a drawer that
opens from the bottom edge of the canvas. The properties column stays at 320 px.

Estlcam-style planning goes beyond today. These items follow the redesign, one reviewable change
each. Every item starts as a contract change in `packages/actions` (mostly `update_artwork`), so the
chat and MCP can do the same as the page.

| ID | Item | Depends on | Status |
|---|---|---|---|
| CAM-01 | Toolpath preview on the 2D canvas: tool centre lines, direction arrows, rapids, from the server preview | UI-10 | Done. The Toolpath button shows the preview of the linked job. Tabs are not drawn. |
| CAM-02 | Order of operations editable, today fixed: engraving, then per part holes before outside | CAM-01 | Done for parts and cut-outs (`partOrder`). Engraving still comes first and the holes of a part still come before its outside. |
| CAM-03 | Tabs placed by hand on the contour (B-19 open item) | CAM-01 | Done (`tabPoints`, Place tabs on the canvas). |
| CAM-04 | Start point and cut direction per contour, climb or conventional | CAM-01 | Done: cut direction (`direction`) and start point per shape (`startPoints`, Set start on the canvas). |
| CAM-05 | Drilling as an operation for holes, with peck depth | | Done: operation in the spec and the Drill mode for shapes. |
| CAM-06 | DXF layers: show them and assign a mode per layer | | Done (`layerModes`). |
| CAM-07 | Ramped plunge and lead-in (B-19 open item) | | Done: ramp (`rampMm`) and straight lead-in from the waste side (`leadInMm`). |
| CAM-08 | Arc output as G2 and G3 instead of short lines (B-19 open item) | validation of arcs | Done for circles (`arcs`). Other contours stay short lines. |
| CAM-09 | Move, rotate and copy parts on the stock by hand | | Done with number fields (`layout`, `copies`). No dragging on the canvas. |
| CAM-10 | More than one tool per job | guided tool change, ADR-0005 | Done as one job per tool (`group` on `create_engraving_job`, two buttons on the CAM page). A single job with a tool change stays blocked until the guided tool change workflow exists. |

## 6. Chat

With ADR-0011 the chat is no longer an iframe. It is `AgentSidebar` from
`@agent-native/toolkit/app/chat` in the same React tree as the pages. Plan:

1. Put the Paper tokens into `apps/agent/app/global.css` and map the framework's semantic variables
   to them (HSL triples such as `--primary`, `--muted`, `--border`, `--radius`). Inter is already
   loaded there; add JetBrains Mono.
2. Style the user bubble mint, the send button teal and the approval card amber through those
   variables and the AgentKit class names (`.agentkit-*`). Check each name in the pinned version.
   Do not patch `node_modules` and do not copy AgentKit components.
3. Remove the dark variables and the theme switch from the agent app.
4. Whatever the variables and classes cannot reach stays as AgentKit draws it. Record what is left in
   ADR-0011.

If the spike UI-00 keeps the iframe, the same CSS applies inside the iframe, and the embed message
sends the light theme instead of dark.

## 7. Target structure

```
apps/server   machine server, unchanged role: actions, WebSocket hub, approvals, audit,
              plus a small emergency page (state, Feed hold, Software stop, Reset)
apps/agent
  app/routes/           prepare  operate  manual  jobs  cam  tools  (React Router file routes)
  app/envisix/shell/    header, navigation, execution bar, machine menu, drawers
  app/envisix/design/   tokens (in global.css), fonts, ui primitives
  app/envisix/features/ setup, position, workspace-3d, execution, jobs, cam, tools, probes,
                        camera, console, simulation, alarm, store (WebSocket state)
  server/envisix/       actions bridge, client, prompt (as today) and the pass-through proxy
apps/web      removed after UI-12
```

- **Routes.** File routes `/prepare`, `/operate`, `/manual`, `/jobs`, `/cam`, `/workshop`. The framework reserves `/tools` for a legacy redirect, so the Tools page lives at `/workshop`. `app.homePath`
  is `/prepare`. The framework's `/chat`, `/home` and settings pages stay reachable from the gear
  menu. React Router replaces the hash router of the first plan.
- **Proxy.** `/api/*` and the WebSocket go to the machine server. The proxy strips `Authorization` and
  `x-envisix-human-approved` from browser requests (ADR-0011 decision 3). Agent tool calls keep their
  own client with the token.
- **Machine code boundary.** A unit test fails when `apps/agent` depends on or imports
  `packages/grbl-adapter`, `packages/simulator`, `packages/machine-core` or a transport. Pages may use
  `@envisix/actions` and `@envisix/shared`, which depends only on `zod`.
- **Client-only parts.** The Three.js view, the CAM canvas and the camera render on the client only.
  The routes render a placeholder on the server.
- **Contract.** The framework's navigation state and `view-screen` describe the screen. The spike
  decides whether `navigate_ui` and `set_ui_context` leave the contract. If they stay, `tab` becomes
  `page` with the six routes, and the old `tab` values map for one release: `jobs` to Jobs, `artwork`
  to CAM, `setup` to Tools, `assistant` and `camera` to the current page. The agent prompt and the
  offline planner change in the same step.
- **Chat stays mounted.** `AgentSidebar` wraps the routes once in the layout, so the conversation
  survives page changes. On Prepare and Operate it is open in the right column; on the other pages it
  starts collapsed.
- **Store.** The workspace store (`apps/web/src/state/store.tsx`) moves as it is: WebSocket state,
  toasts, selected job. It does not copy framework state.
- **Machine state chips** come from one table (state, label, tone, icon), checked against the 13
  states in `machine-state-model.md`.
- **Execution bar** keeps its logic. Only layout and sizes change, so the safety behaviour in
  `docs/safety.md` is untouched.
- **3D view.** `workspace-3d.tsx` keeps its Three.js scene. Overlays, view buttons and gizmo colours
  change.

## 8. Phases

Each phase is one reviewable change, ends green on `pnpm check` and leaves the app usable.

| ID | Phase | Work | Done when |
|---|---|---|---|
| UI-00 | Spike: Prepare inside `apps/agent` | Proxy, one route with `AgentSidebar`, tokens, 3D view, emergency page on the machine server; the six checks of ADR-0011 | ADR-0011 accepted, or the result recorded and the plan falls back to `apps/web` |
| UI-01 | Tokens and fonts | Tokens in `apps/agent/app/global.css`, self-hosted JetBrains Mono, ui primitives with 40 and 48 px sizes, dark mode removed from the agent app | Pages and chat use the token values; contrast test passes for every text and background pair |
| UI-02 | Chat theme | Section 6, steps 1 to 3 | Teal send button, mint user bubble, amber approval card, or the gap recorded |
| UI-03 | Shell and routing | Header, five-entry navigation with approval badge, machine menu, execution bar, drawers, six routes, `AgentSidebar` in the layout, boundary test, contract change from section 7 | Six routes load; reload keeps the page; the agent can navigate; the boundary test passes |
| UI-04 | Prepare | Collapsing setup card, compact position and jog, 3D overlays, assistant, workpiece summary and editor | JONAS E2E passes at 1280 × 680 |
| UI-05 | Operate | Job card with progress and remaining time, camera, compact assistant, locked jog, leave-while-running banner | A running simulated job shows progress; jog shows why it is locked |
| UI-06 | Alarm and states | Alarm takeover with next step per code, disconnected and unknown states, console drawer, simulation panel | Injected alarm shows the banner with Unlock and Home; the console works in ALARM |
| UI-07 | Jobs | List, details, stepper, approvals card; Jobs tab removed | Validate, request, approve, start work as before; approval invalidation tests unchanged |
| UI-08 | Manual control | Large DRO with work and machine columns, large jog pad, step, feed, keys, go to X0 Y0, home | Jog E2E passes; keyboard jogging unchanged |
| UI-09 | Tools | Tool library, per-material table, tool setter, probe library | Tool and probe E2E pass; B-20 behaviour unchanged |
| UI-10 | CAM page | Split `artwork-panel.tsx` (1014 lines) into rail, canvas, properties and table drawer without behaviour change, then restyle | Open DXF, change the mode of a shape, create a job, all as today |
| UI-11 | Polish | 1536 × 830 layout, focus rings, keyboard-only pass, reduced motion | Screenshots at 1280 × 680, 1536 × 830 and 1920 × 1080 reviewed; JONAS flow by keyboard only |
| UI-12 | Cleanup | Delete `apps/web`, the iframe and dead tokens; update `pnpm dev`, Dockerfile, compose, AGENTS.md, README, `docs/architecture.md`, roadmap, B-14, B-17 | One URL in dev and Docker; no reference to `apps/web` or port 5173 left |

### Status, 2026-12-04

| Phase | Status |
|---|---|
| UI-00 | Done. ADR-0011 accepted. The ChatGPT sign-in is not verified (needs a real account). |
| UI-01 | Done. Light only, dark mode and its switch removed, tokens and fonts in place, contrast test (`contrast.test.ts`) passes. |
| UI-02 | Done as far as the framework allows: teal send button, mint user bubble. The approval card stays neutral. |
| UI-03 | Done. Six routes, header with five pages and approval badge, machine menu, console and simulation drawer, execution bar with feed stepper, Operate opens when a job starts and a banner shows elsewhere. `navigate_ui` takes page names and keeps the old tab names as aliases. |
| UI-04 | Done. Laid out for 1280 × 680, the setup card collapses to one line when the machine is ready. |
| UI-05 | Operate page with live numbers, lock note and banner. The camera is not on Operate. |
| UI-06 | Alarm banner with next step per GRBL code, Unlock and Home. Console in ALARM tested. Emergency page on the machine server tested. |
| UI-07 | Jobs page with progress stepper. Approval logic unchanged. |
| UI-08 | Done. Large position readout and 48 px jog buttons. |
| UI-09 | Tools page moved (path `/workshop`). |
| UI-10 | `artwork-panel.tsx` split into model, image open, shape view and cutting controls (1021 lines in five files). Canvas and shape table (a collapsible drawer) on the left, job properties in a 320 px column on the right. |
| UI-11 | Done. 1280 × 680 project in Playwright, screenshots at 1280 × 680, 1536 × 830 and 1920 × 1080 reviewed, keyboard-only test for navigation, machine menu and console. |
| UI-12 | Done. `apps/web`, the iframe, the static serving of the machine server and port 5173 are gone. Dev, Docker, compose, Playwright and docs use one URL. |

CAM-01 to CAM-09 are done as listed in section 5. The approval card in the chat is amber (CSS on `.agentkit-approval`). Open: CAM-10 and the Paper artboards 10 to 13.

Order: UI-00 decides where the pages live. UI-01 to UI-04 carry the main flow and the JONAS E2E. UI-05 and UI-06 change safety-relevant
display, so they come before the other pages. UI-10 comes last among the pages because it is the
largest file and independent of the others.

## 9. Paper status

Done in this pass:

- 34 tokens in the file: colours with roles, fonts, text sizes, radii, control heights.
- Feed override label fixed on all seven page artboards.
- Alarm artboard: console text corrected.
- Artwork and Tools artboards: 11 px labels raised to 12 px.
- Artboard 09: Prepare at 1280 × 680 with the five-entry navigation, mode menu, collapsing setup,
  compact jog, assistant with approval card, workpiece summary and the 64 px execution bar.

Drafted as HTML while Paper's weekly MCP limit was reached, and checked by screenshot at
1280 × 680 (`docs/design/laptop/`). They go into Paper once the limit resets:

- **10 Operate.** Job card with progress, remaining time, lines, elapsed and Z min; read-only
  position with the reason jog is locked; 3D with the RUNNING chip; camera above a compact assistant.
  Feed hold and Software stop active in the bar. It fits at 1280 × 680 without the jog pad, which is
  locked during a job anyway.
- **11 CAM.** Tool rail, DXF canvas with the toolpath preview (outside, holes, tabs, start point),
  properties of the selected shape (mode, cut through, cutting data, start and direction, tool), the
  object table as a drawer under the canvas with the operation order. Items from section 5 carry their
  ID on the artboard.
- **12 Machine menu.** The mode chip opens a menu: Simulation or Live, serial port with
  discovery, and the steps after the switch (disarmed and disconnected, arm, connect). The switch is
  allowed only while disconnected and with no job running, as `ModeSwitch` checks today.
- **13 Console and simulation drawer.** Opens from the `>_` button above the execution bar. Console
  on the left with the note that the assistant cannot use it; simulation speed, step, stock reset,
  failure injection and warnings on the right, shown in simulation only.

Also open: a copy of artboard 09 sits below it with the same name. It becomes the base for 12 and 13.

The design shows no Connect, Disconnect or Arm button. Today they sit in the status bar. They move
into the machine menu (artboard 12); Setup step 1 "Connect controller" calls the same action.

## 10. Tests

- Playwright selectors use roles and names. These change: the `Jobs` tab in `jonas.spec.ts`,
  `Workpiece & tools` in `probe.spec.ts`, the tab list in `workspace.spec.ts`. Update them in the
  phase that moves the element.
- A Playwright project at 1280 × 680 runs one smoke test per page: no console errors, page heading
  visible, execution bar visible without scrolling.
- A unit test over the token CSS checks the contrast of the text and background pairs.
- A unit test checks the machine code boundary of `apps/agent` (section 7).
- A server test sends `Authorization` and `x-envisix-human-approved` through the proxy and asserts
  that the machine server records the local operator, not an agent actor.
- An E2E stops the agent app during a simulated job and uses the emergency page of the machine
  server to hold and stop it.
- The JONAS E2E runs against the agent app URL. Its chat step no longer waits for an iframe.
- Safety regression: start a simulated job, visit every page, and check that Feed hold and Software
  stop are visible and enabled on each.

## 11. Risks

- AgentKit may not expose class names for the bubbles or the approval card. The chat then keeps
  parts of its own look.
- The operator UI now depends on the Agent-Native framework and its pinned versions (B-11a). An
  upgrade can break pages, not only the chat. Pin the versions and run the page smoke tests on every
  upgrade. The emergency page covers a framework failure during a job.
- Agent-Native expects its own layout (sidebar, header). Replacing it with the Envisix shell may
  touch framework seams; follow `customizing-agent-native` in `apps/agent/.agents/skills` and change no
  framework code.
- Hot reload and the ChatGPT sign-in may not work together (ADR-0011 check 4). Page work would
  then need a provider key or the offline model during development.
- 1280 × 680 is tight for Operate. The draft in `docs/design/laptop/operate.png` fits by leaving out
  the jog pad, which is locked during a job anyway.
- `artwork-panel.tsx` has canvas hit testing in 1014 lines. Split first, restyle second.
- Keyboard jogging listens on `window` (`position-panel.tsx:402`) once Keys is on. The CAM page will
  want arrow keys to move shapes (CAM-09). UI-03 switches Keys off when the operator leaves Prepare
  or Manual control, so a CAM arrow key never jogs.
