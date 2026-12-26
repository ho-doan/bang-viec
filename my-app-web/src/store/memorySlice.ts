import { createAsyncThunk, createSlice } from '@reduxjs/toolkit';
import type { TaskMemory } from '@/types/kanban';

export const fetchProjectMemories = createAsyncThunk<TaskMemory[]>(
  'memory/fetchProjectMemories',
  async (_, { signal }) => {
    const response = await fetch('/api/memory?limit=100', { cache: 'no-store', signal });
    if (!response.ok) throw new Error(`Memory API returned HTTP ${response.status}`);
    const data = (await response.json()) as { memories: TaskMemory[] };
    if (!Array.isArray(data.memories)) throw new Error('Invalid memory response');
    return data.memories;
  }
);

interface MemoryState {
  records: TaskMemory[];
  status: 'idle' | 'loading' | 'ready' | 'failed';
  requestId: string | null;
}

const initialState: MemoryState = {
  records: [],
  status: 'idle',
  requestId: null,
};

const memorySlice = createSlice({
  name: 'memory',
  initialState,
  reducers: {},
  extraReducers: (builder) => {
    builder
      .addCase(fetchProjectMemories.pending, (state, action) => {
        state.status = 'loading';
        state.requestId = action.meta.requestId;
      })
      .addCase(fetchProjectMemories.fulfilled, (state, action) => {
        if (state.requestId !== action.meta.requestId) return;
        state.records = action.payload;
        state.status = 'ready';
        state.requestId = null;
      })
      .addCase(fetchProjectMemories.rejected, (state, action) => {
        if (state.requestId !== action.meta.requestId) return;
        state.status = action.meta.aborted ? 'idle' : 'failed';
        state.requestId = null;
      });
  },
});

export default memorySlice.reducer;
