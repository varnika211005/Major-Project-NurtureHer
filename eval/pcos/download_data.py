"""Download the PCOS dataset used by eval/pcos/run.py and verify it byte-for-byte.

The CSV is not redistributed in this repository. It is the file `PCOS_extended_dataset.csv` from the
Kaggle dataset "PCOS Dataset" by cm037divya (version 1, 2024-01-22), listed there under the Open
Database License. Its rows and columns come from "Polycystic ovary syndrome (PCOS)" by Prasoon
Kottarathil (Kaggle, 2020), which is licensed CC BY-NC-SA 4.0 (non-commercial, share-alike). Because the
licence of the derived file is unclear, we point to the source instead of copying it.

Usage:  python -m eval.pcos.download_data     (no Kaggle account needed)
"""

from __future__ import annotations

import hashlib
import io
import sys
import urllib.request
import zipfile

from eval.common import PCOS_DEFAULT

URL = "https://www.kaggle.com/api/v1/datasets/download/cm037divya/pcos-dataset"
MEMBER = "PCOS_extended_dataset.csv"
SHA256 = "21a549891d120e8153a679bd0904c79efbea865e04dd3d351c968243fae1c3a4"


def sha256(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def main() -> None:
    if PCOS_DEFAULT.exists() and sha256(PCOS_DEFAULT.read_bytes()) == SHA256:
        print(f"PCOS dataset already present and verified: {PCOS_DEFAULT}")
        return
    print(f"Downloading {URL} ...")
    req = urllib.request.Request(URL, headers={"User-Agent": "nurtureher-eval"})
    with urllib.request.urlopen(req, timeout=60) as resp:
        payload = resp.read()
    with zipfile.ZipFile(io.BytesIO(payload)) as zf:
        data = zf.read(MEMBER)
    digest = sha256(data)
    if digest != SHA256:
        sys.exit(f"Checksum mismatch for {MEMBER}: got {digest}, expected {SHA256}. The upstream file has changed.")
    PCOS_DEFAULT.parent.mkdir(parents=True, exist_ok=True)
    PCOS_DEFAULT.write_bytes(data)
    print(f"Saved and verified {PCOS_DEFAULT} ({len(data):,} bytes, sha256 {SHA256[:12]}...)")


if __name__ == "__main__":
    main()
