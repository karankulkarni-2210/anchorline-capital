/** One state per stored event, used by the dashboard funnel and scripts/funnel.ts. Order matters: first match wins.
 *  Units: an event is one stored news story or SEC filing; decisions are one per (event, symbol). */
export const EVENT_STATE_SQL = `case
  when d.id is null then 'awaiting_decision'
  when d.reason_code = 'duplicate_event' then 'duplicate'
  when d.reason_code in ('stale_over_24h','future_timestamp') then 'stale_or_future'
  when d.reason_code = 'source_not_allowed' then 'source_not_allowed'
  when d.reason_code in ('no_issuer','multiple_issuers') then 'issuer_unmappable'
  when d.reason_code in ('outside_universe','symbol_excluded_by_policy','sector_exclusion_active_sector_unverified','no_pyramiding') then 'not_eligible_symbol'
  when d.reason_code like 'invalid_model_output%' then 'model_invalid'
  when d.model_call_id is not null and (d.reason_code like 'model:%' or d.reason_code like 'direction_%') then 'model_skip'
  when d.reason_code in ('quote_not_in_source','passage_not_in_document') then 'evidence_ungrounded'
  when d.reason_code in ('not_material_event','contract_threshold_unverified') then 'not_material'
  when d.reason_code like 'link\_%' or d.reason_code like 'evidence\_%' then 'link_unverified'
  when d.reason_code in ('volume_history_insufficient','median_dollar_volume_below_20m','stale_quote','no_two_sided_quote','spread_over_35bps','price_below_5') then 'market_check_failed'
  when d.reason_code = 'score_below_75' then 'score_below_threshold'
  when d.reason_code like 'entries_blocked:%' then 'entries_blocked'
  when d.verdict = 'veto' then 'risk_veto'
  when d.verdict = 'enter' then 'entered'
  else 'other:' || d.reason_code end`;
export const STATE_LABEL: Record<string, string> = {
  awaiting_decision: "Waiting in queue", duplicate: "Duplicate story", stale_or_future: "Older than 24 h (or future-dated)", source_not_allowed: "Source not on the allowed list",
  issuer_unmappable: "No single issuer", not_eligible_symbol: "Not a tradable common stock / excluded", model_invalid: "AI answer unusable (diagnostic recorded)", model_skip: "AI: not a buy signal",
  evidence_ungrounded: "Quote not in source", not_material: "Not material", link_unverified: "Original document not verified", market_check_failed: "Liquidity / quote / spread check failed",
  score_below_threshold: "Score below 75", entries_blocked: "Entries blocked at the time", risk_veto: "Risk / sizing veto", entered: "Entered (order placed)",
};
