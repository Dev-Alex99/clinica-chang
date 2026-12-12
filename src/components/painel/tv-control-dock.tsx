import type { ReactNode } from "react";
import { FullscreenIcon, MicIcon, ShieldIcon, VolumeIcon } from "./tv-icons";

export interface TvControlDockProps {
  /** Hidden after a few seconds without a pointer or key, so the waiting room sees only calls. */
  readonly visible: boolean;
  readonly isFullscreen: boolean;
  readonly soundEnabled: boolean;
  readonly voiceEnabled: boolean;
  /** `null` when the clinic shows initials only: then there is nothing to switch. */
  readonly privacyMode: boolean | null;
  readonly onToggleFullscreen: () => void;
  readonly onToggleSound: () => void;
  readonly onToggleVoice: () => void;
  readonly onTogglePrivacy: () => void;
}

function DockButton({
  pressed,
  onClick,
  icon,
  children,
}: {
  readonly pressed: boolean;
  readonly onClick: () => void;
  readonly icon: ReactNode;
  readonly children: ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={pressed}
      className={`inline-flex h-11 items-center gap-2 rounded-full px-5 text-base font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent ${
        pressed
          ? "bg-primary-200/15 text-primary-100 hover:bg-primary-200/25"
          : "text-neutral-400 hover:bg-neutral-800 hover:text-neutral-200"
      }`}
    >
      {icon}
      {children}
    </button>
  );
}

/** The reception's controls on the TV itself: fullscreen, chime, voice and privacy. */
export function TvControlDock({
  visible,
  isFullscreen,
  soundEnabled,
  voiceEnabled,
  privacyMode,
  onToggleFullscreen,
  onToggleSound,
  onToggleVoice,
  onTogglePrivacy,
}: TvControlDockProps) {
  return (
    <nav
      aria-label="Controles do painel da TV"
      className={`fixed bottom-16 left-1/2 z-30 flex -translate-x-1/2 items-center gap-1 rounded-full border border-neutral-700 bg-neutral-900 p-1.5 shadow-lg transition-[opacity,translate] duration-300 ease-out 2xl:bottom-20 ${
        visible ? "translate-y-0 opacity-100" : "pointer-events-none translate-y-2 opacity-0"
      }`}
    >
      <button
        type="button"
        onClick={onToggleFullscreen}
        aria-pressed={isFullscreen}
        className="inline-flex h-11 items-center gap-2 rounded-full px-5 text-base font-medium text-neutral-100 transition-colors hover:bg-neutral-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
      >
        <FullscreenIcon active={isFullscreen} />
        Tela cheia (F)
      </button>

      <span aria-hidden="true" className="mx-1 h-6 w-px bg-neutral-700" />

      <DockButton
        pressed={soundEnabled}
        onClick={onToggleSound}
        icon={<VolumeIcon muted={!soundEnabled} />}
      >
        Som
      </DockButton>
      <DockButton pressed={voiceEnabled} onClick={onToggleVoice} icon={<MicIcon />}>
        Voz
      </DockButton>
      {privacyMode === null ? null : (
        <DockButton pressed={privacyMode} onClick={onTogglePrivacy} icon={<ShieldIcon />}>
          Privacidade: só iniciais
        </DockButton>
      )}
    </nav>
  );
}
