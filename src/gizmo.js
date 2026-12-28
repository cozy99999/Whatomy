// XYZ rotation handle for the 3D view, as in CAD programs: a ring and an arrow
// per patient axis, turning with the view. Drag one to turn about that axis;
// click it to lock dragging in the view to that axis, and again to unlock.
import * as viewer from './viewer.js';

const AXES = [
  { name: 'X', color: '#ff5a5a', title: 'X: patient right to left' },
  { name: 'Y', color: '#5adc78', title: 'Y: patient front to back' },
  { name: 'Z', color: '#5ab4ff', title: 'Z: patient feet to head' },
];
const RING = 38;
const ARROW = 48;
const SLANT = 0.4;
const SIZE = 150; // pixels of dragging for half a turn

const make = (tag, attributes, parent) => {
  const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value);
  parent.append(node);
  return node;
};

export function initGizmo(svg, viewElement) {
  let locked = null;
  let drag = null;

  const parts = AXES.map(({ name, color, title }, axis) => {
    const group = make('g', { stroke: color, fill: 'none', 'data-axis': axis }, svg);
    make('title', {}, group).textContent = `${title}. Drag to rotate; click to lock.`;
    const part = {
      group,
      back: make('path', { class: 'back' }, group),
      front: make('path', { class: 'front' }, group),
      shaft: make('line', { class: 'front', x1: 0, y1: 0 }, group),
      letter: make('text', { fill: color, stroke: 'none' }, group),
      hit: make('path', { class: 'hit' }, group),
    };
    part.letter.textContent = name;
    return part;
  });

  viewer.onCamera3D(viewElement, ({ viewUp: up, viewPlaneNormal: n }) => {
    const right = [up[1] * n[2] - up[2] * n[1], up[2] * n[0] - up[0] * n[2], up[0] * n[1] - up[1] * n[0]];
    parts.forEach(({ front, back, shaft, letter, hit }, axis) => {
      // A patient axis as seen on screen: [rightwards, downwards, towards the viewer].
      // Depth is slanted up and to the right, so that in the front, side and top
      // views no ring collapses to a line and no arrow hides behind the middle.
      const seen = (a) => [right[a] - SLANT * n[a], -up[a] + SLANT * n[a], n[a]];
      const u = seen((axis + 1) % 3);
      const v = seen((axis + 2) % 3);
      const ring = Array.from({ length: 49 }, (_, i) => {
        const t = (i * Math.PI) / 24;
        return u.map((value, k) => RING * (value * Math.cos(t) + v[k] * Math.sin(t)));
      });
      // The half of the ring facing the viewer, or the half behind.
      const half = (near) =>
        ring.slice(1).map((p, i) => {
          const q = ring[i];
          if ((p[2] + q[2] >= -0.01) !== near) return '';
          return `M${q[0].toFixed(1)} ${q[1].toFixed(1)}L${p[0].toFixed(1)} ${p[1].toFixed(1)}`;
        }).join('');
      const tip = seen(axis);
      shaft.setAttribute('x2', tip[0] * ARROW);
      shaft.setAttribute('y2', tip[1] * ARROW);
      letter.setAttribute('x', tip[0] * (ARROW + 9));
      letter.setAttribute('y', tip[1] * (ARROW + 9));
      front.setAttribute('d', half(true));
      back.setAttribute('d', half(false));
      hit.setAttribute('d', `${half(true)}M0 0L${tip[0] * ARROW} ${tip[1] * ARROW}`);
    });
  });

  const point = (e) => [e.clientX, e.clientY];
  svg.onpointerdown = (e) => {
    const axis = e.target.closest('[data-axis]')?.dataset.axis;
    if (axis === undefined || e.button !== 0) return;
    svg.setPointerCapture(e.pointerId);
    const box = svg.getBoundingClientRect();
    const center = [box.left + box.width / 2, box.top + box.height / 2];
    drag = { axis: Number(axis), center, start: point(e), last: point(e), moved: false };
  };
  svg.onpointermove = (e) => {
    if (!drag) return;
    const to = point(e);
    // A few pixels of jitter still count as a click.
    drag.moved ||= Math.hypot(to[0] - drag.start[0], to[1] - drag.start[1]) > 3;
    if (!drag.moved) return;
    viewer.turnAbout(drag.axis, drag.last, to, drag.center, SIZE);
    drag.last = to;
  };
  svg.onpointerup = () => {
    if (drag && !drag.moved) {
      locked = locked === drag.axis ? null : drag.axis;
      viewer.setRotationAxis(locked);
      parts.forEach(({ group }, axis) => group.classList.toggle('locked', axis === locked));
      svg.classList.toggle('has-lock', locked !== null);
    }
    drag = null;
  };
  svg.onpointercancel = () => (drag = null);
}
