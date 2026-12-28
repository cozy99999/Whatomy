// Cornerstone3D setup: MPR + 3D volume view, or a plain image stack.
import {
  init as coreInit, RenderingEngine, Enums, volumeLoader, setVolumesForViewports,
  cache, utilities as csUtils,
} from '@cornerstonejs/core';
import * as tools from '@cornerstonejs/tools';
import dicomImageLoader from '@cornerstonejs/dicom-image-loader';
import { utilities as metadataUtils } from '@cornerstonejs/metadata';
import vtkMath from '@kitware/vtk.js/Common/Core/Math';
import vtkPlane from '@kitware/vtk.js/Common/DataModel/Plane';
import { buildSurface } from './surface.js';

const {
  ToolGroupManager, WindowLevelTool, PanTool, ZoomTool, StackScrollTool, CrosshairsTool,
  LengthTool, AngleTool, ProbeTool, EllipticalROITool, TrackballRotateTool,
} = tools;
const { MouseBindings } = tools.Enums;
const { ViewportType, OrientationAxis, BlendModes, Events } = Enums;

const ENGINE = 'engine';
const MPR = ['axial', 'sagittal', 'coronal'];
const COLORS = { axial: 'rgb(255,90,90)', sagittal: 'rgb(255,220,80)', coronal: 'rgb(90,220,120)', stack: 'rgb(90,180,255)' };
const MEASURE = [LengthTool, AngleTool, ProbeTool, EllipticalROITool];
const SELECTABLE = [WindowLevelTool, PanTool, ZoomTool, CrosshairsTool, ...MEASURE];

let engine;
let activeTool = WindowLevelTool.toolName;
let mode = null; // 'volume' | 'stack'
let loadToken = 0;
let opacityNodes;
let colorNodes;
const imageIds = new Map(); // File -> imageId
let shownIds = []; // image ids of the displayed series, in its slice order
let shownVolume = null;
let initialRange = null; // the scan's own window, restored by Reset
let surfaces = []; // surface actors shown in the 3D view instead of the CT

export async function initViewer() {
  await coreInit();
  dicomImageLoader.init();
  await tools.init();
  for (const tool of [...SELECTABLE, StackScrollTool, RotateTool]) tools.addTool(tool);
}

export function clearStudy() {
  loadToken++;
  teardown();
  imageIds.clear();
  dicomImageLoader.wadouri.fileManager.purge();
  dicomImageLoader.wadouri.dataSetCacheManager.purge();
  metadataUtils.clearCacheData();
}

function teardown() {
  for (const id of ['mpr', '3d', 'stack']) ToolGroupManager.destroyToolGroup(id);
  tools.annotation.state.removeAllAnnotations();
  tools.segmentation.removeAllSegmentationRepresentations();
  tools.segmentation.removeAllSegmentations();
  shownVolume = null;
  surfaces = [];
  engine?.destroy();
  engine = null;
  cache.purgeCache();
  mode = null;
}

async function register(series, onStatus) {
  const ids = [];
  let done = 0;
  for (const slice of series.slices) {
    let id = imageIds.get(slice.file);
    if (!id) {
      id = dicomImageLoader.wadouri.fileManager.add(slice.file);
      await dicomImageLoader.prefetchPart10Instance(id, await slice.file.arrayBuffer());
      imageIds.set(slice.file, id);
    }
    if (slice.frames > 1) for (let f = 1; f <= slice.frames; f++) ids.push(`${id}?frame=${f}`);
    else ids.push(id);
    if (++done % 20 === 0) onStatus(`Reading ${done}/${series.slices.length}…`);
  }
  return ids;
}

function makeToolGroup(id, viewportIds, toolClasses) {
  const group = ToolGroupManager.createToolGroup(id);
  for (const tool of toolClasses) {
    if (tool === CrosshairsTool) {
      group.addTool(tool.toolName, {
        getReferenceLineColor: (vp) => COLORS[vp],
        getReferenceLineControllable: () => true,
        getReferenceLineDraggableRotatable: () => true,
        getReferenceLineSlabThicknessControlsOn: () => false,
      });
    } else group.addTool(tool.toolName);
  }
  for (const vp of viewportIds) group.addViewport(vp, ENGINE);
  return group;
}

