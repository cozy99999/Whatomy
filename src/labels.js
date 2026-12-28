// Organ and tissue labels: asks the local labeling service (segmentation/server.py)
// to label a CT series, draws the result on the three planes and names what is
// on screen.
import { cache, volumeLoader, Enums } from '@cornerstonejs/core';
import * as tools from '@cornerstonejs/tools';
import { sliceImageIds, makeSurface, showSurfaces, activeToolName } from './viewer.js';
import { bodyMask, boneMask, BONES } from './context.js';

const { segmentation } = tools;
const { Labelmap } = tools.Enums.SegmentationRepresentations;
const PLANES = { axial: 'Axial', sagittal: 'Sagittal', coronal: 'Coronal' };
const HEADERS = { 'X-Whatomy': '1' };
const SAMPLES = 240; // grid used to find what is in view

const $ = (sel) => document.querySelector(sel);
const surface = (mask, rgb, opacity) => makeSurface(mask, rgb, opacity, $('#smooth-3d').checked);
const results = new Map(); // series -> { names, labels } once analyzed
const running = new Map(); // series -> progress text
const errors = new Map(); // series -> message

let elements;
let current = null; // { series, engine, volume, labelVolume, selected, surfaces }
let plane = 'axial'; // the view the list describes
let counter = 0;
let requests = 0; // latest 3D drawing asked for
let frame = 0;

/* ---------- names and colors ---------- */

const SPECIAL = {
  autochthon: 'deep back muscle',
  iliac_vena: 'iliac vein',
  lung_upper_lobe: 'lung, upper lobe',
  lung_middle_lobe: 'lung, middle lobe',
  lung_lower_lobe: 'lung, lower lobe',
};

export function displayName(raw) {
  const side = /_(left|right)(?=_|$)/.exec(raw)?.[1];
  let name = raw.replace(/_(left|right)(?=_|$)/, '');
  if (name.startsWith('vertebrae_')) return `Vertebra ${name.slice(10)}`;
  if (/^rib_\d+$/.test(name)) name = `rib ${name.slice(4)}`;
  name = SPECIAL[name] || name.replaceAll('_', ' ');
  name = side ? `${side} ${name}` : name;
  return name[0].toUpperCase() + name.slice(1);
}

// Evenly spread hues, so neighbouring structures look different.
function color(i) {
  const h = (i * 137.508) % 360;
  const l = [0.6, 0.48, 0.72][i % 3];
  const a = 0.75 * Math.min(l, 1 - l);
  const f = (n) => {
    const k = (n + h / 30) % 12;
    return Math.round(255 * (l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1))));
  };
  return [f(0), f(8), f(4), 255];
}
const LUT = Array.from({ length: 256 }, (_, i) => (i ? color(i) : [0, 0, 0, 0]));
const css = (i) => `rgb(${LUT[i].slice(0, 3).join(',')})`;

// For voxels the model leaves unnamed, only density can be reported.
function densityName(hu) {
  if (hu < -500) return 'Air or gas';
  if (hu < -190) return 'Lung or air-mixed tissue';
  if (hu <= -30) return 'Fat';
  if (hu <= 100) return 'Soft tissue or fluid';
  if (hu <= 300) return 'Dense tissue or contrast';
  return 'Bone, calcium, contrast or metal';
}

/* ---------- service ---------- */

async function api(path, options = {}) {
  const res = await fetch(path, { ...options, headers: HEADERS }).catch(() => null);
  if (!res?.ok) throw new Error('The labeling service is not answering. See README, “Organ labels”.');
  return res;
}

async function identify(series) {
  if (running.has(series)) return;
  errors.delete(series);
  running.set(series, 'Sending images…');
  refresh();
  try {
    const files = series.slices.map((s) => s.file);
    const header = new TextEncoder().encode(JSON.stringify({ sizes: files.map((f) => f.size) }));
    const length = new DataView(new ArrayBuffer(4));
    length.setUint32(0, header.length, true);
    const body = new Blob([length.buffer, header, ...files]);
    const { id } = await (await api('/api/label', { method: 'POST', body })).json();
    for (;;) {
      const job = await (await api(`/api/job/${id}`)).json();
      if (job.state === 'error') throw new Error(job.error);
      if (job.state === 'done') {
        const labels = new Uint8Array(await (await api(`/api/job/${id}/labels`)).arrayBuffer());
        results.set(series, { names: job.info.names, labels });
        break;
      }
      const t = job.elapsed;
      const time = t === undefined ? '' : ` ${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`;
      running.set(series, `${job.stage}…${time}`);
      refresh();
      await new Promise((done) => setTimeout(done, 1500));
    }
  } catch (e) {
    console.error(e);
    errors.set(series, e.message);
  }
  running.delete(series);
  if (current?.series === series) draw();
  refresh();
}

