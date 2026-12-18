import { expect, test, type APIRequestContext, type Page } from '@playwright/test';

// Operation tools work per contour, replayed from Estlcam 12 in the Estlcam lab
// (scripts/estlcam-lab): the line nearest the pointer lights up alone, the pointer inside the
// material picks nothing, and a click gives the operation to that one contour. The outer outline
// of an O keeps its hole uncut; a click on the hole makes the hole an object of its own.
const SERVER = 'http://127.0.0.1:4100';

async function act(request: APIRequestContext, name: string, body: object = {}) {
  const r = await request.post(`${SERVER}/api/actions/${name}`, { data: body });
  return { status: r.status(), json: await r.json() };
}

const rect = (x0: number, y0: number, x1: number, y1: number) =>
  ['0', 'LWPOLYLINE', '8', '0', '90', '4', '70', '1']
    .concat(
      [
        [x0, y0],
        [x1, y0],
        [x1, y1],
        [x0, y1],
      ].flatMap(([px, py]) => ['10', String(px), '20', String(py)]),
    )
    .join('\n');
const file = (...entities: string[]) =>
  ['0', 'SECTION', '2', 'ENTITIES', ...entities, '0', 'ENDSEC', '0', 'EOF'].join('\n');

const toScreen = (page: Page, x: number, y: number) =>
  page.getByTestId('cam-work-area').evaluate(
    (el, [px, py]) => {
      const p = new DOMPoint(px, py).matrixTransform((el as SVGGElement).getScreenCTM()!);
      return { x: p.x, y: p.y };
    },
    [x, y] as const,
  );

async function hover(page: Page, x: number, y: number) {
  const p = await toScreen(page, x, y);
  await page.mouse.move(p.x + 5, p.y + 5);
  await page.mouse.move(p.x, p.y, { steps: 3 });
  return p;
}

interface ArtworkShape {
  index: number;
  mode: string;
  cutsHoles?: boolean;
}

test('Part gives the operation to the clicked contour only', async ({ page, request }) => {
  await act(request, 'set_workpiece', {
    widthMm: 200,
    depthMm: 150,
    thicknessMm: 9,
    material: 'MDF',
    spoilboard: { thicknessMm: 9, cutThroughAllowanceMm: 2 },
  });
  // An O (60 × 40 with a 30 × 20 hole) and a square beside it.
  const dxf = file(rect(0, 0, 60, 40), rect(15, 10, 45, 30), rect(80, 0, 110, 30));
  expect((await act(request, 'stage_engraving_artwork', { name: 'Contours', dxf })).status).toBe(
    200,
  );
  await act(request, 'update_artwork', { allModes: 'skip' });
  const shapes = async () => (await act(request, 'get_artwork')).json.shapes as ArtworkShape[];

  await page.goto('/cam');
  await expect(page.getByTestId('cam-object')).toHaveCount(2, { timeout: 90_000 });
  await page.getByTestId('cam-tool-part').click();
  const pick = page.getByTestId('cam-contour-pick');

  // Inside the material nothing lights up; near a line only that contour does.
  await hover(page, 5, 5);
  await expect(pick).toHaveCount(0);
  await hover(page, 30, 10.3);
  await expect(pick).toHaveAttribute('data-loop', '1');
  const outer = await hover(page, 30, 0.3);
  await expect(pick).toHaveAttribute('data-shape', '0');
  await expect(pick).toHaveAttribute('data-loop', '0');

  // The outer outline gets Part; its hole stays uncut.
  await page.mouse.click(outer.x, outer.y);
  await expect
    .poll(async () => (await shapes()).find((s) => s.index === 0))
    .toMatchObject({ mode: 'part', cutsHoles: false });

  // A click on the hole makes it an object of its own with Part, cut along its outside as in
  // Estlcam.
  const hole = await hover(page, 30, 10.3);
  await page.mouse.click(hole.x, hole.y);
  await expect.poll(async () => (await shapes()).length).toBe(3);
  expect((await shapes())[2]).toMatchObject({ mode: 'part' });
  // The square beside it was not touched.
  expect((await shapes())[1]).toMatchObject({ mode: 'skip' });
});

test('Drill takes circles from a distance, elsewhere the point under the pointer', async ({
  page,
  request,
}) => {
  await act(request, 'set_workpiece', {
    widthMm: 200,
    depthMm: 150,
    thicknessMm: 9,
    material: 'MDF',
    spoilboard: { thicknessMm: 9, cutThroughAllowanceMm: 2 },
  });
  const circle = ['0', 'CIRCLE', '8', '0', '10', '30', '20', '20', '40', '5'].join('\n');
  const dxf = file(rect(0, 0, 60, 40), circle);
  expect((await act(request, 'stage_engraving_artwork', { name: 'Drill', dxf })).status).toBe(200);
  await act(request, 'update_artwork', { allModes: 'skip' });
  const shapes = async () => (await act(request, 'get_artwork')).json.shapes as ArtworkShape[];
  // Centre of the k-th added contour (a drill point is a small ring of the tool's size).
  const pointAt = async (k: number) => {
    const c = (await act(request, 'get_artwork')).json.copies[k] as { points: [number, number][] };
    const n = c.points.length;
    const r = (v: number) => Math.round((v / n) * 100) / 100 + 0;
    return [r(c.points.reduce((a, q) => a + q[0], 0)), r(c.points.reduce((a, q) => a + q[1], 0))];
  };

  await page.goto('/cam');
  await expect(page.getByTestId('cam-object')).toHaveCount(1, { timeout: 90_000 });
  await page.getByTestId('cam-tool-drill').click();
  // 3 mm inside the circle, well away from its line: the circle is taken, its centre marked.
  const p = await hover(page, 30, 18);
  await expect(page.getByTestId('cam-contour-pick')).toHaveAttribute('data-loop', '1');
  const dot = page.getByTestId('cam-drill-at');
  await expect(dot).toHaveAttribute('cx', '30');
  await expect(dot).toHaveAttribute('cy', '20');
  await page.mouse.click(p.x, p.y);
  await expect.poll(async () => (await shapes()).length).toBe(2);
  expect((await shapes())[1]).toMatchObject({ mode: 'drill' });
  expect((await shapes())[0]).toMatchObject({ mode: 'skip' });

  // Near a corner of the rectangle no circle is in reach: the hole snaps onto the corner.
  await hover(page, 10, 45);
  await expect(page.getByTestId('cam-contour-pick')).toHaveCount(0);
  await expect(page.getByTestId('cam-drill-point')).toHaveAttribute('data-snapped', 'false');
  const corner = await hover(page, 59.5, 40.5);
  await expect(page.getByTestId('cam-drill-point')).toHaveAttribute('data-snapped', 'true');
  await page.mouse.click(corner.x, corner.y);
  await expect.poll(async () => (await shapes()).length).toBe(3);
  expect((await shapes())[2]).toMatchObject({ mode: 'drill' });
  // The first added contour is the circle, the second this drill point.
  expect(await pointAt(1)).toEqual([60, 40]);

  // Crossing: two lines, the hole where they meet.
  await page.getByTestId('cam-tool-drill-intersect').click();
  for (const [x, y] of [
    [20, 0],
    [0, 30],
  ] as const) {
    const q = await hover(page, x, y);
    await page.mouse.click(q.x, q.y);
  }
  await expect.poll(async () => (await shapes()).length).toBe(4);
  expect(await pointAt(2)).toEqual([0, 0]);
});