function applyBindings() {
  for (const id of ['mpr', 'stack']) {
    const group = ToolGroupManager.getToolGroup(id);
    if (!group) continue;
    const fixed = {
      [PanTool.toolName]: [{ mouseButton: MouseBindings.Auxiliary }],
      [ZoomTool.toolName]: [{ mouseButton: MouseBindings.Secondary }],
    };
    for (const { toolName } of SELECTABLE) {
      if (!group.hasTool(toolName)) continue;
      group.setToolPassive(toolName, { removeAllBindings: true });
      const bindings = [...(fixed[toolName] || [])];
      if (toolName === activeTool) bindings.push({ mouseButton: MouseBindings.Primary });
      if (bindings.length) group.setToolActive(toolName, { bindings });
      else if (toolName === CrosshairsTool.toolName) group.setToolDisabled(toolName);
    }
    group.setToolActive(StackScrollTool.toolName, { bindings: [{ mouseButton: MouseBindings.Wheel }] });
  }
}

export function setActiveTool(name) {
  activeTool = name;
  applyBindings();
  engine?.render();
}

export async function showSeries(series, elements, onStatus) {
  const token = ++loadToken;
  teardown();
  const ids = await register(series, onStatus);
  if (token !== loadToken) return false;
  shownIds = ids;
  engine = new RenderingEngine(ENGINE);
  if (series.isVolume) await showVolume(ids, elements, onStatus, token);
  else await showStack(ids, elements.stack);
  if (token !== loadToken) return false;
  applyBindings();
  engine.render();
  return true;
}

async function showStack(ids, element) {
  mode = 'stack';
  engine.enableElement({ viewportId: 'stack', type: ViewportType.STACK, element });
  makeToolGroup('stack', ['stack'], [WindowLevelTool, PanTool, ZoomTool, StackScrollTool, ...MEASURE]);
  await engine.getViewport('stack').setStack(ids, Math.floor(ids.length / 2));
}

async function showVolume(ids, elements, onStatus, token) {
  mode = 'volume';
  const orientations = [OrientationAxis.AXIAL, OrientationAxis.SAGITTAL, OrientationAxis.CORONAL];
  engine.setViewports([
    ...MPR.map((id, i) => ({
      viewportId: id,
      type: ViewportType.ORTHOGRAPHIC,
      element: elements[id],
      defaultOptions: { orientation: orientations[i] },
    })),
    {
      viewportId: 'volume3d',
      type: ViewportType.VOLUME_3D,
      element: elements.volume3d,
      defaultOptions: { orientation: OrientationAxis.CORONAL, background: [0, 0, 0] },
    },
  ]);
  makeToolGroup('mpr', MPR, [...SELECTABLE, StackScrollTool]);
  const group3d = makeToolGroup('3d', ['volume3d'], [RotateTool, PanTool, ZoomTool]);
  group3d.setToolActive(TrackballRotateTool.toolName, { bindings: [{ mouseButton: MouseBindings.Primary }] });
  group3d.setToolActive(PanTool.toolName, { bindings: [{ mouseButton: MouseBindings.Auxiliary }] });
  group3d.setToolActive(ZoomTool.toolName, {
    bindings: [{ mouseButton: MouseBindings.Secondary }, { mouseButton: MouseBindings.Wheel }],
  });

  const volumeId = `cornerstoneStreamingImageVolume:ct-${token}`;
  const volume = await volumeLoader.createAndCacheVolume(volumeId, { imageIds: ids });
  if (token !== loadToken) return;
  onStatus('Building volume…');
  volume.load();
  shownVolume = volume;
  await setVolumesForViewports(engine, [{ volumeId }], [...MPR, 'volume3d']);
  if (token !== loadToken) return;
  initialRange = engine.getViewport(MPR[0]).getProperties().voiRange;
  // Finer ray sampling than the default, to avoid grainy bone surfaces.
  const mapper = volumeActor().getMapper();
  mapper.setSampleDistance(mapper.getSampleDistance() / 2);
  mapper.setMaximumSamplesPerRay(4000);
  faceFront(engine.getViewport('volume3d'));
}

// Look at the patient from the front, head up, with the whole volume (or the
// surfaces shown instead of it) in view.
function faceFront(vp) {
  vp.setCamera({ viewPlaneNormal: [0, -1, 0], viewUp: [0, 0, 1] });
  vp.resetCamera();
  const all = (surfaces.length ? surfaces : [vp.getDefaultActor().actor]).map((actor) => actor.getBounds());
  const b = [0, 1, 2, 3, 4, 5].map((i) => Math[i % 2 ? 'max' : 'min'](...all.map((bounds) => bounds[i])));
  const aspect = vp.element.clientWidth / vp.element.clientHeight;
  // Turn around the middle of what is shown.
  const { focalPoint, position } = vp.getCamera();
  const center = [(b[0] + b[1]) / 2, (b[2] + b[3]) / 2, (b[4] + b[5]) / 2];
  vp.setCamera({
    focalPoint: center,
    position: position.map((p, a) => p + center[a] - focalPoint[a]),
    parallelScale: (surfaces.length ? 0.6 : 0.55) * Math.max(b[5] - b[4], (b[1] - b[0]) / aspect),
  });
  vp.getRenderer().resetCameraClippingRange();
  vp.render();
}

