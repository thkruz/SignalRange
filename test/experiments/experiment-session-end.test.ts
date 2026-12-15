import { ExperimentSession } from '@app/experiments/experiment-session';
import { fmVoiceReceiveBandwidth } from '@app/experiments/fm-voice-receive-bandwidth';

afterEach(() => {
  ExperimentSession.end();
});

describe('ExperimentSession.onEnd', () => {
  it('fires once when the session ends', () => {
    const session = ExperimentSession.start(fmVoiceReceiveBandwidth);
    const ended = vi.fn();
    session.onEnd(ended);
    ExperimentSession.end();
    ExperimentSession.end();
    expect(ended).toHaveBeenCalledTimes(1);
  });

  it('fires when a reset replaces the session, not for the new one', () => {
    const first = ExperimentSession.start(fmVoiceReceiveBandwidth);
    const ended = vi.fn();
    first.onEnd(ended);
    const second = first.reset();
    expect(ended).toHaveBeenCalledTimes(1);
    const endedSecond = vi.fn();
    second.onEnd(endedSecond);
    expect(endedSecond).not.toHaveBeenCalled();
  });

  it('unsubscribe stops the callback', () => {
    const session = ExperimentSession.start(fmVoiceReceiveBandwidth);
    const ended = vi.fn();
    session.onEnd(ended)();
    ExperimentSession.end();
    expect(ended).not.toHaveBeenCalled();
  });
});