test('Island: the selected outer object becomes a pocket, the objects inside stay standing', async ({
  page,
  request,
}) => {
  await act(request, 'set_workpiece', {
    widthMm: 200,
    depthMm: 150,
    thicknessMm: 9,
    material: 'MDF',
    spoilboard: { thicknessMm: 9, cutThroughAllowanceMm: 2 },
  });
  const dxf = file(rect(0, 0, 60, 40), rect(15, 10, 45, 30));
  expect((await act(request, 'stage_engraving_artwork', { name: 'Island', dxf })).status).toBe(200);
  await act(request, 'update_artwork', { allModes: 'skip' });
  const shapes = async () => (await act(request, 'get_artwork')).json.shapes as ArtworkShape[];

  await page.goto('/cam');
  await expect(page.getByTestId('cam-object')).toHaveCount(1, { timeout: 90_000 });
  // Part on the outline, Cutout on the hole, as in the tutorial.
  await page.getByTestId('cam-tool-part').click();
  const outer = await hover(page, 30, 0.3);
  await page.mouse.click(outer.x, outer.y);
  await page.getByTestId('cam-tool-cutout').click();
  const hole = await hover(page, 30, 10.3);
  await page.mouse.click(hole.x, hole.y);
  await expect.poll(async () => (await shapes()).length).toBe(2);

  // Select only the outer object and press Island.
  await page.getByTestId('cam-tool-select').click();
  await hover(page, 30, 0.3);
  await page.mouse.click(outer.x, outer.y);
  await expect(page.locator('[data-testid="cam-object"][data-selected]')).toHaveCount(1);
  await page.getByTestId('cam-tool-island').click();
  await expect.poll(async () => (await shapes()).map((s) => s.mode)).toEqual(['pocket', 'island']);

  // Island on the pocket breaks it up again: part and hole as before, both selected.
  await page.getByTestId('cam-tool-island').click();
  await expect.poll(async () => (await shapes()).map((s) => s.mode)).toEqual(['part', 'cutout']);
  await expect(page.locator('[data-testid="cam-object"][data-selected]')).toHaveCount(2);
});

test('Group: a click selects the whole group, Ctrl+click one object in it', async ({
  page,
  request,
}) => {
  await act(request, 'set_workpiece', {
    widthMm: 200,
    depthMm: 150,
    thicknessMm: 9,
    material: 'MDF',
  });
  const dxf = file(rect(0, 0, 20, 20), rect(40, 0, 60, 20));
  expect((await act(request, 'stage_engraving_artwork', { name: 'Group', dxf })).status).toBe(200);
  await act(request, 'update_artwork', { allModes: 'pocket', depthMm: 1 });
  const groups = async () => (await act(request, 'get_artwork')).json.groups as number[][];
  const chosen = page.locator('[data-testid="cam-object"][data-selected]');

  await page.setViewportSize({ width: 1600, height: 1000 });
  await page.goto('/cam');
  await expect(page.getByTestId('cam-object')).toHaveCount(2, { timeout: 90_000 });
  await page.getByTestId('cam-tool-select').click();
  const a = await hover(page, 10, 0.3);
  await page.mouse.click(a.x, a.y);
  const b = await hover(page, 50, 0.3);
  await page.keyboard.down('Shift');
  await page.mouse.click(b.x, b.y);
  await page.keyboard.up('Shift');
  await expect(chosen).toHaveCount(2);
  await page.getByRole('button', { name: 'Group', exact: true }).click();
  await expect.poll(groups).toEqual([[0, 1]]);

  // A click on one selects both; Ctrl+click only that one.
  await page.keyboard.press('Escape');
  await hover(page, 10, 0.3);
  await page.mouse.click(a.x, a.y);
  await expect(chosen).toHaveCount(2);
  await page.keyboard.press('Escape');
  await hover(page, 10, 0.3);
  await page.keyboard.down('Control');
  await page.mouse.click(a.x, a.y);
  await page.keyboard.up('Control');
  await expect(chosen).toHaveCount(1);

  await page.getByRole('button', { name: 'Ungroup' }).click();
  await expect.poll(groups).toEqual([]);
});

test('Pocketing: Linear or Peel per object, and a pocketing tool', async ({ page, request }) => {
  test.setTimeout(120_000);
  await act(request, 'set_workpiece', {
    widthMm: 200,
    depthMm: 150,
    thicknessMm: 9,
    material: 'MDF',
  });
  expect(
    (
      await act(request, 'stage_engraving_artwork', {
        name: 'Pocket',
        dxf: file(rect(0, 0, 60, 40)),
      })
    ).status,
  ).toBe(200);
  await act(request, 'update_artwork', { allModes: 'pocket', depthMm: 2 });
  const pocketing = async () =>
    ((await act(request, 'get_artwork')).json.shapes as { pocketing?: string }[])[0]?.pocketing;

  await page.setViewportSize({ width: 1600, height: 1000 });
  await page.goto('/cam');
  await expect(page.getByTestId('cam-object')).toHaveCount(1, { timeout: 90_000 });
  await page.getByTestId('cam-tool-select').click();
  const line = await hover(page, 30, 0.3);
  await page.mouse.click(line.x, line.y);
  const field = page.getByLabel('Pocketing of the selected objects');
  await expect(field).toHaveValue('parallel');
  await field.selectOption('linear');
  await expect.poll(pocketing).toBe('linear');
  await field.selectOption('peel');
  await expect.poll(pocketing).toBe('peel');
  // A bigger pocketing tool next to it (Estlcam Räumwerkzeug).
  await page.getByLabel('Pocketing tool of the selected objects').selectOption({ index: 1 });
  await expect
    .poll(
      async () =>
        ((await act(request, 'get_artwork')).json.shapes[0] as { pocketToolId?: string })
          .pocketToolId,
    )
    .toBeTruthy();
});

