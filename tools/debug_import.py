import time
from playwright.sync_api import sync_playwright
with sync_playwright() as p:
    b = p.chromium.launch(args=['--no-sandbox'])
    pg = b.new_page(viewport={'width':1280,'height':900})
    errs=[]
    pg.on('console', lambda m: errs.append(f'[{m.type}] {m.text}') if m.type=='error' else None)
    pg.on('pageerror', lambda e: errs.append('PAGEERROR '+str(e)))
    pg.goto('http://localhost:8000/index.html', wait_until='networkidle'); pg.wait_for_selector('#canvas'); time.sleep(0.5)
    svg_path = '/workspace/tools/out/downloaded-fine.svg'
    pg.set_input_files('#svg-open', svg_path)
    time.sleep(2)
    print('status:', pg.inner_text('#status')[:400])
    st = pg.evaluate('() => { try { const s=window.CurveLoom.state; return {hasDoc:!!s.doc, compounds:(s.doc?.compounds??[]).map(c=>c.id), junctions:s.doc?.junctions?.length, recon:s.recon}; } catch(e){ return {evalError:String(e)}; } }')
    print('state:', st)
    print('errors:'); [print(' ', e[:400]) for e in errs[:15]]
    # Directly call the importer in page via dynamic import of the module? The app module already loaded; test importSVG through a fresh fetch+module import is not exposed. Instead try evaluating DOMParser path via the file text through the app's hidden handler already done.
    b.close()
