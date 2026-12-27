"""Profile the shipped separator on a deterministic synthetic six-second block."""
import argparse
from collections import Counter
import importlib.util
import json
import os
from pathlib import Path
import platform
import statistics
import sys
import tempfile
import time

import numpy as np


def provider_nodes(events):
    # A provider may be registered without executing even one node.
    nodes = set()
    for event in events:
        args = event.get("args", {})
        provider = args.get("provider")
        if event.get("cat") == "Node" and provider and event["name"].endswith("_kernel_time"):
            nodes.add((provider, args.get("node_index", event["name"])))
    return dict(Counter(provider for provider, _ in nodes))


def bench(worker, block, cpu, directory):
    label = "cpu" if cpu else "auto"
    start = time.perf_counter()
    model = worker.Separator(44100, "kim", cpu_only=cpu, profile=directory / label)
    loaded = time.perf_counter() - start
    times = []
    for _ in range(4):
        start = time.perf_counter()
        result = model.process(block)
        times.append(time.perf_counter() - start)
        if result.shape != (198450, 2) or not np.isfinite(result).all():
            raise ValueError(f"{label}: invalid PCM")
    events = json.loads(Path(model.net.end_profiling()).read_text())
    return result, dict(load_seconds=loaded, first_seconds=times[0],
                        median_warm_seconds=statistics.median(times[1:]),
                        active_nodes=provider_nodes(events), providers=model.net.get_providers())


def main(report):
    parser = argparse.ArgumentParser()
    parser.add_argument("app", type=Path, help="directory with separate.py and weights/")
    args = parser.parse_args()
    spec = importlib.util.spec_from_file_location("worker", args.app / "separate.py")
    worker = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(worker)
    noise = np.random.default_rng(16).normal(0, .08, (44100*6, 2)).astype("f")
    with tempfile.TemporaryDirectory() as tmp:
        ref, cpu = bench(worker, noise, True, Path(tmp))
        output, auto = bench(worker, noise, False, Path(tmp))
    diff = float(np.linalg.norm(output - ref) / max(np.linalg.norm(ref), 1e-12))
    print(json.dumps(dict(system=platform.platform(), cpu=cpu, auto=auto,
                          relative_rms=diff), indent=2), file=report, flush=True)
    if not cpu["active_nodes"].get("CPUExecutionProvider"):
        raise RuntimeError("CPU reference profile missing")
    if not auto["active_nodes"].get("CoreMLExecutionProvider"):
        print("No confirmed Core ML nodes. Using CPU.", file=sys.stderr)
    if not np.isfinite(diff) or diff > 0.01:
        raise RuntimeError("Kim output differs by more than 1% RMS from CPU")


if __name__ == "__main__":
    # Native Core ML diagnostics may flush to stdout even at process exit.
    with os.fdopen(os.dup(1), "w", encoding="utf-8") as report:
        os.dup2(2, 1)
        main(report)
