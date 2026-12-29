import { createAction, createSlice, type Dispatch, type PayloadAction } from '@reduxjs/toolkit';
import { createSeedWorkspace } from '@/data/seed';
import { createId, loadLegacyWorkspace } from '@/lib/storage';
import type { WorkspaceState } from '@/types/kanban';
import type { RootState } from './index';
import { hydrateWorkspace } from './workspaceSlice';

const endpoint = '/api/workspace';
const CACHE_KEY = 'bangviec_workspace_v3';

interface WorkspaceVersion {
  projectId: string | null;
  revision: number | null;
  dirty: boolean;
  importPending: boolean;
  writeIds: string[];
  bridgeDraftIds: string[] | null;
}

interface WorkspaceCache extends WorkspaceVersion {
  workspace: WorkspaceState;
}

interface WorkspaceResponse {
  projectId: string;
  revision: number;
  workspace: WorkspaceState | null;
  writeId?: string;
  etag: string | null;
}

interface WorkspaceSyncState extends WorkspaceVersion {
  status: 'loading' | 'ready' | 'saving' | 'offline' | 'conflict' | 'invalid';
  etag: string | null;
  bridgeBatch: boolean;
}

const emptyVersion: WorkspaceVersion = {
  projectId: null, revision: null, dirty: false, importPending: false, writeIds: [], bridgeDraftIds: null,
};
const initialState: WorkspaceSyncState = { ...emptyVersion, status: 'loading', etag: null, bridgeBatch: false };

const workspaceSyncSlice = createSlice({
  name: 'workspaceSync',
  initialState,
  reducers: {
    workspaceVersionChanged(state, action: PayloadAction<Partial<Omit<WorkspaceSyncState, 'status'>>>) {
      Object.assign(state, action.payload);
    },
    workspaceSyncStatusChanged(state, action: PayloadAction<WorkspaceSyncState['status']>) {
      state.status = action.payload;
    },
    bridgeBatchStarted(state) {
      state.bridgeBatch = true;
    },
    bridgeBatchEnded(state) {
      state.bridgeBatch = false;
    },
  },
});

export const { workspaceVersionChanged, bridgeBatchStarted, bridgeBatchEnded } = workspaceSyncSlice.actions;
const { workspaceSyncStatusChanged } = workspaceSyncSlice.actions;
export const startWorkspaceSync = createAction('workspaceSync/start');
export const saveWorkspaceDraft = createAction('workspaceSync/saveDraft');
export const retryWorkspaceSync = createAction('workspaceSync/retry');
export const useServerWorkspace = createAction('workspaceSync/useServer');
export default workspaceSyncSlice.reducer;

export function loadWorkspaceCache(): WorkspaceCache {
  try {
    const raw = window.localStorage.getItem(CACHE_KEY);
    if (raw) {
      const saved = JSON.parse(raw) as WorkspaceCache;
      if (saved.workspace?.version === 2 && saved.workspace.boards.length > 0) {
        return { ...emptyVersion, ...saved };
      }
    }
  } catch {
    // Use the original cache when the sync cache is unavailable.
  }
  const legacy = loadLegacyWorkspace();
  return { ...emptyVersion, importPending: legacy !== null, workspace: legacy ?? createSeedWorkspace() };
}

function snapshot({ version, activeBoardId, boards, members, bridgeEventIds }: WorkspaceState): WorkspaceState {
  return { version, activeBoardId, boards, members, bridgeEventIds };
}

export function saveWorkspaceCache({ workspace, workspaceSync }: RootState) {
  const { projectId, revision, dirty, importPending, writeIds, bridgeDraftIds } = workspaceSync;
  try {
    window.localStorage.setItem(CACHE_KEY, JSON.stringify({ projectId, revision, dirty, importPending, writeIds, bridgeDraftIds, workspace: snapshot(workspace) }));
  } catch {
    // Server synchronization can still proceed when the browser cache is unavailable.
  }
}

