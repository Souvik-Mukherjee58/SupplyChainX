"""Purpose: Summarise `mutmut results --all true` into a mutation score and fail below a floor.

Usage: python scripts/ml/mutmut_score.py --floor 90   (run from ml-service/ after `mutmut run`).
"""

import argparse
import collections
import subprocess
import sys


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--floor", type=float, required=True)
    args = parser.parse_args()
    res = subprocess.run(
        ["mutmut", "results", "--all", "true"], capture_output=True, text=True, check=False
    )
    counts: collections.Counter[str] = collections.Counter()
    survivors: list[str] = []
    for line in res.stdout.splitlines():
        if ": " in line:
            name, status = line.rsplit(": ", 1)
            counts[status.strip()] += 1
            if status.strip() != "killed":
                survivors.append(f"{name.strip()}: {status.strip()}")
    killed = counts.get("killed", 0)
    total = sum(counts.values())
    score = (killed / total * 100.0) if total else 0.0
    for line in survivors:
        print(f"  not killed: {line}")
    print(f"ML mutmut summary: {dict(counts)} | killed={killed}/{total} ({score:.2f}%)")
    return 0 if total and score >= args.floor else 1


if __name__ == "__main__":
    sys.exit(main())
