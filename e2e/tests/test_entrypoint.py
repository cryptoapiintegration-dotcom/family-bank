"""Run entrypoint against a fake CLI, including a failed first initialization."""
import os
import time
from pathlib import Path
import subprocess
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[2]


class EntrypointTests(unittest.TestCase):
    def test_ready_home_stays_locked_while_daemon_runs(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            home = root / 'node'
            (home / 'config').mkdir(parents=True)
            (home / '.initialized').write_text('test\n')
            (home / 'config/genesis.json').write_text('{"chain_id":"test"}')
            daemon = root / 'firmachaind'
            daemon.write_text('''#!/bin/bash
echo started >> "$CALLS"
touch "$READY"
while [ ! -f "$STOP" ]; do sleep 0.05; done
''')
            daemon.chmod(0o755)
            entry = root / 'entry.sh'
            entry.write_text((ROOT / 'docker/entrypoint.sh').read_text()
                             .replace('/usr/local/bin/firmachaind', str(daemon)))
            calls, ready, stop = (root / name for name in ('calls', 'ready', 'stop'))
            env = {**os.environ, 'FIRMACHAIN_HOME': str(home), 'CHAIN_ID': 'test',
                   'CALLS': str(calls), 'READY': str(ready), 'STOP': str(stop)}
            first = subprocess.Popen(['bash', str(entry), 'start'], env=env,
                                     stdout=subprocess.PIPE, stderr=subprocess.PIPE)
            try:
                for _ in range(100):
                    if ready.exists(): break
                    time.sleep(0.02)
                self.assertTrue(ready.exists())
                second = subprocess.run(['bash', str(entry), 'start'], env=env,
                                        capture_output=True, timeout=2)
                self.assertNotEqual(second.returncode, 0)
                self.assertIn(b'already locked', second.stderr)
                self.assertEqual(calls.read_text().splitlines(), ['started'])
            finally:
                stop.touch()
                try:
                    first.communicate(timeout=2)
                except subprocess.TimeoutExpired:
                    first.kill()
                    first.communicate()

    def test_retry_completion_and_private_key(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            home = root / 'node'
            fake = root / 'firmachaind'
            fake.write_text('''#!/bin/bash
set -eu
printf '%s\\n' "$*" >> "$CALLS"
case "$*" in
  'keys add '*) echo secret; exit 0 ;;
  'genesis gentx '*) [ "${FAIL_GENTX:-0}" = 0 ] ;;
esac
''')
            fake.chmod(0o755)
            init = root / 'init-genesis.sh'
            init.write_text('''#!/bin/bash
set -eu
[ -z "${INIT_READY:-}" ] || { touch "$INIT_READY"; sleep 1; }
mkdir -p "$1/config" "$1/data" "$1/keyring-test"
echo '{"chain_id":"test","app_state":{"slashing":{"params":{}}}}' > "$1/config/genesis.json"
printf 'minimum-gas-prices = ""\\n[api]\\nenable = false\\n[grpc]\\n' > "$1/config/app.toml"
printf 'seeds = ""\\npersistent_peers = ""\\n' > "$1/config/config.toml"
''')
            init.chmod(0o755)
            entry = root / 'entry.sh'
            entry.write_text((ROOT / 'docker/entrypoint.sh').read_text()
                             .replace('/usr/local/bin/firmachaind', str(fake))
                             .replace('/usr/local/bin/init-genesis.sh', str(init)))
            env = {**os.environ, 'FIRMACHAIN_HOME': str(home), 'CHAIN_ID': 'test',
                   'CALLS': str(root / 'calls')}
            def run(**extra):
                return subprocess.run(['bash', str(entry), 'start'], env={**env, **extra}, capture_output=True)
            self.assertNotEqual(run(FAIL_GENTX='1').returncode, 0)
            self.assertFalse((home / '.initialized').exists())
            self.assertFalse((home / 'config/genesis.json').exists())
            # Also model abrupt termination partway through publication.
            (home / 'config').mkdir()
            (home / 'config/stale').write_text('partial publication')
            result = run()
            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertTrue((home / '.initialized').exists())
            self.assertFalse((home / 'config/stale').exists())
            self.assertEqual((home / 'validator-key.txt').stat().st_mode & 0o777, 0o600)
            before = (root / 'calls').read_text().count('keys add')
            self.assertEqual(run().returncode, 0)
            self.assertEqual((root / 'calls').read_text().count('keys add'), before)
            # Marker and genesis are independently checked on every start.
            self.assertNotEqual(run(CHAIN_ID='other').returncode, 0)
            (home / '.initialized').write_text('other\n')
            self.assertIn(b'Initialized chain ID', run().stderr)
            (home / '.initialized').write_text('test\n')
            genesis = home / 'config/genesis.json'
            original = genesis.read_text()
            genesis.write_text(original.replace('"test"', '"other"'))
            self.assertIn(b'Genesis chain_id', run().stderr)
            genesis.write_text(original)
            # Fresh shared volume: the second initializer must not touch staging.
            shared = root / 'shared'
            ready = root / 'ready'
            concurrent_env = {**env, 'FIRMACHAIN_HOME': str(shared), 'INIT_READY': str(ready)}
            first = subprocess.Popen(['bash', str(entry), 'start'], env=concurrent_env,
                                     stdout=subprocess.PIPE, stderr=subprocess.PIPE)
            try:
                for _ in range(100):
                    if ready.exists(): break
                    time.sleep(0.02)
                self.assertTrue(ready.exists())
                second = subprocess.run(['bash', str(entry), 'start'], env=concurrent_env, capture_output=True)
                self.assertNotEqual(second.returncode, 0)
                self.assertIn(b'already locked', second.stderr)
                _, stderr = first.communicate(timeout=10)
                self.assertEqual(first.returncode, 0, stderr)
                self.assertEqual((shared / '.initialized').read_text(), 'test\n')
                self.assertEqual(list(shared.glob('.init-work.*')), [])
            finally:
                if first.poll() is None: first.kill(); first.communicate()
            (home / '.initialized').unlink()
            self.assertNotEqual(run().returncode, 0)
            self.assertEqual((home / 'validator-key.txt').read_text(), 'secret\n')


if __name__ == '__main__':
    unittest.main()