test('Chamfer: a width and a V-bit per object, shown as a grey band on the edge', async ({
  page,
  request,
}) => {
  test.setTimeout(120_000);
  await act(request, 'set_workpiece', {
    widthMm: 200,
    depthMm: 150,
    thicknessMm: 9,
    material: 'MDF',
    spoilboard: { thicknessMm: 9, cutThroughAllowanceMm: 2 },
  });
  await act(request, 'save_tool', {
    id: 'e2e-chamfer',
    name: 'Chamfer 90',
    type: 'v-bit',
    diameterMm: 6,
    angleDeg: 90,
    feedRateMmPerMin: 600,
    plungeRateMmPerMin: 200,
    depthPerPassMm: 2,
  });
  expect(
    (
      await act(request, 'stage_engraving_artwork', {
        name: 'Chamfer',
        dxf: file(rect(0, 0, 60, 40)),
      })
    ).status,
  ).toBe(200);
  await act(request, 'update_artwork', { allModes: 'part' });
  const shape = async () =>
    (
      (await act(request, 'get_artwork')).json.shapes as {
        chamferMm: number;
        chamferToolId: string | null;
        warning?: string;
      }[]
    )[0];

  await page.setViewportSize({ width: 1600, height: 1000 });
  await page.goto('/cam');
  await expect(page.getByTestId('cam-object')).toHaveCount(1, { timeout: 90_000 });
  await page.getByTestId('cam-tool-select').click();
  const line = await hover(page, 30, 0.3);
  await page.mouse.click(line.x, line.y);
  const width = page.getByLabel('Chamfer of the selected objects');
  await width.fill('1');
  await width.press('Enter');
  await expect.poll(async () => (await shape())?.chamferMm).toBe(1);
  await expect(page.getByTestId('cam-chamfer')).toHaveCount(1);
  // Without a tool the object warns, as Estlcam does when the program is made.
  await expect(page.getByText(/has a chamfer but no chamfer tool/)).toBeVisible();
  await page.getByLabel('Chamfer tool of the selected objects').selectOption('e2e-chamfer');
  await expect.poll(async () => (await shape())?.chamferToolId).toBe('e2e-chamfer');
  await expect(page.getByText(/has a chamfer but no chamfer tool/)).toHaveCount(0);
  // The finishing pass can get a tool of its own too (Estlcam: Tool next to Finishing).
  await page.getByLabel('Finishing tool of the selected objects').selectOption('e2e-chamfer');
  await expect
    .poll(async () => ((await shape()) as { finishToolId?: string | null })?.finishToolId)
    .toBe('e2e-chamfer');
});

test('Carve width: the most the V-bit cuts wide, the same limit as its depth', async ({
  page,
  request,
}) => {
  test.setTimeout(120_000);
  await act(request, 'set_workpiece', {
    widthMm: 200,
    depthMm: 150,
    thicknessMm: 9,
    material: 'MDF',
  });
  await act(request, 'save_tool', {
    id: 'e2e-vbit',
    name: 'V-bit 90',
    type: 'v-bit',
    diameterMm: 12.7,
    angleDeg: 90,
    feedRateMmPerMin: 600,
    plungeRateMmPerMin: 200,
    depthPerPassMm: 2,
  });
  expect(
    (
      await act(request, 'stage_engraving_artwork', {
        name: 'Carve',
        dxf: file(rect(0, 0, 60, 40)),
      })
    ).status,
  ).toBe(200);
  await act(request, 'update_artwork', { toolId: 'e2e-vbit', allModes: 'vcarve', depthMm: 2 });
  const depth = async () =>
    ((await act(request, 'get_artwork')).json.shapes[0] as { depthMm: number }).depthMm;

  await page.setViewportSize({ width: 1600, height: 1000 });
  await page.goto('/cam');
  await expect(page.getByTestId('cam-object')).toHaveCount(1, { timeout: 90_000 });
  await page.getByTestId('cam-tool-select').click();
  const line = await hover(page, 30, 0.3);
  await page.mouse.click(line.x, line.y);
  // 2 mm deep with a 90° bit is 4 mm wide; 6 mm wide is 3 mm deep.
  const width = page.getByLabel('Carve width of the selected objects');
  await expect(width).toHaveValue(/^4/);
  await width.fill('6');
  await width.press('Enter');
  await expect.poll(depth).toBe(3);
});

test('Corner overcut: a click on an inside corner adds it, a second click removes it, Automatic adds all', async ({
  page,
  request,
}) => {
  await act(request, 'set_workpiece', {
    widthMm: 200,
    depthMm: 150,
    thicknessMm: 9,
    material: 'MDF',
    spoilboard: { thicknessMm: 9, cutThroughAllowanceMm: 2 },
  });
  const dxf = file(rect(0, 0, 60, 40));
  expect((await act(request, 'stage_engraving_artwork', { name: 'Overcut', dxf })).status).toBe(
    200,
  );
  await act(request, 'update_artwork', { allModes: 'cutout' });
  const overcuts = async () =>
    (await act(request, 'get_artwork')).json.cornerOvercuts as Record<string, [number, number][]>;

  await page.setViewportSize({ width: 1600, height: 1000 });
  await page.goto('/cam');
  await expect(page.getByTestId('cam-object')).toHaveCount(1, { timeout: 90_000 });
  // Select the hole, then Overcut, as in Estlcam.
  await page.getByTestId('cam-tool-select').click();
  const line = await hover(page, 30, 0.3);
  await page.mouse.click(line.x, line.y);
  await expect(page.locator('[data-testid="cam-object"][data-selected]')).toHaveCount(1);
  await page.getByTestId('cam-tool-overcut').click();
  const near = await hover(page, 59, 39);
  await page.mouse.click(near.x, near.y);
  await expect.poll(overcuts).toEqual({ 0: [[60, 40]] });
  await expect(page.getByTestId('cam-overcut')).toHaveCount(1);

  await page.mouse.click(near.x, near.y);
  await expect.poll(overcuts).toEqual({});
  await expect(page.getByTestId('cam-overcut')).toHaveCount(0);

  // Automatic → Add corner overcuts: every corner of the selection from 70° to 110°.
  const panel = page.getByRole('region', { name: 'Automatic corner overcuts' });
  await panel.getByRole('button', { name: 'Add to the selection' }).click();
  await expect.poll(async () => (await overcuts())['0']?.length ?? 0).toBe(4);
  await expect(page.getByTestId('cam-overcut')).toHaveCount(4);
});

