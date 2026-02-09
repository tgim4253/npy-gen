import sys
from pathlib import Path

import numpy as np


def main() -> int:
    if len(sys.argv) < 2:
        print("Usage: python scripts/verify_npy.py <file.npy>")
        return 1

    path = Path(sys.argv[1])
    if not path.exists():
        print(f"Not found: {path}")
        return 1

    data = np.load(path)
    print(
        f"shape={data.shape} dtype={data.dtype} min={data.min()} max={data.max()}"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
