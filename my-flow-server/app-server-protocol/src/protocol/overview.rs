use serde::Serialize;

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BoardOverview {
    pub board_id: String,
    pub total_cards: usize,
    pub done_cards: usize,
    pub ready_card_ids: Vec<String>,
    pub running_card_ids: Vec<String>,
    pub needs_decision_card_ids: Vec<String>,
    pub review_card_ids: Vec<String>,
    pub issue_card_ids: Vec<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OverviewResponse {
    pub project_id: String,
    pub revision: u64,
    pub overview: Option<BoardOverview>,
}