test('Start point on an open engraving: only an end, every pass from there', async ({
  page,
  request,
}) => {
  await act(request, 'set_workpiece', {
    widthMm: 200,
    depthMm: 150,
    thicknessMm: 9,
    material: 'MDF',
  });
  const line = ['0', 'LINE', '8', '0', '10', '0', '20', '0', '11', '60', '21', '0'].join('\n');
  expect(
    (await act(request, 'stage_engraving_artwork', { name: 'Line', dxf: file(line) })).status,
  ).toBe(200);
  const start = async () =>
    ((await act(request, 'get_artwork')).json.openLines as { start?: [number, number] | null }[])[0]
      ?.start ?? null;

  await page.setViewportSize({ width: 1600, height: 1000 });
  await page.goto('/cam');
  await expect(page.getByTestId('cam-open-line')).toHaveCount(1, { timeout: 90_000 });
  await page.getByTestId('cam-tool-select').click();
  const mid = await hover(page, 30, 0);
  await page.mouse.click(mid.x, mid.y);
  await page
    .getByRole('region', { name: 'Selected lines' })
    .getByRole('button', { name: 'Start point' })
    .click();
  // A click next to the right end makes it the start.
  const end = await hover(page, 58, 0.5);
  await page.mouse.click(end.x, end.y);
  await expect.poll(start).toEqual([60, 0]);
  await expect(page.getByTestId('cam-line-start')).toHaveCount(1);
  // A second click on it removes it again.
  await page.mouse.click(end.x, end.y);
  await expect.poll(start).toBeNull();
  await expect(page.getByTestId('cam-line-start')).toHaveCount(0);
});

test('Engrave right or left of the line, read from the end nearest the click', async ({
  page,
  request,
}) => {
  test.setTimeout(120_000);
  await act(request, 'set_workpiece', {
    widthMm: 200,
    depthMm: 150,
    thicknessMm: 9,
    material: 'MDF',
  });
  // A line drawn upwards, from (0, 0) to (0, 60), and one to the right that gives the drawing
  // its width.
  const line = (x0: number, y0: number, x1: number, y1: number) =>
    ['0', 'LINE', '8', '0', '10', x0, '20', y0, '11', x1, '21', y1].map(String).join('\n');
  const dxf = file(line(0, 0, 0, 60), line(40, 0, 60, 0));
  expect((await act(request, 'stage_engraving_artwork', { name: 'Side', dxf })).status).toBe(200);
  await act(request, 'update_artwork', { allLines: 'skip' });
  const side = async () =>
    (
      (await act(request, 'get_artwork')).json.openLines as { side?: string; bounds: number[] }[]
    ).find((l) => l.bounds[3]! - l.bounds[1]! > 1)?.side;

  await page.setViewportSize({ width: 1600, height: 1000 });
  await page.goto('/cam');
  await expect(page.getByTestId('cam-open-line')).toHaveCount(2, { timeout: 90_000 });
  await page.getByTestId('cam-tool-engrave').click();
  // Auto and Manual sit in the second column; the side tiles in the first, On the line pressed.
  await expect(page.getByTestId('cam-tool-engrave-auto')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('cam-tool-engrave-centre')).toHaveAttribute('aria-pressed', 'true');
  await page.getByTestId('cam-tool-engrave-right').click();
  await expect(page.getByTestId('cam-tool-engrave-right')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('cam-tool-engrave-auto')).toHaveAttribute('aria-pressed', 'true');
  // Clicked near its start, the line is engraved on its right: towards +X.
  const low = await hover(page, 0, 10);
  await page.mouse.click(low.x, low.y);
  await expect.poll(side).toBe('right');
  await expect(page.getByTestId('cam-line-band')).toHaveAttribute('data-side', 'right');
  const box = await page.getByTestId('cam-line-band').boundingBox();
  expect(box!.x).toBeGreaterThan(low.x - 2);
  // Clicked near its end, Estlcam reads it the other way round: right of a line going down.
  const high = await hover(page, 0, 50);
  await page.mouse.click(high.x, high.y);
  await expect.poll(side).toBe('left');
  // The Left tile turns the selected line to the left of its drawn direction.
  await page.getByTestId('cam-tool-engrave-left').click();
  await page.getByTestId('cam-tool-engrave-centre').click();
  await expect.poll(side).toBe('centre');
});

