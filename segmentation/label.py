"""Label one CT series with TotalSegmentator.

usage: label.py <dir of 00000.dcm, 00001.dcm, ... in slice order> <out.labels> <out.json>

Writes a uint8 label volume ordered [slice][row][column], with slices in the
order given, plus a JSON file naming the labels that occur.
"""
import json
import os
import sys
from pathlib import Path

PROJECT = Path(__file__).resolve().parent.parent
# Must be set before TotalSegmentator is imported: it holds the model files and
# the config that turns usage statistics off.
os.environ["TOTALSEG_HOME_DIR"] = str(PROJECT / ".totalsegmentator")


def load(folder):
    import nibabel as nib
    import numpy as np
    import pydicom

    slices = [pydicom.dcmread(p) for p in sorted(Path(folder).glob("*.dcm"))]
    first, last = slices[0], slices[-1]
    volume = np.stack(
        [
            (s.pixel_array.astype(np.float32) * float(s.get("RescaleSlope", 1))
             + float(s.get("RescaleIntercept", 0))).T
            for s in slices
        ],
        axis=2,
    )
    orientation = np.array(first.ImageOrientationPatient, dtype=float)
    row_spacing, col_spacing = (float(v) for v in first.PixelSpacing)
    origin = np.array(first.ImagePositionPatient, dtype=float)
    step = (np.array(last.ImagePositionPatient, dtype=float) - origin) / (len(slices) - 1)
    affine = np.eye(4)
    affine[:3, 0] = orientation[:3] * col_spacing
    affine[:3, 1] = orientation[3:] * row_spacing
    affine[:3, 2] = step
    affine[:3, 3] = origin
    affine[:2] *= -1  # DICOM is LPS, NIfTI is RAS
    return nib.Nifti1Image(np.round(volume).clip(-32768, 32767).astype(np.int16), affine)


def main(folder, labels_path, info_path):
    import numpy as np
    import torch
    from totalsegmentator.map_to_binary import class_map
    from totalsegmentator.python_api import totalsegmentator

    print("STAGE Reading images", flush=True)
    image = load(folder)
    device = "mps" if torch.backends.mps.is_available() else "gpu" if torch.cuda.is_available() else "cpu"
    print(f"STAGE Running the model ({device})", flush=True)
    result = totalsegmentator(image, None, ml=True, task="total", device=device)
    labels = np.asarray(result.dataobj).astype(np.uint8)
    if labels.shape != image.shape:
        raise RuntimeError(f"label shape {labels.shape} does not match image {image.shape}")

    print("STAGE Saving labels", flush=True)
    Path(labels_path).write_bytes(labels.transpose(2, 1, 0).tobytes())
    counts = np.bincount(labels.ravel(), minlength=256)
    names = class_map["total"]
    present = {int(i): names[int(i)] for i in np.nonzero(counts)[0] if i}
    Path(info_path).write_text(json.dumps({"dims": list(labels.shape), "names": present}))


if __name__ == "__main__":
    main(*sys.argv[1:4])
