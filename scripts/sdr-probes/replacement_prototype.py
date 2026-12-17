"""Phase 51 stage 0: channel replacement feasibility on a real recording (numpy/scipy prototype, not the engine).

Structure under test (the one proposed for the combiner):
  down:  x -> mix channel to 0 Hz -> decimating low-pass (by D) -> c[n]        (the content to remove)
  up:    c[n] -> interpolate by D with the same low-pass -> mix back -> y
  out:   delay(x) - y + synthetic
The removed band is whatever the cascade of the two filters passes, so depth is set by its pass-band ripple and the
transition band by its taps. Usage: python replacement_prototype.py <recording base path> <station MHz> <out.json>
"""
import json, sys
import numpy as np
from scipy import signal

base, station_mhz, out_path = sys.argv[1], float(sys.argv[2]), sys.argv[3]
meta = json.load(open(base + '.sigmf-meta'))
fs = float(meta['global']['core:sample_rate']); fc = float(meta['captures'][0]['core:frequency'])
raw = np.fromfile(base + '.sigmf-data', dtype=np.int8, count=int(2 * fs * 6))
x = (raw[0::2].astype(np.float32) + 1j * raw[1::2].astype(np.float32)) / 128.0
n = np.arange(len(x))
f0 = station_mhz * 1e6 - fc

def psd_db(v, lo, hi):
    f, p = signal.welch(v, fs, nperseg=8192, return_onesided=False, window='hann', noverlap=4096)
    m = (f >= lo) & (f < hi)
    return 10 * np.log10(p[m].mean() * (hi - lo))

def replace(x, f0, width, trans, D):
    """Remove [f0 - width/2, f0 + width/2] with transition `trans` Hz each side. Returns (residual, removed, taps)."""
    taps = int(np.ceil(3.3 * fs / trans)) | 1          # Hamming-like estimate; Kaiser below
    numtaps, beta = signal.kaiserord(80.0, trans / (fs / 2))
    numtaps |= 1
    h = signal.firwin(numtaps, (width / 2 + trans / 2), window=('kaiser', beta), fs=fs)
    lo = np.exp(-2j * np.pi * f0 * n / fs).astype(np.complex64)
    bb = x * lo
    c = signal.upfirdn(h, bb, down=D)                  # decimated channel content
    up = signal.upfirdn(h * D, c, up=D)                # back to the full rate
    delay = numtaps - 1                                # two linear-phase filters, (numtaps-1)/2 each
    up = up[delay:delay + len(x)]
    y = up * np.conj(lo)
    return x - y, y, numtaps

def fm_station(power_dbfs, seed):
    rng = np.random.default_rng(seed)
    t = n / fs
    audio = 0.6 * np.sin(2 * np.pi * 1000 * t) + 0.3 * np.sin(2 * np.pi * 4000 * t)
    ph = 2 * np.pi * 75e3 * np.cumsum(audio) / fs
    return (10 ** (power_dbfs / 20) * np.exp(1j * (2 * np.pi * f0 * t + ph))).astype(np.complex64)

