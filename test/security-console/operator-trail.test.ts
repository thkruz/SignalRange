import { QuizManager } from '@app/modal/quiz-manager';
import { ScenarioManager } from '@app/scenario-manager';
import { type AuditEventConfig, SecurityConsoleCore, sortAuditByTimestamp } from '@app/security-console/security-console-core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const e = (id: string, timestampLabel: string): AuditEventConfig => ({ id, timestampLabel, actor: 'a', action: 'x', category: 'auth', severity: 'info' });

function start(operatorAccountId?: string): SecurityConsoleCore {
  SecurityConsoleCore.destroy();
  ScenarioManager.getInstance().settings = {
    ...ScenarioManager.getInstance().settings,
    security: { accounts: [{ id: 'op-guest', name: 'Guest', role: 'Maintenance', status: 'active' }], events: [], operatorAccountId },
  };

  return SecurityConsoleCore.getInstance();
}

describe('audit trail of the player (nats-eu S6, issue 560)', () => {
  let settings: ReturnType<typeof ScenarioManager.getInstance>['settings'];
  beforeEach(() => {
    settings = ScenarioManager.getInstance().settings;
  });
  afterEach(() => {
    SecurityConsoleCore.destroy();
    ScenarioManager.getInstance().settings = settings;
  });

  it('writes every retune and account change under the operator, also a second one', () => {
    const core = start('op-duty');
    core.recordOperatorAction('RX: M1: Tuned to 1414.00 MHz', 'config');
    core.recordOperatorAction('RX: M1: Tuned to 1370.00 MHz', 'config');
    core.setAccountStatus('op-guest', 'disabled');
    core.setAccountStatus('op-guest', 'disabled');
    expect(core.getVisibleLog().map((x) => `${x.actor} ${x.action}`)).toEqual([
      'op-duty RX: M1: Tuned to 1414.00 MHz',
      'op-duty RX: M1: Tuned to 1370.00 MHz',
      'op-duty Account op-guest: active -> disabled',
    ]);
  });

  it('writes nothing in a mission that does not name the operator', () => {
    const core = start();
    core.recordOperatorAction('RX: M1: Tuned to 1414.00 MHz', 'config');
    core.setAccountStatus('op-guest', 'disabled');
    expect(core.getVisibleLog()).toEqual([]);
  });

  it('lists earlier days first, by date', () => {
    const sorted = sortAuditByTimestamp([e('b', '26 Apr 18:00 UTC'), e('t', '02:55 UTC'), e('a', '25 Apr 20:20 UTC'), e('u', '03:27 UTC')]);
    expect(sorted.map((x) => x.id)).toEqual(['a', 'b', 't', 'u']);
  });
});

describe('two questions of one step', () => {
  it('are asked in their authored order', () => {
    const quiz = QuizManager.getInstance();
    quiz.registerQuiz('two-questions', 0, 'first?', ['a', 'b'], 0);
    quiz.registerQuiz('two-questions', 1, 'second?', ['a', 'b'], 0);
    expect(quiz.getPendingQuizKey()).toBe('two-questions:0');
  });
});
