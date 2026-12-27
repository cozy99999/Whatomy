# Third-party software and models

This repository does not include these; they are downloaded by `npm`, `uv` and the model download
script, and each keeps its own license. Check the license files of the versions you install,
including those of their own dependencies, especially before redistributing a built copy.

## Viewer (JavaScript)

| Package | License |
| --- | --- |
| @cornerstonejs/core, tools, metadata, dicom-image-loader | MIT |
| @kitware/vtk.js | BSD-3-Clause |
| dicom-parser | MIT |
| events | MIT |
| vite (build tool) | MIT |
| @originjs/vite-plugin-commonjs (build tool) | MulanPSL-2.0 |

The DICOM image loader brings in image codecs that have their own licenses.

## Organ labeling helper (Python)

| Package | License |
| --- | --- |
| TotalSegmentator | Apache-2.0 |
| nnU-Net (nnunetv2) | Apache-2.0 |
| PyTorch | BSD-style |
| NumPy | BSD-3-Clause |
| NiBabel | MIT |
| SimpleITK | Apache-2.0 |
| pydicom | MIT |

## Models

This project uses only TotalSegmentator's default `total` task, which its README lists as openly
available for any use under Apache-2.0. Some other TotalSegmentator tasks require a separate
license; they are not used here. TotalSegmentator is not a medical device and is not intended for
clinical use.

- Wasserthal J, Breit H-C, Meyer MT, et al. TotalSegmentator: Robust Segmentation of 104 Anatomic
  Structures in CT Images. *Radiology: Artificial Intelligence*, 2023.
  https://doi.org/10.1148/ryai.230024
- Isensee F, et al. nnU-Net: a self-configuring method for deep learning-based biomedical image
  segmentation. *Nature Methods*, 2021. https://doi.org/10.1038/s41592-020-01008-z