res = {'recording': base.split('/')[-1], 'fs': fs, 'centreHz': fc, 'stationOffsetHz': f0, 'cases': []}
adj = 200e3
ch = 180e3
before = {'station': psd_db(x, f0 - ch / 2, f0 + ch / 2), 'upper': psd_db(x, f0 + adj - ch / 2, f0 + adj + ch / 2), 'lower': psd_db(x, f0 - adj - ch / 2, f0 - adj + ch / 2)}
# a quiet stretch for the local noise density (lowest 100 kHz block in the capture)
f, p = signal.welch(x, fs, nperseg=8192, return_onesided=False); p = np.fft.fftshift(p); f = np.fft.fftshift(f)
blk = int(100e3 / (fs / 8192)); mins = [p[i:i + blk].mean() for i in range(0, len(p) - blk, blk // 2)]
noise_density_db = 10 * np.log10(min(mins)); res['noiseDensityDbfsHz'] = noise_density_db
res['before'] = before
for width, trans, D in [(200e3, 20e3, 8), (200e3, 40e3, 8), (240e3, 20e3, 8), (200e3, 10e3, 8)]:
    r, removed, taps = replace(x, f0, width, trans, D)
    core = width - 2 * trans
    case = {'widthHz': width, 'transitionHz': trans, 'decimation': D, 'taps': taps,
            'suppressionCoreDb': before['station'] - psd_db(r, f0 - ch / 2, f0 + ch / 2) if core >= ch else None,
            'residualCoreDbfs': psd_db(r, f0 - core / 2 + 5e3, f0 + core / 2 - 5e3),
            'residualVsNoiseDb': psd_db(r, f0 - core / 2 + 5e3, f0 + core / 2 - 5e3) - (noise_density_db + 10 * np.log10(core - 10e3)),
            'upperAdjacentChangeDb': psd_db(r, f0 + adj - ch / 2, f0 + adj + ch / 2) - before['upper'],
            'lowerAdjacentChangeDb': psd_db(r, f0 - adj - ch / 2, f0 - adj + ch / 2) - before['lower'],
            'farBandChangeDb': psd_db(r, f0 + 500e3, f0 + 600e3) - psd_db(x, f0 + 500e3, f0 + 600e3) if f0 + 600e3 < fs / 2 else psd_db(r, f0 - 600e3, f0 - 500e3) - psd_db(x, f0 - 600e3, f0 - 500e3)}
    # error vector of the adjacent channel content (how much the neighbour itself was altered)
    def chan(v, off):
        return signal.resample_poly(v * np.exp(-2j * np.pi * (f0 + off) * n / fs), 1, 8)
    a0 = chan(x, adj); a1 = chan(r, adj)
    b, a = signal.butter(6, 90e3 / (fs / 16)); a0 = signal.lfilter(b, a, a0); a1 = signal.lfilter(b, a, a1)
    case['upperAdjacentErrorDb'] = 10 * np.log10(np.mean(np.abs(a1 - a0) ** 2) / np.mean(np.abs(a0) ** 2))
    res['cases'].append(case)

# Full replacement with the 200/20 kHz case: synthetic station + noise fill at the local density, then demodulate it
r, removed, taps = replace(x, f0, 200e3, 20e3, 8)
rng = np.random.default_rng(7)
synth_dbfs = before['station'] - 3.0
s = fm_station(synth_dbfs, 7)
fill_sigma = np.sqrt(10 ** (noise_density_db / 10) * fs / 2)
fill = (rng.standard_normal(len(x)) + 1j * rng.standard_normal(len(x))).astype(np.complex64) * fill_sigma
# band-limit the fill to the removed band so it does not raise the neighbours
_, fill_band, _ = replace(fill, f0, 200e3, 20e3, 8)
def demod_sinad(v):
    c = signal.resample_poly(v * np.exp(-2j * np.pi * f0 * n / fs), 1, 8)
    b, a = signal.butter(6, 100e3 / (fs / 16)); c = signal.lfilter(b, a, c)
    d = np.angle(c[1:] * np.conj(c[:-1])) * (fs / 8) / (2 * np.pi * 75e3)
    d = signal.resample_poly(d, 1, 8)[2000:]
    fa = fs / 64
    w = np.hanning(len(d)); sp = np.abs(np.fft.rfft(d * w)) ** 2; fr = np.fft.rfftfreq(len(d), 1 / fa)
    band = (fr > 100) & (fr < 15000); tone = band & (np.abs(fr - 1000) < 30) | band & (np.abs(fr - 4000) < 30)
    return 10 * np.log10(sp[tone].sum() / sp[band & ~tone].sum())
res['replacement'] = {
    'syntheticPowerDbfs': synth_dbfs,
    'sinadSyntheticAloneDb': demod_sinad(s + fill),
    'sinadAfterReplacementDb': demod_sinad(r + s + fill_band),
    'sinadAdditiveOnlyDb': demod_sinad(x + s),
    'noiseFillOnlyChannelDbfs': psd_db(r + fill_band, f0 - 80e3, f0 + 80e3),
    'expectedNoiseInChannelDbfs': noise_density_db + 10 * np.log10(160e3),
    'upperAdjacentChangeWithFillDb': psd_db(r + s + fill_band, f0 + adj - ch / 2, f0 + adj + ch / 2) - before['upper'],
}
json.dump(res, open(out_path, 'w'), indent=1, default=float)
print(json.dumps(res, indent=1, default=float))
