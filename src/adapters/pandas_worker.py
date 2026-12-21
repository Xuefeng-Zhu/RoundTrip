import json
import sys
from io import StringIO

import pandas as pd


def _read_frame(csv_text, mode, policy):
    if mode == "baseline":
        return pd.read_csv(StringIO(csv_text), dtype={"order_id": str})

    if mode in ("repair", "control"):
        frame = pd.read_csv(
            StringIO(csv_text),
            dtype=str,
            na_filter=False,
            keep_default_na=False,
        )
        if mode == "repair":
            for column, kind in policy.items():
                if kind == "decimal":
                    frame[column] = frame[column].map(float)
        return frame

    raise ValueError("Unsupported pandas adapter mode")


def main():
    raw = sys.stdin.buffer.read().decode("utf-8")
    payload = json.loads(raw)
    csv_text = payload["csv"]
    mode = payload["mode"]
    policy = payload.get("policy")

    if not isinstance(csv_text, str):
        raise ValueError("csv must be a string")

    frame = _read_frame(csv_text, mode, policy)
    safe = frame.astype(object).where(frame.notna(), None)
    matrix = [list(safe.columns)] + safe.values.tolist()
    output = json.dumps(matrix, ensure_ascii=False, allow_nan=False)
    sys.stdout.buffer.write(output.encode("utf-8"))


if __name__ == "__main__":
    main()
