/**
 * The product name of the SDR software the player runs on the bench laptop. The training game is SignalRange; this
 * program is SignalBench. Every player-visible mention of the program's own name comes from here.
 */
export const SIGNALBENCH_NAME = 'SignalBench';

/** What the laptop shows when the program is not running */
export const SIGNALBENCH_NOT_RUNNING = `${SIGNALBENCH_NAME} not running`;

/** The label of the laptop's launcher entry and of the button that opens the program */
export const SIGNALBENCH_OPEN_LABEL = `Open ${SIGNALBENCH_NAME}`;

/** The app version shown in the program's about line */
export const signalbenchVersion = (): string => (typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : 'dev');

/** The about line: name and version, as a program's title bar shows them */
export const signalbenchAbout = (): string => `${SIGNALBENCH_NAME} v${signalbenchVersion()}`;
