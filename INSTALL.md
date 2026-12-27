# Installation

The project has two parts. The **viewer** is a web app and works on its own. The **organ labeling
helper** is an optional Python program that powers *Identify organs*.

## Prerequisites

| | Viewer | Organ labels |
| --- | --- | --- |
| Software | Node.js 20.19+ or 22.12+ (26 tested), npm | Python 3.12 or newer (3.13 tested) and [uv](https://docs.astral.sh/uv/) |
| Browser | A current browser with WebGL 2 (tested in Chrome) | |
| Disk | about 200 MB | about 3 GB more (Python packages and models) |
| Memory | depends on study size | 16 GB recommended; up to 11 GB was used |

Tested only on **macOS with Apple Silicon** (M4, 16 GB). The labeling code also selects an NVIDIA
GPU or the CPU when there is no Apple GPU, but those paths, Linux and Windows are **untested**.
CPU labeling is likely to be much slower.

## 1. The viewer

```bash
git clone https://github.com/maxhuilam21226/Whatomy.git
cd Whatomy
npm ci
npm run dev      # open http://localhost:5173
```

`npm run build` writes a static site to `dist/`; `npm run preview` serves it.

## 2. Organ labels (optional, once)

Run these in the project folder. They download several hundred megabytes of packages from PyPI and
about 1.2 GB of model files from GitHub.

### macOS and Linux

```bash
uv venv .venv --python 3.13
uv pip install --python .venv/bin/python TotalSegmentator==2.18.0
.venv/bin/python segmentation/download_weights.py
mkdir -p .totalsegmentator
[ -f .totalsegmentator/config.json ] || echo '{"totalseg_id": "totalseg_local", "send_usage_stats": false, "prediction_counter": 0}' > .totalsegmentator/config.json
```

### Windows (PowerShell, untested)

```powershell
uv venv .venv --python 3.13
uv pip install --python .venv\Scripts\python.exe TotalSegmentator==2.18.0
.venv\Scripts\python.exe segmentation\download_weights.py
if (!(Test-Path .totalsegmentator\config.json)) {
  '{"totalseg_id": "totalseg_local", "send_usage_stats": false, "prediction_counter": 0}' | Set-Content .totalsegmentator\config.json -Encoding ascii
}
```

The last step turns off TotalSegmentator's anonymous usage statistics. Open
`.totalsegmentator/config.json` and check that `send_usage_stats` is `false`.

Then restart `npm run dev`. It starts the helper automatically (so does `npm run preview`).
A static site built with `npm run build` and hosted somewhere else has no organ labels.

## How long labeling takes

A series of 184 slices took about 4 minutes on an Apple M4 with 16 GB. Close other large programs
first. Results are remembered while the server runs: after reloading the page, click the button
again and they come back in seconds.

## Troubleshooting

| Problem | What to try |
| --- | --- |
| "Service is not answering" | Restart `npm run dev`, and check that nothing else is using port 8765. Check that step 2 finished. |
| Port 5173 is in use | `npm run dev -- --port 5174` |
| Labeling fails or the computer stalls | Close other programs; try a series with fewer slices. |
| No **3D** tag on a series | Localizers, screenshots and very short series open as a plain image stack. |
