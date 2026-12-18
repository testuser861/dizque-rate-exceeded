import React from 'react';
import type { GamepadProfile } from '../game/gamepad';
import type { CaldasPlace, CustomWaypoint, LatLng, SideMission, Vehicle, WantedState } from '../game/types';
import { CaldasrottenMenuMap } from './CaldasrottenMenuMap';

interface MapPickerModalProps {
  open: boolean;
  playerPos: LatLng;
  playerHeading?: number;
  vehicles?: Vehicle[];
  places: CaldasPlace[];
  missions: SideMission[];
  activeWaypoint: CustomWaypoint | null;
  wantedLevel?: number;
  wantedState?: WantedState;
  crimeArea?: { lat: number; lng: number; radiusM: number } | null;
  gamepadConnected?: boolean;
  gamepadProfile?: GamepadProfile;
  onClose: () => void;
  onSelectDestination: (dest: LatLng, label: string) => void;
  onClearDestination: () => void;
  onLaunchMission?: (missionId: string) => void;
}

export const MapPickerModal: React.FC<MapPickerModalProps> = ({
  open,
  playerPos,
  playerHeading = -Math.PI / 2,
  vehicles = [],
  places,
  missions,
  activeWaypoint,
  wantedLevel = 0,
  wantedState = 'none',
  crimeArea = null,
  gamepadConnected = false,
  gamepadProfile = 'xbox',
  onClose,
  onSelectDestination,
  onClearDestination,
  onLaunchMission,
}) => {
  return (
    <CaldasrottenMenuMap
      open={open}
      playerPos={playerPos}
      playerHeading={playerHeading}
      vehicles={vehicles}
      places={places}
      missions={missions}
      activeWaypoint={activeWaypoint}
      wantedLevel={wantedLevel}
      wantedState={wantedState}
      crimeArea={crimeArea}
      gamepadConnected={gamepadConnected}
      gamepadProfile={gamepadProfile}
      onClose={onClose}
      onSelectDestination={onSelectDestination}
      onClearDestination={handleClearDestinationFallback(onClearDestination)}
      onLaunchMission={onLaunchMission}
    />
  );
};

function handleClearDestinationFallback(fn: () => void) {
  return fn;
}
