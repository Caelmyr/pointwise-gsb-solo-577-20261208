// Controller for the "闭合空间带材与定向卡槽" panel added to the ordinary
// Curve Loom homepage. Pure construction lives in ./geometry.mjs +
// ./package.mjs; this file only wires native DOM / Canvas / downloads.

import { currentProjectText } from '../app.mjs';
import { download, canvasPNG } from '../io/index.mjs';
import { openProject } from '../io/project.mjs';
import { replay } from '../edit/index.mjs';
import { validateWorkOrder, verifyRibbonEntity } from './geometry.mjs';
import { buildRibbonPackage, buildBundle, parseBundle } from './package.mjs';
import { drawEntityCanvas, drawSectionCanvas } from './render.mjs';

const $ = (id) => document.getElementById(id);
const RIBBON_STORAGE = 'curve-loom-ribbon-bundle-v1';

const state = {
  projectText: null,
  projectLabel: '',
  woText: null,
  pkg: null,          // last successfully built package (kept on failure)
  bundleText: null,
};

function readFileText(file) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(r.error ?? new Error('文件读取失败'));
    r.readAsText(file);
  });
}

function log(msg, kind = 'info') {
  const box = $('rl-log');
  const line = document.createElement('div');
  line.className = `rl-log-line rl-log-${kind}`;
  line.textContent = msg;
  box.appendChild(line);
  while (box.children.length > 40) box.removeChild(box.firstChild);
}

function setBuildStatus(msg, error = false) {
  const el = $('rl-build-status');
  el.textContent = msg;
  el.classList.toggle('rl-error', error);
}

function fmt(x, digits = 6) {
  return typeof x === 'number' && Number.isFinite(x) ? x.toFixed(digits) : '—';
}

function setBadge(el, text, kind) {
  el.textContent = text;
  el.className = `badge badge-${kind}`;
}

// ------------------------------------------------------------------ source
function summarizeProject(text) {
  const h = openProject(text);
  const doc = replay(h);
  return doc;
}

async function loadProjectText(text, label) {
  const doc = summarizeProject(text); // throws if the ordinary project is bad
  state.projectText = text;
  state.projectLabel = label;
  const lines = doc.instances.map((i) => {
    const p = doc.paths.find((x) => x.id === i.path);
    return `${i.id} → ${p?.name ?? i.path}（${p?.closed ? 'closed' : 'open'}，${p?.segments.length ?? '?'} 段）矩阵 [${i.matrix.map((x) => String(x)).join(' ')}]${i.visible ? '' : ' · hidden'}`;
  });
  $('rl-project-status').innerHTML =
    `<span class="rl-ok">原工程校验 + 编辑重放通过</span>（${label}）<br>${lines.map((l) => `<code>${l}</code>`).join('<br>')}`;
  log(`真实普通工程已载入并重放：${label}；实例 ${doc.instances.map((i) => i.id).join(', ')}。`, 'ok');
  maybeAutoBuild();
}

$('rl-project-file').addEventListener('change', async (e) => {
  const file = e.target.files?.[0];
  e.target.value = '';
  if (!file) return;
  try {
    const text = await readFileText(file);
    await loadProjectText(text, file.name);
  } catch (err) {
    $('rl-project-status').innerHTML = `<span class="rl-bad">工程被拒绝：${String(err.message ?? err)}</span>`;
    log(`工程文件拒绝：${err.message}`, 'error');
  }
});

$('rl-project-live').addEventListener('click', () => {
  try {
    const text = currentProjectText();
    loadProjectText(text, '首页当前文档（Save-project 同编码）').catch((err) => {
      $('rl-project-status').innerHTML = `<span class="rl-bad">取用首页工程失败：${String(err.message ?? err)}</span>`;
    });
  } catch (err) {
    $('rl-project-status').innerHTML = `<span class="rl-bad">无法读取首页当前工程：${String(err.message ?? err)}</span>`;
  }
});

$('rl-project-sample').addEventListener('click', async () => {
  try {
    const r = await fetch('fixtures/loop-main-applied.project.json');
    if (!r.ok) throw Error(`HTTP ${r.status}`);
    const text = await r.text();
    await loadProjectText(text, 'fixtures/loop-main-applied.project.json（= 原流程 Load loop + Apply .02 0 0 .01 0 0 + Save）');
  } catch (err) {
    $('rl-project-status').innerHTML = `<span class="rl-bad">仓库本样工程载入失败：${String(err.message ?? err)}</span>`;
  }
});

