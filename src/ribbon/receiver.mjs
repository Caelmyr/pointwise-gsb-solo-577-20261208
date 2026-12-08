// Independent receiver page controller. It only accepts an entity file and the
// receiver's CURRENT work order file; every verdict is recomputed by
// verifyRibbonEntity from the embedded ordinary project and the real triangles.
// Rejected inputs never wipe the last accepted piece's canvas / bytes.

import { verifyRibbonEntity } from './geometry.mjs';
import { drawEntityCanvas, drawSectionCanvas } from './render.mjs';
import { download, canvasPNG } from '../io/index.mjs';

const $ = (id) => document.getElementById(id);

const state = {
  entityText: null,
  entityName: '',
  woText: null,
  woName: '',
  currentView: null,   // {entity, report, entityText, name} currently painted
  retained: null,      // last accepted (source+mesh+mfg OK) view
  lastInstallable: null,
};

function readFileText(file) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(r.error ?? new Error('文件读取失败'));
    r.readAsText(file);
  });
}

function setStatus(text, kind = '') {
  const el = $('rc-status');
  el.textContent = text;
  el.className = `rc-status ${kind}`;
}

function setBadge(el, text, kind) {
  el.textContent = text;
  el.className = `badge badge-${kind}`;
}

function pointTable(report) {
  const s = report.install;
  if (!s || !s.checks || !s.checks.length) return '<p class="hint">无截点数据。</p>';
  const rows = s.checks.map((c, i) => `<tr class="${c.ok ? 'rl-pt-ok' : 'rl-pt-bad'}">
    <td>#${i}</td><td>${c.point.map((x) => x.toFixed(5)).join(', ')}</td>
    <td>${c.w.toFixed(6)} / ${c.wLimit}</td><td>${c.h.toFixed(6)} / ${c.hLimit}</td>
    <td>${c.ok ? '净空内' : '越限'}</td></tr>`).join('');
  return `<table class="rl-pt-table"><thead><tr><th>交点</th><th>实际三维点 (mm)</th><th>宽向 w / 半净宽</th><th>厚向 h / 半净厚</th><th>判定</th></tr></thead><tbody>${rows}</tbody></table>`;
}

function reportText(report, entityName, woName) {
  const m = report.manufacturing || {};
  const s = report.install || {};
  const mesh = report.mesh || {};
  return [
    `实体文件: ${entityName}`,
    `当前工作单: ${woName}（接收者输入；未使用实体内嵌工单覆盖）`,
    `格式: ${report.entity?.format ?? '?'} / role=${report.entity?.role ?? '?'}`,
    `源重放: ${report.wire ? `instance=${report.wire.meta.instanceId} path=${report.wire.meta.pathId} 矩阵=[${report.wire.meta.matrix.join(', ')}]` : '失败'}`,
    `采样身份: ${report.wire ? `4 段 x t=j/24 = ${report.wire.meta.stations ?? 96} 站；lineage=${report.wire.meta.lineage.map((l) => `${l.segmentId}(${l.root})`).join(' ')}` : '-'}`,
    `网格: ${mesh.vertexCount ?? '-'} 顶点 / ${mesh.faceCount ?? '-'} 面 / ${mesh.edgeCount ?? '-'} 无向边；正体积=${mesh.signedVolume?.toExponential(6) ?? '-'}；最小面面积=${mesh.minFaceArea?.toExponential(4) ?? '-'}`,
    m.maxRate != null ? `roll: max=${m.maxRate.toFixed(12)} /mm @段${m.maxSegment}（含95→0）；限=${m.limit} 容差=${m.tolerance}；制造合规=${m.compliant}` : 'roll: 未计算',
    s.edgeCount != null ? `槽切: 站${s.station}；截边=${s.edgeCount}；max|w|=${s.maxW?.toFixed(12)} / 半宽 ${s.halfWidth}；max|h|=${s.maxH?.toFixed(12)} / 半厚 ${s.halfGap}；可安装=${s.fits}` : '槽切: 未计算',
    `总判定: accepted=${report.accepted}；installable=${report.installable}`,
    ...(report.rejectReasons || []).map((x) => `拒绝/异常: ${x}`),
  ].join('\n');
}

function paintView(view) {
  state.currentView = view;
  drawEntityCanvas($('rc-entity-canvas'), view.entity);
  if (view.report.install && view.report.install.edgeCount != null) {
    drawSectionCanvas($('rc-section-canvas'), view.report.install);
  }
  $('rc-entity-title').textContent = view.entity.label ?? view.entity.role ?? '实际实体';
  $('rc-entity-caption').textContent = `正在显示：${view.name}（${view.entity.role}）。画布由所送实体的实际顶点/面现场渲染。`;
  $('rc-dl-entity').disabled = false;
  $('rc-dl-png').disabled = false;
  $('rc-dl-section').disabled = false;
  $('rc-points').innerHTML = pointTable(view.report);
  $('rc-report').textContent = reportText(view.report, view.name, state.woName || '当前工作单');
}

function paintRetentionOnly(reason) {
  // Rejected input: keep the last accepted piece exactly on screen.
  if (state.retained) {
    paintView(state.retained);
    $('rc-entity-caption').textContent = `当前文件被拒绝（${reason}）；画布与下载保留上一已接受实件：${state.retained.name}。`;
  } else {
    $('rc-report').textContent = `当前文件被拒绝，且尚无已接受保留件：\n${reason}`;
    $('rc-points').innerHTML = '';
  }
}

