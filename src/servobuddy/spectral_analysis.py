"""A2 spectral analysis: FFT, periodogram, Welch PSD/ASD, windows, peaks and bands (§7.12.3)."""

from math import atan2, cos, fsum, hypot, isfinite, pi, sin, sqrt
from statistics import median as _median

from .signal_analysis import MAX_FFT, WINDOWS, AnalysisError, valid_value

SPECTRAL_VERSION = "a2-spectral/1"
METHODS = ("periodogram", "welch")
DETRENDS = ("none", "constant", "linear")
MAX_BANDS = 16
MAX_PEAKS = 32
MAX_HARMONIC_ORDER = 10

# Periodic (DFT-even) cosine-sum coefficients; flat top matches the common
# five-term definition used by SciPy's `flattop`.
_COSINE_TERMS = {
    "rectangular": (1.0,),
    "hann": (0.5, 0.5),
    "hamming": (0.54, 0.46),
    "blackman": (0.42, 0.5, 0.08),
    "flattop": (0.21557895, 0.41663158, 0.277263158, 0.083578947, 0.006947368),
}

DEFINITIONS = {
    "amplitude": "one-sided peak amplitude = k * |X[m]| / sum(w); k=1 at DC/Nyquist else 2",
    "psd": "one-sided PSD = k * |X[m]|^2 / (fs * sum(w^2)); unit^2/Hz",
    "asd": "sqrt(psd); unit/sqrt(Hz)",
    "phase": "atan2(Im X[m], Re X[m]) in rad, periodogram only; null below 1e-9 of max amplitude",
    "welch": "linear power average of per-segment periodograms; amplitude = sqrt(mean power) (RMS average)",
    "band_power": "sum(psd[m] * df) for f_lo <= f[m] <= f_hi",
    "band_rms": "sqrt(band_power)",
    "thd": "sqrt(sum_{h=2..H} A_h^2) / A_1 with A_h the max bin within +-1 of h*f1",
    "peak_prominence": "height minus the higher of the lowest points to the next higher peak on each side",
    "peak_width": "full width at half prominence, linearly interpolated, in Hz",
}


def window_weights(window, size):
    if window not in _COSINE_TERMS:
        raise AnalysisError("ANALYSIS_INVALID_FFT", f"Window must be one of {', '.join(WINDOWS)}")
    terms = _COSINE_TERMS[window]
    return [
        fsum((-1) ** order * coefficient * cos(2 * pi * order * index / size)
             for order, coefficient in enumerate(terms))
        for index in range(size)
    ]


def window_calibration(window, size, rate_hz):
    weights = window_weights(window, size)
    weight_sum = fsum(weights)
    weight_power = fsum(weight * weight for weight in weights)
    return {
        "window": window,
        "coherent_gain": weight_sum / size,
        "energy_gain": weight_power / size,
        "enbw_bins": size * weight_power / weight_sum ** 2,
        "enbw_hz": rate_hz * weight_power / weight_sum ** 2,
    }


def fft(values):
    output = [complex(value) for value in values]
    size = len(output)
    reverse = 0
    for index in range(1, size):
        bit = size >> 1
        while reverse & bit:
            reverse ^= bit
            bit >>= 1
        reverse ^= bit
        if index < reverse:
            output[index], output[reverse] = output[reverse], output[index]
    width = 2
    while width <= size:
        half = width // 2
        for offset in range(half):
            angle = -2 * pi * offset / width
            rotation = complex(cos(angle), sin(angle))
            for index in range(offset, size, width):
                other = index + half
                rotated = output[other] * rotation
                output[index], output[other] = output[index] + rotated, output[index] - rotated
        width *= 2
    return output


def detrend(values, mode):
    size = len(values)
    if mode == "none":
        return list(values)
    mean = fsum(values) / size
    if mode == "constant":
        return [value - mean for value in values]
    centre = (size - 1) / 2
    denominator = fsum((index - centre) ** 2 for index in range(size))
    slope = fsum((index - centre) * value for index, value in enumerate(values)) / denominator
    return [value - mean - slope * (index - centre) for index, value in enumerate(values)]


