#!/usr/bin/env python3
"""End-to-end verification of Curve Loom PNG reconstruction at a fresh 390px context."""
import json, os, sys, time
from pathlib import Path
from playwright.sync_api import sync_playwright

ROOT = Path('/workspace')
OUT = ROOT / 'tools' / 'out'
OUT.mkdir(parents=True, exist_ok=True)
PNG = ROOT / 'fixtures' / 'sample-64.png'
URL = 'http://localhost:8000/index.html'
results = []

def check(name, cond, detail=''):
    results.append((name, bool(cond), detail))
    print(('PASS' if cond else 'FAIL'), name, detail)

def wait_recon_ready(page, timeout=60):
    page.wait_for_function("""() => {
      const s = window.CurveLoom && window.CurveLoom.state;
      const cards = document.querySelectorAll('#draft-cards .draft-card');
      return s && s.recon && !s.recon.recomputing && cards.length === 2 &&
             [...cards].every(c => c.dataset.pass === 'true');
    }""", timeout=timeout*1000)

def scroll_canvas(page):
    page.eval_on_selector('#canvas', "el => el.scrollIntoView({block:'center'})")
    time.sleep(0.25)

def click_world(page, x, y):
    scroll_canvas(page)
    c = page.evaluate('([x,y]) => window.CurveLoom.worldClient(x,y)', [x, y])
    page.mouse.click(c['clientX'], c['clientY'])
    time.sleep(0.3)

def drag_junction_to(page, tx, ty):
    scroll_canvas(page)
    jc = page.evaluate('() => window.CurveLoom.junctionClient()')
    wc = page.evaluate('([x,y]) => window.CurveLoom.worldClient(x,y)', [tx, ty])
    page.mouse.move(jc['clientX'], jc['clientY']); time.sleep(0.15)
    page.mouse.down()
    for i in range(1, 10):
        page.mouse.move(jc['clientX'] + (wc['clientX']-jc['clientX'])*i/9,
                        jc['clientY'] + (wc['clientY']-jc['clientY'])*i/9)
        time.sleep(0.02)
    page.mouse.up(); time.sleep(0.6)