// ---------------------------------------------------------------- work order
async function loadWorkOrderText(text, label) {
  const wo = validateWorkOrder(JSON.parse(text)); // throws on bad order
  state.woText = text;
  $('rl-wo-text').value = JSON.stringify(wo, null, 2);
  $('rl-wo-status').innerHTML =
    `<span class="rl-ok">工作单有效</span>（${label}）：instance=<code>${wo.instance}</code>，heights ${wo.heights.length}，宽 ${wo.width} / 厚 ${wo.thickness} mm，max_roll ${wo.max_roll}/mm，槽站 ${wo.slot.station}，槽宽 ${wo.slot.width} / 净厚 ${wo.slot.gap}。`;
  log(`工作单已导入：${label}；槽站 ${wo.slot.station}。`, 'ok');
  maybeAutoBuild();
}

$('rl-wo-file').addEventListener('change', async (e) => {
  const file = e.target.files?.[0];
  e.target.value = '';
  if (!file) return;
  try {
    await loadWorkOrderText(await readFileText(file), file.name);
  } catch (err) {
    $('rl-wo-status').innerHTML = `<span class="rl-bad">工作单被拒绝：${String(err.message ?? err)}</span>`;
    log(`工作单拒绝：${err.message}`, 'error');
  }
});

$('rl-wo-sample').addEventListener('click', async () => {
  try {
    const r = await fetch('workorders/current-loop-slot.json');
    if (!r.ok) throw Error(`HTTP ${r.status}`);
    await loadWorkOrderText(await r.text(), 'workorders/current-loop-slot.json');
  } catch (err) {
    $('rl-wo-status').innerHTML = `<span class="rl-bad">本样工作单载入失败：${String(err.message ?? err)}</span>`;
  }
});

$('rl-wo-apply').addEventListener('click', () => {
  const text = $('rl-wo-text').value;
  try {
    validateWorkOrder(JSON.parse(text));
    state.woText = text;
    $('rl-wo-status').innerHTML = '<span class="rl-ok">编辑后的工作单已应用。</span>';
    rebuild();
  } catch (err) {
    $('rl-wo-status').innerHTML = `<span class="rl-bad">工作单无效，未重建：${String(err.message ?? err)}</span>`;
    log(`编辑工单无效：${err.message}；保留上一实际件。`, 'error');
  }
});

let autoBuildQueued = false;
function maybeAutoBuild() {
  if (state.projectText && $('rl-wo-text').value.trim() && !autoBuildQueued) {
    autoBuildQueued = true;
    setTimeout(() => { autoBuildQueued = false; rebuild(); }, 30);
  }
}

// ---------------------------------------------------------------- rendering
function statsHtml(piece) {
  const m = piece.report.manufacturing;
  const s = piece.report.install;
  const mesh = piece.entity.verification?.mesh;
  const seam = piece.entity.seamAudit;
  const rows = [
    ['实际最大附加 roll', `${fmt(m.maxRate, 9)} /mm（段 ${m.maxSegment}，含 95→0）`],
    ['制造硬限 / 判定', `${m.limit} /mm（容差 ${m.tolerance}）→ ${m.compliant ? '合规 ✓' : '超限 ✗'}`],
    ['未补偿接缝误差 δ', `${fmt(seam.deltaRad, 6)} rad = ${fmt(seam.deltaDeg, 4)}°（首笔真实接缝）`],
    ['最大单段附加角', `${fmt(m.maxAngle, 6)} rad @段 ${m.maxAngleSegment}`],
    ['实体网格', `${mesh.vertexCount} 顶点 / ${mesh.faceCount} 面 / ${mesh.edgeCount} 边均两次反向；体积 ${fmt(mesh.signedVolume, 6)} mm³；最小面面积 ${fmt(mesh.minFaceArea, 8)}`],
    ['槽截线', `${s.edgeCount} 条真实边 / ${s.checks.length} 交点；候选三角 ${s.candidateTriangles}`],
    ['宽向最大绝对坐标', `${fmt(s.maxW, 6)} ≤ 半净宽 ${s.halfWidth} → ${s.maxW <= s.halfWidth + 1e-9 ? '内' : '越'}`],
    ['厚向最大绝对坐标', `${fmt(s.maxH, 6)} ≤ 半净厚 ${s.halfGap} → ${s.maxH <= s.halfGap + 1e-9 ? '内' : '越'}`],
    ['槽安装结论', s.fits ? '可安装 ✓' : '不可安装（受挡）✗'],
  ];
  return rows.map(([k, v]) => `<div class="rl-stat"><span class="rl-stat-k">${k}</span><span class="rl-stat-v">${v}</span></div>`).join('');
}

