import type { Character } from './modal/character-enum';
import type { Objective } from './objectives';
import type { SceneData } from './presentation/scene-modal';
import type { DialogClip, SimulationSettings } from './scenario-manager';

export interface ScenarioData {
  id: string;
  isDisabled?: boolean;
  prerequisiteScenarioIds?: string[];
  /** Suggested preparation, independent of hard prerequisites. */
  recommendedAfterId?: string;
  /** Scored separately from the main campaign. */
  optionalPractice?: boolean;
  /** Independently scored exercise offered after a mission, outside both campaign totals. */
  followUpFor?: string;
  url: string;
  imageUrl: string;
  number: number;
  title: string;
  subtitle: string;
  duration: string;
  difficulty: 'beginner' | 'intermediate' | 'advanced';
  missionType: string;
  description: string;
  equipment: string[];
  /** Optional story scene before the briefing; campaign prologues have built-in defaults. */
  openingScene?: Partial<SceneData>;
  settings: SimulationSettings;
  objectives?: Objective[];
  /** The people of the mission, on a menu card only: a full mission has them in its dialog */
  crew?: Character[];
  dialogClips?: {
    intro?: DialogClip;
    /** Played when the keyed objective COMPLETES */
    objectives?: Record<string, DialogClip>;
    /**
     * Played when the keyed objective BECOMES ACTIVE. Use for a line that
     * introduces a step; a completion clip keyed to the previous objective
     * reads as late or early whenever that objective finishes on its own.
     */
    objectivesOnStart?: Record<string, DialogClip>;
  };
  /** Optional scenario-wide time limit in seconds */
  timeLimitSeconds?: number;
  /**
   * Seed for every random stream in the run. Defaults to FNV-1a of `id`;
   * `?seed=` in the URL overrides both (see simulation/rng.ts).
   */
  seed?: number;
}
