import { EventBus } from '../../src/events/event-bus';
import { Events } from '../../src/events/events';
import { EquipmentWait } from '../../src/simulation/equipment-wait';

describe('EquipmentWait', () => {
  beforeEach(() => EventBus.destroy());

  const wait = () =>
    new EquipmentWait(
      {} as never,
      'the antenna',
      () => false,
      () => true
    );

  it('may go on while nothing happens', () => {
    const w = wait();
    expect(w.interrupted).toBe(false);
    expect(w.interruption).toBeNull();
    w.dispose();
  });

  it('keeps the first reason it had to stop, for the operations log', () => {
    const w = wait();
    EventBus.getInstance().emit(Events.OBJECTIVE_ACTIVATED, {} as never);
    EventBus.getInstance().emit(Events.QUIZ_SHOW, {} as never);
    expect(w.interrupted).toBe(true);
    expect(w.interruption).toBe('a new task started');
    w.dispose();
  });

  it('stops listening once disposed', () => {
    const w = wait();
    w.dispose();
    EventBus.getInstance().emit(Events.QUIZ_SHOW, {} as never);
    expect(w.interruption).toBeNull();
  });
});