function pointTable(piece) {
  const s = piece.report.install;
  const rows = s.checks.map((c, i) => `<tr class="${c.ok ? 'rl-pt-ok' : 'rl-pt-bad'}">
    <td>#${i}</td><td>${c.point.map((x) => x.toFixed(5)).join(', ')}</td>
    <td>${c.w.toFixed(6)} / ${c.wLimit}</td><td>${c.h.toFixed(6)} / ${c.hLimit}</td>
    <td>${c.ok ? '净空内' : '越限'}</td></tr>`).join('');
  return `<table class="rl-pt-table"><thead><tr><th>交点</th><th>实际三维点 (mm)</th><th>宽向 w / 半宽</th><th>厚向 h / 半厚</th><th>判定</th></tr></thead><tbody>${rows}</tbody></table>`;
}

function reportText(piece) {
  const r = piece.report;
  const m = r.manufacturing, s = r.install;
  const lines = [
    `角色: ${piece.entity.role} — ${piece.entity.label}`,
    `采用构造: ${piece.entity.construction.kind}`,
    `理由: ${piece.entity.construction.rationale}`,
    `源身份: ${piece.entity.source.instanceId} @ ${piece.entity.source.pathId} matrix [${piece.entity.source.matrix.join(', ')}]`,
    `采样: 4 段 x t=j/24(j=0..23) = 96 站；lineage: ${piece.entity.source.lineage.map((l) => `${l.segmentId}/${l.root}`).join(' ')}`,
    `网格: ${r.mesh.vertexCount} 顶点 / ${r.mesh.faceCount} 面 / ${r.mesh.edgeCount} 无向边；有向体积 ${r.mesh.signedVolume.toExponential(6)}`,
    `接缝误差 δ = ${piece.entity.seamAudit.deltaRad.toFixed(12)} rad (${piece.entity.seamAudit.deltaDeg.toFixed(8)} deg)`,
    `96 段 roll 率: max=${m.maxRate.toFixed(12)} /mm @segment ${m.maxSegment}; limit=${m.limit} tol=${m.tolerance}; manufacturing=${m.compliant}`,
    `槽: station ${s.station}; cut edges=${s.edgeCount}; max|w|=${s.maxW.toFixed(12)} (half ${s.halfWidth}); max|h|=${s.maxH.toFixed(12)} (half ${s.halfGap}); install=${s.fits}`,
    `独立校验 accepted=${r.accepted}; installable=${r.installable}`,
    ...r.rejectReasons.map((x) => `REJECT: ${x}`),
  ];
  return lines.join('\n');
}