/* ---------- overlay ---------- */

// Called when a series has been displayed (engine/volume), or with null.
export function setSeries(view) {
  current = view;
  if (view) Object.assign(view, { selected: new Set(), surfaces: new Map() });
  describeSelection();
  if (view && results.has(view.series)) draw();
  refresh();
}

function draw() {
  const { series, volume } = current;
  const { labels } = results.get(series);
  const id = `labels-${++counter}`;
  const labelVolume = volumeLoader.createAndCacheDerivedLabelmapVolume(volume.volumeId, { volumeId: id });
  const [width, height] = volume.dimensions;
  const size = width * height;
  // Labels arrive in the series' slice order; the volume may be stored reversed.
  const sliceOf = new Map(sliceImageIds().map((imageId, i) => [imageId, i]));
  for (const imageId of labelVolume.imageIds) {
    const image = cache.getImage(imageId);
    const i = sliceOf.get(image.referencedImageId);
    image.voxelManager.getScalarData().set(labels.subarray(i * size, (i + 1) * size));
  }
  segmentation.addSegmentations([
    { segmentationId: id, representation: { type: Labelmap, data: { volumeId: id } } },
  ]);
  current.labelVolume = labelVolume;
  current.segmentationId = id;
  applyVisibility();
  describeSelection();
}

/* ---------- chosen structures in 3D ---------- */

const nameOf = (label) => displayName(results.get(current.series).names[label]);

// The list to add from: every structure found anywhere in the scan, by name.
function fillChoices() {
  const select = $('#isolate');
  if (!current?.labelVolume) return select.replaceChildren();
  if (!current.present) {
    const seen = new Uint8Array(256);
    for (const label of results.get(current.series).labels) seen[label] = 1;
    current.present = [...seen.keys()].filter((label) => label && seen[label]);
  }
  const options = current.present
    .map((label) => new Option(`${current.selected.has(label) ? '✓ ' : ''}${nameOf(label)}`, label))
    .sort((a, b) => nameOf(+a.value).localeCompare(nameOf(+b.value), undefined, { numeric: true }));
  select.replaceChildren(new Option('Add organ…', ''), ...options);
}

const labelSlices = () => current.labelVolume.imageIds.map((id) => cache.getImage(id).voxelManager.getScalarData());

// The see-through body and skeleton around the chosen structures. Both are kept:
// the body never changes, the skeleton only when a chosen bone does.
function surroundings() {
  const { volume, selected, surfaces } = current;
  const { names } = results.get(current.series);
  if (!surfaces.has('body')) surfaces.set('body', surface(bodyMask(volume), [150, 180, 215], 0.12));
  const chosenBones = [...selected].filter((label) => BONES.test(names[label])).sort((a, b) => a - b);
  const key = `bones ${chosenBones}`;
  if (!surfaces.has(key)) {
    const mask = boneMask(volume, labelSlices(), names, selected);
    surfaces.set(key, mask.data.includes(1) ? surface(mask, [235, 228, 208], 0.3) : null);
  }
  return [surfaces.get('body'), surfaces.get(key)].filter(Boolean);
}

function structure(label) {
  if (!current.surfaces.has(label)) {
    const mask = cutOut(label);
    current.surfaces.set(label, { actor: surface(mask, LUT[label].slice(0, 3)), cutOff: mask.cutOff });
  }
  return current.surfaces.get(label);
}

// The box around one label, with an empty voxel on every side.
function cutOut(label) {
  const [width, height, depth] = current.volume.dimensions;
  const slices = labelSlices();
  const min = [width, height, depth];
  const max = [-1, -1, -1];
  slices.forEach((slice, k) => {
    for (let p = 0; p < slice.length; p++) {
      if (slice[p] !== label) continue;
      const i = p % width;
      const j = (p - i) / width;
      if (i < min[0]) min[0] = i;
      if (i > max[0]) max[0] = i;
      if (j < min[1]) min[1] = j;
      if (j > max[1]) max[1] = j;
      if (k < min[2]) min[2] = k;
      max[2] = k;
    }
  });
  const dimensions = max.map((v, a) => v - min[a] + 3);
  const offset = min.map((v) => v - 1);
  const [w, h] = dimensions;
  const data = new Uint8Array(w * h * dimensions[2]);
  for (let k = min[2]; k <= max[2]; k++) {
    for (let j = min[1]; j <= max[1]; j++) {
      for (let i = min[0]; i <= max[0]; i++) {
        if (slices[k][j * width + i] !== label) continue;
        data[(k - offset[2]) * w * h + (j - offset[1]) * w + i - offset[0]] = 1;
      }
    }
  }
  // A structure on the first or last slice probably goes on beyond the scan.
  return { data, dimensions, offset, cutOff: min[2] === 0 || max[2] === depth - 1 };
}

