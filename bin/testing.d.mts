export interface RideOptions {
  rider?: 'beginner' | 'steady' | 'intervals' | 'idle' | 'stop' | 'dropout';
  seconds?: number;
  layout?: 'phone' | 'tablet';
  captureAt?: number[];
}

/** Pass a bundled JS Blob or the output of prepareUpload for a ZIP. */
export function simulateRide(build: Blob, options?: RideOptions): Promise<RideReport>;

export interface RideReport {
  elapsed: number;
  assets: number;
  progress: number | null;
  saves: number;
  finished: boolean;
  score: number | null;
  images: { at: number; png: Uint8Array }[];
}

export interface Visit extends RideReport {
  completedRides: number;
  restored: boolean;
}

export function simulateRevisit(build: Blob, options?: RideOptions): Promise<[Visit, Visit]>;
