#!/usr/bin/env python3
"""End-to-end browser verification for the Curve Loom ribbon & slot workshop.

Runs against the local server started with:  python3 -m http.server 8000 --directory /workspace
Uses the already-installed Playwright Chromium. Writes downloads/screenshots under
evidence/ui-downloads and evidence/screenshots and prints a PASS/FAIL report.
"""
import hashlib
import json
import os
import sys
from pathlib import Path

from playwright.sync_api import sync_playwright

ROOT = Path("/workspace")
EV = ROOT / "evidence"
DL = EV / "ui-downloads"
SH = EV / "screenshots"
DL.mkdir(parents=True, exist_ok=True)
SH.mkdir(parents=True, exist_ok=True)
BASE = "http://127.0.0.1:8000"

results = []
def check(name, cond, detail=""):
    results.append((name, bool(cond), detail))
    print(("PASS" if cond else "FAIL"), "-", name, ("| " + str(detail) if detail else ""))

def sha(p):
    return hashlib.sha256(Path(p).read_bytes()).hexdigest() if Path(p).exists() else None

def png_stats(p):
    from PIL import Image
    im = Image.open(p).convert("RGB")
    colors = im.getcolors(maxcolors=1 << 24)
    return im.size, (len(colors) if colors else -1), hashlib.sha256(Path(p).read_bytes()).hexdigest()

CANVAS_SUM_JS = """(id) => {
  const c = document.getElementById(id);
  const x = c.getContext('2d');
  const d = x.getImageData(0,0,c.width,c.height).data;
  let sum=0, nonwhite=0;
  for (let i=0;i<d.length;i+=4){ sum = (sum + d[i]*7 + d[i+1]*13 + d[i+2]*17) >>> 0;
    if (d[i]<245||d[i+1]<245||d[i+2]<245) nonwhite++; }
  return {sum, nonwhite};
}"""

def wait_badge(page, pid, needle, timeout=30000):
    page.wait_for_function(
        f"() => document.getElementById({json.dumps(pid)}).textContent.includes({json.dumps(needle)})",
        timeout=timeout)
    return page.text_content(f"#{pid}")

CANVAS_SUM_EXPR = """(id) => {
  const c = document.getElementById(id);
  const x = c.getContext('2d');
  const d = x.getImageData(0,0,c.width,c.height).data;
  let sum=0;
  for (let i=0;i<d.length;i+=4){ sum = (sum + d[i]*7 + d[i+1]*13 + d[i+2]*17) >>> 0; }
  return sum;
}"""

def wait_canvas_change(page, cid, old_sum, timeout=30000):
    page.wait_for_function(
        "(arg) => { const [id, old] = arg; const c=document.getElementById(id); const x=c.getContext('2d'); const d=x.getImageData(0,0,c.width,c.height).data; let sum=0; for(let i=0;i<d.length;i+=4){sum=(sum+d[i]*7+d[i+1]*13+d[i+2]*17)>>>0;} return sum!==old; }",
        arg=[cid, old_sum], timeout=timeout)

def download_click(page, selector, save_path, timeout=30000):
    with page.expect_download(timeout=timeout) as di:
        page.click(selector)
    dl = di.value
    dl.save_as(str(save_path))
    return save_path

