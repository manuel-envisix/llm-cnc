import { expect, test, type APIRequestContext, type Page } from '@playwright/test';

// The Zero tool, replayed from Estlcam 12 in the Estlcam lab (scripts/estlcam-lab): X0 Y0 is the
// front-left corner of the work area, so the white area moves with every picked zero. The three
// point functions (Automatic, Crossing, Circle centre) and Margin and Center act as in Estlcam.
const SERVER = 'http://127.0.0.1:4100';

async function act(request: APIRequestContext, name: string, body: object = {}) {
  const r = await request.post(`${SERVER}/api/actions/${name}`, { data: body });
  return { status: r.status(), json: await r.json() };
}

const square = (x: number, size: number) =>
  ['0', 'LWPOLYLINE', '8', '0', '90', '4', '70', '1']
    .concat(
      [
        [x, 0],
        [x + size, 0],
        [x + size, size],
        [x, size],
      ].flatMap(([px, py]) => ['10', String(px), '20', String(py)]),
    )
    .join('\n');
const circle = (x: number, y: number, r: number) =>
  ['0', 'CIRCLE', '8', '0', '10', String(x), '20', String(y), '40', String(r)].join('\n');
const file = (...entities: string[]) =>
  ['0', 'SECTION', '2', 'ENTITIES', ...entities, '0', 'ENDSEC', '0', 'EOF'].join('\n');

/** Screen point of a drawing point (mm, Y up), through the drawing's own transform. */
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
  await page.mouse.move(p.x + 6, p.y + 6);
  await page.mouse.move(p.x + 1, p.y - 1, { steps: 3 });
  return p;
}

const zeroOf = async (request: APIRequestContext) =>
  (await act(request, 'get_artwork')).json.zeroMm as [number, number];

/** The white work area's front-left corner in drawing mm. */
const areaCorner = (page: Page) =>
  page
    .getByTestId('cam-work-area')
    .locator('rect')
    .first()
    .evaluate((r) => [Number(r.getAttribute('x')), Number(r.getAttribute('y'))]);

test('Zero tool: picked points move X0 Y0 and the work area; Center and Margin', async ({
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
  // A 40 mm square and a circle of 10 mm radius at (80, 20).
  const dxf = file(square(0, 40), circle(80, 20, 10));
  expect((await act(request, 'stage_engraving_artwork', { name: 'Zero', dxf })).status).toBe(200);
  await act(request, 'update_artwork', { allModes: 'part' });

  await page.goto('/cam');
  await expect(page.getByTestId('cam-object')).toHaveCount(2, { timeout: 90_000 });
  await page.getByTestId('cam-tool-zero').click();
  // The main tile opens Automatic, with Margin and Center next to the flyout.
  await expect(page.getByTestId('cam-tool-zero-auto')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('cam-zero-controls')).toBeVisible();

  // The view stays on the white work area, so the drawing moves on screen with every pick. The
  // picks below run in an order that keeps their targets clear of the panels.

  // Crossing: the bottom edge and the right edge of the square cross at (40, 0), both extended.
  await page.getByTestId('cam-tool-zero-intersect').click();
  const bottom = await hover(page, 20, 0);
  await page.mouse.click(bottom.x, bottom.y);
  const right = await hover(page, 40, 25);
  await expect(page.getByTestId('cam-zero-target')).toBeVisible();
  await page.mouse.click(right.x, right.y);
  await expect.poll(() => zeroOf(request)).toEqual([40, 0]);
  // The white work area starts at the new zero.
  await expect.poll(() => areaCorner(page)).toEqual([40, 0]);

  // Circle centre: three points along the circle.
  await page.getByTestId('cam-tool-zero-circle').click();
  for (const [x, y] of [
    [90, 20],
    [80, 30],
  ] as const) {
    const p = await hover(page, x, y);
    await page.mouse.click(p.x, p.y);
  }
  const third = await toScreen(page, 70, 20);
  await page.mouse.move(third.x, third.y, { steps: 3 });
  await expect(page.getByTestId('cam-zero-target')).toBeVisible();
  await page.mouse.click(third.x, third.y);
  await expect.poll(async () => (await zeroOf(request)).map(Math.round)).toEqual([80, 20]);

  // Automatic: near the square's top right corner the pointer snaps to it.
  await page.getByTestId('cam-tool-zero-auto').click();
  const near = await hover(page, 40.6, 39.5);
  await expect(page.getByTestId('cam-zero-target')).toBeVisible();
  await page.mouse.click(near.x, near.y);
  await expect.poll(() => zeroOf(request)).toEqual([40, 40]);
  await expect.poll(() => areaCorner(page)).toEqual([40, 40]);
  // The tool stays active for the next pick, as in Estlcam.
  await expect(page.getByTestId('cam-tool-zero-auto')).toHaveAttribute('aria-pressed', 'true');

  // Center: the toolpaths sit centred. A part's path runs one tool diameter outside its
  // contour (the groove is a diameter wide), so the paths span -d..90+d × -d..40+d.
  const d = (await act(request, 'get_artwork')).json.tool.diameterMm as number;
  await page.getByTestId('cam-zero-centre').click();
  await expect.poll(() => zeroOf(request)).toEqual([-55, -55]);
  // Margin "R5 F10": 5 mm to the right edge, 10 mm to the front edge.
  await page.getByTestId('cam-zero-margin').fill('R5 F10');
  await page.getByTestId('cam-zero-margin').press('Enter');
  const corner = [90 + d + 5 - 200, -d - 10];
  await expect.poll(() => zeroOf(request)).toEqual(corner);
  await expect.poll(() => areaCorner(page)).toEqual(corner);
});
