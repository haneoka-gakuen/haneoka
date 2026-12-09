// L3 — GEB
// Input: the Cubism web runtime's CubismModelViewer instance.
// Output: the viewer surface the Live2D workspace, studio and image tool call.
// Pos: [Map](../L2-2.md); host-side contract for .dependencies/vega-plugin-cubism.
// Effects/Dependencies: matches CubismModelViewer, including transport readback, seek, in-memory motions,
//   physics while frozen and part thumbnails.
import type { CubismTextureVariant } from "@haneoka/vega-plugin-cubism";

export type Parameter = { id: string; value: number; minimum: number; maximum: number; defaultValue: number };
export type Part = { id: string; opacity: number };

export interface MotionPlayback {
  readonly name: string;
  readonly position: number;
  readonly duration: number;
  readonly fps: number;
  readonly loop: boolean;
  readonly playing: boolean;
}

export interface Viewer {
  readonly ready: boolean;
  readonly isMotionPlaying: boolean;
  readonly isMotionBusy: boolean;
  captureFrame(notify?: boolean): boolean;
  captureSupersampled(scale: number, copy: (canvas: HTMLCanvasElement) => void): boolean;
  load(options: {
    modelUrl: string;
    textureVariants?: readonly CubismTextureVariant[];
    harmonicMotion?: unknown;
    defaultMotionName?: string;
    autoIdleMotion?: boolean;
    defaultExpressionName?: string;
    signal?: AbortSignal;
  }): Promise<void>;
  setSize(width: number, height: number): void;
  setBreathEnabled(value: boolean): void;
  setEyeBlinkEnabled(value: boolean): void;
  setPaused(value: boolean): void;
  setPoseFrozen(value: boolean, options?: { physics?: boolean }): void;
  setLoopMotion(name: string | null): void;
  setPlaybackSpeed(rate: number): void;
  setParameterOverrides(values: Record<string, number>): void;
  setPartOpacities(values: Readonly<Record<string, number>>): void;
  setPartOpacity(id: string, opacity: number): void;
  setBackgroundColor(color: { r: number; g: number; b: number } | null): void;
  setTransform(transform: { offsetX: number; offsetY: number; scale: number }): void;
  setLookPosition(x: number, y: number): void;
  setLookAtClientPosition(clientX: number, clientY: number, anchor?: { x: number; y: number } | null): void;
  parameters(): Parameter[];
  parts(): Part[];
  playMotion(
    name: string,
    fadeInSecondsOrOptions?: number | { oneShot?: boolean },
    options?: { oneShot?: boolean },
  ): boolean;
  playMotionAt(name: string, positionSeconds: number, fadeInSeconds?: number, options?: { loop?: boolean }): boolean;
  renderNow(): void;
  finishMotionPreview(): void;
  playExpression(name: string): boolean;
  stopMotions(): void;
  destroy(): void;
  motionPlayback(): MotionPlayback | null;
  seekMotion(seconds: number): boolean;
  playMotionData(
    name: string,
    motion3: unknown,
    options?: { loop?: boolean; fadeInSeconds?: number; fadeOutSeconds?: number },
  ): boolean;
  capturePart(id: string, size: number): HTMLCanvasElement | null;
}
