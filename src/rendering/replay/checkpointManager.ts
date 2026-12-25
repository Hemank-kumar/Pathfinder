export interface CanvasCheckpoint {
  index: number;
  canvas: HTMLCanvasElement;
}

/**
 * Bounded offscreen canvas checkpoint cache so backward timeline seeking
 * restores the nearest snapshot and replays only a small delta instead of from event 0.
 */
export class ReplayCheckpointManager {
  private checkpoints: CanvasCheckpoint[] = [];
  private readonly interval: number;
  private readonly maxCheckpoints: number;
  private key: string = '';

  constructor(interval: number = 2500, maxCheckpoints: number = 10) {
    this.interval = Math.max(250, interval);
    this.maxCheckpoints = Math.max(2, maxCheckpoints);
  }

  public syncContextKey(nextKey: string): void {
    if (this.key !== nextKey) {
      this.clear();
      this.key = nextKey;
    }
  }

  public clear(): void {
    for (const cp of this.checkpoints) {
      cp.canvas.width = 0;
      cp.canvas.height = 0;
    }
    this.checkpoints = [];
  }

  public maybeCapture(sourceCanvas: HTMLCanvasElement, index: number): void {
    if (index <= 0 || sourceCanvas.width <= 0 || sourceCanvas.height <= 0) return;

    const bucket = Math.floor(index / this.interval) * this.interval;
    if (bucket <= 0) return;

    const last = this.checkpoints[this.checkpoints.length - 1];
    if (last && last.index >= bucket) return;

    const snap = document.createElement('canvas');
    snap.width = sourceCanvas.width;
    snap.height = sourceCanvas.height;
    const ctx = snap.getContext('2d');
    if (!ctx) return;

    ctx.drawImage(sourceCanvas, 0, 0);
    this.checkpoints.push({ index, canvas: snap });

    if (this.checkpoints.length > this.maxCheckpoints) {
      const evicted = this.checkpoints.shift();
      if (evicted) {
        evicted.canvas.width = 0;
        evicted.canvas.height = 0;
      }
    }
  }

  public findNearestBefore(targetIndex: number): CanvasCheckpoint | null {
    let best: CanvasCheckpoint | null = null;
    for (let i = this.checkpoints.length - 1; i >= 0; i--) {
      if (this.checkpoints[i].index <= targetIndex) {
        best = this.checkpoints[i];
        break;
      }
    }
    return best;
  }
}
