// What surrounds an isolated structure: the body outline (from density) and the
// bones (from the labels), as coarse masks for surface.js.

export const BONES = /^(vertebrae|rib|hip|femur|humerus|scapula|clavicula)_|^(sacrum|sternum|skull|costal_cartilages)$/;

// Sample the whole volume every `step` voxels into a box with an empty border.
function sample(volume, step, inside) {
  const counts = volume.dimensions.map((n, a) => Math.ceil(n / step[a]));
  const dimensions = counts.map((n) => n + 2);
  const [w, h] = dimensions;
  const data = new Uint8Array(w * h * dimensions[2]);
  for (let k = 0; k < counts[2]; k++) {
    for (let j = 0; j < counts[1]; j++) {
      for (let i = 0; i < counts[0]; i++) {
        if (inside(i * step[0], j * step[1], k * step[2])) data[(k + 1) * w * h + (j + 1) * w + i + 1] = 1;
      }
    }
  }
  return { data, dimensions, offset: step.map((s) => -s), step };
}

// Voxels to skip so that neighbouring samples are about `mm` apart.
const stepFor = (volume, mm) => volume.spacing.map((s) => Math.max(1, Math.round(mm / s)));

// `slices` holds the label values of each volume slice. `skip` holds the labels
// that are drawn separately.
export function boneMask(volume, slices, names, skip) {
  const bone = new Uint8Array(256);
  for (const [label, name] of Object.entries(names)) if (!skip.has(+label) && BONES.test(name)) bone[label] = 1;
  const width = volume.dimensions[0];
  return sample(volume, stepFor(volume, 1.5), (i, j, k) => bone[slices[k][j * width + i]]);
}

export function bodyMask(volume) {
  const { voxelManager } = volume;
  const mask = sample(volume, stepFor(volume, 3), (i, j, k) => voxelManager.getAtIJK(i, j, k) > -300);
  keepLargest(mask);
  fillSlices(mask);
  return mask;
}

// Drop everything not connected to the largest piece (table, tubes, clothing).
// The empty border means neighbours never fall outside the box.
function keepLargest({ data, dimensions: [w, h] }) {
  const steps = [1, -1, w, -w, w * h, -w * h];
  const queue = new Int32Array(data.length);
  let best = [0, 0];
  const flood = (seed, from, to) => {
    let end = 0;
    data[seed] = to;
    queue[end++] = seed;
    for (let q = 0; q < end; q++) {
      for (const s of steps) {
        const n = queue[q] + s;
        if (data[n] === from) {
          data[n] = to;
          queue[end++] = n;
        }
      }
    }
    return end;
  };
  for (let p = 0; p < data.length; p++) {
    if (data[p] !== 1) continue;
    const size = flood(p, 1, 2);
    if (size > best[0]) best = [size, p];
  }
  if (best[0]) flood(best[1], 2, 1);
  for (let p = 0; p < data.length; p++) if (data[p] === 2) data[p] = 0;
}

// Fill lungs, bowel gas and other air enclosed in each slice, so that only the
// outside of the body is drawn.
function fillSlices({ data, dimensions: [w, h, d] }) {
  const queue = new Int32Array(w * h);
  for (let k = 1; k < d - 1; k++) {
    const slice = data.subarray(k * w * h, (k + 1) * w * h);
    let end = 0;
    const visit = (p) => {
      if (slice[p] === 0) {
        slice[p] = 2;
        queue[end++] = p;
      }
    };
    visit(0);
    for (let q = 0; q < end; q++) {
      const p = queue[q];
      const x = p % w;
      if (x > 0) visit(p - 1);
      if (x < w - 1) visit(p + 1);
      if (p >= w) visit(p - w);
      if (p < w * (h - 1)) visit(p + w);
    }
    for (let p = 0; p < slice.length; p++) slice[p] = slice[p] === 2 ? 0 : 1;
  }
}
