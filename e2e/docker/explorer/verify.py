#!/usr/bin/env python3
"""Live browser acceptance. Requires Python playwright and its Chromium browser."""
import json
import os
from pathlib import Path
from urllib.request import urlopen
from playwright.sync_api import sync_playwright, expect

BASE = 'http://127.0.0.1:18080'
WORK = Path(os.environ.get('E2E_WORK', '/tmp/fce2e-explorer'))
SHOTS = Path(os.environ.get('EXPLORER_SHOTS', '/tmp/claude-1000/-home-andrey-projects/e873e6c6-b6ad-4a4a-aaa6-7b903886e6f0/scratchpad/explorer-shots'))
SHOTS.mkdir(parents=True, exist_ok=True)
examples = json.loads((WORK / 'examples.json').read_text())


def rest(path):
    with urlopen(BASE + '/api' + path) as response:
        return json.load(response)


def coins(value):
    result = []
    if isinstance(value, list):
        for item in value:
            result.extend(coins(item))
    elif isinstance(value, dict):
        if 'denom' in value and 'amount' in value:
            result.append((value['amount'], value['denom']))
        elif 'tokenID' in value and 'amount' in value:
            result.append((value['amount'], value['tokenID']))
        else:
            for item in value.values():
                result.extend(coins(item))
    return result


count = 0
errors = []
with sync_playwright() as p:
    browser = p.chromium.launch(headless=True)
    page = browser.new_page(viewport={'width':1440, 'height':1000}, color_scheme='light')
    page.on('pageerror', lambda error: errors.append(str(error)))

    def visit(route, name):
        page.goto(BASE + '/#/' + route)
        page.locator('#app h1').wait_for()
        assert 'Unable to load' not in page.locator('h1').inner_text(), page.locator('#app').inner_text()
        page.screenshot(path=str(SHOTS / (name + '.png')), full_page=True)

    def compare(expected):
        global count
        elements = page.locator('.amount').all()
        actual = []
        for el in elements:
            raw, denom, dec = (el.get_attribute(k) for k in ('data-raw','data-denom','data-decimal'))
            assert el.locator('.raw').inner_text().replace(' ', '') == raw
            assert dec != ''
            integer = el.locator('.integer').inner_text()
            fraction = el.locator('.fraction').inner_text() if el.locator('.fraction').count() else ''
            assert len(fraction) == int(dec)
            assert int(integer) * 10 ** int(dec) + int(fraction or '0') == int(raw)
            assert '✓ BigInt invariant' in el.inner_text()
            badges = el.locator('.badge').all_text_contents()
            assert ('beyond uint64' in badges) == (int(raw) >= 2**64)
            assert ('beyond uint128' in badges) == (int(raw) >= 2**128)
            assert ('max uint256' in badges) == (int(raw) == 2**256 - 1)
            actual.append((raw, denom))
        assert sorted(actual) == sorted(expected), (actual, expected)
        count += len(actual)

    visit('', 'dashboard')
    assert page.locator('text=Latest blocks').count()
    visit('tokens', 'tokens')
    supply = rest('/cosmos/bank/v1beta1/supply')['supply']
    compare([(c['amount'],c['denom']) for c in supply if c['denom'] in examples['tokens']])
    visit('token/uweth', 'weth-18')
    compare([(rest('/firmachain/firmachain/token/tokenData/uweth')['totalSupply'],'uweth')])
    assert page.locator('.fraction').inner_text() == '999999999999999999'
    assert page.locator('.integer').inner_text() == '999999999999999999'
    for name, address in examples['accounts'].items():
        visit('address/'+address, 'address-'+name)
        compare([(c['amount'],c['denom']) for c in rest('/cosmos/bank/v1beta1/balances/'+address)['balances']])
    for name in ('mint','burn','transfer'):
        visit('tx/'+examples[name], name)
        tx = rest('/cosmos/tx/v1beta1/txs/'+examples[name])['tx']
        compare(coins(tx['body']['messages']) + coins(tx['auth_info']['fee']['amount']))
        if name == 'transfer':
            assert page.locator('.formatted').last.inner_text().startswith('1.000000000000000000053454000000000000')
    visit('token/uatomx', 'max-uint256')
    assert page.locator('text=max uint256').count()
    visit('block/10', 'block')
    visit('validators', 'validators')
    compare([(v['tokens'],'ufct') for v in rest('/cosmos/staking/v1beta1/validators')['validators']])
    page.emulate_media(color_scheme='dark')
    visit('token/uweth','dark-weth')
    page.set_viewport_size({'width':390,'height':844})
    visit('tx/'+examples['transfer'],'mobile-transfer')
    assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
    page.locator('#trim').check()
    expect(page.locator('.digits').first).to_contain_text('hidden')
    assert not errors, errors
    browser.close()
assert count >= 20
print(f'PASS: DOM == REST, {count} amounts; full fractions and integer reconstruction verified. Screenshots: {SHOTS}')