async function runVerification() {
  if (!state.entityText) { setStatus('请先选择实体 JSON 文件。', 'error'); return; }
  if (!state.woText) { setStatus('请先选择本次工作单 JSON 文件。', 'error'); return; }
  let entity;
  let woObj;
  try {
    entity = JSON.parse(state.entityText);
  } catch (e) {
    setStatus(`实体 JSON 解析失败：${e.message}；保留上一合格件。`, 'error');
    $('rc-mfg').textContent = '制造状态：文件非法'; setBadge($('rc-mfg'), '文件非法', 'bad');
    paintRetentionOnly(`实体 JSON 解析失败：${e.message}`);
    return;
  }
  try {
    woObj = JSON.parse(state.woText);
  } catch (e) {
    setStatus(`工作单 JSON 解析失败：${e.message}；保留上一合格件。`, 'error');
    paintRetentionOnly(`工作单 JSON 解析失败：${e.message}`);
    return;
  }
  let report;
  try {
    report = verifyRibbonEntity(entity, woObj);
  } catch (e) {
    setStatus(`校验器异常：${e.message}；保留上一合格件。`, 'error');
    paintRetentionOnly(`校验器异常：${e.message}`);
    return;
  }
  report.entity = entity; // for report header only

  // Badges.
  if (report.accepted) {
    const m = report.manufacturing;
    setBadge($('rc-mfg'), `制造合规 · max roll ${m.maxRate.toFixed(6)}≤${m.limit}`, 'ok');
    if (report.install.fits) {
      setBadge($('rc-install'), `槽可安装 · 厚向 ${report.install.maxH.toFixed(5)}≤${report.install.halfGap}`, 'ok');
      setStatus(`独立复核通过：来源/384·768/96 段 roll 全部合格，且当前工单槽逐交点净空通过 → 可安装。`, 'ok');
    } else {
      setBadge($('rc-install'), `槽受挡 · 厚向 ${report.install.maxH.toFixed(5)}>${report.install.halfGap}`, 'blocked');
      setStatus(`制造合规但指定槽不可安装：${report.rejectReasons.length ? '' : ''}厚向/宽向截点越限（见下表与截面图）。明确拒绝安装；该件仍是真实制造合规件，画布与字节保留。`, 'warn');
    }
    const view = { entity, report, entityText: state.entityText, name: state.entityName };
    state.retained = view;
    if (report.install.fits) state.lastInstallable = view;
    setBadge($('rc-retain'), `保留件：${state.entityName}`, 'ok');
    $('rc-show-retained').disabled = !state.lastInstallable;
    paintView(view);
  } else {
    setBadge($('rc-mfg'), `拒绝 · ${report.rejectReasons.length} 项问题`, 'bad');
    setBadge($('rc-install'), '槽安装：不进入', 'pending');
    setBadge($('rc-retain'), state.retained ? `保留：${state.retained.name}` : '无保留件', state.retained ? 'ok' : 'bad');
    setStatus(`实体被拒绝，不视为安装成功，也不覆盖保留件：\n· ${report.rejectReasons.join('\n· ')}`, 'error');
    $('rc-status').style.whiteSpace = 'pre-line';
    paintRetentionOnly(report.rejectReasons.join('；'));
    // Still surface the recomputed numbers in the report when available.
    if (report.roll) {
      $('rc-report').textContent = reportText(report, state.entityName, state.woName) +
        `\n\n拒绝原因:\n· ${report.rejectReasons.join('\n· ')}`;
    }
  }
}

$('rc-entity').addEventListener('change', async (e) => {
  const file = e.target.files?.[0];
  e.target.value = '';
  if (!file) return;
  state.entityName = file.name;
  state.entityText = await readFileText(file);
  setStatus(`已选择实体：${file.name}；${state.woText ? '开始独立校验…' : '等待工作单。'}`);
  if (state.woText) runVerification();
});

$('rc-wo').addEventListener('change', async (e) => {
  const file = e.target.files?.[0];
  e.target.value = '';
  if (!file) return;
  state.woName = file.name;
  state.woText = await readFileText(file);
  setStatus(`已选择当前工作单：${file.name}；${state.entityText ? '用它重新切真实三角…' : '等待实体。'}`);
  if (state.entityText) runVerification();
});

$('rc-verify').addEventListener('click', runVerification);

$('rc-show-retained').addEventListener('click', () => {
  if (state.lastInstallable) {
    paintView(state.lastInstallable);
    setStatus(`已切回保留的可入槽件：${state.lastInstallable.name}（其画布与下载字节保持原样）。`, 'ok');
  }
});

$('rc-dl-entity').addEventListener('click', () => {
  const view = state.currentView || state.retained;
  if (!view) return;
  download(view.entity.role ? `${view.entity.role}.entity.json` : 'received-ribbon.entity.json', view.entityText, 'application/json');
});
$('rc-dl-png').addEventListener('click', async () => {
  try {
    const blob = await canvasPNG($('rc-entity-canvas'));
    download('receiver-entity.png', blob, 'image/png');
  } catch (e) { setStatus(`实体 PNG 导出失败：${e.message}`, 'error'); }
});
$('rc-dl-section').addEventListener('click', async () => {
  try {
    const blob = await canvasPNG($('rc-section-canvas'));
    download('receiver-slot-section.png', blob, 'image/png');
  } catch (e) { setStatus(`截面 PNG 导出失败：${e.message}`, 'error'); }
});

// Initial blank section canvas frame so the page never looks broken.
try {
  const c = $('rc-section-canvas');
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#fbfcfe'; ctx.fillRect(0, 0, c.width, c.height);
  ctx.fillStyle = '#9aa3b2'; ctx.font = '16px ui-sans-serif, system-ui';
  ctx.textAlign = 'center';
  ctx.fillText('选择实体 + 本次工作单后，这里显示真实截线', c.width / 2, c.height / 2);
} catch { /* canvas unavailable */ }