with sync_playwright() as p:
    browser = p.chromium.launch(args=['--no-sandbox'])
    # ---- Fresh 390px context, primary flow ----
    ctx = browser.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=1)
    page = ctx.new_page()
    console_errors = []
    page.on('console', lambda m: console_errors.append(m.text) if m.type == 'error' else None)
    page.on('pageerror', lambda e: console_errors.append('PAGEERROR: ' + str(e)))
    page.goto(URL, wait_until='networkidle')
    page.wait_for_selector('#canvas')
    time.sleep(0.5)
    page.screenshot(path=str(OUT / '01-initial-390.png'), full_page=True)

    # Upload the real sample PNG through the file input (same bytes as the provided data URL).
    page.set_input_files('#recon-png', str(PNG))
    page.wait_for_function("() => document.getElementById('recon-png-info').textContent.includes('64×64')")
    # Explicitly paste the exact seed JSON from the task.
    seeds = {
        'fill_seeds': [{'id': 'warm-ring', 'at': [18, 8]}, {'id': 'leaf', 'at': [16, 51]}],
        'stroke_seeds': [{'id': 'blue-cross', 'at': [48, 18]}],
    }
    page.fill('#recon-seeds', json.dumps(seeds, indent=2))
    page.fill('#recon-tol', '0.16'); page.fill('#recon-geo', '0.8'); page.fill('#recon-nodes', '80'); page.fill('#recon-rms', '0.025')
    page.click('#recon-run')
    wait_recon_ready(page)
    time.sleep(0.3)
    page.screenshot(path=str(OUT / '02-drafts-390.png'), full_page=True)

    st = page.evaluate('() => window.CurveLoom.state')
    recon = st['recon']
    light, fine = recon['drafts']['light'], recon['drafts']['fine']
    print('STATE recon:', json.dumps(recon, indent=1))
    check('two draft cards rendered', len(page.query_selector_all('#draft-cards .draft-card')) == 2)
    check('light nodes 55-ish <=80', light['nodes'] <= 80, f"light={light['nodes']}")
    check('fine nodes <=80', fine['nodes'] <= 80, f"fine={fine['nodes']}")
    check('light fewer nodes than fine', light['nodes'] < fine['nodes'], f"{light['nodes']} < {fine['nodes']}")
    check('light geometry <=0.8', light['geometryBound'] <= 0.8, str(light['geometryBound']))
    check('fine geometry <=0.8', fine['geometryBound'] <= 0.8, str(fine['geometryBound']))
    check('light real RMS <=0.025', (light['rmsReal'] or light['rms']) <= 0.025, str(light['rmsReal']))
    check('fine real RMS <=0.025', (fine['rmsReal'] or fine['rms']) <= 0.025, str(fine['rmsReal']))
    check('fine RMS smaller than light (real render)', fine['rmsReal'] < light['rmsReal'], f"fine={fine['rmsReal']} light={light['rmsReal']}")
    doc = st['doc']
    comps = {c['id']: c for c in doc['compounds']}
    ring = comps.get('warm-ring-compound'); leaf = comps.get('leaf-compound')
    check('ring compound has outer+hole (2 contours)', ring and len(ring['contours']) == 2, json.dumps(ring))
    check('ring contour ids are outer + hole', set(ring['contours']) == {'warm-ring-outer', 'warm-ring-hole-1'}, str(ring['contours']))
    check('leaf compound keeps gradient', leaf and leaf['gradient'] is True)
    j = doc['junctions'][0]
    check('blue cross one shared junction with 4 links', j['id'] == 'blue-cross-junction' and len(j['links']) == 4, json.dumps(j))
    check('junction at (48,18)', abs(j['point'][0]-48) < 0.01 and abs(j['point'][1]-18) < 0.01, str(j['point']))

    # Real in-browser metric via the exposed renderer + hole alpha check.
    rms_fine_api = page.evaluate('async () => window.CurveLoom.measureDraftRMS("fine")')
    check('API real fine RMS matches card', abs(rms_fine_api - fine['rmsReal']) < 1e-6, f"{rms_fine_api} vs {fine['rmsReal']}")
    hole_alpha = page.evaluate("""async () => {
      const svg = window.CurveLoom.getDraftSVG('fine');
      const blob = new Blob([svg], {type:'image/svg+xml'}); const url=URL.createObjectURL(blob);
      const img=new Image(); await new Promise((res,rej)=>{img.onload=res;img.onerror=rej;img.src=url;});
      const c=document.createElement('canvas'); c.width=64;c.height=64; const x=c.getContext('2d');
      x.drawImage(img,0,0,64,64); const d=x.getImageData(18,18,1,1).data; URL.revokeObjectURL(url);
      return [...d];
    }""")
    check('center pixel (18,18) of fine SVG is transparent', hole_alpha[3] == 0, str(hole_alpha))

    # ---- Drag the shared junction on the canvas (scrolls canvas into view) ----
    drag_junction_to(page, 54, 14)
    page.wait_for_function("() => window.CurveLoom.junctionInvariant().point[0] > 52", timeout=10000)
    inv = page.evaluate('() => window.CurveLoom.junctionInvariant()')
    check('junction dragged to ~(54,14)', abs(inv['point'][0]-54) < 0.6 and abs(inv['point'][1]-14) < 0.6, str(inv['point']))
    check('all 4 edge endpoints remain exactly co-located after drag', inv['allCoincident'], json.dumps(inv['endpoints']))
    page.screenshot(path=str(OUT / '03-after-junction-drag.png'), full_page=True)
    node_fields = page.evaluate("() => ({x: document.getElementById('node-x').value, y: document.getElementById('node-y').value, panelHidden: document.getElementById('node-panel').hidden})")
    check('node panel shows moved coords', not node_fields['panelHidden'] and abs(float(node_fields['x'])-inv['point'][0]) < 0.1, str(node_fields))

    # ---- Color edit on the ring compound + undo restores gradient ----
    click_world(page, 18.5, 8.5)
    page.fill('#fill', '#ff00aa')
    page.click('#style')
    time.sleep(0.3)
    comp_after_color = page.evaluate("() => window.CurveLoom.compound('warm-ring-compound')")
    check('ring recolor applies to whole compound and drops gradient', comp_after_color['color'] == '#ff00aa' and comp_after_color['gradient'] is None, json.dumps({'color': comp_after_color['color'], 'gradient': comp_after_color['gradient']}))
    page.click('#undo'); time.sleep(0.3)
    comp_after_undo = page.evaluate("() => window.CurveLoom.compound('warm-ring-compound')")
    check('undo restores ring gradient', comp_after_undo['gradient'] is not None and comp_after_undo['color'] is None)

    # ---- Single-edge width edit through the instance/panel UI + undo ----
    edge_inst = page.evaluate("() => [...document.getElementById('instance').options].map(o=>o.value).find(v=>v.startsWith('blue-cross-edge-'))")
    check('cross edge instance exists in the editor dropdown', bool(edge_inst), str(edge_inst))
    page.select_option('#instance', edge_inst)
    time.sleep(0.2)
    page.fill('#width', '7.5'); page.click('#style'); time.sleep(0.3)
    widths = page.evaluate("() => ['blue-cross-edge-1','blue-cross-edge-2','blue-cross-edge-3','blue-cross-edge-4'].map(id=>window.CurveLoom.pathStyle(id).width)")
    check('one edge width changed to 7.5 while others stay 4',
          sum(abs(w - 7.5) < 1e-9 for w in widths) == 1 and sum(abs(w - 4) < 1e-6 for w in widths) == 3, str(widths))
    page.click('#undo'); time.sleep(0.2)
    widths2 = page.evaluate("() => ['blue-cross-edge-1','blue-cross-edge-2','blue-cross-edge-3','blue-cross-edge-4'].map(id=>window.CurveLoom.pathStyle(id).width)")
    check('width undo restores 4.0', all(abs(w-4) < 1e-9 for w in widths2), str(widths2))

    # ---- Source click inspector shows real pixels / identity ----
    click_world(page, 18.5, 8.5)
    link_text = page.inner_text('#source-link')
    check('source link panel names warm-ring identity and real pixel RGBA', 'warm-ring' in link_text and 'RGBA' in link_text, link_text[:200])
    lens_visible = page.evaluate("() => { const c=document.getElementById('source-lens'); const x=c.getContext('2d').getImageData(0,0,c.width,c.height).data; return [...x].some(v=>v!==0); }")
    check('source lens canvas paints real pixels', lens_visible)

    # ---- Save project WHILE the reconstruction session is active (junction edited) ----
    with page.expect_download() as di:
        page.click('#save')
    proj_dl = di.value
    proj_path = OUT / 'curve-loom-project.json'
    proj_dl.save_as(str(proj_path))
    proj = json.loads(proj_path.read_text())
    check('project format v2 with workshop', proj.get('format') == 'curve-loom/2' and 'workshop' in proj)
    w = proj['workshop']
    check('project carries real source PNG data URL', w['source']['pngDataUrl'].startswith('data:image/png;base64'))
    check('project carries seeds + tolerance + common limits', w['seeds']['stroke_seeds'][0]['id'] == 'blue-cross' and w['tolerance'] == 0.16 and w['limits']['nodes'] == 80)
    check('project carries both drafts and adopted id', set(w['drafts'].keys()) == {'light', 'fine'} and w['adoptedId'] == 'fine')
    check('project history contains the junction move command', any(c.get('op') == 'moveNode' for c in proj['commands']), json.dumps(proj['commands'])[:300])

    # ---- Download both draft SVGs ----
    downloads = {}
    for did in ['fine', 'light']:
        with page.expect_download() as di:
            page.click(f'.draft-card[data-draft="{did}"] button[data-act="download"]')
        dl = di.value
        path = OUT / f'downloaded-{did}.svg'
        dl.save_as(str(path))
        downloads[did] = path
        check(f'download {did} SVG', path.exists() and path.stat().st_size > 1000, str(path.stat().st_size))
    fine_svg = downloads['fine'].read_text()
    check('downloaded fine SVG has gradient + evenodd + junction attrs',
          'linearGradient' in fine_svg and 'fill-rule="evenodd"' in fine_svg and 'data-junction="blue-cross-junction"' in fine_svg and 'curve-loom-recon' in fine_svg)

    # ---- SVG download -> import restores roles/gradient/shared from file only ----
    page.set_input_files('#svg-open', str(downloads['fine']))
    page.wait_for_function("() => document.getElementById('status').textContent.includes('Cubic SVG imported')", timeout=15000)
    time.sleep(0.3)
    imp = page.evaluate('() => window.CurveLoom.state.doc')
    check('imported doc is the file alone (recon session cleared)', page.evaluate('() => window.CurveLoom.state.recon') is None)
    ring_i = next(c for c in imp['compounds'] if c['id'] == 'warm-ring-compound')
    check('imported SVG restores ring outer+hole', len(ring_i['contours']) == 2, json.dumps(ring_i))
    leaf_imp = next(c for c in imp['compounds'] if c['id'] == 'leaf-compound')
    check('imported SVG restores gradients', ring_i['gradient'] is True and leaf_imp['gradient'] is True)
    imp_j = page.evaluate('() => window.CurveLoom.junctionInvariant()')
    check('imported file restores original junction at (48,18) with 4 coincident endpoints',
          abs(imp_j['point'][0]-48) < 0.05 and abs(imp_j['point'][1]-18) < 0.05 and imp_j['allCoincident'] and len(imp_j['endpoints']) == 4,
          json.dumps(imp_j['point']))
    # drag imported junction too
    drag_junction_to(page, 40, 26)
    page.wait_for_function("() => window.CurveLoom.junctionInvariant().point[0] < 42", timeout=10000)
    inv_imp2 = page.evaluate('() => window.CurveLoom.junctionInvariant()')
    check('imported shared node drag keeps 4 edges共点', inv_imp2['allCoincident'], json.dumps(inv_imp2['point']))
    page.screenshot(path=str(OUT / '04-after-svg-import-drag.png'), full_page=True)
    ctx.close()

    # ---- Brand-new 390px context: open project file, must recompute and preserve edits ----
    ctx2 = browser.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=1)
    page2 = ctx2.new_page()
    errs2 = []
    page2.on('pageerror', lambda e: errs2.append(str(e)))
    page2.on('console', lambda m: errs2.append(m.text) if m.type == 'error' else None)
    page2.goto(URL, wait_until='networkidle')
    page2.wait_for_selector('#canvas')
    page2.wait_for_function("() => /Twin arches|Autosaved|restored/.test(document.getElementById('status').textContent)", timeout=15000)
    page2.set_input_files('#open', str(proj_path))
    # edited adopted junction preserved immediately from replay
    page2.wait_for_function("() => { const s=window.CurveLoom.state; return s.doc && s.doc.junctions.length && s.doc.junctions[0].point[0] > 52; }", timeout=15000)
    preserved = page2.evaluate('() => window.CurveLoom.junctionInvariant()')
    check('fresh context preserves edited adopted junction (~54,14)', abs(preserved['point'][0]-54) < 0.6 and abs(preserved['point'][1]-14) < 0.6 and preserved['allCoincident'], json.dumps(preserved['point']))
    # recompute from embedded source pixels finishes and re-passes
    page2.wait_for_function("""() => { const s=window.CurveLoom.state; return s.recon && !s.recon.recomputing &&
      document.querySelectorAll('#draft-cards .draft-card').length===2 &&
      [...document.querySelectorAll('#draft-cards .draft-card')].every(c=>c.dataset.pass==='true'); }""", timeout=60000)
    st2 = page2.evaluate('() => window.CurveLoom.state')
    check('fresh context recomputes two qualified drafts', st2['recon']['drafts']['fine']['nodes'] == 76 and st2['recon']['drafts']['light']['nodes'] == 55, json.dumps(st2['recon']['drafts']))
    preserved2 = page2.evaluate('() => window.CurveLoom.junctionInvariant()')
    check('recompute does not overwrite the edited adopted draft', abs(preserved2['point'][0]-54) < 0.6 and preserved2['allCoincident'], json.dumps(preserved2['point']))
    page2.screenshot(path=str(OUT / '05-fresh-project-reopen-390.png'), full_page=True)
    check('no page errors in fresh context', not errs2, ' | '.join(errs2[:3]))
    ctx2.close()

    # ---- Invalid input / zero-support seed keeps the old draft ----
    ctx3 = browser.new_context(viewport={'width': 390, 'height': 844})
    page3 = ctx3.new_page()
    page3.goto(URL, wait_until='networkidle'); page3.wait_for_selector('#canvas')
    page3.wait_for_function("() => /Twin arches|Autosaved|restored/.test(document.getElementById('status').textContent)", timeout=15000)
    page3.set_input_files('#recon-png', str(PNG))
    page3.wait_for_function("() => document.getElementById('recon-png-info').textContent.includes('64×64')")
    page3.click('#recon-run'); wait_recon_ready(page3)
    good_cards = page3.eval_on_selector_all('#draft-cards .draft-card', 'els => els.map(e=>e.dataset.draft)')
    # zero-support seed at the hole center (18,18) alpha 0
    page3.fill('#recon-seeds', json.dumps({'fill_seeds': [{'id': 'zero-support', 'at': [18, 18]}], 'stroke_seeds': []}))
    page3.click('#recon-run')
    page3.wait_for_function("() => document.getElementById('recon-note').classList.contains('error')", timeout=15000)
    note = page3.inner_text('#recon-note')
    check('zero-support seed reports an error', 'transparent' in note or 'support' in note, note)
    cards_after = page3.eval_on_selector_all('#draft-cards .draft-card', 'els => els.map(e=>e.dataset.draft)')
    check('old two drafts retained after failed run', cards_after == good_cards and len(cards_after) == 2, str(cards_after))
    adopted_unchanged = page3.evaluate("() => window.CurveLoom.state.recon.adoptedId")
    check('adopted draft unchanged after failure', adopted_unchanged == 'fine', adopted_unchanged)
    page3.screenshot(path=str(OUT / '06-invalid-seed-keeps-old.png'), full_page=True)

    # Oversize PNG rejection
    big = OUT / 'big-100.png'
    from PIL import Image
    Image.new('RGBA', (100, 100), (10, 20, 30, 255)).save(big)
    page3.set_input_files('#recon-png', str(big))
    time.sleep(0.8)
    status_txt = page3.inner_text('#status')
    check('>96px PNG rejected with clear reason', '96' in status_txt, status_txt)
    check('no console/page errors in primary context', not [e for e in console_errors if 'favicon' not in e], ' | '.join(console_errors[:5]))
    ctx3.close()
    browser.close()

fails = [r for r in results if not r[1]]
print(f'\n==== E2E {len(results)-len(fails)}/{len(results)} passed ====')
for n, ok, d in results:
    if not ok: print('FAILED:', n, d)
sys.exit(1 if fails else 0)
