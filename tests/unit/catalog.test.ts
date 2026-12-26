import { readFile } from 'node:fs/promises';
import { expect, it } from 'vitest';
import { commands, help, loadCommand, schema } from '../../packages/cli/directory.js';
import { parse } from '../../packages/cli/parse.js';
import { effectful } from '../../packages/contracts/catalog.js';
import { verifySecret } from '../../packages/core/credentials.js';
import { jsonInput } from '../../packages/core/io.js';
import { setup } from '../helpers.js';

it('covers all planned commands and uniquely identifies their source', async () => {
  const plans = JSON.parse(await readFile('docs/operations.plan.json', 'utf8')).operations;
  expect(commands).toHaveLength(126);
  expect(commands.map((c) => c.id).sort()).toEqual(plans.map((p: { id: string }) => p.id).sort());
  expect(commands.filter((c) => c.id.startsWith('shop.'))).toHaveLength(106);
});
for (const c of commands)
  it(
    c.id + ' has a parseable example, bilingual help, a fixed policy and an offline failure path',
    async () => {
      const p = await parse(c.example.split(' ').slice(1), () => {});
      const { op, spec } = await loadCommand(c.id);
      expect(p.id).toBe(c.id);
      expect(spec.input.safeParse(p.values).success).toBe(true);
      expect(await help(c.id, false)).toContain(c.zh);
      expect(await help(c.id, true)).toContain(c.en);
      const s = await schema(c.id);
      expect(s).toMatchObject({
        id: c.id,
        commit: expect.stringMatching(/^[0-9a-f]{40}$/),
        inputSchema: { additionalProperties: false },
        successSchema: { type: 'object' },
        errorSchema: { type: 'object' },
      });
      expect('dryRunSchema' in s).toBe(op.effect !== 'session');
      expect('streamSchema' in s).toBe(!!spec.streamSchema);
      expect('fileSchema' in s).toBe(c.parameters.includes('file'));
      const t = setup(() => {
        throw Error('unexpected network');
      });
      await expect(t.run(c.id, { ...p.values, unexpected: true })).rejects.toMatchObject({
        code: 'INVALID_ARGUMENT',
      });
      if (effectful(op.effect)) {
        await expect(t.run(c.id, p.values, { yes: true })).rejects.toMatchObject({
          code: 'CAPABILITY_UNAVAILABLE',
        });
        if (op.interactiveOnly)
          await expect(parse([...c.example.split(' ').slice(1), '--yes'], () => {})).rejects.toMatchObject({
            code: 'INVALID_ARGUMENT',
          });
      } else if (op.effect !== 'session') {
        await expect(t.run(c.id, p.values, { dryRun: true })).resolves.toMatchObject({
          data: { dryRun: true, verifiedOnline: false },
        });
      }
      expect(t.request).not.toHaveBeenCalled();
      expect(t.store.get).not.toHaveBeenCalled();
      expect(t.store.set).not.toHaveBeenCalled();
    },
  );
it('rejects equivalent decoded JSON names without treating quoted text as a field', () => {
  expect(() => jsonInput('{"x":1,"\\u0078":2}')).toThrow();
  const data = [{ sample: '"a":5, { }', a: 1 }, { a: { a: 3 } }];
  expect(jsonInput(JSON.stringify(data))).toEqual(data);
  expect(() => verifySecret('token-user', 'SK-ADMIN-' + 'a'.repeat(64))).toThrow();
});

it('parses the four sample files and previews all documented file inputs offline', async () => {
  const { parseProfile } = await import('../../packages/core/config.js');
  const profile = parseProfile(jsonInput(await readFile('docs/examples/sandbox.json', 'utf8')));
  expect(Object.values(profile.features ?? {}).every((x) => x === false)).toBe(true);
  const t = setup(() => {
    throw Error('unexpected network');
  });
  for (const c of commands.filter((c) => c.parameters.includes('file'))) {
    const p = await parse(c.example.split(' ').slice(1), () => {});
    const args = { ...p.values, file: 'docs/examples/' + p.values.file };
    const result = await t.run(p.id, args, p.options, { name: 'sandbox', profile });
    expect(result.data).toMatchObject({ dryRun: true, blocked: c.featureGates });
    expect(JSON.stringify(result)).not.toMatch(/SAMPLE0001|EXAMPLE|oldText|newText|\.json/);
  }
  expect(t.request).not.toHaveBeenCalled();
  expect(t.store.get).not.toHaveBeenCalled();
});
it('checks platform command lines in the quick start and the operator guide', async () => {
  for (const file of ['README.md', 'docs/workflows.zh-CN.md']) {
    const content = await readFile(file, 'utf8');
    for (const line of content.split('\n')) {
      const command = line.split('| ').at(-1)!;
      if (!/^cina (auth|shop|token|seek) /.test(command)) continue;
      const p = await parse(command.split(' ').slice(1), () => {});
      if (p.help) continue;
      const { spec } = await loadCommand(p.id);
      expect(spec.input.safeParse(p.values).success, p.id).toBe(true);
    }
  }
});