// A surface in patient coordinates from a mask (see surface.js).
export const makeSurface = (mask, rgb, opacity, smooth) =>
  buildSurface(shownVolume.imageData, mask, rgb, opacity, smooth);

// Replace the CT rendering in the 3D view by these surfaces; with none, show the
// scan again. The camera is left alone when `keepView` is set.
export function showSurfaces(actors, keepView) {
  if (mode !== 'volume') return;
  const vp = engine.getViewport('volume3d');
  const camera = vp.getCamera(); // adding actors would otherwise undo the zoom
  if (surfaces.length) vp.removeActors(surfaces.map((_, i) => `surface-${i}`));
  surfaces = actors;
  volumeActor().setVisibility(!surfaces.length);
  if (surfaces.length) vp.addActors(surfaces.map((actor, i) => ({ uid: `surface-${i}`, actor })));
  if (keepView) {
    vp.setCamera(camera);
    vp.getRenderer().resetCameraClippingRange();
    vp.render();
  } else faceFront(vp);
}

export const activeToolName = () => activeTool;

export const sliceImageIds = () => shownIds;
export const volumeView = () => (mode === 'volume' && shownVolume ? { engine, volume: shownVolume } : null);

// Not resetProperties(): that also strips the fill from the organ outlines.
function restoreWindow(vp) {
  if (mode === 'volume') vp.setProperties({ voiRange: initialRange });
  else vp.resetProperties();
}

export function setWindow(value) {
  for (const vp of engine?.getViewports() ?? []) {
    if (vp.id === 'volume3d') continue;
    if (value) {
      const [width, center] = value.split(',').map(Number);
      vp.setProperties({ voiRange: csUtils.windowLevel.toLowHighRange(width, center) });
    } else restoreWindow(vp);
    vp.render();
  }
}

export function setSlab(kind, thickness) {
  if (mode !== 'volume') return;
  const blend = {
    off: BlendModes.COMPOSITE,
    mip: BlendModes.MAXIMUM_INTENSITY_BLEND,
    minip: BlendModes.MINIMUM_INTENSITY_BLEND,
    avg: BlendModes.AVERAGE_INTENSITY_BLEND,
  }[kind];
  for (const id of MPR) {
    const vp = engine.getViewport(id);
    // The CT only: changing the organ overlay's blending erases its fill.
    vp.setBlendMode(blend, [vp.getDefaultActor().uid]);
    if (kind === 'off') vp.resetSlabThickness();
    else vp.setSlabThickness(thickness);
    vp.render();
  }
}

// Which patient axis dragging in the 3D view turns about (0 = X, side to side;
// 1 = Y, front to back; 2 = Z, head to foot), or null to turn freely.
let rotationAxis = null;

export function setRotationAxis(axis) {
  rotationAxis = axis;
}

// Turn the patient about one of those axes to follow a pointer that moved from
// `from` to `to` ([x, y] on screen) around `center`; dragging `size` pixels
// across the axis is half a turn.
export function turnAbout(axisIndex, from, to, center, size) {
  if (mode !== 'volume') return;
  const viewport = engine.getViewport('volume3d');
  const { viewUp, viewPlaneNormal: toViewer } = viewport.getCamera();
  const right = [0, 0, 0];
  vtkMath.cross(viewUp, toViewer, right);
  const axis = [0, 0, 0];
  axis[axisIndex] = 1;
  let turn; // how far the patient turns about the axis, in radians
  if (Math.abs(vtkMath.dot(axis, toViewer)) < 0.8) {
    // The axis lies across the screen: drag at right angles to it.
    const across = [0, 0, 0];
    vtkMath.cross(axis, toViewer, across);
    vtkMath.normalize(across);
    const drag = (to[0] - from[0]) * vtkMath.dot(across, right) + (from[1] - to[1]) * vtkMath.dot(across, viewUp);
    turn = (Math.PI * drag) / size;
  } else {
    // The axis points at the viewer: drag around the middle, like a wheel.
    const angle = ([x, y]) => Math.atan2(center[1] - y, x - center[0]);
    const delta = angle(to) - angle(from);
    turn = Math.atan2(Math.sin(delta), Math.cos(delta)) * Math.sign(vtkMath.dot(axis, toViewer));
  }
  const { clientWidth, clientHeight } = viewport.element;
  const tool = ToolGroupManager.getToolGroup('3d').getToolInstance(RotateTool.toolName);
  // The camera goes the opposite way to the patient.
  tool.rotateCamera(viewport, viewport.canvasToWorld([clientWidth / 2, clientHeight / 2]), axis, -turn);
  viewport.render();
}

