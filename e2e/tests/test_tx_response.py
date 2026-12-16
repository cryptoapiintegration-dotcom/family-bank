import json
from pathlib import Path
import subprocess
import unittest

ROOT = Path(__file__).resolve().parents[2]
LIB = ROOT / 'e2e/lib/tx_response.sh'


class TxResponseTests(unittest.TestCase):
    def test_only_expected_chain_rejections_pass(self):
        import os
        cases = [
            (18, 'sdk', 'index already set', True),
            (5, 'sdk', 'index already set', False),
            (5, 'sdk', 'insufficient funds', False),
            (18, 'bank', 'index already set', False),
            (18, 'sdk', 'wrong reason', False),
            (0, 'sdk', 'index already set', False),
        ]
        for code, space, log, want in cases:
            response = json.dumps({'code': code, 'codespace': space,
                                   'txhash': 'A' * 64, 'raw_log': log})
            for mode in ('live', 'docker'):
                script = (ROOT / f'e2e/{mode}/run.sh').read_text()
                if mode == 'live':
                    wrapper = script[script.index('tx_fail() {'):]
                    wrapper = wrapper[:wrapper.index('\n}') + 2]
                    call = 'tx_fail 18 sdk "index already set" test'
                else:
                    start = script.index('expect_tx() {')
                    wrapper = script[start:script.index('\n}', start) + 2]
                    call = 'expect_tx fail test 18 sdk "index already set" test'
                shell = '''source "$1"
FEE=0; N_ACC=0; N_REJ=0; FAILED=0
ok() { :; }; bad() { FAILED=1; }
tx() { tx_response "$RESPONSE" || :; }
''' + wrapper + '\n' + call + '\nexit "$FAILED"'
                result = subprocess.run(['bash', '-c', shell, 'test', str(LIB)],
                                        env={**os.environ, 'RESPONSE': response}, capture_output=True)
                self.assertEqual(result.returncode == 0, want, (mode, code, space, log, result.stderr))

    def test_malformed_rpc_responses_fail(self):
        for response in ['timeout', '{}', '{"code":5}', '{"code":5,"txhash":"null"}',
                         '{"code":5,"txhash":"' + 'A' * 64 + '"}\n{}']:
            result = subprocess.run(['bash', '-c', 'source "$1"; tx_response "$2"',
                                     'test', str(LIB), response], capture_output=True)
            self.assertNotEqual(result.returncode, 0, response)


    def test_boundary_codes_are_preserved_exactly(self):
        for code in (0, 1, 254, 255, 4294967295):
            for wire_code in (code, str(code)):
                response = json.dumps({'code': wire_code, 'txhash': 'F' * 64, 'raw_log': 'chain'})
                shell = 'source "$1"; tx_response "$2"; printf "%s|%s|%s|%s" "$TX_VALID" "$TXCODE" "$TXHASH" "$TXLOG"'
                result = subprocess.run(['bash', '-c', shell, 'test', str(LIB), response], capture_output=True, text=True)
                self.assertEqual(result.returncode, 0, (wire_code, result.stderr))
                self.assertEqual(result.stdout, f'1|{code}|{"F" * 64}|chain', wire_code)

    def test_empty_and_invalid_responses_never_mark_valid(self):
        for response in ('', ' ', 'null', '[]', '{}', 'garbage',
                         '{"code":1,"txhash":"' + 'A' * 64 + '"} trailing',
                         '{"code":4294967296,"txhash":"' + 'A' * 64 + '"}',
                         '{"code":-1,"txhash":"' + 'A' * 64 + '"}'):
            shell = 'source "$1"; tx_response "$2"; status=$?; printf "%s|%s" "$status" "$TX_VALID"'
            result = subprocess.run(['bash', '-c', shell, 'test', str(LIB), response], capture_output=True, text=True)
            self.assertEqual(result.returncode, 0, (response, result.stderr))
            self.assertEqual(result.stdout, '1|0', response)


if __name__ == '__main__':
    unittest.main()