function wirePieceCard(piece, prefix) {
  const m = piece.report.manufacturing;
  const s = piece.report.install;
  setBadge($(`rl-${prefix}-mfg`), m.compliant ? `制造合规 · max roll ${m.maxRate.toFixed(4)}≤${m.limit}` : `制造不合规 · ${m.maxRate?.toFixed(4)}>${m.limit}`, m.compliant ? 'ok' : 'bad');
  setBadge($(`rl-${prefix}-install`), s.fits ? `槽可安装 · 厚向 ${s.maxH.toFixed(5)}≤${s.halfGap}` : `槽受挡 · 厚向 ${s.maxH.toFixed(5)}>${s.halfGap}`, s.fits ? 'ok' : 'blocked');
  $(`rl-${prefix}-title`).textContent = piece.entity.label;
  $(`rl-${prefix}-sub`).textContent = piece.entity.construction.rationale;
  $(`rl-${prefix}-stats`).innerHTML = statsHtml(piece);
  $(`rl-${prefix}-report`).textContent = reportText(piece);
  // The per-intersection coordinates are rendered as the real DOM table below.
  const tableHost = $(`rl-${prefix}-table`);
  if (tableHost) tableHost.innerHTML = pointTable(piece);
  drawEntityCanvas($(`rl-${prefix}-entity`), piece.entity);
  drawSectionCanvas($(`rl-${prefix}-section`), piece.report.install);
  $(`rl-${prefix}-dl-json`).onclick = () => download(
    `${piece.entity.role}.curve-loom-ribbon.entity.json`, piece.entityText, 'application/json');
  $(`rl-${prefix}-dl-png`).onclick = async () => {
    try {
      const blob = await canvasPNG($(`rl-${prefix}-entity`));
      download(`${piece.entity.role}.entity.png`, blob, 'image/png');
      log(`已下载 ${piece.entity.role} 实体 PNG。`, 'ok');
    } catch (e) { log(`PNG 导出失败：${e.message}`, 'error'); }
  };
  $(`rl-${prefix}-dl-section`).onclick = async () => {
    try {
      const blob = await canvasPNG($(`rl-${prefix}-section`));
      download(`${piece.entity.role}.slot-section.png`, blob, 'image/png');
      log(`已下载 ${piece.entity.role} 槽截面 PNG。`, 'ok');
    } catch (e) { log(`截面 PNG 导出失败：${e.message}`, 'error'); }
  };
}

function renderPackage(pkg) {
  state.pkg = pkg;
  $('rl-results').hidden = false;
  $('rl-empty').hidden = true;
  $('rl-bundle-save').disabled = false;
  wirePieceCard(pkg.adopted, 'a');
  wirePieceCard(pkg.contrast, 'b');
  $('rl-adoption').textContent = pkg.adoptionRationale;
  try {
    const { text } = buildBundle(pkg);
    state.bundleText = text;
    localStorage.setItem(RIBBON_STORAGE, text);
  } catch (e) { log(`带材工程自动保存失败：${e.message}`, 'error'); }
  setBuildStatus(`构造完成：自动采用「${pkg.adopted.entity.label}」；对照「${pkg.contrast.entity.label}」。两件实际顶点/PNG/截面均已生成且互不相同。`);
  log(`A 采用件 maxRoll=${pkg.adopted.report.manufacturing.maxRate.toFixed(9)} 槽安装=${pkg.adopted.report.install.fits}；B 对照 maxRoll=${pkg.contrast.report.manufacturing.maxRate.toFixed(9)} 槽安装=${pkg.contrast.report.install.fits}。`, 'ok');
}

// ------------------------------------------------------------------ build
function rebuild() {
  const woText = $('rl-wo-text').value.trim();
  if (!state.projectText) { setBuildStatus('请先选择或载入真实普通工程。', true); return; }
  if (!woText) { setBuildStatus('请导入或编辑工作单 JSON。', true); return; }
  setBuildStatus('正在从原工程重放、重建 96 站导线并构造两件真实实体…');
  try {
    const woObj = JSON.parse(woText);
    const pkg = buildRibbonPackage(state.projectText, woObj);
    state.woText = woText;
    renderPackage(pkg);
  } catch (err) {
    const detail = err.results
      ? `\n${err.results.map((r) => `· ${r.role}: ${r.rejectReasons.join('；')}`).join('\n')}`
      : '';
    setBuildStatus(`本次构造被拒绝：${err.message}${detail}（未改限、未清空；保留上一实际件、真实画布与可下载字节）`, true);
    log(`构造失败并保留旧件：${err.message}`, 'error');
    if (!state.pkg) {
      $('rl-results').hidden = true;
      $('rl-empty').hidden = false;
      $('rl-empty').textContent = `尚无合格实件：${err.message}`;
    }
  }
}

$('rl-build').addEventListener('click', rebuild);

$('rl-bundle-save').addEventListener('click', () => {
  if (!state.pkg) return;
  const { text } = buildBundle(state.pkg);
  state.bundleText = text;
  download('curve-loom-ribbon-bundle.json', text, 'application/json');
  log('带材工程 bundle 已保存（含原普通工程、当前工单、两件实体及精确文件字节）。', 'ok');
});