export function workspaceChanged(before: WorkspaceState, after: WorkspaceState) {
  return before.boards !== after.boards || before.members !== after.members
    || before.activeBoardId !== after.activeBoardId || before.version !== after.version
    || before.bridgeEventIds !== after.bridgeEventIds;
}

function fingerprint(workspace: WorkspaceState) {
  return JSON.stringify(snapshot(workspace), (_key, value: unknown) => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return value;
    return Object.fromEntries(Object.entries(value).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0));
  });
}

class WorkspaceConflict extends Error {}
class WorkspaceRejected extends Error {
  constructor(message?: string) {
    super(message || 'Server từ chối dữ liệu workspace.');
  }
}

type WorkspaceWrite = Pick<WorkspaceCache, 'projectId' | 'revision' | 'workspace'> & {
  writeId: string;
  previousWriteIds: string[];
};

async function requestWorkspace(payload?: WorkspaceWrite): Promise<WorkspaceResponse> {
  const response = await fetch(endpoint, {
    cache: 'no-store',
    signal: AbortSignal.timeout(10000),
    ...(payload && {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),
  });
  if (response.status === 409) throw new WorkspaceConflict();
  if ([400, 413, 422].includes(response.status)) {
    const body = await response.json().catch(() => ({})) as { error?: string };
    throw new WorkspaceRejected(body.error);
  }
  if (!response.ok) throw new Error(`Workspace API HTTP ${response.status}`);
  return readWorkspaceResponse(response);
}

async function readWorkspaceResponse(response: Response): Promise<WorkspaceResponse> {
  const workspace = await response.json() as Omit<WorkspaceResponse, 'etag'>;
  return { ...workspace, etag: response.headers.get('ETag') };
}

export const refreshWorkspace = () => async (dispatch: Dispatch, getState: () => RootState) => {
  const before = getState();
  const { status, dirty, importPending, projectId, revision, etag } = before.workspaceSync;
  if (status !== 'ready' || dirty || importPending) return true;

  try {
    const response = await fetch(endpoint, {
      cache: 'no-store',
      signal: AbortSignal.timeout(4000),
      headers: etag ? { 'If-None-Match': etag } : undefined,
    });
    if (response.status === 304) return true;
    if (!response.ok) return false;
    const remote = await readWorkspaceResponse(response);
    const current = getState();
    // A local edit or another synchronization may have finished during this read.
    if (current.workspaceSync !== before.workspaceSync || workspaceChanged(before.workspace, current.workspace)) return true;

    if (remote.projectId === projectId) {
      if (remote.revision === revision) {
        dispatch(workspaceVersionChanged({ etag: remote.etag }));
        return true;
      }
      if (revision !== null && remote.revision < revision) return false;
    }

    const workspace = remote.workspace ?? createSeedWorkspace();
    const activeBoardId = current.workspace.activeBoardId;
    if (remote.projectId === projectId && workspace.boards.some((board) => board.id === activeBoardId)) {
      workspace.activeBoardId = activeBoardId;
    }
    dispatch(hydrateWorkspace(workspace));
    dispatch(workspaceVersionChanged({ ...emptyVersion, projectId: remote.projectId, revision: remote.revision, etag: remote.etag }));
    saveWorkspaceCache(getState());
    return true;
  } catch {
    return false;
  }
};

export async function syncWorkspace(
  getState: () => RootState,
  dispatch: Dispatch,
  mode: 'load' | 'save' | 'replace'
) {
  const meta = () => getState().workspaceSync;
  if (mode === 'save' && (!meta().dirty || meta().status === 'conflict')) return;

  const remember = (remote: WorkspaceResponse, dirty: boolean, importPending = false, writeIds: string[] = []) => {
    const alreadySaved = remote.workspace?.bridgeEventIds ?? [];
    const bridgeDraftIds = dirty ? meta().bridgeDraftIds?.filter((id) => !alreadySaved.includes(id)) ?? null : null;
    dispatch(workspaceVersionChanged({ projectId: remote.projectId, revision: remote.revision, dirty, importPending, writeIds, bridgeDraftIds, etag: remote.etag }));
    saveWorkspaceCache(getState());
  };
  const acknowledged = (remote: WorkspaceResponse) => remote.writeId !== undefined && meta().writeIds.includes(remote.writeId);
  const projectedByAnotherTab = (remote: WorkspaceResponse) => {
    const ids = meta().bridgeDraftIds;
    const saved = remote.workspace?.bridgeEventIds;
    return ids !== null && ids.length > 0 && ids.every((id) => saved?.includes(id));
  };

  try {
    let initialize = false;
    if (mode !== 'save' || meta().revision === null) {
      const before = getState().workspace;
      const remote = await requestWorkspace();
      const current = getState().workspace;
      const { projectId, revision, dirty, importPending } = meta();
      const sameProject = remote.projectId === projectId;
      const switchedProject = projectId !== null && !sameProject;

      if (mode === 'replace' && workspaceChanged(before, current)) throw new WorkspaceConflict();
      if (remote.workspace) {
        if (dirty && mode !== 'replace') {
          if (sameProject && fingerprint(remote.workspace) === fingerprint(current)) {
            remember(remote, false);
          } else if (sameProject && projectedByAnotherTab(remote)) {
            dispatch(hydrateWorkspace(remote.workspace));
            remember(remote, false);
          } else if (sameProject && acknowledged(remote)) {
            remember(remote, true);
          } else if (!sameProject || remote.revision !== revision) {
            throw new WorkspaceConflict();
          }
        } else {
          if (fingerprint(remote.workspace) !== fingerprint(current)) dispatch(hydrateWorkspace(remote.workspace));
          remember(remote, false);
        }
      } else {
        if (mode === 'replace' || switchedProject) {
          if (dirty && mode !== 'replace') throw new WorkspaceConflict();
          dispatch(hydrateWorkspace(createSeedWorkspace()));
        }
        initialize = importPending && mode !== 'replace' && !switchedProject;
        remember(remote, dirty && mode !== 'replace', initialize, sameProject && mode !== 'replace' ? meta().writeIds : []);
      }
    }

    while (initialize || meta().dirty) {
      const before = getState().workspace;
      const { projectId, revision, dirty, writeIds } = meta();
      const writeId = createId('write');
      dispatch(workspaceVersionChanged({ writeIds: [...writeIds.slice(-7), writeId] }));
      saveWorkspaceCache(getState());
      dispatch(workspaceSyncStatusChanged('saving'));
      let remote: WorkspaceResponse;
      try {
        remote = await requestWorkspace({ projectId, revision, writeId, previousWriteIds: writeIds, workspace: snapshot(before) });
      } catch (error) {
        if (!(error instanceof WorkspaceConflict)) throw error;
        remote = await requestWorkspace();
        if (remote.projectId !== projectId || !remote.workspace) throw error;
        if (projectedByAnotherTab(remote)) {
          dispatch(hydrateWorkspace(remote.workspace));
          remember(remote, false);
          break;
        }
        if (fingerprint(remote.workspace) !== fingerprint(before)) {
          // A request from before a reload can finish while the new page is saving its draft.
          if (acknowledged(remote)) {
            remember(remote, true);
            initialize = false;
            continue;
          }
          if (!initialize || dirty || workspaceChanged(before, getState().workspace)) throw error;
          dispatch(hydrateWorkspace(remote.workspace));
          remember(remote, false);
          break;
        }
      }
      initialize = false;
      const editedDuringSave = workspaceChanged(before, getState().workspace);
      if (!editedDuringSave && remote.workspace && fingerprint(remote.workspace) !== fingerprint(before)) {
        dispatch(hydrateWorkspace(remote.workspace));
      }
      remember(remote, editedDuringSave);
    }
    dispatch(workspaceSyncStatusChanged('ready'));
  } catch (error) {
    dispatch(workspaceSyncStatusChanged(error instanceof WorkspaceConflict ? 'conflict'
      : error instanceof WorkspaceRejected ? 'invalid' : 'offline'));
  }
}
