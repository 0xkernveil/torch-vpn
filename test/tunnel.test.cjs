'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');
const { EventEmitter, once } = require('node:events');
const { spawn } = require('node:child_process');
const { startTunnel } = require('../lib/tunnel.cjs');

function setup(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'torch-check-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test(
  'A session only delivers the payload to the authenticated helper and waits for shutdown',
  { timeout: 5000 },
  async (t) => {
    const dir = setup(t),
      states = [],
      ready = new EventEmitter();
    const data = { marker: 'not-a-real-credential' };
    let client;
    const session = startTunnel(
      'test',
      dir,
      data,
      (status) => {
        states.push(status);
        if (status === 'online') ready.emit('online');
      },
      (_, args) => {
        assert.ok(!args.join(' ').includes(data.marker));
        const [port, file] = args;
        const token = fs.readFileSync(file, 'utf8');
        const invalid = net.connect(+port, '127.0.0.1', () => invalid.write('bad token\n'));
        invalid.on('data', () => assert.fail('unauthenticated payload'));
        invalid.on('close', () => {
          client = net.connect(+port, '127.0.0.1', () => client.write(token + '\n'));
          client.once('data', (b) => {
            assert.deepEqual(JSON.parse(b), data);
            assert.equal(fs.existsSync(file), false);
            client.write('checking\nonline\n');
          });
        });
        return new EventEmitter();
      },
    );
    t.after(() => session.stop());
    await once(ready, 'online');
    await session.stop();
    assert.deepEqual(states, ['starting', 'checking', 'online', 'stopping', 'off']);
    assert.ok(client.readableEnded);
  },
);
test('Denied elevation clears one-use files and never reports success', async (t) => {
  const dir = setup(t),
    states = [];
  const session = startTunnel(
    'test',
    dir,
    {},
    (phase, message) => states.push([phase, message]),
    () => {
      const proc = new EventEmitter();
      setImmediate(() => proc.emit('exit', 1));
      return proc;
    },
  );
  await session.done;
  assert.equal(states.length, 1);
  assert.equal(states[0][0], 'off');
  assert.match(states[0][1], /администратора/);
  assert.deepEqual(fs.readdirSync(dir), []);
});

if (process.env.TORCH_CORE)
  test(
    'Real helper rejects an incomplete request before any network changes',
    { timeout: 10000 },
    async (t) => {
      const dir = setup(t),
        states = [];
      const session = startTunnel(
        process.env.TORCH_CORE,
        dir,
        { mode: 'rule', tun: { enable: false } },
        (status, err) => states.push([status, err]),
        (binary, args) => spawn(binary, args, { stdio: 'ignore' }),
      );
      await session.done;
      assert.deepEqual(
        states.map((s) => s[0]),
        ['starting', 'off'],
      );
      assert.match(states[1][1], /отклонил/);
    },
  );