$('rl-bundle-open').addEventListener('change', async (e) => {
  const file = e.target.files?.[0];
  e.target.value = '';
  if (!file) return;
  try {
    const raw = parseBundle(await readFileText(file));
    await restoreBundle(raw, file.name);
  } catch (err) {
    setBuildStatus(`带材工程打开失败：${err.message}；保留当前件。`, true);
    log(`bundle 拒绝：${err.message}`, 'error');
  }
});

// Fresh-context / 390px restore: rebuild from the embedded real project +
// current work order, independently re-verify the embedded entities, render
// them, and keep their ORIGINAL entity file bytes for download (byte identity).
async function restoreBundle(raw, label) {
  const projectText = JSON.stringify(raw.projectFile);
  const woText = JSON.stringify(raw.workOrder, null, 2);
  $('rl-project-status').innerHTML = `<span class="rl-ok">bundle 内嵌原工程</span>（${label}）已用于重放。`;
  $('rl-wo-text').value = woText;
  state.projectText = projectText;
  state.woText = woText;
  // Rebuild live from source + work order (the design is recomputed, not read
  // from a preset answer).
  const pkg = buildRibbonPackage(projectText, raw.workOrder);
  // Re-verify the two embedded entities with the same independent checker.
  const restored = [];
  for (const [role, entry] of Object.entries(raw.entities)) {
    const parsed = JSON.parse(entry.entityText);
    const v = verifyRibbonEntity(parsed, raw.workOrder);
    if (!v.accepted) throw Error(`bundle 内实体 ${role} 复核未通过：${v.rejectReasons.join('；')}`);
    restored.push({ role, entry, report: v, entity: parsed });
    log(`bundle 复核 ${role}: accepted=true, manufacturing maxRoll=${v.manufacturing.maxRate.toFixed(9)}, install=${v.install.fits}（${v.install.edgeCount} 截边）。`, 'ok');
  }
  // Render the EMBEDDED (original) entities and wire downloads to their exact
  // stored bytes; stats come from the fresh independent verification.
  state.pkg = pkg;
  $('rl-results').hidden = false;
  $('rl-empty').hidden = true;
  const adoptedEntry = raw.entities[pkg.adopted.entity.role] ?? Object.values(raw.entities)[0];
  const contrastEntry = raw.entities[pkg.contrast.entity.role] ?? Object.values(raw.entities)[1];
  const paintRestored = (entry, prefix, fallbackPiece) => {
    const entity = JSON.parse(entry.entityText);
    const v = verifyRibbonEntity(entity, raw.workOrder);
    const piece = { entity, report: v, entityText: entry.entityText, label: entity.label };
    wirePieceCard(piece, prefix);
    // Override JSON download with the exact original bytes.
    $(`rl-${prefix}-dl-json`).onclick = () => download(entry.fileName || `${entity.role}.entity.json`, entry.entityText, 'application/json');
    return piece;
  };
  paintRestored(adoptedEntry, 'a', pkg.adopted);
  paintRestored(contrastEntry, 'b', pkg.contrast);
  $('rl-adoption').textContent = raw.adoptionRationale ?? pkg.adoptionRationale;
  $('rl-bundle-save').disabled = false;
  setBuildStatus(`带材工程已从真实源/工单/实体复核恢复（${label}）：自动采用件与真实对照、安装状态均可复查；实体下载与首次文件字节一致。`);
  try { localStorage.setItem(RIBBON_STORAGE, JSON.stringify(raw)); } catch { /* storage full/blocked */ }
}

// Cold-open continuation from the autosaved bundle in this browser profile.
try {
  const saved = localStorage.getItem(RIBBON_STORAGE);
  if (saved) {
    const raw = JSON.parse(saved);
    if (raw?.format === 'curve-loom-ribbon-bundle/1') {
      restoreBundle(raw, '本机自动保存的带材工程').catch((err) => log(`冷开恢复失败：${err.message}`, 'error'));
    }
  }
} catch { /* no storage */ }

log('带材工作台已就绪：先载入真实普通工程与工作单，或打开/保存带材工程。');
