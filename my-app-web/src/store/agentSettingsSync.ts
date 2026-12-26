import { createAction, type Dispatch } from '@reduxjs/toolkit';
import { agentSettingsReceived, agentSettingsSyncChanged, getAgentSettings, saveAgentState } from './agentSlice';
import type { AgentSettings, AgentSliceState } from './agentSlice';

export const retryAgentSettings = createAction('agents/retrySettings');
export const useServerAgentSettings = createAction('agents/useServerSettings');

interface SettingsResponse {
  projectId: string;
  revision: number;
  settings: AgentSettings;
}

export function sameAgentSettings(before: AgentSettings, after: AgentSettings) {
  const comparable = ({ autoDispatch, queueOrder, agents }: AgentSettings) => ({
    autoDispatch, queueOrder, agents: [...agents].sort((a, b) => a.id.localeCompare(b.id)),
  });
  return JSON.stringify(comparable(before)) === JSON.stringify(comparable(after));
}

class SettingsConflict extends Error {}

async function requestSettings(update?: SettingsResponse): Promise<SettingsResponse> {
  const response = await fetch('/api/agents', {
    cache: 'no-store',
    signal: AbortSignal.timeout(8000),
    ...(update && {
      method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(update),
    }),
  });
  if (response.status === 409) throw new SettingsConflict();
  if (!response.ok) throw new Error(`Agent settings HTTP ${response.status}`);
  return response.json() as Promise<SettingsResponse>;
}

export async function syncAgentSettings(
  getState: () => AgentSliceState,
  dispatch: Dispatch,
  mode: 'load' | 'save' | 'replace'
) {
  const sync = () => getState().settingsSync;
  if (mode === 'save' && (!sync().dirty || sync().status === 'conflict')) return;

  const remember = (remote: SettingsResponse, dirty: boolean) => {
    dispatch(agentSettingsSyncChanged({
      projectId: remote.projectId, revision: remote.revision, dirty, importPending: false,
      status: dirty ? 'saving' : 'ready',
    }));
    saveAgentState(getState());
  };

  try {
    if (mode !== 'save' || sync().revision === null) {
      const before = getAgentSettings(getState());
      const remote = await requestSettings();
      const current = getAgentSettings(getState());
      const { projectId, revision, dirty, importPending } = sync();
      const same = sameAgentSettings(current, remote.settings);
      const sameProject = projectId === remote.projectId;
      const canImport = remote.revision === 0 && projectId === null;

      if (mode === 'replace' && !sameAgentSettings(before, current)) throw new SettingsConflict();
      if (!same && mode !== 'replace' && dirty && !canImport && (!sameProject || revision !== remote.revision)) {
        throw new SettingsConflict();
      }
      const saveDraft = !same && mode !== 'replace' && (dirty || (importPending && canImport));
      if (!saveDraft && !same) dispatch(agentSettingsReceived(remote.settings));
      remember(remote, saveDraft);
    }

    while (sync().dirty) {
      const { projectId, revision } = sync();
      if (projectId === null || revision === null) return;
      const settings = getAgentSettings(getState());
      dispatch(agentSettingsSyncChanged({ status: 'saving' }));
      let saved: SettingsResponse;
      try {
        saved = await requestSettings({ projectId, revision, settings });
      } catch (error) {
        if (!(error instanceof SettingsConflict)) throw error;
        saved = await requestSettings();
        if (saved.projectId !== projectId || !sameAgentSettings(settings, saved.settings)) throw error;
      }
      remember(saved, !sameAgentSettings(getAgentSettings(getState()), settings));
    }
  } catch (error) {
    dispatch(agentSettingsSyncChanged({ status: error instanceof SettingsConflict ? 'conflict' : 'offline' }));
    saveAgentState(getState());
  }
}
