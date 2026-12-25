# Known deviations from physical reality

Every place the simulation knowingly differs from the real system, why, and which track removes
it. Phase 19 (simulation fidelity) seeded this list from the 2026-09-24 physics audit; each
entry is deleted when its track closes, with the ledger diff (`test/calibration/`) showing
what moved.

**Status** is one of:

- **open**: a known fake the owning track will replace.
- **kept**: deliberate, for teaching or cost. It stays, and this document is where it is
  justified.

A reference case in `test/reference/` that names a deviation ID runs as `it.fails`. It fails
today by design, and fixing the model makes that test error, which forces this entry and the
test to be updated together (`test/reference/deviations.test.ts` checks that every ID a test
cites is listed here).

Owning tracks are from `src/private/plans/phase-19-simulation-fidelity-plan.md` §4: 19.2 noise
and analyzer, 19.3 transponder link, 19.4 antenna and pointing, 19.5 modem, 19.6 RF modules,
19.7 propagation, 19.8 measurement models.

## Noise and the spectrum analyzer (19.2)

Phase 19.2 closed DEV-NOISE-01, -02, -03, -05 and DEV-SA-01: every receive-side noise figure
(modem and beacon C/N, analyzer floor, AGC detector, antenna Tsys and G/T, link-budget tab,
weather evidence fact) is now k·T·B of one system temperature from `noise.ts` of `@klgs/equipment`
(sky, galactic, rain, spillover and sun through the feed, plus the LNB by Friis), at the LNA
input plane where carrier powers are referred. What remains:

| ID | Status | Deviation | Reality | Where |
|---|---|---|---|---|
| DEV-NOISE-04 | kept | Galactic noise (P.372 median) is modelled. Man-made noise is modelled only at the distant HF stations that answer the player (`hfNoiseFloorDbm`: residential at home, rural for a portable station; galactic noise is left out below 10 MHz). It is not modelled at the player's own receivers. Spillover (ground pickup) at the zenith is a per-antenna constant (default 5 K for a dish, 60 K for a wire antenna); its growth toward the horizon is a pattern integral over a flat, non-reflecting ground (`groundFraction`, `@klgs/equipment`). | Below ~300 MHz man-made noise (P.372 Fig. 10) can exceed galactic at a suburban site; hills, buildings and ground reflection change the pickup. | `@klgs/equipment` `noise.ts` `galacticNoiseK`; `antenna-configs.ts` `spilloverK` |
| DEV-NOISE-06 | kept | Sky brightness uses the engine's clear-sky gas attenuation (P.676-13 Annex 1 at the station's `surfaceWaterVapourGm3`, 7.5 g/m3 by default) with one mean radiating temperature, 275 K (P.618-14 section 3), instead of integrating each layer's emission; the noise is evaluated at the RX band centre, not per carrier. The chain at the LNA input (attenuation, sky brightness, antenna and system temperature, G/T) is re-derived from the standards in `antenna.reference.test.ts` at 5, 20 and 40 deg. | Layered radiative transfer at each carrier's frequency. | `AntennaCore.systemNoise` |
| DEV-NOISE-07 | kept | The spectrum analyzer's traces are statistical models of a log detector (Rayleigh noise, Gaussian RBW, raised-cosine carriers), not an FFT of sampled IQ; carriers are steady (only the noise fluctuates). Phase 51 integration: the RBW noise bandwidth, instrument noise floor (kT0 B + NF) and the log-detector bias and spread come from rftk (rftk); kept in klgs `spectrum-analyzer.ts` are the 16-sample video-averaging cap, the normal approximation of the mean of M bins (floor 0.01), the 0.999999 draw clamp, the auto-RBW coupling (span / 300), the roll-off smoothing of carrier shapes (sigma 0.2 Rs / 2.56), the coupling-offset raise of the floor, and the instrument-plus-line power sum. No channel-power or occupied-bandwidth readout exists in the app (rftk `channelPowerDbm` unused). | A real analyzer detects the summed waveform; modulated carriers are noise-like themselves. | `spectrum-data-processor.ts` |
| DEV-NOISE-08 | open | The Ku dish's antenna temperature at the LNA flange does not follow the Prodelin 1244 datasheet's curve. Engine against datasheet, K: 5 deg 65.5 / 56, 10 deg 47.5 / 51, 20 deg 37.1 / 48, 40 deg 31.5 / 41 (sky from P.676-13 Annex 1 at 7.5 g/m3, 5 K spillover, ground pickup that follows the elevation, 0.295 dB feed at 290 K). The 20 deg case is 23 % low (limit 15 %). The link-chain noise floor in `link.reference.test.ts` read 0.513 dB off (limit 0.5) until ground pickup followed the elevation, and passes now. Both passed until Annex 1 replaced the old gas heuristic, which overcharged Ku gas by about 0.2 dB at 20 deg. The datasheet assumes a different sky or ground pickup from ours, and no setting of this dish can follow it: from 40 to 5 deg the sheet rises 15 K, but the clear sky alone rises 31 K at the aperture, at least 27 K at the flange with the largest feed loss that the sheet's 41 K at 40 deg allows. Even the C-band sky, almost free of water vapour, would give 18 K. So the sheet's ground pickup would have to fall toward the horizon, or its sky is not a clear sky at each elevation; it states neither. The C-band 9 m dish matches its datasheet within 13 % at all four elevations and 6 % at 20 deg with the same model. Shown by a test in `antenna.reference.test.ts`; nothing retuned, so the 20 deg case still fails with `REFERENCE_STRICT=1`. | Datasheet antenna temperature. | `AntennaCore.systemNoise`, `DEFAULT_SPILLOVER_K` |
| DEV-NOISE-09 | kept | The LNB's front end ahead of the mixer has a fixed 40 dB gain, the bottom of the 40-65 dB conversion-gain range; the operator's gain trim acts after it, so the trim sets the IF level and leaves the noise temperature alone. Until phase 51 Friis referred the mixer through the whole trim, so a powered LNB trimmed to 20 dB read 143 K and at 0 dB 11,282 K. The split between front-end and IF gain is not on LNB datasheets; 40 dB is the in-spec case with the most mixer noise (+1.1 K at NF 0.6 dB over a noiseless front end). | Real LNB stage gains (unpublished; the unit noise figure is specified over the gain range). | `LNB_FRONT_END_GAIN_DB` in `lnb-module-core.ts` |