test('Start point and Lead in on a part; the lead-in takes the tab away', async ({
  page,
  request,
}) => {
  await act(request, 'set_workpiece', {
    widthMm: 200,
    depthMm: 150,
    thicknessMm: 9,
    material: 'MDF',
    spoilboard: { thicknessMm: 9, cutThroughAllowanceMm: 2 },
  });
  expect(
    (await act(request, 'stage_engraving_artwork', { name: 'Lead', dxf: file(rect(0, 0, 60, 40)) }))
      .status,
  ).toBe(200);
  await act(request, 'update_artwork', { allModes: 'part', tabPoints: { '0': [[30, 0]] } });
  const art = async () => (await act(request, 'get_artwork')).json;

  await page.setViewportSize({ width: 1600, height: 1000 });
  await page.goto('/cam');
  await expect(page.getByTestId('cam-object')).toHaveCount(1, { timeout: 90_000 });
  await page.getByTestId('cam-tool-select').click();
  const edge = await hover(page, 30, 0.3);
  await page.mouse.click(edge.x, edge.y);
  await expect(page.locator('[data-testid="cam-object"][data-selected]')).toHaveCount(1);

  // Start point: one click on the contour.
  await page.getByTestId('cam-tool-start').click();
  const right = await hover(page, 60, 20);
  await page.mouse.click(right.x, right.y);
  await expect.poll(async () => (await art()).startPoints['0']?.[0]?.[0]).toBeCloseTo(60, 0);

  // Lead in: the contour first, then where the tool goes down.
  await page.getByTestId('cam-tool-lead-in').click();
  const on = await hover(page, 60, 25);
  await page.mouse.click(on.x, on.y);
  const out = await hover(page, 75, 25);
  await page.mouse.click(out.x, out.y);
  await expect.poll(async () => (await art()).leadPoints['0']?.[0]?.[0]).toBeCloseTo(75, 0);
  expect((await art()).tabPoints['0']).toBeUndefined();
});

test('Text: the start point snaps like the zero point', async ({ page, request }) => {
  test.setTimeout(120_000);
  await act(request, 'set_workpiece', {
    widthMm: 200,
    depthMm: 150,
    thicknessMm: 9,
    material: 'MDF',
    spoilboard: { thicknessMm: 9, cutThroughAllowanceMm: 2 },
  });
  const dxf = file(rect(0, 0, 60, 40));
  expect((await act(request, 'stage_engraving_artwork', { name: 'Text', dxf })).status).toBe(200);

  await page.goto('/cam');
  await expect(page.getByTestId('cam-object')).toHaveCount(1, { timeout: 90_000 });
  await page.getByTestId('cam-tool-text').click();
  await expect(page.getByTestId('cam-tool-text-auto')).toHaveAttribute('aria-pressed', 'true');
  // Near the top right corner the start snaps onto it.
  const p = await hover(page, 60.6, 39.4);
  await expect(page.getByTestId('cam-zero-target')).toHaveAttribute('cx', '60');
  await page.mouse.click(p.x, p.y);
  // The text panel starts the text there.
  await expect(page.getByText('X 60.0 Y 40.0').first()).toBeVisible();
});