def _segment_spectrum(values, weights, nfft):
    signal = [value * weight for value, weight in zip(values, weights, strict=True)]
    return fft(signal + [0.0] * (nfft - len(signal)))[:nfft // 2 + 1]


def _validate(size, rate_hz, *, nfft, window, method, segment_length, overlap, detrend_mode, zero_pad):
    if method not in METHODS:
        raise AnalysisError("ANALYSIS_INVALID_FFT", "method must be 'periodogram' or 'welch'")
    if window not in WINDOWS:
        raise AnalysisError("ANALYSIS_INVALID_FFT", f"Window must be one of {', '.join(WINDOWS)}")
    if detrend_mode not in DETRENDS:
        raise AnalysisError("ANALYSIS_INVALID_FFT", "detrend must be 'none', 'constant' or 'linear'")
    if not isfinite(rate_hz) or rate_hz <= 0:
        raise AnalysisError("ANALYSIS_INVALID_FFT", "Sampling rate must be positive")
    if type(nfft) is not int or not 16 <= nfft <= MAX_FFT or nfft & (nfft - 1):
        raise AnalysisError("ANALYSIS_INVALID_FFT",
                            "Use 16 or more samples and a power-of-two NFFT up to 8192")
    if method == "periodogram":
        segment = size
        step = size
    else:
        if type(segment_length) is not int or segment_length < 16:
            raise AnalysisError("ANALYSIS_INVALID_FFT", "Welch segment_length must be an integer >= 16")
        if not isinstance(overlap, (int, float)) or not 0 <= overlap < 1:
            raise AnalysisError("ANALYSIS_INVALID_FFT", "Welch overlap must be in [0, 1)")
        segment = segment_length
        step = max(1, segment - int(round(overlap * segment)))
    if size < 16 or size < segment:
        raise AnalysisError("ANALYSIS_INSUFFICIENT_SAMPLES",
                            "Use 16 or more samples and at least one full segment")
    if nfft < segment:
        raise AnalysisError("ANALYSIS_INVALID_FFT",
                            "Use 16 or more samples and a power-of-two NFFT not shorter than the segment")
    if nfft > segment and zero_pad is not True:
        raise AnalysisError("ANALYSIS_INVALID_FFT",
                            "NFFT exceeds the segment; set zero_pad=true to interpolate the frequency grid")
    return segment, step


def _peaks(amplitudes, spacing, *, count, min_relative_height):
    top = max(amplitudes[1:], default=0.0)
    if top <= 0:
        return []
    threshold = top * min_relative_height
    last = len(amplitudes) - 1
    candidates = [index for index in range(1, len(amplitudes))
                  if amplitudes[index] > amplitudes[index - 1]
                  and (index == last or amplitudes[index] >= amplitudes[index + 1])
                  and amplitudes[index] >= threshold]
    found = []
    for index in candidates:
        height = amplitudes[index]
        left_min = height
        cursor = index
        while cursor > 0 and amplitudes[cursor - 1] <= height:
            cursor -= 1
            left_min = min(left_min, amplitudes[cursor])
        right_min = height
        cursor = index
        while cursor < last and amplitudes[cursor + 1] <= height:
            cursor += 1
            right_min = min(right_min, amplitudes[cursor])
        prominence = height - max(left_min, right_min)
        half = height - prominence / 2
        left = float(index)
        while left > 0 and amplitudes[int(left) - 1] > half:
            left -= 1
        if left > 0:
            lower, upper = amplitudes[int(left) - 1], amplitudes[int(left)]
            left -= (upper - half) / (upper - lower) if upper != lower else 0
        right = float(index)
        while right < last and amplitudes[int(right) + 1] > half:
            right += 1
        if right < last:
            upper, lower = amplitudes[int(right)], amplitudes[int(right) + 1]
            right += (upper - half) / (upper - lower) if upper != lower else 0
        found.append({
            "bin": index, "frequency_hz": index * spacing, "amplitude": height,
            "prominence": prominence, "width_hz": (right - left) * spacing,
        })
    found.sort(key=lambda item: (-item["amplitude"], item["bin"]))
    return found[:count]


def _harmonics(amplitudes, spacing, fundamental):
    harmonics = []
    squares = []
    last = len(amplitudes) - 1
    for order in range(2, MAX_HARMONIC_ORDER + 1):
        expected = fundamental * order
        if expected > last:
            break
        window = range(max(fundamental + 1, expected - 1), min(last, expected + 1) + 1)
        index = max(window, key=lambda item: amplitudes[item])
        squares.append(amplitudes[index] ** 2)
        if amplitudes[index] >= amplitudes[fundamental] * .001:
            harmonics.append({"order": order, "frequency_hz": index * spacing,
                              "amplitude": amplitudes[index]})
    thd = sqrt(fsum(squares)) / amplitudes[fundamental] if squares else None
    return harmonics, thd, len(squares) + 1


def _bands(bins, spacing, bands, nyquist):
    if bands is None:
        return []
    if not isinstance(bands, list) or len(bands) > MAX_BANDS:
        raise AnalysisError("ANALYSIS_INVALID_FFT", f"bands must be a list of at most {MAX_BANDS} pairs")
    results = []
    for band in bands:
        if (not isinstance(band, (list, tuple)) or len(band) != 2
                or not all(isinstance(edge, (int, float)) and isfinite(edge) for edge in band)
                or not 0 <= band[0] < band[1] <= nyquist):
            raise AnalysisError("ANALYSIS_INVALID_FFT", "Each band must be [f_lo, f_hi] within 0..Nyquist")
        power = fsum(psd for frequency, _, psd, _, _ in bins if band[0] <= frequency <= band[1]) * spacing
        results.append({"f_lo_hz": band[0], "f_hi_hz": band[1], "power": power, "rms": sqrt(power)})
    return results


def spectrum(samples, rate_hz, *, nfft, window, remove_dc=None, method="periodogram",
             segment_length=None, overlap=0.0, detrend_mode=None, zero_pad=False,
             quality_policy=None, bands=None, peak_count=5, peak_min_relative_height=0.01):
    """Return (metrics, bins); bins are [frequency_hz, amplitude, psd, asd, phase_rad|None]."""
    if detrend_mode is None:
        detrend_mode = "constant" if remove_dc else "none"
    elif remove_dc is not None and remove_dc != (detrend_mode != "none"):
        raise AnalysisError("ANALYSIS_INVALID_FFT", "remove_dc conflicts with detrend")
    size = len(samples)
    segment, step = _validate(size, rate_hz, nfft=nfft, window=window, method=method,
                              segment_length=segment_length, overlap=overlap,
                              detrend_mode=detrend_mode, zero_pad=zero_pad)
    if type(peak_count) is not int or not 1 <= peak_count <= MAX_PEAKS:
        raise AnalysisError("ANALYSIS_INVALID_FFT", f"peak_count must be 1..{MAX_PEAKS}")
    if not isinstance(peak_min_relative_height, (int, float)) or not 0 <= peak_min_relative_height <= 1:
        raise AnalysisError("ANALYSIS_INVALID_FFT", "peak_min_relative_height must be in [0, 1]")
    if any(not valid_value(value, quality, quality_policy) for value, quality in samples):
        raise AnalysisError("ANALYSIS_NONCONTIGUOUS", "FFT requires a contiguous window of valid samples")

    values = [float(value) for value, _ in samples]
    weights = window_weights(window, segment)
    weight_sum = fsum(weights)
    weight_power = fsum(weight * weight for weight in weights)
    starts = list(range(0, size - segment + 1, step))
    half = nfft // 2
    power = [0.0] * (half + 1)
    first_components = None
    for start in starts:
        components = _segment_spectrum(detrend(values[start:start + segment], detrend_mode), weights, nfft)
        if first_components is None:
            first_components = components
        for index, component in enumerate(components):
            power[index] += component.real ** 2 + component.imag ** 2
    segments = len(starts)
    spacing = rate_hz / nfft
    amplitudes = []
    bins = []
    for index in range(half + 1):
        sides = 1 if index in (0, half) else 2
        mean_power = power[index] / segments
        amplitude = sides * sqrt(mean_power) / weight_sum
        psd = sides * mean_power / (rate_hz * weight_power)
        amplitudes.append(amplitude)
        bins.append([index * spacing, amplitude, psd, sqrt(psd), None])
    if method == "periodogram":
        floor = max(amplitudes) * 1e-9
        for index, component in enumerate(first_components):
            if amplitudes[index] > floor:
                bins[index][4] = atan2(component.imag, component.real)

    peaks = _peaks(amplitudes, spacing, count=peak_count, min_relative_height=peak_min_relative_height)
    dominant = peaks[0]["bin"] if peaks else None
    harmonics, thd, harmonic_orders = ([], None, 0)
    excluded = {0}
    if dominant is not None:
        harmonics, thd, harmonic_orders = _harmonics(amplitudes, spacing, dominant)
        for frequency_bin in [dominant] + [round(item["frequency_hz"] / spacing) for item in harmonics]:
            excluded.update(range(max(1, frequency_bin - 2), frequency_bin + 3))
    baseline = [bins[index][2] for index in range(len(bins)) if index not in excluded]
    used = starts[-1] + segment
    quality = _snr(bins, spacing, dominant, harmonics, window,
                   lobe_scale=nfft / segment)
    return {
        "spectral_version": SPECTRAL_VERSION,
        "method": method,
        "valid_samples": size, "excluded_samples": 0, "rate_hz": rate_hz,
        "frequency_resolution_hz": spacing,
        "true_resolution_hz": rate_hz / segment,
        "window": window, "nfft": nfft, "detrend": detrend_mode,
        "remove_dc": detrend_mode != "none",
        "segment_length": segment, "overlap": overlap if method == "welch" else 0,
        "segment_count": segments, "unused_tail_samples": size - used,
        "zero_padded": nfft > segment,
        "sidedness": "one-sided",
        "amplitude_normalization": "coherent gain; double interior bins",
        "averaging": "linear power" if method == "welch" else "none",
        "coherent_gain": weight_sum / segment,
        "energy_gain": weight_power / segment,
        "enbw_bins": segment * weight_power / weight_sum ** 2,
        "enbw_hz": rate_hz * weight_power / weight_sum ** 2,
        "dominant_frequency_hz": bins[dominant][0] if dominant is not None else None,
        "dominant_amplitude": amplitudes[dominant] if dominant is not None else None,
        "harmonics": harmonics,
        "thd_ratio": thd,
        "thd_orders": harmonic_orders,
        "peaks": peaks,
        "peak_parameters": {"count": peak_count, "min_relative_height": peak_min_relative_height},
        "bands": _bands(bins, spacing, bands, rate_hz / 2),
        "noise_floor_psd": _median(baseline) if baseline else None,
        "total_psd_power": fsum(item[2] for item in bins) * spacing,
        **quality,
        "definitions": DEFINITIONS,
    }, bins


_LOBE_HALF_WIDTH = {"rectangular": 1, "hann": 2, "hamming": 2, "blackman": 3, "flattop": 5}


def _snr(bins, spacing, dominant, harmonics, window, *, lobe_scale):
    empty = {"snr_db": None, "sinad_db": None, "noise_rms": None, "signal_power": None}
    if dominant is None:
        return empty
    width = round(_LOBE_HALF_WIDTH[window] * max(1, lobe_scale))
    last = len(bins) - 1

    def lobe(centre):
        return set(range(max(0, centre - width), min(last, centre + width) + 1))

    fundamental = lobe(dominant)
    harmonic_bins = set()
    for item in harmonics:
        harmonic_bins |= lobe(round(item["frequency_hz"] / spacing))
    harmonic_bins -= fundamental
    dc = lobe(0) - fundamental

    def power(indices):
        return fsum(bins[index][2] for index in indices) * spacing

    signal = power(fundamental)
    distortion = power(harmonic_bins)
    noise = power(set(range(last + 1)) - fundamental - harmonic_bins - dc)
    if noise <= 0 or signal <= 0:
        return {**empty, "signal_power": signal}
    from math import log10
    return {
        "snr_db": 10 * log10(signal / noise),
        "sinad_db": 10 * log10(signal / (noise + distortion)),
        "noise_rms": sqrt(noise),
        "signal_power": signal,
    }


MAX_STFT_FRAMES = 512
MAX_STFT_CELLS = 262144


def stft(samples, rate_hz, *, window, segment_length, hop, nfft=None, zero_pad=False,
         detrend_mode="constant", scaling="amplitude", quality_policy=None):
    """Return (metrics, frames); frames are [centre_time_s, [value per bin]]."""
    nfft = segment_length if nfft is None else nfft
    if type(hop) is not int or not 1 <= hop <= (segment_length if type(segment_length) is int else 0):
        raise AnalysisError("ANALYSIS_INVALID_FFT", "hop must be an integer in 1..segment_length")
    if scaling not in ("amplitude", "psd"):
        raise AnalysisError("ANALYSIS_INVALID_FFT", "scaling must be 'amplitude' or 'psd'")
    size = len(samples)
    segment, _ = _validate(size, rate_hz, nfft=nfft, window=window, method="welch",
                           segment_length=segment_length, overlap=0, detrend_mode=detrend_mode,
                           zero_pad=zero_pad)
    if any(not valid_value(value, quality, quality_policy) for value, quality in samples):
        raise AnalysisError("ANALYSIS_NONCONTIGUOUS", "STFT requires a contiguous window of valid samples")
    starts = list(range(0, size - segment + 1, hop))
    half = nfft // 2
    if len(starts) > MAX_STFT_FRAMES or len(starts) * (half + 1) > MAX_STFT_CELLS:
        raise AnalysisError("ANALYSIS_RESOURCE_LIMIT",
                            f"STFT exceeds {MAX_STFT_FRAMES} frames or {MAX_STFT_CELLS} cells; increase hop")
    values = [float(value) for value, _ in samples]
    weights = window_weights(window, segment)
    weight_sum = fsum(weights)
    weight_power = fsum(weight * weight for weight in weights)
    frames = []
    for start in starts:
        components = _segment_spectrum(detrend(values[start:start + segment], detrend_mode), weights, nfft)
        row = []
        for index, component in enumerate(components):
            sides = 1 if index in (0, half) else 2
            magnitude_sq = component.real ** 2 + component.imag ** 2
            row.append(sides * sqrt(magnitude_sq) / weight_sum if scaling == "amplitude"
                       else sides * magnitude_sq / (rate_hz * weight_power))
        frames.append([(start + segment / 2) / rate_hz, row])
    return {
        "spectral_version": SPECTRAL_VERSION,
        "method": "stft", "window": window, "segment_length": segment, "hop": hop, "nfft": nfft,
        "zero_padded": nfft > segment, "detrend": detrend_mode, "scaling": scaling,
        "frame_count": len(frames), "bin_count": half + 1, "rate_hz": rate_hz,
        "frequency_resolution_hz": rate_hz / nfft, "true_resolution_hz": rate_hz / segment,
        "time_resolution_s": hop / rate_hz,
        "time_reference": "frame centre, seconds from window start",
        "unused_tail_samples": size - (starts[-1] + segment),
        "valid_samples": size, "excluded_samples": 0,
    }, frames