## Transponder link (19.3)

Phase 19.3 closed DEV-XPDR-01 to -03: every antenna's uplink goes through FSPL over the slant
range, gas and the pattern (sidelobes included) to the power an isotropic antenna at the
satellite collects; each transponder has an SFD, a G/T and a saturated EIRP, sets its input
back-off on the total drive (carriers and its own uplink noise), its output back-off from a
normalised TWTA (Saleh) or SSPA (Rapp) curve in fixed gain or ALC, shares the output by input
power, adds two-tone IM3 as noise over the passband for two or more carriers, and sends each
relayed carrier down with the C/N0 it picked up (uplink thermal and IM), which the receiver adds
to its own noise. GEO slant range follows the elevation. Uplinks to moving satellites are
Doppler-shifted for the transmitting station.

| ID | Status | Deviation | Reality | Where |
|---|---|---|---|---|
| DEV-XPDR-04 | open | Legacy GEO satellites have authored az/el, not look angles from an authored slot longitude. Since 19.4 a satellite with a reference station (`lookAnglesFrom`, all of Campaign 1) is seen elsewhere at the authored angles plus the real geometric difference between the sites (slot derived from the authored azimuth; nats-s03-F2), but the authored angles themselves are not always on a real GEO arc (C1's TIDEMARK-2 is "45 W" in the story, 102.8 W by its azimuth). Since 19.3 the slant range follows the elevation (spherical Earth, 35,793-41,679 km) instead of a fixed 38,000 km. Phase 20.2 replaces the angles with slots. | Look angles and range follow from station and slot. | `geo-geometry.ts` `geoSlantRangeKm`; `satellite.ts` |
| DEV-XPDR-05 | open | Beacons, the nats-eu SAR "video" downlinks and C5's SENTRY-7 service carrier are authored downlink EIRPs (dBm): the satellite generates them, they never load a transponder. Authored powers are dBm (dBW + 30) throughout, not the dBW the plan names. | Beacon and payload EIRP from the spacecraft's own chain; a relayed service carrier loads its transponder. | `satellite.ts`; `ham-sdr/satellites.ts`; `nats-eu/satellites.ts`; `signal-hunter/satellites.ts` |
| DEV-XPDR-06 | kept | Authored third-party uplinks (a satellite's `externalSignal` carriers and transponder-path interference events) are EIRPs that reach the satellite over its reference range, whatever the emitter's position (a legacy GEO satellite's slant range from its reference station; an orbital satellite's slant range at 30 deg elevation for its current orbit radius), with no pointing error. An event that gives an emitter position is charged clear-sky gas at that emitter's own elevation to the satellite (from sea level, never under 1 deg); one without a position, and every authored third-party carrier, is charged free space only. Rain is never charged, since no event gives a rate, and an emitter that cannot see the satellite is not cut off. Small-signal suppression of a weak carrier by a strong one is not modelled (the output is shared in proportion to input power); IM is the two-tone C/IM3 at the total drive spread evenly over the passband; the transfer curves are normalised class curves, not a particular tube. | An uplinker has a site, a dish, weather; a TWTA suppresses weak carriers by up to ~1 dB near saturation and its IM spectrum depends on the carrier plan. | `transponder-model.ts`; `Satellite.processSignals`, `uplinkReferenceRangeKm`, `emitterGasLossDb_` |
| DEV-XPDR-08 | kept | No light-time: a relayed carrier and its uplink change appear at once. A transponder's relayed noise has no spectrum of its own on the analyzer (it is carried on each relayed carrier as `upstreamCn0DbHz` and counted by the receiver), and the transponder's passband shape is not applied. | ~0.25 s each way through GEO; a lightly loaded transponder shows a noise pedestal over its passband. | `Satellite.processSignals`; `SpectrumDataProcessor` |

Phase 27 closed DEV-XPDR-07: two stations radiating one carrier are no longer merged into the stronger arrival (they interfere co-channel; the S3/S11 handover is break-before-make in one step, `TrafficControlManager.executeHandover`), and the Campaign 1 TDMA-composite stand-ins for VT-01/ME-02's own hub carrier are gone: a station's downlink is only what a TX chain radiates, and each scenario's TX start state follows its story.

## Antenna and pointing (19.4)

Phase 19.4 closed DEV-ANT-01, -02, -03, -05, -06 and -07: the pattern is ITU-R S.580-6 / S.465-6
under the Appendix 8 near-in pattern (`patternModel` honoured), the main-lobe error is charged
once, the off-axis angle is the great-circle separation with azimuth wrap, every satellite above
the horizon in the receive band is heard through the pattern (no acceptance box), program-track
LOCKED is the servo within 1 dB of beam of its commanded track, step-track is a dither hill-climb
on the measured beacon on SimClock, the pedestal has rate and acceleration limits per config
(9 m 0.5 deg/s, 4 m LEO tracker 10 deg/s), wind de-points the beam, and both anchor dishes meet
their datasheet gain at the flange. What remains:

| ID | Status | Deviation | Reality | Where |
|---|---|---|---|---|
| DEV-ANT-04 | open | Linear polarization skew is geometric only for legacy GEO satellites that name the station their authored look angles belong to (`lookAnglesFrom`, all of Campaign 1): their slot is derived from the authored azimuth there, and other stations get the geometric skew difference. Other campaigns' GEO satellites keep their authored skew (hashed ±45 deg when omitted) at every station. | Skew follows station and slot geometry. | `satellite.ts`; `geo-geometry.ts` |
| DEV-ANT-08 | kept | Servo limits are class values from the plan (9 m teleport pedestal 0.5 deg/s and 0.5 deg/s²; 4 m Ku LEO tracker 10 deg/s and 5 deg/s²), not a datasheet (no public 4 m tracker datasheet; Ted to confirm). The servo is an ideal rate/acceleration-limited follower with target-rate feed-forward: no structural modes, backlash or overshoot. Wind de-pointing is a deterministic coefficient × wind speed (no gusts), and servo jitter is an RMS angle; both are combined with the off-axis angle in quadrature (their mean loss). | Pedestal datasheets; gust spectra; servo bandwidth. | `antenna-configs.ts`; `AntennaCore.updateSlew_`, `effectiveOffAxisDeg_` |
| DEV-ANT-09 | open | A satellite in the sidelobes is received (adjacent-satellite interference exists), and since 19.3 a dish's uplink reaches every satellite through its whole pattern (sidelobe uplinks into adjacent satellites). Since 19.5 the receiver adds every overlapping carrier at the AGC output to N + I at any level, and the antenna passes on every carrier above its floor: a low C/I in the shared band only sets the degraded mark that displays read. The modem and the beacon (tracking) receiver each count every other carrier's in-band power once, including a second copy of the same uplink relayed by another satellite; the spectrum analyzer adds every carrier once per trace point. The beacon receiver still takes the strongest carrier centered in its search band as the beacon, so a wide carrier centered there would be read as the beacon at its full power. Carriers under −10 dB C/N in their own bandwidth are not carried at all (nor relayed by a transponder). | C/(N+I) with every co-channel carrier's power, at any level. | `AntennaCore.updateRxSignals_`, `updateTxSignals_` |
| DEV-ANT-10 | kept | Step-track's beacon measurement has no noise of its own (the beacon is a steady CW carrier against a deterministic noise floor), so the hill-climb never mis-steps on a noisy reading and its floor is the beacon lock threshold (6.5 dB C/N in 1 kHz), not a measurement-statistics limit. | Beacon receivers average against noise; step size and dwell trade against it. | `@klgs/equipment` `step-track.ts` |
| DEV-POL-01 | kept | The satellite's receive ports take the ground uplink by angle (H port at the satellite's skew, V port 90 deg from it, coupling cos^2 + L sin^2) with a fixed 30 dB cross-polar discrimination, L = 10^(-30/10). Neither the satellite nor its transponder config has an XPD field, so 30 dB is the typical figure the ground antenna also defaults to, not a per-satellite datasheet value. A terrestrial emitter is coupled by angle at the receive OMT like a satellite carrier, with its H taken as exactly horizontal at the receiving site. | A per-satellite XPD from the payload datasheet; a tilt for each terrestrial emitter. | `satellite.ts` `portShares_`; `omt-module.ts` `rxLinearCoupling` |
| DEV-ANT-POL-02 | kept | Circular reception (phase 51 ANT-POL-01): the feed's axial ratio is taken from its configured opposite-hand loss (else its XPD), and the matched and opposite-hand losses follow from it for an ideal circular wave (Stutzman, ch. 4); they sum to unit efficiency, so 18 dB of rejection costs 0.07 dB matched (was a fixed 0.5 dB, and 3 dB for the wrong hand when unconfigured). A circular feed with no handedness set is dual-circular (a port per hand) and receives either hand matched. Linear on circular is 10 log 2. The arriving wave's own axial ratio, tilt and Faraday rotation are not modelled. | Polarization efficiency from both axial ratios and the tilt between them. | rftk `circularPolarizationLossDb`; `AntennaCore.polMismatchLoss_dB_` |
| DEV-ANT-11 | kept | Dish half-power beamwidth is k lambda / D (rftk `halfPowerBeamwidthDeg`, k explicit). k is derived from a datasheet only for the CPI 9 m C-band (63.6, HPBW 0.53 deg at 4 GHz) and the Prodelin 1244 2.4 m Ku (65.7, 0.70 deg at 11.725 GHz); every other dish keeps the rule-of-thumb k = 70, which overstates a typical taper's beamwidth by 5 to 10 percent. | Per-antenna datasheet HPBW. | `antenna-configs.ts` `kBeamConst`; `AntennaCore.beamwidth3dB_deg_` |
| DEV-ANT-12 | kept | Linear polarization mismatch is rftk's incoherent XPD form -10 log(cos^2 s + L sin^2 s), L = 10^(-XPD/10): it removes the old hard knee at the XPD cap but adds the two coupling paths in power with no phase relation, so it is neither the coherent best nor worst case. Scintillation (rftk `scintillationFadeP618`, DEV-PROP-02) is not wired; it would attach to the per-carrier propagation loss in `AntennaCore.updateRxSignals_`. | Coherent cross-pol coupling; scintillation fade. | `AntennaCore.polMismatchLoss_dB_` |
| DEV-LNB-IF-01 | kept | LNB downconversion (phase 51 AMP-LNB-01): IF = abs(RF - LO) on either side of the LO, with the side set by the LO against RF (the authored `loInjection` label is gone; a mismatch used to make the IF negative and drop the carrier). High-side IF signals carry `isSpectrumInverted`; the demodulator resolves inversion in acquisition, so it costs no lock. The image is removed only by the feed's receive band (AntennaCore passes carriers inside its RX band): no separate image-reject filter or mixer image-rejection figure, so an LO set inside the receive band folds both sides onto one IF at full level. | An RF preselector with finite image rejection (typically 40 dB or more) and an image-reject mixer where fitted. | `lnb-module-core.ts` `calculateIfFrequency`, `isSpectrumInverted` |

## Modem and receiver (19.5)

Phase 19.5 closed DEV-MODEM-01 to -05: the modem locks on Es/N0 (noise in the symbol-rate
bandwidth, co-channel interference, the ADC's quantization and clipping noise) against its
MODCOD's DVB-S2 QEF threshold (EN 302 307 Table 13) + 1 dB implementation loss, with ±0.5 dB
hysteresis and a seeded acquisition time; "degraded" is under 1 dB of margin; frame errors,
frame sync and the decoded BER come from the coded curve; C/N0 and Es/N0 are on RX Analysis; the
ADC is a quantization (6.0206 N + 1.7609 dB over fs/2, rftk) and Bussgang clipping model; one carrier
gate (−10 dB C/N in the carrier's own bandwidth) serves every receive path, in Hz. What remains:

| ID | Status | Deviation | Reality | Where |
|---|---|---|---|---|
| DEV-MODEM-06 | kept | The coded packet-error curve is one representative DVB-S2 waterfall (PER 1e-1 to 1e-7 over 0.6 dB) anchored at each MODCOD's Table 13 point, not a per-MODCOD LDPC simulation. The engine's labels map onto DVB-S2: 8QAM → 8PSK, 16QAM → 16APSK, BPSK → QPSK at the same code rate less 3.01 dB; 7/8 (all), 1/2 (8PSK, 16APSK) are interpolated or extrapolated linearly in code rate. Roll-off is fixed at 0.2. Acquisition time is a formula (0.5 s + 2·10⁶ symbols, clamped 0.5-10 s, ±20 % seeded), not a carrier/timing-loop model. The payload panel shows a concatenated Viterbi + RS(255,223) view whose numbers are derived from the DVB-S2 PER. Phase 51 integration: the Table 13 values, uncoded BER/SER forms, Es/N0 and matched-filter integrals come from rftk (`@rftk` modem functions); kept in SignalRange are the 1.0 dB implementation loss, the lock and degraded margins, the Table 13 interpolation across code rates (7/8 everywhere, 1/2 for 8PSK and 16APSK are not in the standard; rftk throws for them), the coded PER waterfall, and the [1e-15, 0.5] clamp on the uncoded BER. 16APSK/32APSK use square 16QAM for the uncoded BER (no closed form for the rings). | Per-MODCOD simulated PER curves; a modem's own acquisition behaviour; LDPC/BCH decoder statistics. | `@klgs/equipment` `modcod.ts`; `fec-simulator.ts` |
| DEV-MODEM-07 | kept | ADC class values (8 bits ENOB, 200 Msps, full scale −22 dBm so the AGC target is −8 dBFS), not a datasheet. The ADC samples the modem's channel (every carrier overlapping the modem bandwidth plus the noise in it) after a tuner IF AGC with 30 dB of gain range and no attenuation, a class model of a satellite demodulator's tuner. The composite is treated as Gaussian, and its clipping distortion is applied to each carrier as white noise at the composite's signal-to-distortion ratio. | The demodulator's own tuner, ADC and AGC loops; distortion spectra that depend on the composite. | `@klgs/equipment` `adc.ts` |
| DEV-MODEM-08 | open | No analog/FM threshold model: Campaign 3's APT/FM payloads still use the digital labels and the DVB-S2 table (the plan's Q4 asks for an FM threshold of about 10 dB C/N in the 34 kHz APT channel). Phase 21/24. | FM threshold and capture effect. | `@klgs/equipment` `modcod.ts` |
| DEV-MODEM-09 | kept | Phase 51 (MODEM-BW-01) replaced the code-rate clip ratios (1/2 tolerated 40 % of the bandwidth, 7/8 85 %) with physics: the IF filter's Butterworth response and enabled notches shape the RRC pulse and the noise, and the decision-point SNR comes from the folded spectrum (truncation ISI and noise shaping). Professional modems use the unbiased output SNR of an **infinite-length** MMSE linear equalizer (Proakis and Salehi, *Digital Communications*, 5th ed., sec. 9.4-2); backyard SDR receivers use matched filter and sampler only. The folded-spectrum model is rftk's `demodFilterDistortion`. Amplitude response only: the filters' group delay is not modelled, and interference counted in Es/N0 is treated as white noise entering before the filters. A CW tone (zero bandwidth) counts at its full power when inside the modem band (it adds nothing outside it, as a wideband interferer outside the band adds nothing), weighted by the IF filter and notch response at its frequency, and in Es/N0 by the matched filter's raised cosine at its frequency. Lock needs the modem's set symbol rate (bandwidth / 1.2) within 1 % of the carrier's; a wrong setting reads as a symbol-rate mismatch instead of "clipped". | A finite-tap adaptive equalizer with its own convergence and residual MSE (for example the adaptive equaliser on the Newtec EL470 demodulator input; the Skyworks Si21662 demodulator's echo equalizer); group-delay distortion; a symbol-timing loop with a pull-in range set by the modem, not a fixed 1 %. | rftk `demodFilterDistortion`; `@klgs/equipment` `demodulator.ts` |

## RF modules and the reference chain (19.6)

Phase 19.6 closed DEV-RF-01, -02, -03 and -06: the HPA is a memoryless amplifier (Saleh AM/AM
and AM/PM for a TWTA, Rapp for an SSPA) behind an attenuator, with an explicit ALC mode (output
held at P1dB − back-off) or fixed gain (back-off calibrated on the rated drive), so input + gain =
output and the back-off is measured from P1dB; its two-tone C/IM3 comes from the curve and rises
as the back-off drops; IM3 products (several carriers) and spectral-regrowth shoulders (one) are
drawn on the TX analyzer. The BUC compresses softly (Rapp, P1dB at `saturationPower`), its
current and temperature follow the real drive in watts with first-order lags on SimClock, and a
staged fault scales its thermal resistance or adds supply current. Every LO error comes from the
reference chain: locked converters carry the GPSDO's fractional error (locked, holdover with its
time error, or a GNSS spoofer's ramp), unlocked ones a seeded random walk; LO phase noise rides
on the carriers and costs Es/N0 above the carrier-recovery loop. The LNB passband has skirts,
low- or high-side injection per config and `lnb-thermally-stable` waits out the stabilization
time. The IF filter (centre, bandwidth, Butterworth order) and the notch act by overlap integral.
Cable losses per segment are config (`RFFrontEndState.cables`). What remains:

| ID | Status | Deviation | Reality | Where |
|---|---|---|---|---|
| DEV-RF-05 | kept | On receive the OMT's nominal insertion loss is counted inside the antenna's feed loss (the anchor datasheets quote gain at the feed flange, after the OMT); only a fault that raises `insertionLoss` above the unit's nominal costs the carriers and adds its 290 K noise. On transmit the whole loss is charged. Cross-pol isolation is the authored spec plus a 0-5 dB per-unit scatter drawn once (19.4). | The OMT is one more passive between feed and LNA. | `omt-module.ts`; `SignalPathManager.antennaNoiseAtLnaK` |
| DEV-RF-07 | kept | Amplifiers are memoryless class curves fitted to the datasheet P1dB (Saleh with the normalised αφ = π/3, βφ = 1; Rapp smoothness from the P1dB-to-Psat gap): no memory effects or frequency response, and every carrier in a composite takes the composite gain (no small-signal suppression). An SSPA's two-tone IM3 is never better than its third-order intercept line, OIP3 = P1dB + 10 dB (a datasheet rule of thumb: the Rapp curve has no third-order term and alone reads unrealistically clean IM3 below compression). IM3 products of several carriers are scaled from the equal two-tone result at the same composite power (2 dB per dB of fᵢ, 1 dB per dB of fⱼ, width 2Bᵢ + Bⱼ); a single carrier's regrowth is two shoulders at the two-tone C/IM3. Products are drawn on the TX analyzer only and are not radiated (the transponder's C/IM is 19.3). HPA thermal: class-AB DC model (η at saturation 50 % TWTA, 30 % SSPA, 5 % idle), first-order lag τ = 2 min. | Measured AM/AM-AM/PM and memory; IM from the real composite; the amplifier's real thermal network. | `amplifier-models.ts`; `hpa-module-core.ts` |
| DEV-RF-08 | kept | LO phase noise is one plateau to a 10 kHz corner, 20 dB/decade beyond, with class values (synthesiser on the station reference −95 dBc/Hz; BUC on its TCXO −75; LNB whose PLL lost its reference −60); the demodulator tracks everything below Rs × 10⁻⁴ (at least 100 Hz). Free-running LO drift is a seeded random walk (BUC ±10 ppm start, 2 ppm/√h, ±30 ppm; LNB ±20 ppm, 5 ppm/√h, ±200 ppm) plus the LNB's 0.5 ppm/°C during warm-up. BUC power and heat are class values (24 V; 2.6 A idle; 2.4 A more at saturation, following the output amplitude; 0.30 °C/W; τ 10 min; a staged excess current belongs to the output stage, so muting removes it). Mixer spurs are fixed levels and not applied. | Measured phase-noise masks and loop bandwidths; oscillator temperature curves; the unit's datasheet supply current and thermal network. | `lo-reference.ts`; `buc-module-core.ts`; `lnb-module-core.ts` |
| DEV-RF-09 | kept | An IF filter with no configured centre is a channel filter centred on each carrier (the bank's legacy behaviour). Filters and notches act on carrier power by overlap integral with a raised-cosine (α 0.2) spectrum; the noise the demodulator sees is not filtered by them (the matched-filter view: a notched slice's signal energy is lost). The analyzer floor is not shaped by the IF filter or the LNB passband (it is shaped by notches). The LNB passband is flat across 950-2150 MHz with 3rd-order skirts (−3 dB 25 MHz beyond each edge). Gain and noise figure do not vary with temperature. | Real filter responses on signal and noise; temperature coefficients. | `filter-module-core.ts`; `notch-filter-module-core.ts`; `lnb-module-core.ts`; `spectrum-data-processor.ts` |
| DEV-RF-10 | kept | The GPSDO is a class OCXO: disciplined to ±2×10⁻¹² (a fixed per-unit offset), holdover a constant 4.64×10⁻¹⁰ offset (1.67 µs/h of time error) plus the configured ageing, Allan deviation a constant 10⁻¹¹ at 1 s (no τ dependence). A GNSS spoofer's time ramp passes straight to the disciplined frequency (rate µs/s → parts in 10⁶) with no loop filter or EFC limit. | The disciplining loop's time constant and pull range; σy(τ) curves. | `gpsdo-module-core.ts`; `gnss-threat-manager.ts` |
| DEV-FILT-01 | kept | Filter shapes are the narrow-band Butterworth band-pass and notch (klgs `filter-response.ts` and `notch-response.ts`) (symmetric on a linear frequency axis, valid for W ≪ f₀) with SignalRange policy around them: the insertion loss and noise floor per bandwidth setting are a class table (`FILTER_BANDWIDTH_CONFIGS`), the default orders are 6 (IF filter, `DEFAULT_IF_FILTER_ORDER`) and 4 (notch, `NOTCH_ORDER`), a carrier's loss is the 96-point midpoint overlap integral with its raised-cosine spectrum, and the skirt loss is clamped at 200 dB. | A true band-pass transformation (asymmetric), the unit's measured response and insertion loss, and an analytic overlap. | `filter-response.ts`; `filter-module-core.ts`; `notch-filter-module-core.ts` |

## Propagation and geometry (19.7)

ootk 7.1.0 (2026-10-07) closed DEV-PROP-07: `GroundObject.eci()` had put the observer on a
6371 km sphere while `rae()` used WGS84, 21.5 km apart at Galway, which tilted the Doppler line of
sight (up to 0.22 km/s of range-rate error near closest approach). The Doppler factor now matches the
finite-difference range rate within 3 m/s. Ground-site inertial states (`toJ2000`) are WGS84 too and
carry the Earth-rotation velocity.

| ID | Status | Deviation | Reality | Where |
|---|---|---|---|---|
| DEV-PROP-01 | kept | Live rain events use the authored instantaneous rate, each carrier's polarisation tilt (circular 45°, feed skew when a carrier records none), a representative 2.5 km cell depth and a finite-cell path factor (an older P.618 form, not P.618-14's horizontal reduction). Below 5° elevation the rain fade stays at its 5° value, as scintillation does (DEV-PROP-02), for the signal, the sky noise and the annual planning number. A real path is longer there, so a low dish in heavy rain loses more than the game shows: at 1°, 12 GHz and 25 mm/h the P.618-14 step 2 slant length for low angles gives 19.3 dB and the game 12.9 dB. Gas loss still uses the true elevation. At or below the horizon (no signal is received) rain is 0 dB. Below 1 GHz rain loss is taken as 0 dB (simulation approximation, as for gas loss in DEV-PROP-03: the real loss is small but not zero; rftk keeps its strict 1-55 GHz domain). Annual planning uses site climate and exceedance percentage. | P.838-3 specific loss and P.618-14 §2.2.1.1 for annual planning, both from rftk (`lib/rftk`) | `rain-loss.ts`, `AntennaCore.rainAttenuation_dB` |
| DEV-PROP-02 | kept | Tropospheric scintillation on each satellite path is a seeded first-order random process at the station (`PathFading` in `lib/klgs`). Its size is ITU-R P.618 §2.4.1 from rftk, for each dish's own diameter and efficiency. Authored: the time constant (Fresnel length over a 10 m/s wind, about a second), and one wet refractivity of 50 N-units for every site. Below 4 GHz the method's 4 GHz value is scaled by (f/4 GHz)^(7/12), and below 5 degrees elevation the 5 degree value is used. Fades are Gaussian in dB and are not saved: a restored game starts new ones. | The wet term and the wind follow the site and its weather; deep fades at low elevation follow P.618 §2.4.2. | `site-environment.ts`; `antenna-core.ts` |
| DEV-PROP-03 | open | Gas absorption is ITU-R P.676-13 Annex 1 (line-by-line, via rftk, P.835-6 reference atmosphere, station height as the lower end), at the fixed global-mean surface water-vapour density 7.5 g/m3 (no per-station humidity). The engine does not run Annex 1 at runtime: it reads a precomputed table (`src/simulation/data/gas-attenuation-table.json`, 1-31 GHz, elevation 1-90 degrees, the 11 station heights in use exactly, no height interpolation), generated offline from the private P.676-13 line tables by `src/private/app/gas-table/generate.ts` and interpolated by local cubic Lagrange in ln A (measured error under 0.34 of the 0.2% or 0.005 dB tolerance, recorded in the file header; checked against direct Annex 1 in `src/private/app/test/gas-table.private.test.ts`). Frequencies above 31 GHz, elevations outside 1-90 degrees, unlisted station heights and other humidities throw. It returns 0 dB below 1 GHz (137-139 MHz carriers; real value a few hundredths of a dB at 1 degree). The ITU validation cases (38-40 GHz) are checked against rftk directly, not the engine. There is no cloud (P.840) model. | Per-site humidity values (P.836) for the scenarios, P.840 clouds. | `src/simulation/gas-loss.ts`, `antenna-core.ts` `calculateAtmosphericLoss_` |
| DEV-PROP-04 | kept | The rise from a sun transit is computed: the solar flux the US Air Force RSTN measured on 2 March 2026 (public domain, NOAA NCEI), the dish's own beam over the Sun's disc, and rftk's `sourceAntennaTemperatureK`. Authored: the time of the event and how near the Sun passes, because legacy GEO satellites have authored look angles (DEV-XPDR-04); a test holds C1 S17 to the solar ephemeris for its date. Left out: the Sun in the sidelobes (the pattern there is a limit on peaks, not the gain), any frequency outside 245 MHz to 15.4 GHz, and the change of flux from day to day. | An event placed by the ephemeris from orbital look angles. | `src/weather/solar-noise.ts`; `weather-manager.ts`; `AntennaCore.solarNoiseRiseDb` |
| DEV-PROP-05 | open | Cloud, fog and dust weather events do nothing. (Since 19.4 wind and storm events de-point the beam: `windSpeedMps`, or 8/14/22 m/s by severity, 10/18/26 for a storm, times the antenna's `windDePointingCoef_deg_per_mps`.) | Cloud and fog attenuate at Ka. | `weather-manager.ts` |
| DEV-PROP-06 | open | The terrestrial path between ham stations is free space plus the loss of a smooth round Earth (ITU-R P.526-16 section 3.2, rftk `smoothEarthBasicTransmissionLoss`, average ground from NTIA Report 82-100 Table 3), with no terrain or clutter, and free space only below 10 MHz. The path from a ground emitter to a dish is still free space only: the emitters have no antenna height, and every horizon or diffraction function needs one. No refraction or light-time. (Uplink Doppler to moving satellites is modelled since 19.3.) | Antenna heights for ground emitters, then P.526 there too; terrain (P.452). | `link-model.ts`; `antenna-core.ts`; `orbital-satellite.ts` |

## Ham satellite link (Campaign 3, phase 51)

Phase 51 (HAM-SATLINK-01) audited the C3 satellite leg: the Doppler factor (ootk `dopplerFactor` = 1 − ṙ/c,
uplink corrected as f / factor) and the free-space loss (32.44 + 20 log f[MHz] + 20 log d[km]) are right, and
`erpDbm` on ham emissions is EIRP (antenna gains are dBi). The satellite's receiver had an unexplained +12 dB;
it is now its antenna gain, a config field.

| ID | Status | Deviation | Reality | Where |
|---|---|---|---|---|
| DEV-HAM-SAT-01 | kept | The satellite's receive antenna is a fixed 0 dBi (orientation-averaged whip or dipole on an unpointed bus), with no pattern, spin fading or polarization; its noise is kTB at 290 K (it looks at Earth) plus a 2 dB noise figure. | A real antenna pattern on a tumbling or spin-stabilised bus: deep nulls, Faraday rotation, spin fading at the ground station. | `satellite-link.ts` (`SATELLITE_RX_GAIN_DBI`); `station-core.ts` |

## Measurement models (19.8)

Phase 19.8 closed DEV-MEAS-03: telemetry frames flow only while a receiver on the station has frame
sync on the satellite's own carrier, and the packet error rate KLGS reports takes its share of the
frames. TALON-2's telemetry carrier is modulated (1 MHz BPSK 1/2), so a receiver can decode it.

| ID | Status | Deviation | Reality | Where |
|---|---|---|---|---|
| DEV-MEAS-01 | open | Ranging records the exact geometric range. | Noise, bias, station delay and light-time. | `commanding-manager.ts` |
| DEV-MEAS-02 | open | TDOA/FDOA σ are authored (1.5 µs / 3 Hz) with no ephemeris-error term. | σ from SNR, bandwidth and integration time plus ephemeris error. | geolocation console |
| DEV-MEAS-04 | open | EA J/S = HPA output + authored path gain − authored victim power. | J/S from both link budgets. | `electronic-attack-manager.ts` |
| DEV-MEAS-05 | open | GNSS spoofing is an authored time-offset walk (since 19.6 it drives the GPSDO's time and frequency error, and through it every disciplined LO, DEV-RF-10); the receiver's tracking loops are not modelled. | A spoofer captures the receiver's tracking loops. | `gnss-threat-manager.ts` |

## Units (19.3 with each track)

| ID | Status | Deviation | Where |
|---|---|---|---|
| DEV-UNIT-01 | open | Branded unit types are cast freely (transponder gain typed dBi); `power` means EIRP (beacons, downlinks, authored uplinks and interference events since 19.3) or received power (the ground chain, and the isotropic power a satellite collects from a ground uplink) depending on the path. (19.6 fixed the RF front end's dBm/10 HPA output, the transmitter power percentage taken as a ratio of logarithms, and the BUC thermal mW/W mix; filter, notch and LO units are Hz internally.) | across `src/equipment` |

## Gameplay conventions that lean on a deviation

These are rules authors and specs follow today. Each is re-decided, not silently broken, when
its deviation closes:

- "The board is never clean" before AOS: since 19.2 the AGC measures noise, so a pre-AOS LEO
  station no longer rails at max gain; it raises "AGC on noise only - passband power is noise, no traffic carrier"
  instead (decision recorded in the phase 19 plan, 19.2 status entry).
- `cnHoldSeconds` and "commit the displayed C/N" in the link-budget tab: workarounds for the old
  1 Hz position step. The hysteresis stays for grading; the comments are stale.
- Lock-delay timers and the HPA-on-muted-BUC instant fail. Since 19.5 the receive modem's lock
  needs Es/N0 over its MODCOD threshold (QPSK 3/4: 5.0 dB, about 4.2 dB of C/N in its channel)
  held for a seeded acquisition time (~0.6 s at 30 Msps); a carrier under threshold − 0.5 dB
  reads "no lock" on every surface, and content that quotes a lock or demod threshold quotes
  that number. Unit-test and headless harnesses must advance `SimClock` (run time) for a modem to
  lock.
- The zenith keyhole lesson (C2 S13) was partly an artefact of DEV-ANT-03. Since 19.4 it is the
  real one: a 10 deg/s, 5 deg/s² azimuth axis cannot follow the azimuth swing of a near-zenith pass,
  and the beam (true great-circle angle) falls off the spacecraft until the pedestal catches up.
- Program-track LOCKED means "the pedestal is on its commanded track", as on a real ACU, not "on
  the satellite": a stale ephemeris reads LOCKED while the beacon is down (C2 S7, C1 S18). Under an
  ACU automation fault the lock reads UNKNOWN (C1 S23).
- HPA back-off (since 19.6): with ALC on (Campaign 1 stations), output = P1dB − back-off whatever
  the drive, so a BUC de-rate is absorbed by the HPA's gain (the ALC's own alarm says when it
  runs out of range); with fixed gain (Campaign 2's GW-01 SSPA) the back-off is calibrated on the
  rated drive and a weak drive comes out weak. Either way input + gain = output, the back-off is
  measured from P1dB, and the two-tone IM3 rises about 2 dB per dB of back-off given up. The transponder's output back-off is from single-carrier saturation instead (the satellite convention), so the same word names two references: at P1dB a Saleh TWTA reads 0 dB on the HPA and 4.12 dB in the transponder convention (phase 51 AMP-HPA-01; rftk names will carry the reference). "Overdriven" (under 3 dB from P1dB) is an operating alarm, not a model quantity.
- "Tsys is the LNB noise temperature" was retired in 19.2: Tsys = antenna (sky, spillover, feed)
  + LNB, so an LNB fault costs 10 log((T_ant + T_new) / (T_ant + T_old)), not 10 log(T_new / T_old).
