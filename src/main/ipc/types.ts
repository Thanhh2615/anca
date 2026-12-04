import type { IpcMainInvokeEvent } from 'electron';

export type GuardedHandle = (
  channel: string,
  listener: (event: IpcMainInvokeEvent, ...args: any[]) => any
) => void;

export interface PollingController {
  isEnabled: () => boolean;
  setEnabled: (value: boolean) => boolean;
}

export interface CockpitRefreshState {
  pending: Promise<unknown> | null;
}
