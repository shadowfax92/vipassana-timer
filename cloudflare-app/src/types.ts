export interface ChantingFile {
  file: string;
  duration: number;
}

export interface Recording {
  audioSrc: string;
  durationSeconds: number;
  sha256: string;
}

export interface Metadata {
  chanting: {
    "2min": ChantingFile[];
    "5min": ChantingFile[];
  };
  outro: string;
  gong: string;
}

export type SessionMode = "custom" | "guided";
export type ChantingDuration = "2min" | "5min" | "default" | "none";
export type MeditationDuration = number;
export type CustomInstructionType = "vipassana" | "anapana";

export interface SessionConfig {
  mode: SessionMode;
  enableGong: boolean;
  enableInstructions: boolean;
  // Custom recordings are independent of the short/long full guided sitting.
  customInstructionType: CustomInstructionType;
  enableMetta: boolean;
  introDuration: ChantingDuration;
  outroDuration: ChantingDuration;
  meditationMinutes: number;
}

export interface SessionStep {
  id: string;
  label: string;
  type: "audio" | "timer";
  audioSrc?: string;
  durationSeconds?: number;
  fadeInSeconds?: number;
}

export type SessionStatus = "idle" | "active" | "complete" | "error";

/** A recording owns the action offered at this position, including across retries. */
export interface AudioProgress {
  current: number;
  duration: number;
  recovery: null | { kind: "resume" | "retry"; run: () => void };
}
