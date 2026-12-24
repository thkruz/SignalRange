export type ProblemCode =
  | 'bad-shape'
  | 'duplicate-part'
  | 'duplicate-id'
  | 'unknown-model'
  | 'unknown-part'
  | 'unknown-room'
  | 'unknown-rack'
  | 'unknown-outside'
  | 'missing-port'
  | 'outside-end'
  | 'not-a-rack-unit'
  | 'outside-rack'
  | 'overlap'
  | 'loop'
  | 'wrong-room'
  | 'unknown-route'
  | 'does-not-connect'
  | 'port-full'
  | 'outside-walls'
  | 'off-wall'
  | 'bad-room'
  | 'bad-spot'
  | 'unknown-spot'
  | 'spot-in-use';

/** The cables are wrong, but everything has a place */
export const isCableTrouble = ({ code }: Problem): boolean => code === 'does-not-connect' || code === 'port-full';

/** Everything has a place, though not a good one: such a layout can still be opened and put right */
export const isMild = (problem: Problem): boolean => isCableTrouble(problem) || problem.code === 'outside-walls' || problem.code === 'off-wall';

/** Why a layout is wrong, or why an edit is refused */
export interface Problem {
  readonly code: ProblemCode;
  /** The part, model, rack, end or place in the file that it is about */
  readonly subject: string;
  /** Where the subject was used: a rack, a cable, a part */
  readonly where?: string;
  /** The parts that are in the way */
  readonly parts?: readonly string[];
  /** Said by the check itself, for the player */
  readonly why?: string;
}

export type Refusal = { readonly ok: false; readonly reason: Problem };

export const refuse = (code: ProblemCode, subject: string, more: Omit<Problem, 'code' | 'subject'> = {}): Refusal => ({ ok: false, reason: { code, subject, ...more } });

const TEXT: Record<ProblemCode, (p: Problem) => string> = {
  'bad-shape': (p) => `${p.subject} must be ${p.where}`,
  'duplicate-part': (p) => `Two parts are named ${p.subject}`,
  'duplicate-id': (p) => `Two ${p.where} have the id ${p.subject}`,
  'unknown-model': (p) => `The parts catalog has no model ${p.subject}`,
  'unknown-part': (p) => `There is no part ${p.subject}`,
  'unknown-room': (p) => `There is no room ${p.subject}`,
  'unknown-rack': (p) => `There is no rack ${p.subject}`,
  'unknown-outside': (p) => `${p.subject} is not in the list of things outside`,
  'missing-port': (p) => `There is no connector ${p.subject}`,
  'outside-end': (p) => `${p.subject} is outside the rooms`,
  'not-a-rack-unit': (p) => `${p.subject} does not go in a rack`,
  'outside-rack': (p) => `${p.subject} does not fit inside ${p.where} there`,
  overlap: (p) => `${p.subject} needs the space of ${p.parts?.join(', ')}`,
  loop: (p) => `${p.subject} would stand on itself`,
  'wrong-room': (p) => `${p.subject} is in another room than what it stands on`,
  'unknown-route': (p) => `There is no cable route ${p.subject}`,
  'does-not-connect': (p) => p.why ?? `${p.subject} does not connect`,
  'port-full': (p) => `${p.subject} has no room for ${p.parts?.length} cables`,
  'outside-walls': (p) => `${p.subject} is outside the walls of ${p.where}`,
  'off-wall': (p) => `${p.subject} hangs free of the ${p.where}`,
  'bad-room': (p) => p.why ?? 'The walls do not go together',
  'bad-spot': (p) => p.why ?? `The camera spot ${p.subject} is not right`,
  'unknown-spot': (p) => `There is no camera spot ${p.subject}`,
  'spot-in-use': (p) => p.why ?? `The camera spot ${p.subject} is in use`,
};

export const explain = (problem: Problem): string => TEXT[problem.code](problem);
