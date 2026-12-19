"""MCUViewer 1.1.0 CSVStreamer line format.

Header and sample lines replace the final comma with a newline. Values use
the same six digits after the decimal point as std::to_string(double).
"""


def csv_number(value: float) -> str:
    return f"{float(value):.6f}"


def csv_line(fields: list[str]) -> str:
    return ",".join(fields) + "\n"
