import { createAsyncThunk, createSlice } from '@reduxjs/toolkit';

interface BoardOverview {
  boardId: string;
  totalCards: number;
  doneCards: number;
  readyCardIds: string[];
  runningCardIds: string[];
  needsDecisionCardIds: string[];
  reviewCardIds: string[];
  issueCardIds: string[];
}

interface OverviewResponse {
  projectId: string;
  revision: number;
  overview: BoardOverview | null;
}

export const fetchOverview = createAsyncThunk<OverviewResponse, string>(
  'overview/fetch',
  async (boardId, { signal }) => {
    const response = await fetch(`/api/overview?${new URLSearchParams({ boardId })}`, { cache: 'no-store', signal });
    if (!response.ok) throw new Error(`Overview API returned HTTP ${response.status}`);
    return response.json() as Promise<OverviewResponse>;
  }
);

interface OverviewState {
  response: OverviewResponse | null;
  requestId: string | null;
}

const initialState: OverviewState = { response: null, requestId: null };

const overviewSlice = createSlice({
  name: 'overview',
  initialState,
  reducers: {},
  extraReducers(builder) {
    builder
      .addCase(fetchOverview.pending, (state, action) => {
        state.requestId = action.meta.requestId;
      })
      .addCase(fetchOverview.fulfilled, (state, action) => {
        if (state.requestId !== action.meta.requestId) return;
        state.response = action.payload;
        state.requestId = null;
      })
      .addCase(fetchOverview.rejected, (state, action) => {
        if (state.requestId === action.meta.requestId) state.requestId = null;
      });
  },
});

export default overviewSlice.reducer;
