export interface RideOptions {
  rider?: 'beginner' | 'steady' | 'intervals' | 'idle' | 'stop' | 'dropout';
  /** Serialized JSON for a disposable rider. */
  fixture?: string;
  fps?: number;
  trace?: { at: number; effort: number; paused?: boolean; disconnected?: boolean }[];
  seconds?: number;
  layout?: 'phone' | 'tablet';
  failAsset?: string;
  captureAt?: number[];
}

/** Pass a bundled JS Blob or the output of prepareUpload for a ZIP. */
export function simulateRide(build: Blob, options?: RideOptions): Promise<RideReport>;

export interface RideReport {
  resumed: boolean;
  checkpoints: number;
  readings: number;
  pauses: number;
  finishes: number;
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

export function simulateRevisit(build: Blob, options?: RideOptions, previousBuild?: Blob): Promise<[Visit, Visit]>;

export interface PartyOptions extends Pick<RideOptions, 'seconds' | 'layout' | 'fps' | 'failAsset'> {
  riders: (Pick<RideOptions, 'rider' | 'trace' | 'fixture'> & { ftp?: number })[];
}

export interface PartyReport extends Omit<RideReport, 'images'> {
  id: string;
  actions: number;
  missed: number;
  disconnects: number;
  returns: number;
}

export function simulateParty(build: Blob, options: PartyOptions): Promise<PartyReport[]>;
