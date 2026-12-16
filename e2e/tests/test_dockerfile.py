"""Static image provenance contract; does not invoke Docker or pull layers."""
from pathlib import Path
import re
import unittest

ROOT = Path(__file__).resolve().parents[2]


class DockerfileTests(unittest.TestCase):
    def test_external_base_images_are_digest_pinned(self):
        text = (ROOT / 'docker/Dockerfile').read_text()
        stages = dict((stage, image) for image, stage in
                      re.findall(r'^FROM (\S+) AS (\S+)$', text, re.MULTILINE))
        for stage in ('builder', 'network-imperium', 'network-colosseum'):
            self.assertRegex(stages[stage], r'^[a-z]+@sha256:[0-9a-f]{64}$')
        self.assertEqual(stages['runtime'], 'network-${NETWORK}')
        self.assertEqual(stages['network-imperium'], stages['network-colosseum'])
        self.assertIn('# golang:1.23.4-alpine3.20', text)
        self.assertIn('# alpine:3.20.3', text)


if __name__ == '__main__':
    unittest.main()