// What the 3D pane and the list say about the chosen structures.
function describeSelection(note = '') {
  const chosen = [...(current?.selected ?? [])];
  const pane = elements.volume3d.parentElement;
  pane.classList.toggle('isolated', chosen.length > 0);
  pane.classList.toggle('labeled', !!current?.labelVolume);
  pane.querySelector('.label').textContent =
    chosen.length === 0 ? '3D' : chosen.length === 1 ? `3D · ${nameOf(chosen[0])}` : `3D · ${chosen.length} structures`;
  fillChoices();
  $('#isolate-legend').replaceChildren(
    ...chosen.map((label) => {
      const button = document.createElement('button');
      button.title = 'Remove from the 3D view';
      button.onclick = () => toggle(label);
      const swatch = document.createElement('i');
      swatch.style.background = css(label);
      button.append(swatch, `${nameOf(label)} ×`);
      const li = document.createElement('li');
      li.append(button);
      return li;
    }),
  );
  $('#isolate-note').textContent = note;
  for (const li of $('#organ-list').children) li.classList.toggle('selected', !!current?.selected.has(+li.dataset.label));
}

// Draw the chosen structures in the 3D view, inside the body or alone, or the
// whole scan when none is chosen. `keepView` leaves rotation and zoom alone.
async function show3D(keepView) {
  const view = current;
  const request = ++requests;
  const building = [...view.selected].some((label) => !view.surfaces.has(label));
  describeSelection(building ? 'Building surface…' : '');
  // Let the note appear before the page is busy building.
  await new Promise((done) => requestAnimationFrame(() => setTimeout(done)));
  if (current !== view || request !== requests) return; // a later click takes over
  const chosen = [...view.selected];
  const parts = chosen.map(structure);
  const actors = parts.map((part) => part.actor);
  if (chosen.length && $('#in-body').checked) actors.push(...surroundings());
  showSurfaces(actors, keepView);
  const cut = chosen.filter((label, i) => parts[i].cutOff).map(nameOf);
  describeSelection(cut.length ? `${cut.join(', ')}: reaches the edge of the scan, so part may be missing.` : '');
}

// Add a structure to the 3D view, or take it out again.
function toggle(label) {
  if (!current?.labelVolume) return;
  const { selected } = current;
  const before = selected.size;
  if (!selected.delete(label)) selected.add(label);
  // Inside the body the extent does not change, so the view can stay as it is.
  show3D(before > 0 && selected.size > 0 && $('#in-body').checked);
}

function clearSelection() {
  current.selected.clear();
  show3D();
}

// Hiding takes the overlay off the views: neither the library's visibility flag
// nor a style change repainted a labelmap here.
function applyVisibility() {
  if (!current?.segmentationId) return;
  const { segmentationId } = current;
  const ids = Object.keys(PLANES);
  if ($('#show-labels').checked) {
    const representation = { segmentationId, config: { colorLUTOrIndex: LUT } };
    segmentation.addLabelmapRepresentationToViewportMap(Object.fromEntries(ids.map((vp) => [vp, [representation]])));
    segmentation.segmentationStyle.setStyle(
      { type: Labelmap },
      { renderOutline: true, outlineWidth: 2, outlineOpacity: 1, renderFill: true, fillAlpha: 0.2 },
    );
  } else {
    for (const vp of ids) segmentation.removeSegmentationRepresentation(vp, { segmentationId, type: Labelmap });
  }
  current.engine.render();
}

/* ---------- names on screen ---------- */

// The label under the pointer, or undefined outside the image.
function labelAt(vp, event) {
  if (!current?.labelVolume) return;
  const rect = elements[vp].getBoundingClientRect();
  const viewport = current.engine.getViewport(vp);
  const ijk = voxel(current.volume, viewport.canvasToWorld([event.clientX - rect.left, event.clientY - rect.top]));
  return ijk ? current.labelVolume.voxelManager.getAtIJK(...ijk) : undefined;
}

function voxel(volume, world) {
  const ijk = volume.imageData.worldToIndex(world).map(Math.round);
  return ijk.every((v, a) => v >= 0 && v < volume.dimensions[a]) ? ijk : null;
}

function hover(vp, event) {
  const tip = $('#tip');
  const rect = elements[vp].getBoundingClientRect();
  const viewport = current?.labelVolume && current.engine.getViewport(vp);
  const ijk = viewport && voxel(current.volume, viewport.canvasToWorld([event.clientX - rect.left, event.clientY - rect.top]));
  if (!ijk) return (tip.hidden = true);
  const label = current.labelVolume.voxelManager.getAtIJK(...ijk);
  const hu = Math.round(current.volume.voxelManager.getAtIJK(...ijk));
  const { names } = results.get(current.series);
  tip.textContent = label
    ? `${displayName(names[label])} · ${hu} HU`
    : `${densityName(hu)} (by density) · ${hu} HU`;
  tip.style.borderColor = label ? css(label) : '#555';
  tip.style.left = `${Math.min(event.clientX + 14, innerWidth - tip.offsetWidth - 4)}px`;
  tip.style.top = `${event.clientY + 16}px`;
  tip.hidden = false;
}

