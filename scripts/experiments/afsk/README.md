# Single-transmission acoustic packet experiment

This experiment is separate from the game's packet-radio simulation. It uses the SignalRange FM core at 48 kHz to generate a diagnostic channel at 1200 baud with 1200 and 2200 Hz continuous-phase tones. The sample data are 40 synthetic pointing fixes with 16-bit satellite identifiers and angles in tenths of a degree. The frame format is experimental and does not implement AX.25.

The TypeScript transmitter emits one 320-symbol training sequence followed by 40 frames, each with 32 sync bits, a sequence byte, six bytes of pointing data and two CRC bytes. Two trailing bytes and a 10 ms filter tail end the burst. Each payload is sent once. There are no retries or error-correction copies. The 180320 PCM samples take 3.757 seconds, giving about 511 useful pointing bits per second excluding sequence numbers and framing.

The Java receiver runs on the listening device. It estimates the combined FM, speaker, room and microphone response from the training signal. Six carrier phases and six previous bits define the states of a Viterbi sequence detector. It estimates timing and gain from the known marker before scoring paths for each packet. Only after the decisions does it check CRC and compare the nine bytes with the expected values. A missing frame counts as a loss separately from bit errors. The receiver is an offline measurement tool that processes one short recording in memory.

Run the audio test suite for transmitter checks. The lab Android pair harness builds the receiver and tests silence, mismatch, erasure, digital loopback and simulated reflections before physical playback. No microphone access or playback is added to the game.

## Higher rates

Pass `makeBurst(fixes, baud, mark, space)` to select the symbol rate and tone indices. Each index represents one sixth of a turn per symbol. For example, `makeBurst(fixes, 3000, 3, 6)` sends 1500 and 3000 Hz at 3000 baud. The burst lasts 1.509 seconds (1273 useful bits/s). The default remains the 1200-baud reference. Both endpoints must agree on the profile. Supply `receiverProfile` as the second argument of `Burst.decode`. Its first four bytes contain the big-endian baud rate and the two indices, followed by the original 40 training bytes. Only the training sequence is transmitted before the frames.

The transmitter integrates phase across fractional symbol boundaries. The decoder averages fractional sample intervals onto an eight-sample grid. At 2400 baud and above it fits 12 symbols of channel response instead of seven. Each of the 384 states keeps its best path's five older symbols so that reflections over a longer interval can inform decisions without expanding the number of states. This is a reduced-state approximation. It trades some accuracy for bounded computation on the Nexus 5X.

A clean digital loopback alone says little about a real acoustic link. Check the noisy reflection control and both directions over the air with several payload batches before adopting a profile. Frequencies, the room and the two audio paths affect the outcome. The upper input limit of 6000 baud comes from the eight-sample grid.

## Acoustic channel probe

`Channel.signal()` makes 3.45 seconds of 48 kHz signed 16-bit PCM. Play it directly through the test speaker with fixed gain. This deliberately bypasses FM processing to isolate the acoustic path. `Channel.measure(samples)` runs on the receiver with the same sample format. A normalized match locates a 400–4000 Hz linear chirp. The strongest delayed matched-filter peak in the 2–50 ms window includes transducer ringing, filter response and room reflections. Delay is relative to the main peak. The noise estimate uses an 80 ms pause before the tones and may include residual reverberation.

Each frequency entry reports received RMS dBFS and combined second/third harmonics in dB relative to the fundamental. The measurement uses the central 80 ms of each 120 ms tone, with a 30 ms gap. Weak fundamentals can make harmonic ratios unreliable. These readings include playback and capture processing. They cannot separate individual transducers, measure absolute sound pressure or establish a modem error rate.

Run `javac -d /tmp/channel Channel.java ChannelTest.java && java -cp /tmp/channel labs.android.linktest.ChannelTest` from this directory to check silence, synchronization, known tone level and harmonics, a 5 ms echo and clipping.
