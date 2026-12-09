import { describe, expect, it } from 'vitest';
import { drawingFromAttachments } from './chat-drawing.ts';

const DXF = '0\nSECTION\n2\nENTITIES\n0\nENDSEC\n0\nEOF\n';

describe('DXF attached to the chat', () => {
  it('reads the text of the last DXF, from text or a data URL', async () => {
    const fromText = await drawingFromAttachments([
      { type: 'image', name: 'logo.png', data: 'data:image/png;base64,AAAA' },
      { type: 'file', name: 'Unterteil.dxf', text: DXF },
    ]);
    expect(fromText).toEqual({ name: 'Unterteil', text: DXF });
    const fromData = await drawingFromAttachments([
      {
        type: 'file',
        name: 'Deckel.DXF',
        data: `data:application/octet-stream;base64,${Buffer.from(DXF).toString('base64')}`,
      },
    ]);
    expect(fromData).toEqual({ name: 'Deckel', text: DXF });
  });

  it('picks the named file and finds nothing without a DXF', async () => {
    const files = [
      { type: 'file', name: 'a.dxf', text: DXF },
      { type: 'file', name: 'b.dxf', text: `${DXF}\n` },
    ];
    expect((await drawingFromAttachments(files, 'a.dxf'))?.name).toBe('a');
    expect(await drawingFromAttachments([{ type: 'file', name: 'notes.txt', text: 'hi' }])).toBeNull();
  });
});
