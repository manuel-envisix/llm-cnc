import { ACTIONS } from '@envisix/actions';
import { Validator } from '@seriousme/openapi-schema-validator';
import { describe, expect, it } from 'vitest';
import { harness } from './test-harness.ts';

describe('OpenAPI document of the action endpoint (B-08)', () => {
  it('is a valid OpenAPI 3.1 document', async () => {
    const h = harness();
    const res = await h.app.inject({ method: 'GET', url: '/api/openapi.json' });
    expect(res.statusCode).toBe(200);
    const doc = res.json();
    const result = await new Validator().validate(doc);
    expect(result.errors ?? []).toEqual([]);
    expect(result.valid).toBe(true);
    expect(doc.openapi).toBe('3.1.0');
  });

  it('has one operation per contract action, with its safety class and input schema', async () => {
    const h = harness();
    const doc = (await h.app.inject({ method: 'GET', url: '/api/openapi.json' })).json();
    for (const contract of Object.values(ACTIONS)) {
      const op = doc.paths[`/api/actions/${contract.name}`]?.post;
      expect(op, contract.name).toBeDefined();
      expect(op.operationId).toBe(contract.name);
      expect(op['x-envisix-safety']).toBe(contract.safety);
      expect(op.requestBody.content['application/json'].schema).toBeTypeOf('object');
    }
    const operations = Object.keys(doc.paths).filter((p) => p.startsWith('/api/actions/'));
    expect(operations).toHaveLength(Object.keys(ACTIONS).length);
  });

  it('describes inputs as the endpoint validates them', async () => {
    const h = harness();
    const doc = (await h.app.inject({ method: 'GET', url: '/api/openapi.json' })).json();
    const schema =
      doc.paths['/api/actions/probe_corner'].post.requestBody.content['application/json'].schema;
    expect(schema.properties.operation.enum).toEqual(['xyz', 'xy', 'rotation']);
    expect(schema.properties.operation.default).toBe('xyz');
  });
});
