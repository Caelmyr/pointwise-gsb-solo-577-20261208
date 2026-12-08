import json, time
from pathlib import Path
from playwright.sync_api import sync_playwright
with sync_playwright() as p:
    b = p.chromium.launch(args=['--no-sandbox'])
    pg = b.new_page(viewport={'width':390,'height':844})
    errs=[]
    pg.on('console', lambda m: errs.append(f'[{m.type}] {m.text}') if m.type in ('error','warning') else None)
    pg.on('pageerror', lambda e: errs.append('PAGEERROR '+str(e)))
    pg.goto('http://localhost:8000/index.html', wait_until='networkidle')
    pg.wait_for_selector('#canvas'); time.sleep(0.5)
    pg.set_input_files('#recon-png', '/workspace/fixtures/sample-64.png')
    pg.wait_for_function("() => document.getElementById('recon-png-info').textContent.includes('64×64')")
    seeds={'fill_seeds':[{'id':'warm-ring','at':[18,8]},{'id':'leaf','at':[16,51]}],'stroke_seeds':[{'id':'blue-cross','at':[48,18]}]}
    pg.fill('#recon-seeds', json.dumps(seeds, indent=2))
    pg.click('#recon-run')
    for i in range(30):
        time.sleep(1)
        note = pg.inner_text('#recon-note')
        cards = pg.eval_on_selector_all('#draft-cards .draft-card', 'els=>els.map(e=>({d:e.dataset.draft,pass:e.dataset.pass,nodes:e.dataset.nodes,rms:e.dataset.rms}))')
        stale = pg.evaluate("() => document.getElementById('recon-stale').hidden")
        print(f't={i+1} note={note[:160]!r} staleHidden={stale} cards={cards}')
        if cards and all(c['pass']=='true' for c in cards):
            break
    print('--- console ---')
    for e in errs[:20]: print(e[:300])
    pg.screenshot(path='/workspace/tools/out/debug-recon.png', full_page=True)
    b.close()
