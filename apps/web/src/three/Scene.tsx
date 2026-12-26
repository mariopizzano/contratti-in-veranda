import { useSyncExternalStore, type JSX } from 'react';
import { Environment, Lightformer } from '@react-three/drei';
import type { GameView, Theme } from '@monopoly/protocol';
import type { ThemeArtBundle } from '../theme-art';
import type { StageController } from './controller';
import { QUALITY_SETTINGS, type QualityLevel } from './quality';
import { Board, JailCell } from './Board';
import { BoardPicker } from './BoardPicker';
import { sceneTones } from './tones';
import { SUN_POSITION } from './home/paint';
import { Tokens } from './Tokens';
import { Dice } from './Dice';
import { Buildings } from './Buildings';
import { Cards } from './Cards';
import { Money } from './Money';
import { Effects } from './Effects';
import { CameraRig } from './CameraRig';
import { DeskLayer } from './desk';

export function Scene({
  controller,
  theme,
  art,
  game,
  quality,
  myId,
  onSpaceSelect,
  selectedSpace,
  dark = false,
}: {
  controller: StageController;
  theme: Theme;
  art: ThemeArtBundle | null;
  game: GameView | null;
  quality: QualityLevel;
  myId: string;
  onSpaceSelect?: (space: number | null) => void;
  selectedSpace?: number | null;
  dark?: boolean;
}): JSX.Element {
  const q = QUALITY_SETTINGS[quality];
  // Re-render when the controller emits (token roster, theme, setSelectedTrade/setTradeDraft) so
  // anything reading controller.selectedTradeId / tradeDraft (DeskLayer) stays in sync.
  useSyncExternalStore(controller.subscribe, controller.getVersion, controller.getVersion);
  const tones = sceneTones(dark);
  return (
    <>
      <color attach="background" args={[tones.background]} />
      <fog attach="fog" args={[tones.background, 60, 230]} />

      {/* Procedural, fully local environment (drei Environment + Lightformers; no presets, URLs or CDN). */}
      <Environment resolution={quality === 'low' ? 128 : 256} frames={1} environmentIntensity={tones.environment}>
        <Lightformer form="rect" intensity={2.6} color="#fffaf2" position={[0, 15, 3]} target={[0, 0, 0]} scale={[18, 9, 1]} />
        <Lightformer form="rect" intensity={1.3} color="#b9d4ff" position={[-15, 7, 7]} target={[0, 0, 0]} scale={[10, 6, 1]} />
        <Lightformer form="rect" intensity={2} color="#fff0dd" position={[13, 8, -11]} target={[0, 0, 0]} scale={[8, 6, 1]} />
        <Lightformer form="ring" intensity={1.4} color="#ffffff" position={[8, 4, 14]} target={[0, 0, 0]} scale={5} />
      </Environment>

      <ambientLight intensity={tones.ambient} color="#ffffff" />

      {/* Sole: unica luce che proietta ombre. Direzionale, così i dadi vicini alla camera non si bruciano. */}
      <directionalLight
        position={SUN_POSITION}
        intensity={tones.key}
        color={tones.keyColor}
        castShadow={q.shadows}
        shadow-mapSize-width={q.shadowMapSize}
        shadow-mapSize-height={q.shadowMapSize}
        shadow-bias={-0.0004}
        shadow-normalBias={0.035}
        shadow-radius={4}
        shadow-camera-left={-19}
        shadow-camera-right={19}
        shadow-camera-top={19}
        shadow-camera-bottom={-19}
        shadow-camera-near={6}
        shadow-camera-far={64}
      />
      {/* Fill */}
      <directionalLight position={[-12, 10, 6]} intensity={0.75} color="#f3f7ff" />
      {/* Soft rim from behind */}
      <directionalLight position={[-5, 9, -14]} intensity={0.5} color="#fff1e0" />
      {/* Cool accent rim */}
      <directionalLight position={[6, 12, -10]} intensity={0.35} color="#8fb6ff" />

      <Board controller={controller} theme={theme} art={art} game={game} quality={quality} myId={myId} tones={tones} />
      <BoardPicker controller={controller} selected={selectedSpace ?? null} onSelect={onSpaceSelect} />
      <JailCell controller={controller} />
      <Tokens controller={controller} game={game} />
      <Dice controller={controller} />
      <Buildings controller={controller} theme={theme} />
      <Cards controller={controller} theme={theme} art={art} quality={quality} />
      <Money controller={controller} theme={theme} art={art} quality={quality} />
      <Effects controller={controller} />
      <DeskLayer
        theme={theme}
        game={game}
        myId={myId}
        selectedTradeId={controller.selectedTradeId}
        tradeDraft={controller.tradeDraft}
        onTradeAction={(action) => controller.tradeClickHandler?.(action)}
      />
      <CameraRig controller={controller} />
    </>
  );
}