// Count the labels visible in one plane by sampling it on a grid.
function inView(vp) {
  const viewport = current.engine.getViewport(vp);
  const { clientWidth: w, clientHeight: h } = elements[vp];
  const origin = viewport.canvasToWorld([0, 0]);
  const right = viewport.canvasToWorld([w, 0]);
  const down = viewport.canvasToWorld([0, h]);
  const counts = new Map();
  for (let y = 0; y < SAMPLES; y++) {
    for (let x = 0; x < SAMPLES; x++) {
      const world = origin.map(
        (o, a) => o + ((right[a] - o) * (x + 0.5)) / SAMPLES + ((down[a] - o) * (y + 0.5)) / SAMPLES,
      );
      const ijk = voxel(current.volume, world);
      const label = ijk && current.labelVolume.voxelManager.getAtIJK(...ijk);
      if (label) counts.set(label, (counts.get(label) || 0) + 1);
    }
  }
  return [...counts].sort((a, b) => b[1] - a[1]).map(([label]) => label);
}

function updateList() {
  frame = 0;
  const list = $('#organ-list');
  if (!current?.labelVolume) return list.replaceChildren();
  const { names } = results.get(current.series);
  const found = inView(plane);
  $('#organ-title').textContent = `In the ${PLANES[plane].toLowerCase()} view (${found.length})`;
  list.replaceChildren(
    ...found.map((label) => {
      const li = document.createElement('li');
      li.dataset.label = label;
      li.title = 'Add to or remove from the 3D view';
      li.classList.toggle('selected', current.selected.has(label));
      const swatch = document.createElement('i');
      swatch.style.background = css(label);
      li.append(swatch, displayName(names[label]));
      return li;
    }),
  );
}

const scheduleList = () => (frame ||= requestAnimationFrame(updateList));

function refresh() {
  const series = current?.series;
  const eligible = !!series?.isVolume && series.modality === 'CT';
  $('#organs').hidden = !eligible;
  $('#tip').hidden = true;
  if (!eligible) return;
  const done = !!current.labelVolume;
  const busy = running.get(series);
  $('#identify').hidden = done;
  $('#identify').disabled = !!busy;
  $('#show-labels').parentElement.hidden = !done;
  $('#organ-title').hidden = !done;
  $('#organ-note').textContent =
    busy || errors.get(series) || (done ? 'Automatic labels; they can be wrong.' : 'Takes several minutes per series.');
  scheduleList();
}

export function initLabels(paneElements) {
  elements = paneElements;
  $('#identify').onclick = () => identify(current.series);
  $('#show-labels').onchange = applyVisibility;
  $('#isolate').onchange = (e) => toggle(+e.target.value);
  $('#clear-3d').onclick = clearSelection;
  $('#in-body').onchange = () => show3D(); // reframes for the new extent
  $('#smooth-3d').onchange = () => {
    current.surfaces.clear();
    show3D(true);
  };
  // pointerdown, because the list is rebuilt whenever a view changes.
  $('#organ-list').onpointerdown = (e) => {
    const label = +e.target.closest('li')?.dataset.label;
    if (label) toggle(label);
  };
  let press = null;
  let click = 0;
  for (const vp of Object.keys(PLANES)) {
    const element = elements[vp];
    const follow = () => {
      plane = vp;
      scheduleList();
    };
    // A click (not a drag) on a structure adds or removes it. It waits a moment,
    // because a double-click enlarges the pane instead.
    element.addEventListener('pointerdown', (e) => {
      clearTimeout(click);
      const clicks = ['WindowLevel', 'Pan', 'Zoom'].includes(activeToolName());
      press = e.button === 0 && clicks ? [e.clientX, e.clientY] : null;
    }, true);
    element.addEventListener('pointerup', (e) => {
      if (!press || Math.hypot(e.clientX - press[0], e.clientY - press[1]) > 4) return;
      const label = labelAt(vp, e);
      if (label) click = setTimeout(() => toggle(label), 300);
    }, true);
    element.addEventListener('dblclick', () => clearTimeout(click));
    element.addEventListener('pointerenter', follow);
    element.addEventListener('wheel', follow, { passive: true });
    element.addEventListener('pointermove', (e) => hover(vp, e));
    element.addEventListener('wheel', (e) => requestAnimationFrame(() => hover(vp, e)), { passive: true });
    element.addEventListener('pointerleave', () => ($('#tip').hidden = true));
    element.addEventListener(Enums.Events.CAMERA_MODIFIED, () => vp === plane && scheduleList());
  }
}
