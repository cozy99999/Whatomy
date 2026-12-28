import { scanFiles } from './scan.js';
import * as viewer from './viewer.js';
import { initLabels, setSeries } from './labels.js';
import { initGizmo } from './gizmo.js';

const $ = (sel) => document.querySelector(sel);
const grid = $('#grid');
const elements = Object.fromEntries(
  [...document.querySelectorAll('.pane')].map((p) => [p.dataset.id, p.querySelector('.viewport')]),
);
const status = (text) => ($('#status').textContent = text);
initLabels(elements);
const ready = viewer.initViewer();
ready.catch((e) => status(`Could not start the viewer: ${e.message}`));

async function openFiles(files) {
  if (!files.length) return;
  await ready;
  setSeries(null);
  viewer.clearStudy();
  grid.className = 'empty';
  $('#series-list').replaceChildren();
  const { series, skipped } = await scanFiles(files, (i, n) => status(`Scanning ${i}/${n}…`));
  if (!series.length) return status('No DICOM images found.');
  for (const s of series) {
    const li = document.createElement('li');
    const title = document.createElement('span');
    title.textContent = `${s.number}. ${s.description}`;
    const detail = document.createElement('small');
    detail.textContent = `${s.modality} · ${s.count} img · ${s.size}${s.isVolume ? ' · 3D' : ''}`;
    li.append(title, detail);
    li.onclick = () => select(s, li);
    s.element = li;
    $('#series-list').append(li);
  }
  status(`${series.length} series found (${skipped} non-image files skipped).`);
  // Start with the largest volume, which is normally the main acquisition.
  const volumes = series.filter((s) => s.isVolume).sort((a, b) => b.count - a.count);
  const first = volumes[0] || series[0];
  await select(first, first.element);
}

async function select(series, li) {
  document.querySelectorAll('#series-list li').forEach((el) => el.classList.toggle('active', el === li));
  grid.className = series.isVolume ? '' : 'single';
  document.querySelectorAll('.pane').forEach((p) => p.classList.remove('max'));
  document.querySelectorAll('.mpr-only').forEach((el) => (el.hidden = !series.isVolume));
  if (!series.isVolume && $('[data-tool="Crosshairs"]').classList.contains('active')) pickTool('WindowLevel');
  $('#slab-mode').value = 'off';
  $('#window-preset').value = '';
  $('#clip-3d').value = 0;
  $('#shift-3d').value = 0;
  setSeries(null);
  status('Loading…');
  const label = `${series.number}. ${series.description}`;
  try {
    const current = await viewer.showSeries(series, elements, status);
    if (!current) return;
    if (series.isVolume) viewer.setPreset3D($('#preset-3d').value, 0);
    setSeries(series.isVolume ? { series, ...viewer.volumeView() } : null);
    status(label);
  } catch (e) {
    console.error(e);
    status(`Could not display this series: ${e.message || e}`);
  }
}

function pickTool(name) {
  document.querySelectorAll('#tools button').forEach((b) => b.classList.toggle('active', b.dataset.tool === name));
  viewer.setActiveTool(name);
}

$('#tools').onclick = (e) => e.target.dataset.tool && pickTool(e.target.dataset.tool);
for (const id of ['#folder-input', '#file-input']) {
  $(id).onchange = (e) => {
    openFiles([...e.target.files]);
    e.target.value = '';
  };
}
$('#window-preset').onchange = (e) => viewer.setWindow(e.target.value);
const applySlab = () => {
  $('#slab-out').textContent = `${$('#slab-size').value} mm`;
  viewer.setSlab($('#slab-mode').value, Number($('#slab-size').value));
};
$('#slab-mode').onchange = applySlab;
$('#slab-size').oninput = applySlab;
const applyClip = () => viewer.setClip(Number($('#clip-axis').value), Number($('#clip-3d').value));
$('#clip-axis').onchange = applyClip;
$('#clip-3d').oninput = applyClip;
$('#preset-3d').onchange = (e) => viewer.setPreset3D(e.target.value, Number($('#shift-3d').value));
$('#shift-3d').oninput = (e) => viewer.setShift3D(Number(e.target.value));
initGizmo($('#gizmo'), elements.volume3d);
$('#reset-3d').onclick = viewer.resetOrientation;
$('#reset').onclick = () => {
  $('#slab-mode').value = 'off';
  $('#window-preset').value = '';
  $('#clip-3d').value = 0;
  $('#shift-3d').value = 0;
  viewer.setSlab('off');
  viewer.setClip(1, 0);
  viewer.setShift3D(0);
  viewer.resetViews();
};
$('#clear-marks').onclick = viewer.clearMeasurements;

// Double-click a pane to enlarge it; double-click again to restore.
document.querySelectorAll('.pane.mpr .viewport').forEach((el) => {
  el.ondblclick = () => {
    const pane = el.parentElement;
    const max = !pane.classList.contains('max');
    document.querySelectorAll('.pane').forEach((p) => p.classList.remove('max'));
    pane.classList.toggle('max', max);
    grid.classList.toggle('maximized', max);
    requestAnimationFrame(viewer.resize);
  };
});
document.querySelectorAll('.viewport').forEach((el) => (el.oncontextmenu = (e) => e.preventDefault()));
new ResizeObserver(() => viewer.resize()).observe(grid);

// Drag and drop of files or whole folders.
async function filesFromEntry(entry) {
  if (entry.isFile) return [await new Promise((res, rej) => entry.file(res, rej))];
  const reader = entry.createReader();
  const out = [];
  for (;;) {
    const batch = await new Promise((res, rej) => reader.readEntries(res, rej));
    if (!batch.length) return out;
    for (const child of batch) out.push(...(await filesFromEntry(child)));
  }
}
addEventListener('dragover', (e) => {
  e.preventDefault();
  grid.classList.add('dragging');
});
addEventListener('dragleave', (e) => !e.relatedTarget && grid.classList.remove('dragging'));
addEventListener('drop', async (e) => {
  e.preventDefault();
  grid.classList.remove('dragging');
  const entries = [...e.dataTransfer.items].map((i) => i.webkitGetAsEntry?.()).filter(Boolean);
  openFiles((await Promise.all(entries.map(filesFromEntry))).flat());
});
