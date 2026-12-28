# Whatomy

**Learn what is what in a CT scan.** Scroll through your own slices, see the organs named and
outlined, then lift the ones you are curious about into 3D and see where they sit in the body.

> [!WARNING]
> **This is not a medical device. It is for education and recreation only.**
> Do not use it for diagnosis, treatment, or any medical decision. Organ labels are produced by an
> automatic model and can be wrong or missing, and the viewer does not look for disease. If you have
> a question about your health or your scan, ask a qualified medical professional.
> Read the full [disclaimer](DISCLAIMER.md) before using it.

## Watch the story (55 seconds, with sound)

https://github.com/user-attachments/assets/309e2159-1ec2-41cb-83b5-ef8b80b75773

## Features

- **Organs named as you scroll.** Colored outlines, a list of what is in the current view, and the
  name and density (HU) of whatever is under the mouse.
- **Pick structures, see them in 3D.** Click the liver, then the colon, then the spine. Each one is
  added in its own color inside a see-through body and skeleton.
- **The basics of a CT viewer.** Axial, sagittal and coronal planes, window presets, crosshairs,
  length / angle / HU / ROI tools, MIP and MinIP slabs.
- **3D volume rendering** with tissue presets, a threshold slider and a cut plane.
- **Runs on your computer.** Your scan is not sent to any internet service.

Built on [Cornerstone3D](https://www.cornerstonejs.org/), [vtk.js](https://kitware.github.io/vtk-js/)
and [TotalSegmentator](https://github.com/wasserth/TotalSegmentator).

## Quick start

With [Node.js](https://nodejs.org/) 20.19+ or 22.12+:

```bash
npm ci
npm run dev      # then open http://localhost:5173
```

That gives you the viewer. **Organ labels need one more setup step**: see
[INSTALL.md](INSTALL.md), which also lists the hardware requirements and troubleshooting.

## Using it

### Open a study

Click **Open folder** (or **Open files**), or drag a folder onto the window.
Series are listed on the left. A series marked **3D** opens as three planes plus a 3D render;
others (localizers, screenshots) open as a single image stack.

You need your own DICOM files; none are included. Imaging centers can usually give you a copy of
your scan on request.

### Controls

| Action | How |
| --- | --- |
| Use the selected tool | left drag / click |
| Pan | middle drag |
| Zoom | right drag |
| Scroll slices | mouse wheel |
| Rotate 3D | left drag on the 3D pane (one axis only: use the XYZ handle, top right) |
| Enlarge a pane | double-click it (again to restore) |

- **Tools:** window/level, pan, zoom, crosshairs, length, angle, HU probe, elliptical ROI.
- **Window:** soft tissue, lung, bone, brain, liver, angio presets.
- **Slab:** MIP, MinIP or average over 1-60 mm.
- **3D:** tissue presets, threshold slider, and a cut plane (front, side, top).
  In the XYZ handle at the top right, drag a ring or arrow to rotate about that axis only, or
  click it to lock dragging to that axis. **Reset orientation** returns to the front view, head up.

### Organ labels

Open a CT series marked **3D** and click **Identify organs**. When it finishes you get:

- colored outlines on the three slice views (**Show outlines** turns them off);
- the name and density (HU) of whatever is under the mouse;
- a list of the structures in the view you are scrolling;
- the structures you pick, shown in the 3D view.

### Showing structures in 3D

Click a name in the list, click the structure on a slice (with the Window, Pan or Zoom tool), or
pick it under **Add organ…** in the 3D view, which offers everything found in the scan. Each click
adds one, so you can show several together. Click a structure again, or its name in the key at the
left of the 3D view, to remove it. **Whole scan** removes them all.

Structures are drawn in solid color inside a see-through body outline and skeleton. Untick
**In body** to see them on their own. **Smooth** removes the steps between voxels; it can shrink
very small or thin parts (a few millimetres across), so untick it to see them closer to the labels. The body and skeleton cover only what was scanned, so a chest
scan shows a chest. The outline comes from density (parts of the table or clothing may show if they
touch the patient); the bones come from the automatic labels.

## Limitations

- Labels cover the structures of TotalSegmentator's `total` task (major organs, bones, large
  vessels and some muscles; the brain is one label). Anything it does not name is described from
  density alone and marked "(by density)".
- Each shape is only as complete as the automatic label: a gap or a missing end can be the model's
  miss rather than anatomy.
- Labeling is meant for CT. It is not offered as a way to read MRI, X-ray or ultrasound.
- Developed and tested on macOS with Apple Silicon. Other platforms are untested.
- Compressed DICOM transfer syntaxes have not been tested.

## Privacy

Files are read by your browser. **Identify organs** sends the chosen series to a helper program on
the same computer (`127.0.0.1` only), which keeps the images in a temporary folder while it runs
and the labels in memory until it stops. TotalSegmentator's usage statistics are turned off by the
setup steps.

DICOM files contain your name, date of birth and other identifiers. **Never commit them to git or
attach them to an issue**, and check screenshots before sharing them.

## License and credits

The code in this repository is released under the [MIT License](LICENSE), provided "as is" without
warranty. Third-party software and models keep their own licenses: see
[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

Organ labels come from TotalSegmentator, which is built on
[nnU-Net](https://github.com/MIC-DKFZ/nnUNet). If you use them in your work, please cite:

> Wasserthal J, Breit H-C, Meyer MT, et al. TotalSegmentator: Robust Segmentation of 104 Anatomic
> Structures in CT Images. *Radiology: Artificial Intelligence*, 2023.
> https://doi.org/10.1148/ryai.230024

This project is not affiliated with or endorsed by the authors of those projects, or by any
medical-device maker, hospital or employer.
