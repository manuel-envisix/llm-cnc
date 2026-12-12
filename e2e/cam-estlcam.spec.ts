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
