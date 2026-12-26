import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const root = resolve(process.argv[2] ?? '..');
let count = 0;
for (const name of ['auth', 'seek', 'shop', 'token']) {
  const group = JSON.parse(readFileSync('packages/_generated/' + name + '.schema.json', 'utf8'));
  const sources = new Set();
  for (const op of Object.values(group)) {
    assert.match(op.commit, /^[a-f0-9]{40}$/);
    assert.match(op.ref, /^[a-zA-Z0-9_./-]+$/);
    const location = op.commit + ':' + op.ref;
    if (!sources.has(location)) {
      const result = execFileSync('git', ['-C', resolve(root, 'cina' + name), 'cat-file', '-t', location], {
        encoding: 'utf8',
      });
      assert.equal(result.trim(), 'blob', op.id);
      sources.add(location);
    }
    count++;
  }
  console.log(name + ' ' + Object.keys(group).length + ' commands, ' + sources.size + ' pinned source files');
}
console.log(count + ' command references checked');
