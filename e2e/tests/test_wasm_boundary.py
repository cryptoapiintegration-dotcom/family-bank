"""Exercise the actual boundary assertions with successful and broken tx adapters."""
from pathlib import Path
import json
import os
import subprocess
import unittest

ROOT = Path(__file__).resolve().parents[2]


class WasmBoundaryTests(unittest.TestCase):
    def test_echo_overflow_requires_wasm_code_five(self):
        script = (ROOT / 'e2e/wasm/run.sh').read_text()
        start = script.index('TXSPACE=$(echo "$TXJSON"')
        assertion = script[start:script.index('check "stored-unchanged"', start)]
        for code, space, accepted in [(5, 'wasm', True), (5, 'sdk', False),
                                      (7, 'wasm', False), (99, '', False)]:
            response = json.dumps({'code': code, 'codespace': space})
            result = subprocess.run(['bash', '-c', 'FAIL=0; ' + assertion + '\nexit "$FAIL"'],
                                    env={**os.environ, 'TXCODE': str(code), 'TXJSON': response},
                                    capture_output=True)
            self.assertEqual(result.returncode == 0, accepted, (code, space, result.stdout))

    def test_codes_and_balances_are_enforced(self):
        script = (ROOT / 'e2e/wasm/run.sh').read_text()
        start = script.index('check() {')
        check = script[start:script.index('\n}', start) + 2]
        boundary = script[script.index('echo "== boundary:'):]
        for code, corrupt, expected in [(0, 0, 0), (5, 0, 1), (0, 1, 1)]:
            shell = '''FAIL=0
U128_MAX=340282366920938463463374607431768211455
U128=340282366920938463463374607431768211456
BIGF=10000000000000000000000000000000000000000; SENDV=123; BURNV=777
BOB=bob; CONTRACT=contract; DENOM=utest
ACTUAL_BOB=$SENDV
ACTUAL_CONTRACT=$(python3 -c "print($BIGF-$SENDV-$BURNV)")
exec_c() {
  TXCODE=$1_CODE
  if [ "$TXCODE" = 0 ]; then
    ACTUAL_BOB=$(python3 -c "print($ACTUAL_BOB+$v+$CORRUPT)")
    ACTUAL_CONTRACT=$(python3 -c "print($ACTUAL_CONTRACT-$v)")
  fi
}
bal() { if [ "$1" = bob ]; then echo "$ACTUAL_BOB"; else echo "$ACTUAL_CONTRACT"; fi; }
'''.replace('$1_CODE', str(code)).replace('$CORRUPT', str(corrupt))
            result = subprocess.run(['bash', '-c', shell + check + '\n' + boundary], capture_output=True)
            self.assertEqual(result.returncode, expected, result.stdout)


if __name__ == '__main__':
    unittest.main()
