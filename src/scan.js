// Read DICOM headers and group files into displayable series.
import dicomParser from 'dicom-parser';

// Most headers fit well within this; fall back to the whole file if not.
const HEADER_BYTES = 256 * 1024;

async function readHeader(file) {
  const parse = async (blob) =>
    dicomParser.parseDicom(new Uint8Array(await blob.arrayBuffer()), { untilTag: 'x7fe00010' });
  if (file.size > HEADER_BYTES) {
    try {
      const ds = await parse(file.slice(0, HEADER_BYTES));
      if (ds.uint16('x00280010') && ds.elements.x7fe00010) return ds;
    } catch { /* header longer than the slice */ }
  }
  return parse(file);
}

const numbers = (s) => (s ? s.split('\\').map(Number) : null);

function sliceInfo(file, ds) {
  const rows = ds.uint16('x00280010');
  const cols = ds.uint16('x00280011');
  if (!rows || !cols) return null; // reports, DICOMDIR, etc. carry no image
  return {
    file,
    rows,
    cols,
    frames: parseInt(ds.string('x00280008') || '1', 10),
    seriesUID: ds.string('x0020000e') || 'unknown',
    seriesNumber: ds.intString('x00200011') ?? 0,
    instance: ds.intString('x00200013') ?? 0,
    description: ds.string('x0008103e') || '',
    modality: ds.string('x00080060') || '',
    imageType: ds.string('x00080008') || '',
    orientation: numbers(ds.string('x00200037')),
    position: numbers(ds.string('x00200032')),
  };
}

function normalOf(o) {
  return [
    o[1] * o[5] - o[2] * o[4],
    o[2] * o[3] - o[0] * o[5],
    o[0] * o[4] - o[1] * o[3],
  ];
}

function buildSeries(key, slices) {
  const first = slices[0];
  let isVolume = false;
  if (
    slices.length >= 3 &&
    !first.imageType.includes('LOCALIZER') &&
    slices.every((s) => s.orientation?.length === 6 && s.position?.length === 3 && s.frames === 1)
  ) {
    const n = normalOf(first.orientation);
    for (const s of slices) s.depth = s.position[0] * n[0] + s.position[1] * n[1] + s.position[2] * n[2];
    slices.sort((a, b) => a.depth - b.depth);
    isVolume = new Set(slices.map((s) => s.depth.toFixed(3))).size === slices.length;
  }
  if (!isVolume) slices.sort((a, b) => a.instance - b.instance);
  return {
    key,
    number: first.seriesNumber,
    description: first.description || first.imageType.split('\\').slice(2).join(' ') || 'Series',
    modality: first.modality,
    size: `${first.cols}×${first.rows}`,
    count: slices.reduce((n, s) => n + s.frames, 0),
    isVolume,
    slices,
  };
}

export async function scanFiles(files, onProgress) {
  const groups = new Map();
  let skipped = 0;
  for (let i = 0; i < files.length; i++) {
    try {
      const info = sliceInfo(files[i], await readHeader(files[i]));
      if (info) {
        // One series can mix sizes or orientations (e.g. scouts); keep them apart.
        const key = [info.seriesUID, info.rows, info.cols, info.orientation?.map((v) => v.toFixed(3))].join('|');
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(info);
      } else skipped++;
    } catch {
      skipped++;
    }
    if (i % 25 === 0) onProgress?.(i + 1, files.length);
  }
  const series = [...groups].map(([key, slices]) => buildSeries(key, slices));
  series.sort((a, b) => a.number - b.number);
  return { series, skipped };
}
