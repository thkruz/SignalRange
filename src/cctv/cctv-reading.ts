import type { GroundStation } from '@app/assets/ground-station/ground-station';
import { SimClock } from '@app/simulation/sim-clock';
import { SimulationManager } from '@app/simulation/simulation-manager';
import { withDarkUnits } from '@app/site3d/faults/fault-state';
import { WeatherManager } from '@app/weather/weather-manager';
import type { CctvReading } from './cctv-monitor';
import { liveStates } from './indoor/live-states';
import { boardStates, StationBoardReader } from './indoor/station-board';

/** What the yard and the rooms of a station show, read from the game each time it is called */
export function stationReading(station: GroundStation, antennaIndex: number): () => CctvReading {
  const board = new StationBoardReader(station);
  const antenna = station.antennas[antennaIndex];
  const stationId = station.state.id;

  return () => ({
    azimuth: antenna.state.azimuth,
    elevation: antenna.state.elevation,
    polarization: antenna.state.polarization,
    isPowered: antenna.state.isPowered,
    clockMs: SimClock.nowMs(),
    runMs: SimClock.runMs(),
    events: WeatherManager.getInstance().getActiveWeatherEvents(stationId),
    windMps: antenna.state.windSpeed_mps,
    iceDb: antenna.state.iceAccumulation_dB,
    rooms: () =>
      withDarkUnits(stationId, {
        ...liveStates(station, (id) => SimulationManager.getInstance().getSatByNoradId(id)?.name),
        ...boardStates(board.read(SimClock.nowMs())),
      }),
  });
}