class RotateTool extends TrackballRotateTool {
  _dragCallback(evt) {
    if (rotationAxis === null) return super._dragCallback(evt);
    const { element, currentPoints, lastPoints } = evt.detail;
    const center = [element.clientWidth / 2, element.clientHeight / 2];
    turnAbout(rotationAxis, lastPoints.canvas, currentPoints.canvas, center, element.clientHeight);
  }
}

// Call `listener` with the camera of the 3D view whenever it changes.
export function onCamera3D(element, listener) {
  element.addEventListener(Events.CAMERA_MODIFIED, () => {
    const camera = engine?.getViewport('volume3d')?.getCamera();
    if (camera) listener(camera);
  });
}

// Turn the 3D view back to the front, head up, and center it.
export function resetOrientation() {
  if (mode === 'volume') faceFront(engine.getViewport('volume3d'));
}

const volumeActor = () => (mode === 'volume' ? engine.getViewport('volume3d').getDefaultActor()?.actor : null);

const readNodes = (fn, width) =>
  Array.from({ length: fn.getSize() }, (_, i) => {
    const node = new Array(width);
    fn.getNodeValue(i, node);
    return node;
  });

export function setPreset3D(name, shift) {
  const actor = volumeActor();
  if (!actor) return;
  const vp = engine.getViewport('volume3d');
  // Set on the mapper: VolumeViewport3D.setBlendMode() does nothing.
  actor.getMapper().setBlendMode(name === 'CT-MIP' ? BlendModes.MAXIMUM_INTENSITY_BLEND : BlendModes.COMPOSITE);
  vp.setProperties({ preset: name });
  const property = actor.getProperty();
  opacityNodes = readNodes(property.getScalarOpacity(0), 4);
  colorNodes = readNodes(property.getRGBTransferFunction(0), 6);
  setShift3D(shift);
}

// Slide the transfer function along the HU axis: higher hides more soft material.
export function setShift3D(shift) {
  const actor = volumeActor();
  if (!actor || !opacityNodes) return;
  const property = actor.getProperty();
  const opacity = property.getScalarOpacity(0);
  opacity.removeAllPoints();
  for (const [x, y, mid, sharp] of opacityNodes) opacity.addPointLong(x + shift, y, mid, sharp);
  const color = property.getRGBTransferFunction(0);
  color.removeAllPoints();
  for (const [x, r, g, b, mid, sharp] of colorNodes) color.addRGBPointLong(x + shift, r, g, b, mid, sharp);
  engine.getViewport('volume3d').render();
}

// axis: 0 = side, 1 = front, 2 = top (patient LPS coordinates).
export function setClip(axis, percent) {
  const actor = volumeActor();
  if (!actor) return;
  const mapper = actor.getMapper();
  mapper.removeAllClippingPlanes();
  if (percent > 0) {
    const b = actor.getBounds();
    const origin = [(b[0] + b[1]) / 2, (b[2] + b[3]) / 2, (b[4] + b[5]) / 2];
    const normal = [0, 0, 0];
    const fromMax = axis === 2;
    const length = b[2 * axis + 1] - b[2 * axis];
    origin[axis] = fromMax ? b[2 * axis + 1] - (length * percent) / 100 : b[2 * axis] + (length * percent) / 100;
    normal[axis] = fromMax ? -1 : 1;
    mapper.addClippingPlane(vtkPlane.newInstance({ origin, normal }));
  }
  engine.getViewport('volume3d').render();
}

export function resetViews() {
  for (const vp of engine?.getViewports() ?? []) {
    if (vp.id === 'volume3d') faceFront(vp);
    else {
      vp.resetCamera();
      restoreWindow(vp);
    }
  }
  const crosshairs = ToolGroupManager.getToolGroup('mpr')?.getToolInstance(CrosshairsTool.toolName);
  crosshairs?.resetCrosshairs?.();
  engine?.render();
}

export function clearMeasurements() {
  tools.annotation.state.removeAllAnnotations();
  engine?.render();
}

export function resize() {
  engine?.resize(true, true);
}
