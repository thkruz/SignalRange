# Single-transmission acoustic packet experiment

This experiment is separate from the game's packet-radio simulation. It uses the SignalRange FM core at 48 kHz to generate a diagnostic channel at 1200 baud with 1200 and 2200 Hz continuous-phase tones. The sample data are 40 synthetic pointing fixes with 16-bit satellite identifiers and angles in tenths of a degree. The frame format is experimental and does not implement AX.25.

The TypeScript transmitter emits one 320-symbol training sequence followed by 40 frames, each with 32 sync bits, a sequence byte, six bytes of pointing data and two CRC bytes. Two trailing bytes and a 10 ms filter tail end the burst. Each payload is sent once. There are no retries or error-correction copies. The 180320 PCM samples take 3.757 seconds, giving about 511 useful pointing bits per second excluding sequence numbers and framing.

The Java receiver runs on the listening device. It estimates the combined FM, speaker, room and microphone response from the training signal. Six carrier phases and six previous bits define the states of a Viterbi sequence detector. It estimates timing and gain from the known marker before scoring paths for each packet. Only after the decisions does it check CRC and compare the nine bytes with the expected values. A missing frame counts as a loss separately from bit errors. The receiver is an offline measurement tool that processes one short recording in memory.

Run the audio test suite for transmitter checks. The lab Android pair harness builds the receiver and tests silence, mismatch, erasure, digital loopback and simulated reflections before physical playback. No microphone access or playback is added to the game.