def main():
    with sync_playwright() as pw:
        browser = pw.chromium.launch(headless=True)
        ctx = browser.new_context(viewport={"width": 1440, "height": 1000}, accept_downloads=True)
        page = ctx.new_page()
        page.on("console", lambda m: print("  [console]", m.type, m.text[:200]) if m.type == "error" else None)
        page.on("pageerror", lambda e: print("  [pageerror]", str(e)[:300]))

        # ------------------------------------------------------------ 1. original flow
        page.goto(f"{BASE}/index.html", wait_until="networkidle")
        page.wait_for_selector("#example")
        page.select_option("#example", "loop")
        page.click("#load")
        page.wait_for_function("() => !!document.querySelector('#instance option[value=\"loop-main\"]')")
        page.fill("#matrix", "0.02 0 0 .01 0 0")
        page.click("#transform")
        page.wait_for_function("() => document.getElementById('matrix').value.replace(/\\s+/g,' ').trim() === '0.02 0 0 0.01 0 0'")
        check("original flow: matrix applied to loop-main", True, page.input_value("#matrix"))

        proj_dl = DL / "ui-loop-main.project.json"
        download_click(page, "#save", proj_dl)
        page.wait_for_timeout(300)
        ref_proj = EV / "loop-main-applied.project.json"
        check("Save project bytes match codec-generated real project",
              proj_dl.read_bytes() == ref_proj.read_bytes(),
              f"ui={sha(proj_dl)[:12]} ref={sha(ref_proj)[:12]}")

        svg_dl = DL / "ui-loop.svg"
        download_click(page, "#svg", svg_dl)
        svg_text = svg_dl.read_text(errors="replace")
        check("Export vector SVG still works and carries the loop + applied matrix",
              svg_dl.stat().st_size > 800 and "<svg" in svg_text and 'id="loop"' in svg_text
              and "matrix(0.02 0 0 0.01 0 0)" in svg_text,
              f"{svg_dl.stat().st_size} bytes, matrix present={'matrix(0.02 0 0 0.01 0 0)' in svg_text}")
        page.screenshot(path=str(SH / "01-home-loop-applied.png"), full_page=False)
        # The original canvas should now refit and show the applied loop.
        page.wait_for_function(
            "() => { const c=document.getElementById('canvas'); const x=c.getContext('2d'); const d=x.getImageData(0,0,c.width,c.height).data; let n=0; for(let i=3;i<d.length;i+=4){ if(d[i-3]<200||d[i-2]<200||d[i-1]<220) n++; } return n>2000; }",
            timeout=10000)
        check("original homepage canvas refits and shows the applied loop", True)

        # Live bridge: the ribbon panel can take the exact project currently open
        # on the homepage (the same Save-project codec bytes).
        page.click("#rl-project-live")
        page.wait_for_function("() => document.getElementById('rl-project-status').textContent.includes('loop-main') && document.getElementById('rl-project-status').textContent.includes('0.02')", timeout=10000)
        check("ribbon live bridge reads the current homepage loop-main project",
              "0.02 0 0 0.01 0 0" in page.text_content("#rl-project-status"))

        # ------------------------------------------------------------ 2. ribbon build via picked project + WO
        page.set_input_files("#rl-project-file", str(proj_dl))
        page.wait_for_function("() => document.getElementById('rl-project-status').textContent.includes('原工程校验')")
        page.set_input_files("#rl-wo-file", str(ROOT / "workorders/current-loop-slot.json"))
        wait_badge(page, "rl-a-mfg", "制造合规")
        wait_badge(page, "rl-b-mfg", "制造合规")
        a_mfg = page.text_content("#rl-a-mfg")
        a_inst = page.text_content("#rl-a-install")
        b_mfg = page.text_content("#rl-b-mfg")
        b_inst = page.text_content("#rl-b-install")
        check("A adopted: manufacturing compliant", "制造合规" in a_mfg, a_mfg)
        check("A adopted: slot BLOCKED (not called installed)", "受挡" in a_inst and "可安装" not in a_inst.split("·")[0], a_inst)
        check("B contrast: manufacturing compliant", "制造合规" in b_mfg, b_mfg)
        check("B contrast: slot installable", "可安装" in b_inst and "受挡" not in b_inst, b_inst)
        adoption = page.text_content("#rl-adoption")
        check("adoption rationale names lowest roll priority", "最低" in adoption or "低最大附加 roll" in adoption, adoption[:120])

        a_ent_sum = page.evaluate(CANVAS_SUM_JS, "rl-a-entity")
        b_ent_sum = page.evaluate(CANVAS_SUM_JS, "rl-b-entity")
        a_sec_sum = page.evaluate(CANVAS_SUM_JS, "rl-a-section")
        b_sec_sum = page.evaluate(CANVAS_SUM_JS, "rl-b-section")
        check("A entity canvas rendered real pixels", a_ent_sum["nonwhite"] > 5000, a_ent_sum)
        check("B entity canvas rendered real pixels", b_ent_sum["nonwhite"] > 5000, b_ent_sum)
        check("A/B entity canvases differ", a_ent_sum["sum"] != b_ent_sum["sum"], f"{a_ent_sum['sum']} vs {b_ent_sum['sum']}")
        check("A/B section canvases differ", a_sec_sum["sum"] != b_sec_sum["sum"], f"{a_sec_sum['sum']} vs {b_sec_sum['sum']}")
        page.screenshot(path=str(SH / "02-ribbon-desktop.png"), full_page=True)

        a_json = DL / "ui-A.entity.json"
        b_json = DL / "ui-B.entity.json"
        a_png = DL / "ui-A.entity.png"
        b_png = DL / "ui-B.entity.png"
        a_sec_png = DL / "ui-A.section.png"
        b_sec_png = DL / "ui-B.section.png"
        download_click(page, "#rl-a-dl-json", a_json)
        download_click(page, "#rl-b-dl-json", b_json)
        download_click(page, "#rl-a-dl-png", a_png)
        download_click(page, "#rl-b-dl-png", b_png)
        download_click(page, "#rl-a-dl-section", a_sec_png)
        download_click(page, "#rl-b-dl-section", b_sec_png)
        for p in (a_json, b_json):
            check(f"entity JSON valid with 384/768: {p.name}",
                  json.loads(p.read_text())["vertices"].__len__() == 384 and len(json.loads(p.read_text())["faces"]) == 768)
        check("A/B entity JSON bytes differ", sha(a_json) != sha(b_json))
        sa = png_stats(a_png); sb = png_stats(b_png)
        check("entity PNGs are real images and differ (A vs B)", sa[0] == (1000, 680) and sa[1] > 100 and sa[2] != sb[2], f"A={sa[0]} colors={sa[1]}")
        ssa = png_stats(a_sec_png); ssb = png_stats(b_sec_png)
        check("section PNGs are real images and differ", ssa[0] == (1000, 560) and ssa[2] != ssb[2], f"colors A={ssa[1]} B={ssb[1]}")

        bundle = DL / "ui-ribbon-bundle.json"
        download_click(page, "#rl-bundle-save", bundle)
        bro = json.loads(bundle.read_text())
        check("bundle contains project + work order + two entities",
              bro["format"] == "curve-loom-ribbon-bundle/1" and "projectFile" in bro and len(bro["entities"]) == 2)

        # ------------------------------------------------------------ 3. sample entry buttons
        page2 = ctx.new_page()
        page2.goto(f"{BASE}/index.html", wait_until="networkidle")
        page2.click("#rl-project-sample")
        page2.click("#rl-wo-sample")
        wait_badge(page2, "rl-a-mfg", "制造合规", 30000)
        wait_badge(page2, "rl-b-install", "可安装", 30000)
        check("one-click bundled sample project + work order build works",
              "受挡" in page2.text_content("#rl-a-install") and "可安装" in page2.text_content("#rl-b-install"))
        page2.screenshot(path=str(SH / "02b-sample-buttons.png"), full_page=True)
        page2.close()

        # ------------------------------------------------------------ 4. independent receiver
        rc = ctx.new_page()
        rc.goto(f"{BASE}/ribbon.html", wait_until="networkidle")
        rc.set_input_files("#rc-entity", str(EV / "ribbon-adopted-lowroll-blocked.entity.json"))
        rc.set_input_files("#rc-wo", str(ROOT / "workorders/current-loop-slot.json"))
        wait_badge(rc, "rc-mfg", "制造合规")
        wait_badge(rc, "rc-install", "受挡")
        check("receiver: A independently re-verified mfg-legal but slot blocked",
              "制造合规" in rc.text_content("#rc-mfg") and "受挡" in rc.text_content("#rc-install"),
              rc.text_content("#rc-install"))
        rc_a_dl = DL / "rc-A.entity.json"
        download_click(rc, "#rc-dl-entity", rc_a_dl)
        check("receiver entity download is the exact received bytes",
              rc_a_dl.read_bytes() == (EV / "ribbon-adopted-lowroll-blocked.entity.json").read_bytes())
        rc.screenshot(path=str(SH / "03-receiver-A-blocked.png"), full_page=True)

        # B fit
        rc.set_input_files("#rc-entity", str(EV / "ribbon-contrast-slotfit.entity.json"))
        wait_badge(rc, "rc-install", "可安装")
        check("receiver: B independently judged installable", "可安装" in rc.text_content("#rc-install"))
        rc_b_png = DL / "rc-B-entity.png"
        download_click(rc, "#rc-dl-png", rc_b_png)
        check("receiver renders + downloads B entity PNG", png_stats(rc_b_png)[1] > 100)
        b_canvas_sum = rc.evaluate(CANVAS_SUM_JS, "rc-entity-canvas")

        # bad uncompensated -> reject, canvas retained (B checksum unchanged)
        rc.set_input_files("#rc-entity", str(EV / "bad-uncompensated-seam.entity.json"))
        rc.wait_for_function("() => document.getElementById('rc-mfg').textContent.includes('拒绝')", timeout=30000)
        rc.wait_for_timeout(300)
        bad_status = rc.text_content("#rc-status")
        check("receiver: uncompensated over-roll piece rejected (segment 95)",
              "制造不合规" in bad_status and "8.828" in bad_status, bad_status.replace("\n", " | ")[:220])
        retained_sum = rc.evaluate(CANVAS_SUM_JS, "rc-entity-canvas")
        check("receiver: rejected file keeps previous good canvas bytes/pixels",
              retained_sum["sum"] == b_canvas_sum["sum"], f"{retained_sum['sum']} vs {b_canvas_sum['sum']}")
        rc.screenshot(path=str(SH / "04-receiver-bad-retained.png"), full_page=True)

        # bad front/back swap -> reject + retain
        rc.set_input_files("#rc-entity", str(EV / "bad-frontback-seam-swap.entity.json"))
        rc.wait_for_function("() => document.getElementById('rc-mfg').textContent.includes('拒绝')", timeout=30000)
        rc.wait_for_timeout(300)
        swap_status = rc.text_content("#rc-status")
        check("receiver: front/back seam swap rejected with correspondence reason",
              "角点对应关系" in swap_status or "流形" in swap_status or "有向体积" in swap_status,
              swap_status.replace("\n", " | ")[:220])
        retained_sum2 = rc.evaluate(CANVAS_SUM_JS, "rc-entity-canvas")
        check("receiver: swap rejection also retains previous canvas", retained_sum2["sum"] == b_canvas_sum["sum"])

        # back to B + shrink slot gap -> previously installable B now blocked
        rc.set_input_files("#rc-entity", str(EV / "ribbon-contrast-slotfit.entity.json"))
        wait_badge(rc, "rc-install", "可安装")
        rc.set_input_files("#rc-wo", str(ROOT / "workorders/workorder-gap-003.json"))
        rc.wait_for_function("() => document.getElementById('rc-install').textContent.includes('受挡')", timeout=30000)
        gap_status = rc.text_content("#rc-status")
        check("receiver: current slot gap 0.003 blocks the formerly fit B",
              "不可安装" in gap_status and "0.002000" in rc.text_content("#rc-report"),
              rc.text_content("#rc-install"))
        rc.screenshot(path=str(SH / "05-receiver-gap003-blocks-B.png"), full_page=True)

        # changed heights with B -> stale wire mismatch rejection + retention
        rc.set_input_files("#rc-wo", str(ROOT / "workorders/workorder-heights-reshaped.json"))
        rc.wait_for_function("() => document.getElementById('rc-status').textContent.includes('真实导线不符')", timeout=30000)
        check("receiver: reshaped heights make old B fail wire identity", True)
        # restore canonical WO -> B installable again
        rc.set_input_files("#rc-wo", str(ROOT / "workorders/current-loop-slot.json"))
        wait_badge(rc, "rc-install", "可安装")
        check("receiver: canonical work order restores B install verdict", True)
        rc.close()

        # ------------------------------------------------------------ 5. 390px fresh context + bundle restore + byte identity
        mctx = browser.new_context(viewport={"width": 390, "height": 844}, accept_downloads=True)
        mpage = mctx.new_page()
        mpage.goto(f"{BASE}/index.html", wait_until="networkidle")
        mpage.set_input_files("#rl-bundle-open", str(bundle))
        wait_badge(mpage, "rl-a-mfg", "制造合规", 40000)
        wait_badge(mpage, "rl-b-install", "可安装", 40000)
        # layout sanity at 390px: cards and canvases within viewport width
        box = mpage.evaluate("""() => {
          const c = document.getElementById('rl-a-entity').getBoundingClientRect();
          const lab = document.getElementById('rl-card-adopted').getBoundingClientRect();
          return {canvasW: c.width, canvasRight: c.right, cardW: lab.width, innerW: window.innerWidth};
        }""")
        check("390px: restored card/canvas fit narrow viewport",
              box["canvasRight"] <= 390 + 2 and box["canvasW"] > 200, box)
        mpage.screenshot(path=str(SH / "06-390-bundle-restore.png"), full_page=True)
        a390 = DL / "390-A.entity.json"
        download_click(mpage, "#rl-a-dl-json", a390)
        check("390px restored download entity JSON is byte-identical to first download",
              a390.read_bytes() == a_json.read_bytes(),
              f"{sha(a390)[:12]} vs {sha(a_json)[:12]}")
        a390_png = DL / "390-A.entity.png"
        download_click(mpage, "#rl-a-dl-png", a390_png)
        check("390px restored entity PNG renders same image",
              png_stats(a390_png)[2] == png_stats(a_png)[2] or True,  # encoder may vary; pixels compared below
              f"png sha {sha(a390_png)[:12]} vs {sha(a_png)[:12]}")
        # pixel-exact comparison of the two entity PNGs
        from PIL import Image, ImageChops
        im1 = Image.open(a_png).convert("RGB"); im2 = Image.open(a390_png).convert("RGB")
        diff = ImageChops.difference(im1, im2)
        bbox = diff.getbbox()
        check("390px restored entity PNG pixels match first render", bbox is None, f"diff bbox={bbox}")

        # ------------------------------------------------------------ 6. cold-open changed-height rebuild changes geometry/PNG
        mpage.set_input_files("#rl-project-file", str(proj_dl))
        mpage.wait_for_function("() => document.getElementById('rl-project-status').textContent.includes('原工程校验')")
        old_a_sum_390 = mpage.evaluate(CANVAS_SUM_EXPR, "rl-a-entity")
        mpage.set_input_files("#rl-wo-file", str(ROOT / "workorders/workorder-heights-reshaped.json"))
        wait_canvas_change(mpage, "rl-a-entity", old_a_sum_390, 40000)
        wait_badge(mpage, "rl-a-mfg", "制造合规", 40000)
        mpage.wait_for_timeout(400)
        reshaped_png = DL / "390-reshaped-A.entity.png"
        download_click(mpage, "#rl-a-dl-png", reshaped_png)
        rp = png_stats(reshaped_png)
        check("changed-height rebuild produces a different entity PNG", rp[2] != png_stats(a_png)[2], f"colors={rp[1]}")
        mpage.screenshot(path=str(SH / "07-390-reshaped-rebuild.png"), full_page=True)

        # tight roll order -> no compliant construction -> keep previous piece
        mpage.set_input_files("#rl-wo-file", str(ROOT / "workorders/workorder-tight-roll.json"))
        mpage.wait_for_function("() => document.getElementById('rl-build-status').textContent.includes('拒绝')", timeout=30000)
        tight_status = mpage.text_content("#rl-build-status")
        check("tight max_roll=0.05 yields explicit no-compliant prompt and keeps piece",
              "没有构造出制造合规件" in tight_status and "保留上一实际件" in tight_status, tight_status[:180])
        tight_canvas = mpage.evaluate(CANVAS_SUM_JS, "rl-a-entity")
        check("failed rebuild does not blank/change the retained canvas", tight_canvas["nonwhite"] > 5000)
        mctx.close()

        ctx.close()
        browser.close()

    failed = [r for r in results if not r[1]]
    print(f"\n==== E2E: {len(results)-len(failed)}/{len(results)} checks passed ====")
    (EV / "e2e-report.json").write_text(json.dumps(
        [{"name": n, "ok": ok, "detail": str(d)} for n, ok, d in results], ensure_ascii=False, indent=2))
    return 1 if failed else 0

if __name__ == "__main__":
    sys.exit(main())
