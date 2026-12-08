import json, time
from playwright.sync_api import sync_playwright
with sync_playwright() as p:
    b = p.chromium.launch(args=['--no-sandbox'])
    pg = b.new_page(viewport={'width':390,'height':844})
    errs=[]
    pg.on('console', lambda m: errs.append(f'[{m.type}] {m.text}') if m.type=='error' else None)
    pg.on('pageerror', lambda e: errs.append('PAGEERROR '+str(e)))
    pg.goto('http://localhost:8000/index.html', wait_until='networkidle'); pg.wait_for_selector('#canvas'); time.sleep(0.4)
    pg.set_input_files('#recon-png', '/workspace/fixtures/sample-64.png')
    pg.wait_for_function("() => document.getElementById('recon-png-info').textContent.includes('64×64')")
    pg.click('#recon-run')
    pg.wait_for_function("""() => { const s=window.CurveLoom.state; return s.recon && !s.recon.recomputing &&
      [...document.querySelectorAll('#draft-cards .draft-card')].every(c=>c.dataset.pass==='true'); }""", timeout=60000)
    time.sleep(0.3)
    jc = pg.evaluate('() => window.CurveLoom.junctionClient()')
    wc = pg.evaluate('() => window.CurveLoom.worldClient(54,14)')
    rect = pg.evaluate("""() => { const r=document.getElementById('canvas').getBoundingClientRect(); return {l:r.left,t:r.top,w:r.width,h:r.height}; }""")
    print('junction client', jc); print('target client', wc); print('canvas rect', rect)
    # API move first to validate command path
    api_inv = pg.evaluate('() => { window.CurveLoom.moveJunction("blue-cross-junction",[54,14]); return window.CurveLoom.junctionInvariant(); }')
    print('API move invariant:', json.dumps(api_inv)[:400])
    # undo via button to restore
    pg.click('#undo'); time.sleep(0.3)
    print('after undo point', pg.evaluate('() => window.CurveLoom.junctionInvariant().point'))
    # Now real mouse drag (scroll canvas into the viewport first).
    pg.eval_on_selector('#canvas', "el => el.scrollIntoView({block:'center'})")
    time.sleep(0.4)
    jc = pg.evaluate('() => window.CurveLoom.junctionClient()')
    wc = pg.evaluate('() => window.CurveLoom.worldClient(54,14)')
    print('after scroll junction client', jc, 'target', wc)
    pg.mouse.move(jc['clientX'], jc['clientY'])
    time.sleep(0.2)
    pg.mouse.down()
    for i in range(1,9):
        pg.mouse.move(jc['clientX']+(wc['clientX']-jc['clientX'])*i/8, jc['clientY']+(wc['clientY']-jc['clientY'])*i/8)
        time.sleep(0.03)
    pg.mouse.up()
    time.sleep(0.8)
    inv = pg.evaluate('() => window.CurveLoom.junctionInvariant()')
    print('after mouse drag invariant:', json.dumps(inv)[:500])
    print('status:', pg.inner_text('#status')[:200])
    print('node fields:', pg.evaluate("() => ({x:node_x.value,y:node_y.value,hidden:node_panel.hidden})" .replace('node_x',"document.getElementById('node-x')").replace('node_y',"document.getElementById('node-y')").replace('node_panel',"document.getElementById('node-panel')")))
    print('errors:', errs[:10])
    pg.screenshot(path='/workspace/tools/out/debug-drag.png', full_page=False)
    b.close()
