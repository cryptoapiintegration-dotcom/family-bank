"""Destructive-path regressions; no node or Docker daemon needed."""
import os
from pathlib import Path
import subprocess
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[2]
LIB = ROOT / 'e2e/lib/workdir.sh'


class WorkdirTests(unittest.TestCase):
    def setUp(self):
        self.home_dir = tempfile.TemporaryDirectory()
        self.addCleanup(self.home_dir.cleanup)
        self.home = Path(self.home_dir.name) / 'home'
        self.home.mkdir()
        self.base_env = {**os.environ, 'HOME': str(self.home), 'PATH': '/usr/bin:/bin'}

    def shell(self, code, *args):
        return subprocess.run(['/bin/bash', '-c', 'source "$1"; shift; ' + code,
                               'test', str(LIB), *map(str, args)], env=self.base_env,
                              capture_output=True, text=True)

    def test_reject_existing_and_dangerous_paths(self):
        with tempfile.TemporaryDirectory() as tmp:
            parent = Path(tmp)
            (parent / 'precious').write_text('keep')
            link = parent / 'link'
            link.symlink_to(parent, target_is_directory=True)
            for path in (parent, link, '/', self.home, str(parent) + '/..' + '/' + parent.name):
                result = self.shell('workdir_new "$1" test', path)
                self.assertNotEqual(result.returncode, 0)
                self.assertIn('Unsafe work directory' if Path(path).resolve() in (Path('/'), self.home) else 'Work directory must be new', result.stderr)
            self.assertEqual((parent / 'precious').read_text(), 'keep')
            self.assertFalse((parent / '.firmachain-e2e-owned').exists())
            result = self.shell('workdir_remove "$1"', parent)
            self.assertNotEqual(result.returncode, 0)
            self.assertIn('Refusing to delete unowned directory', result.stderr)

    def test_fresh_directory_with_spaces_is_owned_and_removed(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / 'new home'
            self.assertEqual(self.shell('workdir_new "$1" test', path).returncode, 0)
            self.assertTrue((path / '.firmachain-e2e-owned').is_file())
            self.assertEqual(self.shell('workdir_remove "$1"', path).returncode, 0)
            self.assertFalse(path.exists())

    def test_scripts_reject_user_data_before_invoking_tools(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp)
            keep = path / 'keep'
            keep.write_text('precious')
            for script, args in [('live/run.sh', []), ('docker/run.sh', []),
                                 ('docker/demo.sh', ['up']), ('wasm/localnet.sh', [tmp, '/no/binary'])]:
                result = subprocess.run(['/bin/bash', str(ROOT / 'e2e' / script), *args],
                                        env={**self.base_env, 'E2E_WORK': tmp, 'LIVE_HOME': tmp,
                                             'E2E_LOGDIR': str(path / 'logs')}, capture_output=True)
                self.assertNotEqual(result.returncode, 0, script)
                self.assertEqual(keep.read_text(), 'precious')
                self.assertFalse((path / '.firmachain-e2e-owned').exists())

    def test_demo_down_rediscovers_labels_and_guards_image_id(self):
        for marker, saved, current in [(False, None, None), (True, 'sha256:own', 'sha256:foreign'),
                                       (True, 'sha256:own', 'sha256:own')]:
            with self.subTest(marker=marker, current=current), tempfile.TemporaryDirectory() as tmp:
                root = Path(tmp)
                work = root / 'work'
                if marker:
                    self.assertEqual(self.shell('workdir_new "$1" test', work).returncode, 0)
                    (work / '.built-image').write_text(saved)
                fake = root / 'docker'
                fake.write_text('''#!/bin/bash
printf '%s\\n' "$*" >> "$CALLS"
case "$*" in
  'ps -aq '*|'network ls -q '*|'volume ls -q '*) echo owned-resource ;;
  'image inspect '*) echo "$CURRENT_ID" ;;
esac
''')
                fake.chmod(0o755)
                calls = root / 'calls'
                result = subprocess.run(['/bin/bash', str(ROOT / 'e2e/docker/demo.sh'), 'down'],
                                        env={**self.base_env, 'PATH': str(root) + ':' + self.base_env['PATH'],
                                             'E2E_WORK': str(work), 'E2E_LOGDIR': str(root / 'logs'),
                                             'CALLS': str(calls), 'CURRENT_ID': current or ''}, capture_output=True)
                self.assertEqual(result.returncode, 0, result.stderr)
                commands = calls.read_text()
                for line in commands.splitlines():
                    if 'ls -q' in line or 'ps -aq' in line:
                        self.assertIn('label=com.docker.compose.project=fce2e-demo-', line)
                        self.assertIn('label=com.firmachain.e2e=1', line)
                self.assertIn('rm -f -v owned-resource', commands)
                self.assertIn('network rm owned-resource', commands)
                self.assertIn('volume rm owned-resource', commands)
                self.assertEqual('image rm ' in commands, saved is not None and saved == current)
                self.assertFalse(work.exists())

    def test_missing_go_leaves_no_work_directory(self):
        import shutil
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            tools = root / 'tools'
            tools.mkdir()
            for name in ('dirname', 'realpath', 'cat', 'mkdir', 'tee', 'sha256sum', 'cut'):
                (tools / name).symlink_to(shutil.which(name))
            for name in ('docker', 'jq', 'curl', 'bc', 'ss', 'awk'):
                path = tools / name
                path.write_text('#!/bin/sh\nexit 99\n')
                path.chmod(0o755)
            for script in ('live/run.sh', 'docker/run.sh', 'docker/demo.sh'):
                work = root / 'work'
                for _ in range(2):
                    result = subprocess.run(['/bin/bash', str(ROOT / 'e2e' / script), 'up'],
                                            env={**self.base_env, 'PATH': str(tools), 'E2E_WORK': str(work),
                                                 'LIVE_HOME': str(work), 'E2E_LOGDIR': str(root / 'logs')},
                                            capture_output=True)
                    self.assertNotEqual(result.returncode, 0)
                    self.assertIn(b'missing tool: go', result.stdout + result.stderr)
                    self.assertFalse(work.exists())

    def test_demo_up_failure_allows_retry_with_same_work_directory(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            tools = root / 'tools'
            tools.mkdir()
            for name, script in {
                'df': '#!/bin/sh\n[ "$DISK_OK" = 1 ] && echo 7000000000 || echo 0\n',
                'awk': '#!/bin/sh\necho 4000000\n',
                'docker': '#!/bin/sh\ncase "$1" in ps) exit 0;; build) exit 1;; esac\n',
                'go': '#!/bin/sh\nexit 1\n',
            }.items():
                fake = tools / name
                fake.write_text(script)
                fake.chmod(0o755)
            work = root / 'work'
            for disk_ok in ('0', '1'):
                for _ in range(2):
                    result = subprocess.run(['/bin/bash', str(ROOT / 'e2e/docker/demo.sh'), 'up'],
                                            env={**self.base_env, 'PATH': str(tools) + ':' + self.base_env['PATH'],
                                                 'E2E_WORK': str(work), 'E2E_LOGDIR': str(root / 'logs'),
                                                 'DISK_OK': disk_ok}, capture_output=True)
                    self.assertNotEqual(result.returncode, 0)
                    self.assertNotIn(b'Work directory must be new', result.stdout + result.stderr)
                    self.assertFalse(work.exists())

    def test_demo_tx_checks_rpc_result_code(self):
        script = (ROOT / 'e2e/docker/demo.sh').read_text()
        tx_function = script[script.index('tx() {'):script.index('\nfor name in alice bob carol dave erin; do tx')]
        with tempfile.TemporaryDirectory() as tmp:
            tools = Path(tmp)
            binary = tools / 'fake-chain'
            binary.write_text('#!/bin/sh\nprintf \'%s\\n\' \'{"code":0,"txhash":"ABC123"}\'\n')
            binary.chmod(0o755)
            curl = tools / 'curl'
            curl.write_text('#!/bin/sh\nprintf \'{"tx_response":{"code":%s}}\\n\' "$RPC_CODE"\n')
            curl.chmod(0o755)
            for code in ('0', '7'):
                with self.subTest(rpc_code=code):
                    command = ('memguard() { :; }; BIN="$1"; CLI=(); TXHASH=""; '
                               + tx_function + '\ntx token mint utest 1 firma1receiver; status=$?; '
                               'printf "TXHASH=%s\\n" "$TXHASH"; exit "$status"')
                    result = subprocess.run(['/bin/bash', '-c', command, 'test', str(binary)],
                                            env={**self.base_env, 'PATH': str(tools) + ':' + self.base_env['PATH'],
                                                 'RPC_CODE': code}, capture_output=True, text=True)
                    self.assertEqual(result.returncode, 0 if code == '0' else 1, result.stdout + result.stderr)
                    self.assertIn('TXHASH=ABC123', result.stdout)
                    if code != '0':
                        self.assertIn('"tx_response":{"code":7}', result.stdout)

    def test_wasm_failure_removes_whole_work_directory(self):
        with tempfile.TemporaryDirectory() as tmp:
            work = Path(tmp) / 'work'
            for binary in ('/no/binary', '/bin/false'):
                result = subprocess.run(['/bin/bash', str(ROOT / 'e2e/wasm/localnet.sh'), str(work), binary],
                                        env=self.base_env, capture_output=True)
                self.assertNotEqual(result.returncode, 0)
                self.assertFalse(work.exists())

    def test_live_cleanup_allows_reusing_home(self):
        script = (ROOT / 'e2e/live/run.sh').read_text()
        cleanup = script[script.index('cleanup() {'):script.index('\ntrap cleanup')]
        with tempfile.TemporaryDirectory() as tmp:
            work = Path(tmp) / 'work'
            for _ in range(2):
                result = self.shell('''WORK=$(workdir_new "$1" test)
H="$WORK/home"; KEEP=0; NODE_PID=""
touch "$WORK/binary"; mkdir "$H"
''' + cleanup + '\ncleanup', work)
                self.assertEqual(result.returncode, 0, result.stderr)
                self.assertFalse(work.exists())

    def test_cleanup_before_creation_never_removes_docker_resources(self):
        script = (ROOT / 'e2e/docker/run.sh').read_text()
        cleanup = script[script.index('cleanup() {'):script.index('\ntrap cleanup')]
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / 'work'
            calls = Path(tmp) / 'calls'
            result = self.shell('''
WORK=$(workdir_new "$1" test)
LOGDIR=$2; SAMPLER_PID=""; KEEP=0; COMPOSE_STARTED=0; BUILT_IMAGE=0
PROJECT=test; IMAGE=test; HERE=.; DF_BEFORE=test; NODES=(0 1 2)
peak_report() { :; }
docker() { printf '%s\\n' "$*" >> "$LOGDIR/calls"; }
''' + cleanup + '\ncleanup', path, tmp)
            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertNotIn('down', calls.read_text())
            self.assertNotIn('rmi', calls.read_text())
            self.assertFalse(path.exists())


    def test_symlink_alias_and_spoofed_marker_cannot_delete_foreign_data(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            foreign = root / 'foreign data'
            foreign.mkdir()
            (foreign / 'keep').write_text('private')
            alias = root / 'alias'
            alias.symlink_to(foreign, target_is_directory=True)
            result = self.shell('workdir_new "$1" test', alias)
            self.assertNotEqual(result.returncode, 0)
            self.assertIn('Work directory must be new', result.stderr)
            result = self.shell('workdir_remove "$1"', alias)
            self.assertNotEqual(result.returncode, 0)
            self.assertIn('Refusing to delete unowned directory', result.stderr)
            (foreign / '.firmachain-e2e-owned').write_text(str(root / 'other'))
            result = self.shell('workdir_remove "$1"', foreign)
            self.assertNotEqual(result.returncode, 0)
            self.assertIn('Refusing to delete unowned directory', result.stderr)
            self.assertEqual((foreign / 'keep').read_text(), 'private')

    def test_workdir_path_rejects_root_and_home_aliases(self):
        for value in ('/', '/tmp/..', str(self.home), str(self.home / '..' / self.home.name)):
            result = self.shell('workdir_path "$1"', value)
            self.assertNotEqual(result.returncode, 0, value)
            self.assertIn('Unsafe work directory', result.stderr)


if __name__ == '__main__':
    unittest.main()
