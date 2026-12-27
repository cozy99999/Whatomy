"""Download the five TotalSegmentator "total" models (about 1.2 GB) into the project."""
import os
from pathlib import Path

os.environ.setdefault("TOTALSEG_HOME_DIR", str(Path(__file__).resolve().parent.parent / ".totalsegmentator"))

from totalsegmentator.libs import download_pretrained_weights

for task_id in (291, 292, 293, 294, 295):
    download_pretrained_weights(task_id)
