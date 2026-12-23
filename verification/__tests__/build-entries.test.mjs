import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'vitest';

const root = fileURLToPath(new URL('../../', import.meta.url));
const require = createRequire(new URL('../../package.json', import.meta.url));
const rollup = require.resolve('rollup/dist/bin/rollup');
const compiler = require.resolve('typescript/bin/tsc');
const conditions = (input, output, commonjs = output) => ({
  'gqqql-source': './src/' + input + '.ts',
  import: { types: './dist/' + output + '.d.ts', default: './dist/' + output + '.js' },
  require: { types: './dist/' + commonjs + '.d.cts', default: './dist/' + commonjs + '.cjs' },
});

async function fixture(name, exports, sources, check) {
  const directory = mkdtempSync(join(tmpdir(), 'gqqql-build-entries-'));
  try {
    symlinkSync(join(root, 'node_modules'), join(directory, 'node_modules'));
    writeFileSync(join(directory, 'package.json'), JSON.stringify({ name, private: true, type: 'module', exports }));
    writeFileSync(join(directory, 'tsconfig.json'), JSON.stringify({ compilerOptions: {
      strict: true, target: 'ES2022', module: 'ESNext', moduleResolution: 'Bundler', noEmit: true, skipLibCheck: true,
      types: name === '@gqqql/runtime' ? ['node'] : [],
    }, include: ['src'] }));
    const write = (file, source) => {
      const path = join(directory, file);
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, source);
    };
    for (const [file, source] of Object.entries(sources)) write('src/' + file + '.ts', source);
    const build = () => execFileSync(process.execPath, [rollup, '-c', join(root, 'scripts/rollup.config.mjs')], {
      cwd: directory, stdio: 'pipe',
    });
    await check({ directory, build, write });
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

for (const name of ['@gqqql/build-fixture', '@gqqql/graphql-js', '@gqqql/builder']) {
  test(name + ' shares runtime state and nominal types across root and nested entries', async () => {
    await fixture(name, {
      '.': conditions('index', 'index'),
      './deep/read': conditions('deep/read', 'deep/read', 'other/read'),
      './deep/read.js': conditions('deep/read', 'deep/read', 'other/read'),
    }, {
      state: 'export class Token { private value = 1; }\n' +
        'const state = new WeakMap<Token, string>();\n' +
        'export const create = () => { const token = new Token(); state.set(token, "shared"); return token; };\n' +
        'export const read = (token: Token) => state.get(token);\n',
      index: 'export { Token, create } from "./state";\n',
      'deep/read': 'export { Token, read } from "../state";\n',
    }, async ({ directory, build, write }) => {
      write('dist/_chunks/obsolete.js', 'throw new Error("obsolete build");');
      build();
      assert.equal(existsSync(join(directory, 'dist/_chunks/obsolete.js')), false);
      write('consumer.mjs', `import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import * as root from './dist/index.js';
import * as sub from './dist/deep/read.js';
const require = createRequire(import.meta.url);
const cjs = require('./dist/index.cjs');
const csub = require('./dist/other/read.cjs');
assert.equal(root.Token, sub.Token);
assert.equal(cjs.Token, csub.Token);
assert.equal(sub.read(root.create()), 'shared');
assert.equal(csub.read(cjs.create()), 'shared');
${name === '@gqqql/graphql-js' ? "assert.equal(root.Token, cjs.Token); assert.equal(sub.read(cjs.create()), 'shared');" : ''}
`);
      execFileSync(process.execPath, ['consumer.mjs'], { cwd: directory, stdio: 'pipe' });
      for (const [extension, target] of [['mts', 'js'], ['cts', 'cjs']]) {
        const consumer = 'consumer.' + extension;
        write(consumer, `import { Token, create } from './dist/index.${target}';\n` +
          `import { Token as Other, read } from './dist/${target === 'cjs' ? 'other' : 'deep'}/read.${target}';\n` +
          'const token: Other = create(); const same: Token = token; read(same);\n' +
          (name === '@gqqql/builder' ? `import type { Token as Cross } from './dist/index.${target === 'cjs' ? 'js' : 'cjs'}' with { 'resolution-mode': '${target === 'cjs' ? 'import' : 'require'}' }; const cross: Cross = same; void cross;\n` : ''));

      }
      write('tsconfig.consumer.json', JSON.stringify({ compilerOptions: {
        noEmit: true, strict: true, skipLibCheck: false, types: [], target: 'ES2022',
        module: 'NodeNext', moduleResolution: 'NodeNext',
      }, files: ['consumer.mts', 'consumer.cts'] }));
      execFileSync(process.execPath, [compiler, '--project', 'tsconfig.consumer.json'], { cwd: directory, stdio: 'pipe' });
      if (name === '@gqqql/build-fixture') {
        write('src/index.ts', 'import { create as impl } from "./state"; export const create: typeof impl = () => impl();');
        assert.throws(build, error => error.stderr.toString().includes('private shared type exports'));
      }
    });
  }, 60_000);
}

test('only the runtime node entry may reach Node builtins and type errors fail builds', async () => {
  await fixture('@gqqql/runtime', { '.': conditions('index', 'index'), './node': conditions('node', 'node') }, {
    index: 'export const portable = true;\n',
    node: 'import { Buffer } from "node:buffer"; import type { IncomingMessage } from "node:http";\n' +
      'export const size = (value: string) => Buffer.byteLength(value); export type Message = IncomingMessage;\n',
  }, ({ build, write }) => {
    build();
    write('src/index.ts', 'export { size } from "./node";\n');
    assert.throws(build, error => error.stderr.toString().includes('Only the runtime/node entrypoint may load Node builtins.'));
    write('src/index.ts', 'import { Buffer } from "node:buffer"; export const size = (value: string) => Buffer.byteLength(value);\n');
    assert.throws(build, error => error.stderr.toString().includes('node:buffer'));
    write('src/index.ts', 'export const count: number = "not a number";\n');
    assert.throws(build, error => error.stderr.toString().includes('TS2322'));
  });
}, 60_000);
