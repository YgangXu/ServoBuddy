"""Dataset CSV + sidecar export for A0 round-trip (§5.10 / §7.11.1.0 #11)."""

from __future__ import annotations

import csv
import io
import json

EXPORT_FORMAT_VERSION = "servobuddy-csv-sidecar/1"


def export_csv_sidecar(store, dataset_id: str) -> tuple[bytes, bytes, dict]:
    replay = store.open_replay(dataset_id)
    manifest = replay.manifest
    channels = sorted(manifest["channels"], key=lambda item: item["layout_index"])
    time_base = manifest["time_base"]
    header = ["sample_index", "time_ns"]
    for channel in channels:
        header.append(channel["name"])
        header.append(f"{channel['name']}__quality_code")

    buffer = io.StringIO()
    writer = csv.writer(buffer, lineterminator="\n")
    writer.writerow(header)
    for index, time_ns, row in replay.samples():
        line = [index, time_ns]
        for value, quality in row:
            if quality in (1, 3):
                line.append("")
            else:
                line.append(repr(float(value)) if False else f"{float(value):.9g}")
            line.append(int(quality))
        writer.writerow(line)
    csv_bytes = buffer.getvalue().encode("utf-8")

    sidecar = {
        "export_format_version": EXPORT_FORMAT_VERSION,
        "dataset_id": manifest["dataset_id"],
        "manifest_hash": manifest["manifest_hash"]["value"],
        "profile_id": manifest["profile_id"],
        "sampling": manifest["sampling"],
        "time_base": time_base,
        "channels": [
            {
                "channel_id": channel["channel_id"],
                "name": channel["name"],
                "unit": channel["unit"],
                "dtype": channel["dtype"],
                "layout_index": channel["layout_index"],
                "sample_count": channel["sample_count"],
                "missing_count": channel["missing_count"],
                "saturated_count": channel["saturated_count"],
                "decode_error_count": channel["decode_error_count"],
                "clock_uncertain_count": channel["clock_uncertain_count"],
            }
            for channel in channels
        ],
        "chunk_hashes": [
            {
                "chunk_index": chunk["chunk_index"],
                "relative_path": chunk["relative_path"],
                "payload_crc32": chunk["payload_crc32"],
                "byte_size": chunk["byte_size"],
            }
            for chunk in manifest["chunks"]
        ],
        "source": manifest["source"],
    }
    sidecar_bytes = json.dumps(sidecar, indent=2, sort_keys=True).encode("utf-8")
    meta = {
        "dataset_id": dataset_id,
        "manifest_hash": manifest["manifest_hash"]["value"],
        "csv_bytes": len(csv_bytes),
        "sidecar_bytes": len(sidecar_bytes),
        "export_format_version": EXPORT_FORMAT_VERSION,
    }
    return csv_bytes, sidecar_bytes, meta


def mapping_from_sidecar(sidecar: dict) -> dict:
    """Build an Import mapping that unambiguously re-imports a product CSV export."""
    channels = sorted(sidecar["channels"], key=lambda item: item["layout_index"])
    # CSV columns: sample_index(0), time_ns(1), then name, name__quality_code pairs starting at 2
    mapped = []
    for index, channel in enumerate(channels):
        mapped.append({
            "column": 2 + index * 2,
            "quality_column": 3 + index * 2,
            "name": channel["name"],
            "unit": channel["unit"],
            "channel_id": channel["channel_id"],
            "source_unit": channel["unit"],
        })
    return {
        "format": "servobuddy_csv_sidecar",
        "header_row": 0,
        "data_start_row": 1,
        "delimiter": ",",
        "time_column": 1,
        "time_unit": "ns",
        "time_mode": "relative",
        "channels": mapped,
        "sidecar": {
            "dataset_id": sidecar["dataset_id"],
            "manifest_hash": sidecar["manifest_hash"],
            "period_ns": sidecar["time_base"]["period_ns"],
            "t0_ns": sidecar["time_base"]["t0_ns"],
            "clock_domain": sidecar["time_base"]["clock_domain"],
        },
    }
