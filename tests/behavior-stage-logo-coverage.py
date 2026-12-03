#!/usr/bin/env python3
"""Check the staged icon boundary with synthetic inputs."""
import importlib.util
from pathlib import Path
import unittest

SOURCE = Path(__file__).resolve().parents[1] / "scripts/stage-logo-coverage.py"
spec = importlib.util.spec_from_file_location("logo_coverage", SOURCE)
pipeline = importlib.util.module_from_spec(spec)
spec.loader.exec_module(pipeline)

ROOT = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24">'


class LogoSafety(unittest.TestCase):
    def test_local_gradient_is_preserved(self):
        svg = ROOT + '<defs><linearGradient id="safe_gradient"><stop offset="0" stop-color="#fff" /></linearGradient></defs>'
        svg += '<path d="M0 0L24 0L24 24Z" fill="url(#safe_gradient)"/></svg>'
        result = pipeline.checked_svg(svg.encode())
        self.assertIn(b'url(#safe_gradient)', result)
        self.assertEqual(pipeline.checked_svg(result), result)

    def test_untrusted_markup_is_rejected(self):
        attacks = [
            '<script>alert(1)</script>', '<foreignObject/>',
            '<path onload="bad" d="M0 0Z"/>', '<path style="fill:red" />',
            '<image href="https://invalid.example/a.png"/>',
            '<path d="M0 0Z" fill="url(https://invalid.example/a)"/>',
            '<path d="M0 0Z" fill="url(#missing)"/>',
            '<path d="M0 0Z" fill="&#117;rl(#somewhere)"/>',
            '<!-- comment -->', '<svg><path d="M0 0Z"/></svg>',
            '<defs><clipPath id="loop"><path d="M0 0Z" clip-path="url(#loop)"/></clipPath></defs>',
        ]
        for body in attacks:
            with self.subTest(body=body), self.assertRaises(ValueError):
                pipeline.checked_svg((ROOT + body + '</svg>').encode())
        with self.assertRaises(ValueError):
            pipeline.checked_svg(b'<!DOCTYPE svg []>' + ROOT.encode())
        with self.assertRaises(ValueError):
            pipeline.checked_svg((ROOT + ' ' * 65536 + '</svg>').encode())

    def test_canonical_identity_includes_contract_when_present(self):
        asset = ("TEST", "Test Asset")
        row = {"id": "test-asset", "symbol": "TEST", "name": "Test Asset",
               "filePath": "token:TEST", "addresses": {"ethereum": "0xAA", "solana": "aBcd"}}
        market = {"symbol": "test", "platforms": {"ethereum": "0xaa", "solana": "aBcd"}}
        proof, reason = pipeline.provider_match("test-asset", asset, row, market, {"token:TEST": 1})
        self.assertIsNone(reason)
        self.assertEqual(proof["contracts"], {"ethereum": "0xaa", "solana": "aBcd"})
        wrong = {**market, "platforms": {**market["platforms"], "solana": "abCd"}}
        self.assertEqual(pipeline.provider_match("test-asset", asset, row, wrong, {"token:TEST": 1})[1],
                         "contract-unconfirmed-or-conflicting")
        self.assertEqual(pipeline.provider_match("test-asset", asset, row, market, {"token:TEST": 2})[1],
                         "ambiguous-source-file")
        self.assertEqual(pipeline.provider_match("test-asset", asset, None, market, {"token:TEST": 1})[1],
                         "source-id-unavailable")


if __name__ == "__main__":
    unittest.main()
