"""Run with Playwright for Python and local Chromium from the vite directory."""
import json
import os
from pathlib import Path
import subprocess
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright, expect

out = Path(os.environ.get('CAPTURES', 'coverage/captures'))
out.mkdir(parents=True, exist_ok=True)
origin = os.environ.get('PREVIEW', 'http://127.0.0.1:4173')
assert urlsplit(origin).hostname == '127.0.0.1'
selectors = subprocess.check_output(['node', '--input-type=module', '-e', """
import {toFunctionSelector} from 'viem';
const signatures = ['TOKEN_PRICE()', 'MAX_BATCH_SIZE()', 'MAX_SUPPLY()', 'totalSupply()',
                    'balanceOf(address)', 'mint(uint256)'];
console.log(JSON.stringify(Object.fromEntries(signatures.map(s => [toFunctionSelector(s), s.split('(')[0]]))));
"""], text=True).strip()
mock = Path('tests/wallet.js').read_text()
mint = next(k for k,v in json.loads(selectors).items() if v == 'mint')
viewports = {'desktop': (1440, 900), 'mobile': (390, 844)}
errors = []

def page_for(view, legacy=False):
    w, h = viewports[view]
    page = browser.new_page(viewport={'width': w, 'height': h}, device_scale_factor=1,
                            reduced_motion='reduce', locale='en-US', timezone_id='UTC',
                            service_workers='block', is_mobile=view=='mobile', has_touch=view=='mobile')
    page.set_default_timeout(9000)
    page.route('**/*', lambda r: r.continue_() if r.request.url.startswith(origin + '/') else r.abort())
    page.route_web_socket('**/*', lambda ws: None)
    page.on('pageerror', lambda err: errors.append(str(err)))
    page.on('console', lambda msg: errors.append(msg.text) if msg.type == 'error' else None)
    page.add_init_script(mock + '\ninstallWallet({selectors:' + selectors + ',legacy:' + json.dumps(legacy) + '});')
    page.clock.install(time='2026-12-01T12:00:00Z')
    return page

def capture(page, name):
    page.evaluate("""async () => {
        await document.fonts.ready;
        await Promise.all([...document.images].map(img => {img.loading = 'eager'; return img.decode()}));
    }""")
    page.screenshot(path=out / (view + '-' + name + '.png'), full_page=True, animations='disabled')

def button(label):
    return page.get_by_role('button', name=label, exact=True)

with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=os.getenv('CHROMIUM', '/usr/bin/chromium'))
    print('Chromium', browser.version)
    for view in viewports:
        for route in ['/', '/special-mint-event', '/mint', '/404']:
            page = page_for(view)
            assert page.goto(origin + route).status == 200
            expect(page.locator('main')).to_be_visible()
            capture(page, route[1:] or 'index')
            if route == '/':
                expect(page.get_by_text('Mint now!')).to_have_attribute('href', '/mint')
                if view == 'mobile':
                    page.locator('nav button').first.click()
                    capture(page, 'menu')
            page.close()
        for scenario, wallet in [('success', 'MetaMask'), ('rejected', 'Phantom'),
                                 ('failed', 'Coinbase Wallet'), ('reverted', 'Browser wallet'),
                                 ('insufficient', 'MetaMask'), ('sold-out', 'Phantom')]:
            page = page_for(view, wallet == 'Browser wallet')
            page.goto(origin + '/mint?test=1#mint')
            if scenario == 'success':
                page.evaluate("mock.chain = '0x5'")
                button('Connect Wallet').focus()
                page.keyboard.press('Enter')
                expect(page.get_by_role('dialog')).to_be_visible()
                capture(page, 'chooser')
                page.keyboard.press('Escape')
                expect(button('Connect Wallet')).to_be_focused()
            if scenario == 'insufficient': page.evaluate("mock.funds = '0x0'")
            if scenario == 'sold-out': page.evaluate('mock.supply = 10000')
            button('Connect Wallet').click()
            button(wallet).click()
            page.wait_for_function('!!mock.approve')
            if scenario == 'success': capture(page, 'connecting')
            page.evaluate('mock.approve()')
            if scenario == 'success':
                expect(page.get_by_text('Wrong network.', exact=False)).to_be_visible()
                expect(button('Mint')).to_have_count(0)
                capture(page, 'wrong-network')
                button('Switch to Ethereum').click()
            if scenario in ('insufficient','sold-out'):
                expect(page.get_by_text('Sold out!' if scenario=='sold-out' else 'Insufficient funds!')).to_be_visible()
                if scenario == 'insufficient': expect(button('Mint')).to_be_disabled()
                else: expect(button('Mint')).to_have_count(0)
            else:
                expect(button('Mint')).to_be_enabled()
                button('Increase quantity').click()
                expect(page.get_by_text('0.02 ETH', exact=False)).to_be_visible()
                if scenario == 'success': capture(page, 'connected')
                button('Mint').click()
                page.wait_for_function('!!mock.send')
                expect(button('Mint')).to_be_disabled()
                tx, = page.evaluate('mock.sent')
                assert tx['to'].lower() == '0x5bfbf78d81cd7d255dfa44d9f568375131361775'
                assert tx['data'] == mint + '2'.zfill(64) and int(tx['value'],16) == 2*10**16
                if scenario == 'success': capture(page, 'signature')
                if scenario in ('rejected', 'failed'):
                    page.evaluate('mock.reject()' if scenario == 'rejected' else 'mock.fail()')
                    expect(page.get_by_text('Transaction rejected' if scenario=='rejected' else 'Could not mint',exact=False)).to_be_visible()
                else:
                    page.evaluate('mock.send()')
                    page.wait_for_function('!!mock.poll')
                    if scenario == 'success': capture(page, 'submitted')
                    page.evaluate('mock.poll()')
                    expect(page.get_by_text('Pending confirmation', exact=False)).to_be_visible()
                    if scenario == 'success': capture(page, 'pending')
                    page.evaluate('(result) => mock.outcome=result', scenario)
                    expect(page.get_by_text('Mint confirmed!' if scenario=='success' else 'Transaction reverted', exact=False)).to_be_visible(timeout=12000)
            capture(page, scenario)
            assert not page.evaluate('mock.errors'), page.evaluate('mock.errors')
            button('Disconnect').click()
            expect(button('Connect Wallet')).to_be_visible()
            page.close()
            print(view, scenario, 'ok', flush=True)
    browser.close()
assert not errors, errors