test('Text: a click on a line puts the text along it, from the nearer end', async ({
  page,
  request,
}) => {
  test.setTimeout(120_000);
  const line = ['0', 'LINE', '8', '0', '10', '0', '20', '60', '11', '100', '21', '60'].join('\n');
  const dxf = file(rect(0, 0, 60, 40), line);
  expect((await act(request, 'stage_engraving_artwork', { name: 'Text', dxf })).status).toBe(200);
  const lineIndex = ((await act(request, 'get_artwork')).json.openLines as { index: number }[])[0]!
    .index;

  await page.setViewportSize({ width: 1600, height: 1000 });
  await page.goto('/cam');
  await expect(page.getByTestId('cam-object')).toHaveCount(1, { timeout: 90_000 });
  await page.getByTestId('cam-tool-text').click();
  // Near the right end of the line: the text runs from there (Estlcam).
  const p = await hover(page, 85, 60.3);
  await page.mouse.click(p.x, p.y);
  await expect(page.getByLabel('Text along an open line')).toHaveValue(String(lineIndex));
  await expect(page.getByLabel('From the end of the line')).toBeChecked();
  await expect(page.getByRole('button', { name: 'Align left' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await page.getByRole('button', { name: 'Align centre' }).click();
  await page.getByLabel('Text to engrave').fill('AB');
  await page.getByLabel('Text to engrave').press('Enter');
  await expect
    .poll(async () => (await act(request, 'get_artwork')).json.texts?.[0] ?? null)
    .toMatchObject({ text: 'AB', line: lineIndex, reverse: true, align: 'centre' });
});

test('Text in an outline font: a style gives the letters their operation, grouped', async ({
  page,
  request,
}) => {
  test.setTimeout(120_000);
  const dxf = file(rect(0, 0, 100, 80));
  expect((await act(request, 'stage_engraving_artwork', { name: 'Outline', dxf })).status).toBe(
    200,
  );
  await act(request, 'update_artwork', { allModes: 'skip' });
  await page.setViewportSize({ width: 1600, height: 1000 });
  await page.goto('/cam');
  await expect(page.getByTestId('cam-object')).toHaveCount(1, { timeout: 90_000 });
  await page.getByTestId('cam-tool-text').click();
  const p = await hover(page, 20, 30);
  await page.mouse.click(p.x, p.y);
  await page.getByLabel('Text style').selectOption('pocket');
  await page.getByLabel('Text to engrave').fill('Oa');
  await page.getByLabel('Text to engrave').press('Enter');
  // The rectangle, then the O with its counter, the a with its counter.
  await expect(page.getByTestId('cam-object')).toHaveCount(5);
  const art = (await act(request, 'get_artwork')).json as {
    shapes: { mode: string }[];
    groups: number[][];
  };
  expect(art.shapes.map((s) => s.mode)).toEqual(['skip', 'pocket', 'island', 'pocket', 'island']);
  expect(art.groups).toEqual([[1, 2, 3, 4]]);
});

test('QR code from a PNG: the dark modules become pockets', async ({ page, request }) => {
  test.setTimeout(120_000);
  const dxf = file(rect(0, 0, 100, 80));
  expect((await act(request, 'stage_engraving_artwork', { name: 'QR', dxf })).status).toBe(200);
  await act(request, 'update_artwork', { allModes: 'skip' });
  await page.setViewportSize({ width: 1600, height: 1000 });
  await page.goto('/cam');
  await expect(page.getByTestId('cam-object')).toHaveCount(1, { timeout: 90_000 });
  await page.getByTestId('cam-tool-text').click();
  const p = await hover(page, 20, 30);
  await page.mouse.click(p.x, p.y);
  // The QR section is folded away until it is needed, so the text panel stays small.
  await page.getByText('QR code from a PNG').click();
  // A 5 x 5 module picture drawn in the page, put into the file field.
  await page.evaluate(async () => {
    const rows = ['#.###', '.#.#.', '###.#', '.#..#', '#####'];
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 5 * 6 + 8;
    const g = canvas.getContext('2d')!;
    g.fillStyle = '#fff';
    g.fillRect(0, 0, canvas.width, canvas.height);
    g.fillStyle = '#000';
    rows.forEach((row, r) =>
      [...row].forEach((ch, c) => ch === '#' && g.fillRect(4 + c * 6, 4 + r * 6, 6, 6)),
    );
    const blob: Blob = await new Promise((done) => canvas.toBlob((b) => done(b!), 'image/png'));
    const dt = new DataTransfer();
    dt.items.add(new File([blob], 'qr.png', { type: 'image/png' }));
    const input = document.querySelector<HTMLInputElement>('input[aria-label="QR code picture"]')!;
    input.files = dt.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await page.getByLabel('QR code size').fill('25');
  await page.getByLabel('QR code size').press('Enter');
  await page.getByRole('button', { name: 'Add QR code' }).click();
  // The rectangle and nine pockets, in one group.
  await expect(page.getByTestId('cam-object')).toHaveCount(10);
  const art = (await act(request, 'get_artwork')).json as {
    shapes: { mode: string }[];
    groups: number[][];
  };
  expect(art.shapes.filter((s) => s.mode === 'pocket').length).toBe(9);
  expect(art.groups[0]!.length).toBe(9);
});

test('Tabs: a dot follows the path of the selected part and a click leaves a tab there', async ({
  page,
  request,
}) => {
  await act(request, 'set_workpiece', {
    widthMm: 200,
    depthMm: 150,
    thicknessMm: 9,
    material: 'MDF',
    spoilboard: { thicknessMm: 9, cutThroughAllowanceMm: 2 },
  });
  const dxf = file(rect(0, 0, 60, 40));
  expect((await act(request, 'stage_engraving_artwork', { name: 'Tabs', dxf })).status).toBe(200);
  const art = (await act(request, 'update_artwork', { allModes: 'part' })).json;
  expect(art.tabMarks ?? []).toHaveLength(0);
  const d = (await act(request, 'get_artwork')).json.tool.diameterMm as number;

  await page.goto('/cam');
  await expect(page.getByTestId('cam-object')).toHaveCount(1, { timeout: 90_000 });
  await page.getByTestId('cam-tool-select').click();
  const edge = await hover(page, 30, 0.3);
  await page.mouse.click(edge.x, edge.y);
  await expect(page.locator('[data-testid="cam-object"][data-selected]')).toHaveCount(1);
  await page.getByTestId('cam-tool-tabs').click();
  // The dot sits on the tool path: half a tool diameter outside the part's edge.
  const p = await hover(page, 30, -d / 2 - 0.5);
  const dot = page.getByTestId('cam-tab-at');
  await expect(dot).toHaveAttribute('cx', '30');
  await expect(dot).toHaveAttribute('cy', String(-d / 2));
  await page.mouse.click(p.x, p.y);
  await expect(page.getByTestId('tab-mark')).toHaveCount(1);
});

test('Tile: spaced by the toolpath width plus 1 mm, previewed before the copies are made', async ({
  page,
  request,
}) => {
  await act(request, 'set_workpiece', {
    widthMm: 200,
    depthMm: 150,
    thicknessMm: 9,
    material: 'MDF',
    spoilboard: { thicknessMm: 9, cutThroughAllowanceMm: 2 },
  });
  const dxf = file(rect(0, 0, 40, 20));
  expect((await act(request, 'stage_engraving_artwork', { name: 'Tile', dxf })).status).toBe(200);
  await act(request, 'update_artwork', { allModes: 'part' });
  const d = (await act(request, 'get_artwork')).json.tool.diameterMm as number;

  await page.goto('/cam');
  await expect(page.getByTestId('cam-object')).toHaveCount(1, { timeout: 90_000 });
  await page.getByTestId('cam-tool-select').click();
  const edge = await hover(page, 20, 0.3);
  await page.mouse.click(edge.x, edge.y);
  await page.getByTestId('cam-tool-tile').click();
  // Estlcam: the drawing plus a tool diameter on each side plus 1 mm.
  await expect(page.getByLabel('Spacing in X (mm)')).toHaveValue(String(40 + 2 * d + 1));
  await expect(page.getByLabel('Spacing in Y (mm)')).toHaveValue(String(20 + 2 * d + 1));
  await expect(page.getByTestId('cam-tile-preview').locator('path')).toHaveCount(1);
  await page.getByLabel('Copies in Y').fill('2');
  await page.getByLabel('Copies in Y').press('Enter');
  await expect(page.getByTestId('cam-tile-preview').locator('path')).toHaveCount(3);
  await page
    .getByRole('region', { name: 'Tile (Kacheln)' })
    .getByRole('button', { name: 'Tile' })
    .click();
  await expect(page.getByTestId('cam-object')).toHaveCount(4);
});

test('Flip on its green axis, Resize by width', async ({ page, request }) => {
  await act(request, 'set_workpiece', {
    widthMm: 200,
    depthMm: 150,
    thicknessMm: 9,
    material: 'MDF',
    spoilboard: { thicknessMm: 9, cutThroughAllowanceMm: 2 },
  });
  const dxf = file(rect(0, 0, 40, 20));
  expect((await act(request, 'stage_engraving_artwork', { name: 'Flip', dxf })).status).toBe(200);
  await act(request, 'update_artwork', { allModes: 'part' });
  const layout = async () => (await act(request, 'get_artwork')).json.layout?.['0'];

  await page.goto('/cam');
  await expect(page.getByTestId('cam-object')).toHaveCount(1, { timeout: 90_000 });
  await page.getByTestId('cam-tool-select').click();
  const edge = await hover(page, 20, 0.3);
  await page.mouse.click(edge.x, edge.y);
  // Estlcam: a click on the vertical green line through the centre flips left to right.
  await page.getByTestId('cam-tool-mirror').click();
  await expect(page.getByTestId('cam-mirror-axes')).toBeVisible();
  const axis = await toScreen(page, 20, 30);
  await page.mouse.click(axis.x, axis.y);
  await expect.poll(async () => (await layout())?.mirror).toBe(true);

  // Resize: a new width scales the selection, its height follows.
  await page.getByTestId('cam-tool-scale').click();
  await expect(page.getByLabel('Width (mm)', { exact: true })).toHaveValue('40');
  await page.getByLabel('Width (mm)', { exact: true }).fill('80');
  await page.getByLabel('Width (mm)', { exact: true }).press('Enter');
  await expect.poll(async () => (await layout())?.scale).toBe(2);
  await expect(page.getByLabel('Height (mm)', { exact: true })).toHaveValue('40');
});

test('Move: typed values and the green frame, as in Estlcam', async ({ page, request }) => {
  await act(request, 'set_workpiece', {
    widthMm: 200,
    depthMm: 150,
    thicknessMm: 9,
    material: 'MDF',
    spoilboard: { thicknessMm: 9, cutThroughAllowanceMm: 2 },
  });
  const dxf = file(rect(0, 0, 40, 20), rect(60, 0, 80, 20));
  expect((await act(request, 'stage_engraving_artwork', { name: 'Move', dxf })).status).toBe(200);
  await act(request, 'update_artwork', { allModes: 'part' });
  const layout = async () => (await act(request, 'get_artwork')).json.layout?.['0'];

  await page.goto('/cam');
  await expect(page.getByTestId('cam-object')).toHaveCount(2, { timeout: 90_000 });
  await page.getByTestId('cam-tool-select').click();
  const edge = await hover(page, 20, 0.3);
  await page.mouse.click(edge.x, edge.y);
  await page.getByTestId('cam-tool-arrange').click();
  const panel = page.getByRole('region', { name: 'Move, turn, copy' });
  await expect(panel.getByLabel('Align to grid')).toBeChecked();
  await expect(page.getByTestId('cam-move-frame')).toBeVisible();

  // X and Y move the selection by the typed amount; the field goes back to 0.
  await panel.getByLabel('Move X (mm)').fill('10');
  await panel.getByLabel('Move X (mm)').press('Enter');
  await expect.poll(layout).toMatchObject({ dxMm: 10, dyMm: 0 });
  await expect(panel.getByLabel('Move X (mm)')).toHaveValue('0');
  await panel.getByLabel('Move Y (mm)').fill('-5');
  await panel.getByLabel('Move Y (mm)').press('Enter');
  await expect.poll(layout).toMatchObject({ dxMm: 10, dyMm: -5 });

  // A border moves along one axis only: the top border dragged up and to the side.
  const top = await toScreen(page, 30, 15);
  const to = await toScreen(page, 38, 25);
  await page.mouse.move(top.x, top.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 6 });
  await page.mouse.up();
  await expect.poll(layout).toMatchObject({ dxMm: 10, dyMm: 5 });

  // A corner circle turns about the centre (30, 15) of the frame 10..50 × 5..25, in 15° steps.
  const corner = await toScreen(page, 50, 25);
  const turned = await toScreen(page, 30 + 22 * Math.cos(1.25), 15 + 22 * Math.sin(1.25));
  await page.mouse.move(corner.x, corner.y);
  await page.mouse.down();
  await page.mouse.move(turned.x, turned.y, { steps: 6 });
  await page.mouse.up();
  // From 26.6° (atan 10/20) to 71.6°: 45°.
  await expect.poll(async () => (await layout())?.rotateDeg).toBe(45);
  // A typed turn adds to it.
  await panel.getByLabel('Turn (degrees)').fill('-45');
  await panel.getByLabel('Turn (degrees)').press('Enter');
  await expect.poll(async () => (await layout())?.rotateDeg).toBe(0);
});

test('Stamp: the copy snaps onto drawing points, red when free and blue when snapped', async ({
  page,
  request,
}) => {
  await act(request, 'set_workpiece', {
    widthMm: 200,
    depthMm: 150,
    thicknessMm: 9,
    material: 'MDF',
    spoilboard: { thicknessMm: 9, cutThroughAllowanceMm: 2 },
  });
  const dxf = file(rect(0, 0, 20, 20), rect(60, 0, 100, 40));
  expect((await act(request, 'stage_engraving_artwork', { name: 'Stamp', dxf })).status).toBe(200);
  await act(request, 'update_artwork', { allModes: 'part' });

  await page.goto('/cam');
  await expect(page.getByTestId('cam-object')).toHaveCount(2, { timeout: 90_000 });
  await page.getByTestId('cam-tool-select').click();
  const edge = await hover(page, 10, 0.3);
  await page.mouse.click(edge.x, edge.y);
  await page.getByTestId('cam-tool-stamp').click();
  // The point column replaces the selection filters.
  await expect(page.getByTestId('cam-tool-stamp-intersect')).toBeVisible();
  await expect(page.getByTestId('cam-tool-filter-layer')).toHaveCount(0);

  await hover(page, 40, 70);
  await expect(page.getByTestId('cam-stamp-at')).toHaveAttribute('data-snapped', 'false');
  // Near the corner (100, 40) of the big square: the copy's centre goes onto it.
  const near = await hover(page, 99.3, 40.6);
  await expect(page.getByTestId('cam-stamp-at')).toHaveAttribute('data-snapped', 'true');
  await page.mouse.click(near.x, near.y);
  await expect(page.getByTestId('cam-object')).toHaveCount(3);
  // The square's centre (10, 10) moved to (100, 40).
  await expect
    .poll(async () => (await act(request, 'get_artwork')).json.layout?.['2'])
    .toMatchObject({ dxMm: 90, dyMm: 30 });

  // Copy and Paste (Estlcam Kopieren, Einfügen): Paste opens Stamp with the copied object.
  await page.getByTestId('cam-tool-select').click();
  await hover(page, 10, 0.3);
  await page.mouse.click(edge.x, edge.y);
  await page.keyboard.press('Control+C');
  // Escape leaves the tool first, then clears the selection.
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await expect(page.locator('[data-testid="cam-object"][data-selected]')).toHaveCount(0);
  await page.getByRole('button', { name: 'Paste' }).click();
  await expect(page.getByTestId('cam-tool-stamp-intersect')).toBeVisible();
  await expect(page.locator('[data-testid="cam-object"][data-selected]')).toHaveCount(1);
  const free = await hover(page, 40, 80);
  await page.mouse.click(free.x, free.y);
  await expect(page.getByTestId('cam-object')).toHaveCount(4);
});

test('an engraving greys out Start point, Lead in, Pocket and Island; a drilled hole all edits', async ({
  page,
  request,
}) => {
  test.setTimeout(120_000);
  await act(request, 'set_workpiece', {
    widthMm: 200,
    depthMm: 150,
    thicknessMm: 9,
    material: 'MDF',
    spoilboard: { thicknessMm: 9, cutThroughAllowanceMm: 2 },
  });
  const dxf = file(rect(0, 0, 40, 20));
  expect((await act(request, 'stage_engraving_artwork', { name: 'Engr', dxf })).status).toBe(200);
  await act(request, 'update_artwork', { allModes: 'outline' });

  await page.goto('/cam');
  await expect(page.getByTestId('cam-object')).toHaveCount(1, { timeout: 90_000 });
  await page.getByTestId('cam-tool-select').click();
  const edge = await hover(page, 20, 0.3);
  await page.mouse.click(edge.x, edge.y);
  for (const id of ['start', 'lead-in', 'pocket', 'island'])
    await expect(page.getByTestId(`cam-tool-${id}`)).toBeDisabled();
  // A part keeps them.
  await act(request, 'update_artwork', { allModes: 'part' });
  await page.reload();
  await expect(page.getByTestId('cam-object')).toHaveCount(1, { timeout: 90_000 });
  await page.getByTestId('cam-tool-select').click();
  const again = await hover(page, 20, 0.3);
  await page.mouse.click(again.x, again.y);
  await expect(page.getByTestId('cam-tool-start')).toBeEnabled();

  // A helical drill (circular pocket) greys out every path edit, as in Estlcam.
  await act(request, 'update_artwork', { allModes: 'circle-pocket' });
  await page.reload();
  await expect(page.getByTestId('cam-object')).toHaveCount(1, { timeout: 90_000 });
  await page.getByTestId('cam-tool-select').click();
  const hole = await hover(page, 20, 0.3);
  await page.mouse.click(hole.x, hole.y);
  for (const id of ['tabs', 'start', 'lead-in', 'overcut', 'pocket', 'island'])
    await expect(page.getByTestId(`cam-tool-${id}`)).toBeDisabled();
});

test('Ref: flipping goes about the picked reference point until another is set', async ({
  page,
  request,
}) => {
  await act(request, 'set_workpiece', {
    widthMm: 200,
    depthMm: 150,
    thicknessMm: 9,
    material: 'MDF',
    spoilboard: { thicknessMm: 9, cutThroughAllowanceMm: 2 },
  });
  const dxf = file(rect(0, 0, 40, 20), rect(50, 30, 70, 50));
  expect((await act(request, 'stage_engraving_artwork', { name: 'Ref', dxf })).status).toBe(200);
  await act(request, 'update_artwork', { allModes: 'part' });
  const layout = async () => (await act(request, 'get_artwork')).json.layout?.['0'];

  await page.goto('/cam');
  await expect(page.getByTestId('cam-object')).toHaveCount(2, { timeout: 90_000 });
  await page.getByTestId('cam-tool-select').click();
  const edge = await hover(page, 20, 0.3);
  await page.mouse.click(edge.x, edge.y);
  await page.getByTestId('cam-tool-ref').click();
  await expect(page.getByTestId('cam-tool-ref-intersect')).toBeVisible();
  // The top left corner of the other square, picked with Automatic.
  const corner = await hover(page, 50.4, 49.6);
  await page.mouse.click(corner.x, corner.y);
  await expect(page.getByTestId('cam-ref')).toBeVisible();

  // Flip: the vertical green line now runs through x 50; the square lands on 60..100.
  await page.getByTestId('cam-tool-mirror').click();
  const axis = await toScreen(page, 50, 60);
  await page.mouse.click(axis.x, axis.y);
  await expect.poll(layout).toMatchObject({ dxMm: 60, mirror: true });
});

test('Tile in a circle: centre picked on the drawing, copies spread around it', async ({
  page,
  request,
}) => {
  await act(request, 'set_workpiece', {
    widthMm: 200,
    depthMm: 150,
    thicknessMm: 9,
    material: 'MDF',
    spoilboard: { thicknessMm: 9, cutThroughAllowanceMm: 2 },
  });
  const dxf = file(rect(0, 0, 20, 20), rect(30, 30, 50, 50));
  expect((await act(request, 'stage_engraving_artwork', { name: 'Ring', dxf })).status).toBe(200);
  await act(request, 'update_artwork', { allModes: 'part' });

  // A wide window: at 1280 × 720 the panels cover the drawing.
  await page.setViewportSize({ width: 1600, height: 1000 });
  await page.goto('/cam');
  await expect(page.getByTestId('cam-object')).toHaveCount(2, { timeout: 90_000 });
  await page.getByTestId('cam-tool-select').click();
  const edge = await hover(page, 10, 0.3);
  await page.mouse.click(edge.x, edge.y);
  await page.getByTestId('cam-tool-tile').click();
  const panel = page.getByRole('region', { name: 'Tile (Kacheln)' });
  await panel.getByRole('radio', { name: 'Circle' }).click();
  await expect(page.getByTestId('cam-tool-tile-intersect')).toBeVisible();
  // The centre: the lower left corner of the other square, snapped with Automatic.
  const centre = await hover(page, 30.15, 30.15);
  await page.mouse.click(centre.x, centre.y);
  await expect(page.getByTestId('cam-tile-centre')).toBeVisible();
  await panel.getByLabel('Count in the circle').fill('4');
  await panel.getByLabel('Count in the circle').press('Enter');
  await panel.getByLabel('Distribute').check();
  await expect(panel.getByLabel('Angle between copies (degrees)')).toHaveValue('90');
  await expect(page.getByTestId('cam-tile-preview').locator('path')).toHaveCount(3);
  await panel.getByRole('button', { name: 'Tile', exact: true }).click();
  await expect(page.getByTestId('cam-object')).toHaveCount(5);
  // The first copy: 90° clockwise about (30, 30), so the centre (10, 10) goes to (10, 50).
  await expect
    .poll(async () => (await act(request, 'get_artwork')).json.layout?.['2'])
    .toMatchObject({ dxMm: 0, dyMm: 40, rotateDeg: -90 });
});
