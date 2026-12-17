import { expect, test, type APIRequestContext } from '@playwright/test';

// Steps of the Estlcam 12 tutorial on the CAM page (docs/estlcam-tutorial-parity.md).
const SERVER = 'http://127.0.0.1:4100';

async function act(request: APIRequestContext, name: string, body: object = {}) {
  const r = await request.post(`${SERVER}/api/actions/${name}`, { data: body });
  return { status: r.status(), json: await r.json() };
}

const square = (layer: string, x: number, size: number) =>
  ['0', 'LWPOLYLINE', '8', layer, '90', '4', '70', '1']
    .concat(
      [
        [x, 0],
        [x + size, 0],
        [x + size, size],
        [x, size],
      ].flatMap(([px, py]) => ['10', String(px), '20', String(py)]),
    )
    .join('\n');
const circle = (layer: string, x: number, y: number, r: number) =>
  ['0', 'CIRCLE', '8', layer, '10', String(x), '20', String(y), '40', String(r)].join('\n');
const file = (...entities: string[]) =>
  ['0', 'SECTION', '2', 'ENTITIES', ...entities, '0', 'ENDSEC', '0', 'EOF'].join('\n');

test('a tool click with a circular pocket selected asks, and a too big tool warns at once', async ({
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
  const dxf = file(square('OUTLINE', 0, 40), circle('BORE', 20, 20, 2));
  expect((await act(request, 'stage_engraving_artwork', { name: 'Deckel', dxf })).status).toBe(200);
  const set = await act(request, 'update_artwork', { modes: { '1': 'circle-pocket' }, depthMm: 2 });
  expect(set.status, JSON.stringify(set.json)).toBe(200);
  const tools = (await act(request, 'list_tools')).json as {
    id: string;
    name: string;
    diameterMm: number;
  }[];
  const big = tools.find((t) => t.diameterMm > 4);
  expect(big, 'a tool bigger than the 4 mm circle').toBeTruthy();

  await page.goto('/cam');
  const objects = page.getByTestId('cam-object');
  // The first load compiles the app.
  await expect(objects).toHaveCount(2, { timeout: 90_000 });
  await expect(page.getByTestId('cam-warnings')).toHaveCount(0);

  // Select the circle and click the big tool: the table asks first.
  await page.getByTestId('cam-canvas').press('Escape');
  await objects.nth(1).click({ force: true });
  await expect(objects.nth(1)).toHaveAttribute('data-selected', 'true');
  await page
    .getByTestId('cam-tool-row')
    .locator('tbody tr', { hasText: big!.name })
    .first()
    // The name cell: the number cells edit in place.
    .getByRole('cell', { name: big!.name, exact: true })
    .click();
  const ask = page.getByTestId('cam-tool-apply');
  await expect(ask).toContainText('selected object');
  await ask.getByRole('button', { name: 'Selected objects' }).click();

  // The circle now has the big tool: the warning shows before any job.
  await expect(page.getByTestId('cam-warnings')).toContainText('bigger than this 4 mm circle');
  const after = (await act(request, 'get_artwork')).json;
  expect(after.shapes[1].ownToolId).toBe(big!.id);
  expect(after.shapes[0].ownToolId).toBeNull();
});

test('Tool table: cells edit in place and the magnifier selects the objects using a tool', async ({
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
  const dxf = file(square('OUTLINE', 0, 40), circle('BORE', 20, 20, 5));
  expect((await act(request, 'stage_engraving_artwork', { name: 'Deckel', dxf })).status).toBe(200);
  const tools = (await act(request, 'list_tools')).json as {
    id: string;
    name: string;
    diameterMm: number;
    materials?: { material: string; plungeRateMmPerMin?: number | null }[] | null;
  }[];
  const small = tools.find((t) => t.diameterMm <= 3);
  expect(small, 'a tool for the circle').toBeTruthy();
  const set = await act(request, 'update_artwork', {
    modes: { '1': 'circle-pocket' },
    depthMm: 2,
    shapeSettings: { '1': { toolId: small!.id } },
  });
  expect(set.status, JSON.stringify(set.json)).toBe(200);

  await page.setViewportSize({ width: 1600, height: 1000 });
  await page.goto('/cam');
  const objects = page.getByTestId('cam-object');
  await expect(objects).toHaveCount(2, { timeout: 90_000 });

  // Magnifier: only the circle uses the small tool.
  const table = page.getByTestId('cam-tool-row');
  await table.getByRole('button', { name: `Select the objects that use ${small!.name}` }).click();
  await expect(objects.nth(1)).toHaveAttribute('data-selected', 'true');
  await expect(objects.nth(0)).not.toHaveAttribute('data-selected', 'true');

  // Plunge feed edited in the table lands in the MDF row of the tool; no apply question.
  const plunge = table.getByRole('textbox', { name: `${small!.name} plunge feed` });
  await plunge.fill('333');
  await plunge.press('Enter');
  await expect(page.getByTestId('cam-tool-apply')).toHaveCount(0);
  await expect
    .poll(async () => {
      const all = (await act(request, 'list_tools')).json as typeof tools;
      const row = all
        .find((t) => t.id === small!.id)
        ?.materials?.find((m) => /mdf/i.test(m.material));
      return row?.plungeRateMmPerMin ?? null;
    })
    .toBe(333);
  await expect(plunge).toHaveValue('333');
  // Restore the library for the other tests.
  expect((await act(request, 'save_tool', small!)).status).toBe(200);
});

test('Move: dragging the selection snaps onto the centre mark of another object', async ({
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
  // A lid and a small part to place on its centre (the QR code in the video).
  const dxf = file(square('OUTLINE', 0, 10), square('OUTLINE', 30, 80));
  expect((await act(request, 'stage_engraving_artwork', { name: 'QR', dxf })).status).toBe(200);
  await act(request, 'update_artwork', { modes: { '0': 'pocket', '1': 'part' }, depthMm: 1 });

  await page.goto('/cam');
  const objects = page.getByTestId('cam-object');
  await expect(objects).toHaveCount(2, { timeout: 90_000 });
  const small = objects.nth(0);
  await small.click({ force: true });
  await expect(small).toHaveAttribute('data-selected', 'true');
  await page.getByRole('button', { name: 'Move', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Move, turn, copy' })).toBeVisible();

  // Screen point of a drawing point (mm, Y up), through the drawing's own transform.
  const toScreen = (x: number, y: number) =>
    page.getByTestId('cam-work-area').evaluate(
      (el, [px, py]) => {
        const p = new DOMPoint(px, py).matrixTransform((el as SVGGElement).getScreenCTM()!);
        return { x: p.x, y: p.y };
      },
      [x, y] as const,
    );
  // Drag the part's centre (5, 5) to a few pixels off the lid's centre (70, 40): it snaps.
  const from = await toScreen(5, 5);
  const target = await toScreen(70, 40);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move((from.x + target.x) / 2, (from.y + target.y) / 2, { steps: 5 });
  await page.mouse.move(target.x + 4, target.y - 3, { steps: 5 });
  await expect(page.getByTestId('cam-drag-snap')).toBeVisible();
  await page.mouse.up();
  await expect(page.getByTestId('cam-drag-preview')).toHaveCount(0);

  // From (5, 5) to the lid's centre (70, 40): exactly 65 mm right and 35 mm up.
  await expect
    .poll(async () => (await act(request, 'get_artwork')).json.layout['0'])
    .toMatchObject({ dxMm: 65, dyMm: 35 });
  // The workpiece stayed where it was (centred on the drawing 0..110 × 0..80), so the zero did too.
  expect((await act(request, 'get_artwork')).json).toMatchObject({
    stockAtMm: [-45, -35],
    zeroMm: [-45, -35],
    stockPinned: true,
  });
});

test('a drawing with two tools runs as one program with a guided tool change', async ({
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
  const dxf = file(square('OUTLINE', 0, 30), square('OUTLINE', 50, 30));
  expect((await act(request, 'stage_engraving_artwork', { name: 'Box', dxf })).status).toBe(200);
  const tools = (await act(request, 'list_tools')).json as {
    id: string;
    name: string;
    diameterMm: number;
  }[];
  const big = tools.find((t) => t.diameterMm === 6)!;
  const small = tools.find((t) => t.diameterMm === 3)!;
  const set = await act(request, 'update_artwork', {
    toolId: small.id,
    modes: { '0': 'pocket', '1': 'part' },
    depthMm: 1,
    shapeSettings: { '0': { toolId: big.id } },
  });
  expect(set.json.tools).toHaveLength(2);
  for (const toolId of set.json.tools as string[]) {
    expect((await act(request, 'create_engraving_job', { toolId })).status).toBe(200);
  }
  // Another tool is installed than the first step needs.
  await act(request, 'install_tool', { toolId: small.id });

  await page.goto('/jobs');
  const panel = page.getByTestId('program-panel');
  await expect(panel).toBeVisible({ timeout: 90_000 });
  await expect(panel.locator('li')).toHaveCount(2);
  await panel.getByRole('button', { name: 'Start program' }).click();

  // Step 1 (the pocket) needs the 6 mm tool: the button waits for the spindle check.
  await expect(page.getByTestId('program-next')).toContainText('spindle off by hand');
  const installed = panel.getByRole('button', { name: `${big.name} is installed` });
  await expect(installed).toBeDisabled();
  await panel.getByLabel('Spindle switched off by hand and stands still').check();
  await installed.click();

  // Then Z again; X and Y stay.
  await expect(panel.getByRole('button', { name: 'Probe Z' })).toBeVisible();
  const program = (await act(request, 'get_program')).json;
  expect(program.next).toMatchObject({ action: 'set_z', step: 0, toolId: big.id });
});

test('the side view shows the depth of every object and the tabs, and selects from its list', async ({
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
  // A part cut out with tabs and a 2 mm pocket beside it.
  const dxf = file(square('0', 0, 60), square('0', 80, 40));
  expect((await act(request, 'stage_engraving_artwork', { name: 'Side', dxf })).status).toBe(200);
  const set = await act(request, 'update_artwork', {
    modes: { '0': 'part', '1': 'pocket' },
    shapeSettings: { '1': { depthMm: 2 } },
    tabs: { count: 3, widthMm: 6, heightMm: 3 },
  });
  expect(set.status, JSON.stringify(set.json)).toBe(200);

  await page.goto('/cam');
  await expect(page.getByTestId('cam-object')).toHaveCount(2, { timeout: 90_000 });
  await page.getByRole('button', { name: /^Side view/ }).click();
  const side = page.getByTestId('cam-side-view');
  await expect(side).toBeVisible();
  await expect(page.getByTestId('cam-side-depth')).toContainText('cuts through', {
    timeout: 30_000,
  });
  await expect(page.getByTestId('cam-side-tab')).toHaveCount(3);
  const rows = page.getByTestId('cam-side-objects').locator('button');
  await expect(rows).toHaveCount(2);
  const pocket = rows.filter({ hasText: '2 mm' });
  await expect(pocket).toHaveCount(1);
  await expect(rows.filter({ hasText: 'through' })).toHaveCount(1);

  // A click in the list selects the object in the drawing; its moves are drawn in the highlight.
  await pocket.click();
  await expect(page.locator('[data-testid="cam-object"][data-selected]')).toHaveCount(1);
  await expect(page.getByTestId('cam-side-marked')).not.toHaveAttribute('d', '');
  await expect(page.getByTestId('cam-side-view')).toContainText('Max −9.5');
  await page.screenshot({ path: process.env.SIDE_SHOT ?? 'test-results/side-view.png' });

  // The toolpath preview in the drawing shows the same G-code, before any job exists.
  await page.getByRole('button', { name: /^Preview/ }).click();
  await expect(page.locator('g[aria-label="Toolpath"] path').nth(1)).not.toHaveAttribute('d', '');

  // Estlcam Preview: machining time, the objects in cutting order, rapids on and off.
  await expect(page.getByTestId('cam-preview-time')).toContainText(
    /Machining time about \d\d:\d\d:\d\d/,
  );
  const order = page.getByTestId('cam-preview-object');
  await expect(order).toHaveCount(2);
  await expect(order.last()).toContainText(/^Part/);
  const rapids = page.locator('g[aria-label="Toolpath"] path').first();
  await expect(rapids).not.toHaveAttribute('d', '');
  await page.getByLabel('Show rapid moves').uncheck();
  await expect(rapids).toHaveAttribute('d', '');
  await page.screenshot({ path: process.env.PREVIEW_SHOT ?? 'test-results/preview.png' });

  // Playback: the cut grows behind a red dot; Play again pauses, the arrows then step.
  const feed = page.locator('g[aria-label="Toolpath"] path').nth(1);
  const full = (await feed.getAttribute('d')) ?? '';
  await page.getByTestId('cam-play').click();
  await expect(page.getByTestId('cam-play-tool')).toBeVisible();
  await page.getByRole('button', { name: 'Faster' }).click();
  await expect(page.getByTestId('cam-play-speed')).toHaveText('2×');
  await page.getByTestId('cam-play').click();
  await expect(page.getByTestId('cam-play')).toHaveAttribute('aria-pressed', 'false');
  const paused = (await feed.getAttribute('d')) ?? '';
  expect(paused.length).toBeLessThan(full.length);
  await page.getByRole('button', { name: 'One move forward' }).click();
  await expect
    .poll(async () => ((await feed.getAttribute('d')) ?? '').length)
    .toBeGreaterThanOrEqual(paused.length);
});

test('No. field: the machining order of the selected objects, empty is Auto', async ({
  page,
  request,
}) => {
  test.setTimeout(120_000);
  const dxf = file(square('A', 0, 30), square('B', 60, 30));
  expect((await act(request, 'stage_engraving_artwork', { name: 'Order', dxf })).status).toBe(200);
  expect((await act(request, 'update_artwork', { allModes: 'pocket', depthMm: 1 })).status).toBe(
    200,
  );
  await page.setViewportSize({ width: 1600, height: 1000 });
  await page.goto('/cam');
  const objects = page.getByTestId('cam-object');
  await expect(objects).toHaveCount(2, { timeout: 90_000 });
  await objects.nth(1).click();
  const field = page.getByRole('textbox', { name: 'Machining order of the selected objects' });
  await expect(field).toHaveAttribute('placeholder', 'Auto');
  await field.fill('-10');
  await field.press('Enter');
  const order = async () =>
    ((await act(request, 'get_artwork')).json.shapes as { order: number | null }[]).map(
      (s) => s.order,
    );
  await expect.poll(order).toEqual([null, -10]);
  await field.fill('');
  await field.press('Enter');
  await expect.poll(order).toEqual([null, null]);
});

test('Invert tabs: a toggle for selected parts with tabs', async ({ page, request }) => {
  test.setTimeout(120_000);
  await act(request, 'set_workpiece', {
    widthMm: 200,
    depthMm: 150,
    thicknessMm: 9,
    material: 'MDF',
    spoilboard: { thicknessMm: 9, cutThroughAllowanceMm: 2 },
  });
  const dxf = file(square('A', 0, 40));
  expect((await act(request, 'stage_engraving_artwork', { name: 'Tabs', dxf })).status).toBe(200);
  const set = await act(request, 'update_artwork', {
    modes: { '0': 'part' },
    tabs: { count: 2, widthMm: 8, heightMm: 3 },
  });
  expect(set.status, JSON.stringify(set.json)).toBe(200);
  await page.setViewportSize({ width: 1600, height: 1000 });
  await page.goto('/cam');
  const objects = page.getByTestId('cam-object');
  await expect(objects).toHaveCount(1, { timeout: 90_000 });
  await objects.first().click();
  const toggle = page.getByRole('button', { name: 'Invert tabs' });
  await expect(toggle).toHaveAttribute('aria-pressed', 'false');
  await toggle.click();
  const inverted = async () =>
    ((await act(request, 'get_artwork')).json.shapes as { ownTabs?: { inverted?: boolean } }[])[0]
      ?.ownTabs?.inverted ?? false;
  await expect.poll(inverted).toBe(true);
  await expect(toggle).toHaveAttribute('aria-pressed', 'true');
  await toggle.click();
  await expect.poll(inverted).toBe(false);
});

test('Lock: a locked object is pale and not selected; Unlock all frees it', async ({
  page,
  request,
}) => {
  test.setTimeout(120_000);
  const dxf = file(square('A', 0, 30), square('B', 60, 30));
  expect((await act(request, 'stage_engraving_artwork', { name: 'Lock', dxf })).status).toBe(200);
  expect((await act(request, 'update_artwork', { allModes: 'pocket', depthMm: 1 })).status).toBe(
    200,
  );
  await page.setViewportSize({ width: 1600, height: 1000 });
  await page.goto('/cam');
  const objects = page.getByTestId('cam-object');
  await expect(objects).toHaveCount(2, { timeout: 90_000 });
  await objects.nth(0).click();
  await expect(objects.nth(0)).toHaveAttribute('data-selected', 'true');
  await page.getByRole('button', { name: 'Lock', exact: true }).click();
  await expect(objects.nth(0)).toHaveAttribute('data-locked', 'true');
  await expect(objects.nth(0)).not.toHaveAttribute('data-selected', 'true');
  // Ctrl+A leaves it out.
  await page.keyboard.press('Control+a');
  await expect(objects.nth(1)).toHaveAttribute('data-selected', 'true');
  await expect(objects.nth(0)).not.toHaveAttribute('data-selected', 'true');
  await page.getByRole('button', { name: 'Unlock all' }).click();
  await expect(objects.nth(0)).not.toHaveAttribute('data-locked', 'true');
});

test('Select filters: Object leaves plain drawings alone, Drawing and Layer take them', async ({
  page,
  request,
}) => {
  test.setTimeout(120_000);
  const dxf = file(square('A', 0, 30), square('B', 60, 30));
  expect((await act(request, 'stage_engraving_artwork', { name: 'Filter', dxf })).status).toBe(200);
  await act(request, 'update_artwork', { allModes: 'skip', modes: { '0': 'pocket' }, depthMm: 1 });
  await page.setViewportSize({ width: 1600, height: 1000 });
  await page.goto('/cam');
  const objects = page.getByTestId('cam-object');
  await expect(objects).toHaveCount(2, { timeout: 90_000 });
  // A click inside the plain square B.
  const clickB = async () => {
    const box = (await objects.nth(1).boundingBox())!;
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  };
  await page.getByTestId('cam-tool-select').click();
  await clickB();
  await expect(objects.nth(1)).not.toHaveAttribute('data-selected', 'true');

  await page.getByTestId('cam-tool-filter-drawing').click();
  await clickB();
  await expect(objects.nth(1)).toHaveAttribute('data-selected', 'true');
  await page.keyboard.press('Delete');
  await expect(objects).toHaveCount(1);
  // Undo brings the drawing back.
  await page.keyboard.press('Control+z');
  await expect(objects).toHaveCount(2);

  // The Layer filter takes the whole layer of the click, plain drawings included.
  await page.getByTestId('cam-tool-filter-layer').click();
  await clickB();
  await expect(objects.nth(1)).toHaveAttribute('data-selected', 'true');
  await expect(objects.nth(0)).not.toHaveAttribute('data-selected', 'true');
});

test('Name box: the selected object gets the typed name', async ({ page, request }) => {
  test.setTimeout(120_000);
  const dxf = file(square('A', 0, 30), square('B', 60, 30));
  expect((await act(request, 'stage_engraving_artwork', { name: 'Names', dxf })).status).toBe(200);
  await act(request, 'update_artwork', { allModes: 'pocket', depthMm: 1 });
  await page.setViewportSize({ width: 1600, height: 1000 });
  await page.goto('/cam');
  const objects = page.getByTestId('cam-object');
  await expect(objects).toHaveCount(2, { timeout: 90_000 });
  await objects.nth(0).click();
  const box = page.getByRole('textbox', { name: 'Name of the selected object' });
  await box.fill('Lid');
  await box.press('Enter');
  await expect
    .poll(
      async () =>
        ((await act(request, 'get_artwork')).json.shapes as { label: string }[])[0]!.label,
    )
    .toBe('Lid');
  // The other object keeps its own label; back on the first, the name is there.
  await objects.nth(1).click();
  await expect(box).not.toHaveValue('Lid');
  await objects.nth(0).click();
  await expect(box).toHaveValue('Lid');
});

test('Toolpath to drawing: the part path becomes a drawn contour', async ({ page, request }) => {
  test.setTimeout(120_000);
  await act(request, 'set_workpiece', {
    widthMm: 200,
    depthMm: 150,
    thicknessMm: 9,
    material: 'MDF',
    spoilboard: { thicknessMm: 9, cutThroughAllowanceMm: 2 },
  });
  const dxf = file(square('A', 0, 30));
  expect((await act(request, 'stage_engraving_artwork', { name: 'Trace', dxf })).status).toBe(200);
  expect((await act(request, 'update_artwork', { modes: { '0': 'part' } })).status).toBe(200);
  await page.setViewportSize({ width: 1600, height: 1000 });
  await page.goto('/cam');
  const objects = page.getByTestId('cam-object');
  await expect(objects).toHaveCount(1, { timeout: 90_000 });
  await objects.first().click();
  await page.getByRole('button', { name: 'Toolpath to drawing' }).click();
  await expect(objects).toHaveCount(2);
  const modes = async () =>
    ((await act(request, 'get_artwork')).json.shapes as { mode: string }[]).map((s) => s.mode);
  await expect.poll(modes).toEqual(['skip', 'skip']);
});

test('Preview asks for a depth when objects have none, as Estlcam does', async ({
  page,
  request,
}) => {
  test.setTimeout(120_000);
  const dxf = file(square('A', 0, 30));
  expect((await act(request, 'stage_engraving_artwork', { name: 'Ask', dxf })).status).toBe(200);
  // A pocket without its own depth and no job depth: yellow.
  const set = await act(request, 'update_artwork', { modes: { '0': 'pocket' } });
  expect(set.status, JSON.stringify(set.json)).toBe(200);
  await page.setViewportSize({ width: 1600, height: 1000 });
  await page.goto('/cam');
  await expect(page.getByTestId('cam-object')).toHaveCount(1, { timeout: 90_000 });
  await page.getByTestId('cam-tool-preview').click();
  const ask = page.getByRole('dialog', { name: 'Cutting depth' });
  await expect(ask).toBeVisible();
  await ask.getByLabel('Cutting depth for the objects without one (mm)').fill('2');
  await ask.getByRole('button', { name: 'OK' }).click();
  await expect(ask).toHaveCount(0);
  await expect.poll(async () => (await act(request, 'get_artwork')).json.depthMm).toBe(2);
  await expect(page.getByTestId('cam-preview-time')).toBeVisible();
});

test('Preview: the arrows tilt and turn the toolpaths, the middle button goes back', async ({
  page,
  request,
}) => {
  test.setTimeout(120_000);
  const dxf = file(square('A', 0, 30), circle('B', 60, 15, 8));
  expect((await act(request, 'stage_engraving_artwork', { name: 'Turn', dxf })).status).toBe(200);
  const set = await act(request, 'update_artwork', { allModes: 'pocket', depthMm: 3 });
  expect(set.status, JSON.stringify(set.json)).toBe(200);
  await page.setViewportSize({ width: 1600, height: 1000 });
  await page.goto('/cam');
  await expect(page.getByTestId('cam-object')).toHaveCount(2, { timeout: 90_000 });
  await page.getByTestId('cam-tool-preview').click();
  await expect(page.getByTestId('cam-preview-time')).toBeVisible();
  const turned = page.getByTestId('cam-preview-turned');
  await expect(turned).toHaveCount(0);
  await page.getByRole('button', { name: 'Tilt up' }).click();
  await page.getByRole('button', { name: 'Tilt up' }).click();
  await page.getByRole('button', { name: 'Tilt up' }).click();
  await page.getByRole('button', { name: 'Turn right' }).click();
  await page.getByRole('button', { name: 'Turn right' }).click();
  await expect(turned).toHaveAttribute('aria-label', 'Toolpaths turned 30°, tilted 45°');
  await expect(turned.locator('path').nth(1)).not.toHaveAttribute('d', '');
  await page.screenshot({ path: process.env.TURN_SHOT ?? 'test-results/preview-turned.png' });
  await page.getByRole('button', { name: 'Top view' }).click();
  await expect(turned).toHaveCount(0);
});
