"""Run a local Monitor, recording, Finalize and replay walkthrough."""

import argparse
import json
import time
from uuid import uuid4

from .data_engine import Simulator, Stream
from .dataset import DatasetStore


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--workspace", default=".workspace")
    args = parser.parse_args()

    store = DatasetStore(args.workspace)
    store.recover()
    stream = Stream(Simulator(), str(uuid4()))
    monitor = stream.subscribe()
    stream.start()
    try:
        stream.step(8)
        print(json.dumps({"monitor": monitor.latest()}))
        stream.start_recording(store)
        for _ in range(4):
            stream.step(8)
            print(json.dumps({"monitor": monitor.latest()}))
            time.sleep(0.008)
        dataset_id = stream.stop_recording()
        stream.step(8)
        print(json.dumps({"monitor_after_recording": monitor.latest()}))
    finally:
        stream.stop()
    print(json.dumps({"dataset_id": dataset_id, "replayed_samples": sum(1 for _ in store.replay(dataset_id))}))


if __name__ == "__main__":
    main()
