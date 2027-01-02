# Veritabanı şeması

> Otomatik üretildi: `node backend/scripts/gen_docs.mjs`. Elle düzenlemeyin.

**220 tablo** (ve migration kaydını tutan `schema_migrations`), 178 migration dosyası.

[activity_access](#activity_access) · [activity_game_files](#activity_game_files) · [activity_games](#activity_games) · [activity_items](#activity_items) · [activity_ledger](#activity_ledger) · [activity_orders](#activity_orders) · [activity_rounds](#activity_rounds) · [agencies](#agencies) · [agency_applications](#agency_applications) · [agency_assistants](#agency_assistants) · [agency_commission_tiers](#agency_commission_tiers) · [agency_commissions](#agency_commissions) · [agency_dispute_events](#agency_dispute_events) · [agency_disputes](#agency_disputes) · [agency_requests](#agency_requests) · [agency_settings](#agency_settings) · [agency_statements](#agency_statements) · [agency_task_rewards](#agency_task_rewards) · [agency_transfers](#agency_transfers) · [agency_welcome_packs](#agency_welcome_packs) · [alerts](#alerts) · [announcements](#announcements) · [app_config](#app_config) · [app_signers](#app_signers) · [asset_items](#asset_items) · [asset_seeds](#asset_seeds) · [assistant_statements](#assistant_statements) · [banners](#banners) · [broadcast_sessions](#broadcast_sessions) · [broadcasters](#broadcasters) · [client_errors](#client_errors) · [coin_budgets](#coin_budgets) · [coin_debt_offsets](#coin_debt_offsets) · [coin_debts](#coin_debts) · [coin_packages](#coin_packages) · [contract_acceptances](#contract_acceptances) · [contract_templates](#contract_templates) · [cp_pairs](#cp_pairs) · [custom_room_themes](#custom_room_themes) · [daily_checkins](#daily_checkins) · [daily_progress](#daily_progress) · [daily_streak](#daily_streak) · [dealer_accounts](#dealer_accounts) · [dealer_api_keys](#dealer_api_keys) · [dealer_api_orders](#dealer_api_orders) · [dealer_campaigns](#dealer_campaigns) · [dealer_packages](#dealer_packages) · [dealer_pay_methods](#dealer_pay_methods) · [dealer_tiers](#dealer_tiers) · [dealer_topup_requests](#dealer_topup_requests) · [dealer_transactions](#dealer_transactions) · [device_review_queue](#device_review_queue) · [direct_messages](#direct_messages) · [dm_cleared](#dm_cleared) · [dm_stranger_sends](#dm_stranger_sends) · [email_codes](#email_codes) · [entrance_effects](#entrance_effects) · [families](#families) · [family_contrib_weekly](#family_contrib_weekly) · [family_daily_login](#family_daily_login) · [family_join_requests](#family_join_requests) · [family_members](#family_members) · [family_messages](#family_messages) · [family_week_rewards](#family_week_rewards) · [favorite_hosts](#favorite_hosts) · [feature_flag_audit](#feature_flag_audit) · [feature_flags](#feature_flags) · [finance_owners](#finance_owners) · [finance_restrictions](#finance_restrictions) · [finance_rollouts](#finance_rollouts) · [finance_switches](#finance_switches) · [financial_audit_logs](#financial_audit_logs) · [firewall_blocks](#firewall_blocks) · [follows](#follows) · [frames](#frames) · [friend_requests](#friend_requests) · [fx_rates](#fx_rates) · [game_kv](#game_kv) · [game_plugin_audit](#game_plugin_audit) · [game_plugin_files](#game_plugin_files) · [game_plugins](#game_plugins) · [game_wallet_tx](#game_wallet_tx) · [gc_categories](#gc_categories) · [gc_events](#gc_events) · [gc_favorites](#gc_favorites) · [gc_game_access](#gc_game_access) · [gc_game_versions](#gc_game_versions) · [gc_games](#gc_games) · [gc_invites](#gc_invites) · [gc_launch_tickets](#gc_launch_tickets) · [gc_providers](#gc_providers) · [gc_session_players](#gc_session_players) · [gc_sessions](#gc_sessions) · [gc_wallet_tx](#gc_wallet_tx) · [gift_transactions](#gift_transactions) · [gifts](#gifts) · [global_gift_events](#global_gift_events) · [guardian_decay_runs](#guardian_decay_runs) · [guardians](#guardians) · [host_badges](#host_badges) · [host_pay_levels](#host_pay_levels) · [host_pay_levels_video](#host_pay_levels_video) · [host_salary_tiers](#host_salary_tiers) · [host_statements](#host_statements) · [hourly_rank_config](#hourly_rank_config) · [hourly_rank_results](#hourly_rank_results) · [hourly_rank_settlements](#hourly_rank_settlements) · [idempotency_keys](#idempotency_keys) · [image_moderation](#image_moderation) · [internal_idempotency](#internal_idempotency) · [internal_nonces](#internal_nonces) · [internal_outbox](#internal_outbox) · [inventory_items](#inventory_items) · [kyc_profiles](#kyc_profiles) · [live_violations](#live_violations) · [lucky_bag_claims](#lucky_bag_claims) · [lucky_bags](#lucky_bags) · [lucky_pools](#lucky_pools) · [media_access_stats](#media_access_stats) · [media_delete_queue](#media_delete_queue) · [media_files](#media_files) · [mic_emojis](#mic_emojis) · [mic_sessions](#mic_sessions) · [mic_skins](#mic_skins) · [moderation_actions](#moderation_actions) · [moderation_strikes](#moderation_strikes) · [music_tracks](#music_tracks) · [oauth_states](#oauth_states) · [official_event_attendance](#official_event_attendance) · [official_events](#official_events) · [payment_disputes](#payment_disputes) · [payment_events](#payment_events) · [payment_orders](#payment_orders) · [payout_accounts](#payout_accounts) · [payout_periods](#payout_periods) · [period_diamond_conversions](#period_diamond_conversions) · [pk_battles](#pk_battles) · [pk_supporters](#pk_supporters) · [play_purchases](#play_purchases) · [post_comments](#post_comments) · [post_likes](#post_likes) · [posts](#posts) · [profile_visitors](#profile_visitors) · [publisher_accounts](#publisher_accounts) · [publisher_challenges](#publisher_challenges) · [publisher_devices](#publisher_devices) · [publisher_guard_settings](#publisher_guard_settings) · [publisher_identity_claims](#publisher_identity_claims) · [publisher_requests](#publisher_requests) · [publisher_security_events](#publisher_security_events) · [push_messages](#push_messages) · [push_tokens](#push_tokens) · [recent_rooms](#recent_rooms) · [recon_dealer_baseline](#recon_dealer_baseline) · [recon_dealer_items](#recon_dealer_items) · [recon_usd_baseline](#recon_usd_baseline) · [referral_statements](#referral_statements) · [reports](#reports) · [rocket_contrib](#rocket_contrib) · [rocket_explosions](#rocket_explosions) · [rocket_fuel_log](#rocket_fuel_log) · [rocket_levels](#rocket_levels) · [rocket_rewards](#rocket_rewards) · [rocket_state](#rocket_state) · [room_bans](#room_bans) · [room_blocks](#room_blocks) · [room_game_players](#room_game_players) · [room_games](#room_games) · [room_gift_totals](#room_gift_totals) · [room_members](#room_members) · [room_messages](#room_messages) · [room_mic_queue](#room_mic_queue) · [room_mod_logs](#room_mod_logs) · [room_music](#room_music) · [room_music_queue](#room_music_queue) · [room_mutes](#room_mutes) · [room_pk](#room_pk) · [room_pk_points](#room_pk_points) · [room_profiles](#room_profiles) · [room_scoreboard_sessions](#room_scoreboard_sessions) · [room_staff](#room_staff) · [room_themes](#room_themes) · [rooms](#rooms) · [salary_advances](#salary_advances) · [salary_transfer_runs](#salary_transfer_runs) · [screenshot_events](#screenshot_events) · [sdui_layout_history](#sdui_layout_history) · [sdui_layouts](#sdui_layouts) · [sdui_screen_versions](#sdui_screen_versions) · [sdui_screens](#sdui_screens) · [security_events](#security_events) · [silver_transactions](#silver_transactions) · [special_ids](#special_ids) · [store_items](#store_items) · [support_messages](#support_messages) · [totp_guard](#totp_guard) · [upload_owners](#upload_owners) · [usd_coin_exchanges](#usd_coin_exchanges) · [usd_dealer_transfers](#usd_dealer_transfers) · [usd_transactions](#usd_transactions) · [usd_withdrawals](#usd_withdrawals) · [user_blocks](#user_blocks) · [user_identities](#user_identities) · [user_notifications](#user_notifications) · [user_recovery_codes](#user_recovery_codes) · [user_sessions](#user_sessions) · [user_wip](#user_wip) · [user_wip_paused](#user_wip_paused) · [users](#users) · [wallet_recon_baseline](#wallet_recon_baseline) · [wallet_recon_items](#wallet_recon_items) · [wallet_recon_runs](#wallet_recon_runs) · [wallet_transactions](#wallet_transactions) · [web_pay_codes](#web_pay_codes) · [web_pay_sessions](#web_pay_sessions) · [weekly_event_config](#weekly_event_config) · [weekly_event_results](#weekly_event_results) · [weekly_event_settlements](#weekly_event_settlements) · [wip_plans](#wip_plans) · [wip_tiers](#wip_tiers)

## activity_access

Oluşturan: `081_activity_access.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| user_id | `UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE` | 081 |
| granted_by | `UUID REFERENCES users(id) ON DELETE SET NULL` | 081 |
| created_at | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 081 |

## activity_game_files

Oluşturan: `084_activity_games.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| activity_id | `UUID NOT NULL REFERENCES activity_items(id) ON DELETE CASCADE` | 084 |
| version | `INT NOT NULL` | 084 |
| path | `TEXT NOT NULL` | 084 |
| mime | `TEXT NOT NULL` | 084 |
| data | `BYTEA NOT NULL` | 084 |

Kısıtlar: `PRIMARY KEY (activity_id, version, path)`

## activity_games

Oluşturan: `084_activity_games.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| activity_id | `UUID PRIMARY KEY REFERENCES activity_items(id) ON DELETE CASCADE` | 084 |
| version | `INT NOT NULL` | 084 |
| files | `INT NOT NULL` | 084 |
| bytes | `BIGINT NOT NULL` | 084 |
| uploaded_at | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 084 |

## activity_items

Oluşturan: `080_activities_links_dealer_center.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| id | `UUID PRIMARY KEY DEFAULT gen_random_uuid()` | 080 |
| title | `VARCHAR(80) NOT NULL` | 080 |
| subtitle | `VARCHAR(160) NOT NULL DEFAULT ''` | 080 |
| icon | `TEXT NOT NULL DEFAULT '🎮'` | 080 |
| link_url | `TEXT NOT NULL DEFAULT ''` | 080 |
| open_mode | `VARCHAR(10) NOT NULL DEFAULT 'sheet' CHECK (open_mode IN ('sheet', 'full', 'browser'))` | 080 |
| enabled | `BOOLEAN NOT NULL DEFAULT TRUE` | 080 |
| sort_order | `INT NOT NULL DEFAULT 0` | 080 |
| app_secret | `TEXT NOT NULL DEFAULT ''` | 080 |
| created_at | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 080 |
| updated_at | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 080 |
| entry_silver | `BIGINT NOT NULL DEFAULT 0 CHECK (entry_silver >= 0)` | 082 |
| coin_play | `BOOLEAN NOT NULL DEFAULT FALSE` | 082 |
| min_bet | `BIGINT NOT NULL DEFAULT 100 CHECK (min_bet >= 1)` | 082 |
| max_bet | `BIGINT NOT NULL DEFAULT 100000 CHECK (max_bet >= 1)` | 082 |
| max_multiplier | `NUMERIC(8,2) NOT NULL DEFAULT 50 CHECK (max_multiplier >= 0)` | 082 |
| archived_at | `TIMESTAMPTZ` | 131 |

## activity_ledger

Oluşturan: `132_activity_ledger.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| id | `BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY` | 132 |
| user_id | `UUID NOT NULL REFERENCES users(id)` | 132 |
| activity | `TEXT NOT NULL` | 132 |
| provider | `TEXT` | 132 |
| type | `TEXT NOT NULL CHECK (type IN ('spend', 'win', 'refund', 'cancel'))` | 132 |
| amount | `BIGINT NOT NULL` | 132 |
| balance_after | `BIGINT NOT NULL` | 132 |
| tx_id | `TEXT NOT NULL` | 132 |
| round_id | `TEXT` | 132 |
| status | `TEXT NOT NULL DEFAULT 'ok'` | 132 |
| metadata | `JSONB` | 132 |
| created_at | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 132 |

Kısıtlar: `UNIQUE (activity, tx_id)`

İndeksler:
- `idx_activity_ledger_user (user_id, created_at DESC)`
- `idx_activity_ledger_activity (activity, created_at DESC)`
- `idx_activity_ledger_created (created_at DESC)`

## activity_orders

Oluşturan: `080_activities_links_dealer_center.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| activity_id | `UUID NOT NULL REFERENCES activity_items(id) ON DELETE CASCADE` | 080 |
| order_id | `VARCHAR(80) NOT NULL` | 080 |
| user_id | `UUID NOT NULL REFERENCES users(id)` | 080 |
| amount | `BIGINT NOT NULL` | 080 |
| balance_after | `BIGINT NOT NULL` | 080 |
| reason | `VARCHAR(120)` | 080 |
| created_at | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 080 |

Kısıtlar: `PRIMARY KEY (activity_id, order_id)`

İndeksler:
- `idx_activity_orders_user (user_id, created_at DESC)`

## activity_rounds

Oluşturan: `082_silver_and_activity_rounds.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| id | `UUID PRIMARY KEY DEFAULT gen_random_uuid()` | 082 |
| activity_id | `UUID NOT NULL REFERENCES activity_items(id) ON DELETE CASCADE` | 082 |
| user_id | `UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE` | 082 |
| bet | `BIGINT NOT NULL CHECK (bet > 0)` | 082 |
| payout | `BIGINT` | 082 |
| multiplier | `NUMERIC(8,2)` | 082 |
| status | `VARCHAR(10) NOT NULL DEFAULT 'open' CHECK (status IN ('open','settled'))` | 082 |
| created_at | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 082 |
| settled_at | `TIMESTAMPTZ` | 082 |

İndeksler:
- `idx_activity_rounds_user (user_id, status, created_at DESC)`

## agencies

Oluşturan: `004_profile_wip_agency.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| id | `UUID PRIMARY KEY DEFAULT gen_random_uuid()` | 004 |
| name | `VARCHAR(80) NOT NULL` | 004 |
| owner_id | `UUID NOT NULL REFERENCES users(id)` | 004 |
| logo_url | `TEXT` | 004 |
| description | `TEXT` | 004 |
| commission_bps | `INT NOT NULL DEFAULT 0 CHECK (commission_bps BETWEEN 0 AND 10000)` | 004 |
| status | `VARCHAR(20) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','active','suspended','rejected'))` | 004 |
| approved_by | `UUID REFERENCES users(id)` | 004 |
| approved_at | `TIMESTAMPTZ` | 004 |
| created_at | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 004 |
| agency_code | `VARCHAR(8)` | 006 |
| commission_override_bps | `INT CHECK (commission_override_bps IS NULL OR commission_override_bps BETWEEN 0 AND 10000)` | 006 |
| announcement | `TEXT` | 047 |
| announcement_at | `TIMESTAMPTZ` | 047 |
| assistants_can_announce | `BOOLEAN NOT NULL DEFAULT FALSE` | 047 |
| referrer_agency_id | `UUID REFERENCES agencies(id) ON DELETE SET NULL` | 047 |
| contact_email | `VARCHAR(120)` | 175 |
| country_code | `VARCHAR(2)` | 175 |
| invite_code | `VARCHAR(6)` | 175 |
| created_via | `VARCHAR(10) NOT NULL DEFAULT 'admin'` | 175 |

İndeksler:
- `UNIQUE idx_agencies_name_lower (lower(name)) WHERE status <> 'rejected'`
- `UNIQUE idx_agencies_owner (owner_id) WHERE status <> 'rejected'`
- `UNIQUE idx_agencies_code (agency_code) WHERE agency_code IS NOT NULL`
- `idx_agencies_referrer (referrer_agency_id) WHERE referrer_agency_id IS NOT NULL`
- `UNIQUE idx_agencies_invite_code (invite_code) WHERE invite_code IS NOT NULL`

## agency_applications

Oluşturan: `047_agency_v2.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| id | `UUID PRIMARY KEY DEFAULT gen_random_uuid()` | 047 |
| user_id | `UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE` | 047 |
| referrer_agency_id | `UUID REFERENCES agencies(id) ON DELETE SET NULL` | 047 |
| name | `VARCHAR(60) NOT NULL` | 047 |
| note | `TEXT` | 047 |
| status | `VARCHAR(10) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected','cancelled'))` | 047 |
| created_by | `UUID REFERENCES users(id) ON DELETE SET NULL` | 047 |
| created_at | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 047 |
| decided_at | `TIMESTAMPTZ` | 047 |
| decided_by | `UUID REFERENCES users(id) ON DELETE SET NULL` | 047 |
| agency_id | `UUID REFERENCES agencies(id) ON DELETE SET NULL` | 047 |
| email | `VARCHAR(120)` | 175 |
| country_code | `VARCHAR(2)` | 175 |
| source | `VARCHAR(10) NOT NULL DEFAULT 'referral'` | 175 |

İndeksler:
- `UNIQUE idx_agency_app_open (user_id) WHERE status = 'pending'`

## agency_assistants

Oluşturan: `047_agency_v2.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| id | `UUID PRIMARY KEY DEFAULT gen_random_uuid()` | 047 |
| agency_id | `UUID NOT NULL REFERENCES agencies(id) ON DELETE CASCADE` | 047 |
| user_id | `UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE` | 047 |
| share_bps | `INT NOT NULL DEFAULT 0 CHECK (share_bps BETWEEN 0 AND 10000)` | 047 |
| status | `VARCHAR(10) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','active','rejected','removed','cancelled','resigned'))` | 047 |
| invited_by | `UUID REFERENCES users(id) ON DELETE SET NULL` | 047 |
| created_at | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 047 |
| responded_at | `TIMESTAMPTZ` | 047 |
| ended_at | `TIMESTAMPTZ` | 047 |
| ended_by | `UUID REFERENCES users(id) ON DELETE SET NULL` | 047 |

İndeksler:
- `UNIQUE idx_agency_assistant_open (agency_id, user_id) WHERE status IN ('pending','active')`
- `UNIQUE idx_agency_assistant_one (user_id) WHERE status = 'active'`
- `idx_agency_assistant_agency (agency_id, status)`

## agency_commission_tiers

Oluşturan: `006_room_features_pk_games_agency.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| level | `INT PRIMARY KEY CHECK (level BETWEEN 1 AND 10)` | 006 |
| min_team_diamonds | `BIGINT NOT NULL CHECK (min_team_diamonds >= 0)` | 006 |
| commission_bps | `INT NOT NULL CHECK (commission_bps BETWEEN 0 AND 10000)` | 006 |

## agency_commissions

Oluşturan: `004_profile_wip_agency.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| id | `UUID PRIMARY KEY DEFAULT gen_random_uuid()` | 004 |
| agency_id | `UUID NOT NULL REFERENCES agencies(id)` | 004 |
| broadcaster_id | `UUID NOT NULL REFERENCES users(id)` | 004 |
| gift_transaction_id | `UUID REFERENCES gift_transactions(id)` | 004 |
| diamond_amount | `BIGINT NOT NULL CHECK (diamond_amount > 0)` | 004 |
| period | `CHAR(7) NOT NULL` | 004 |
| status | `VARCHAR(10) NOT NULL DEFAULT 'accrued' CHECK (status IN ('accrued','paid'))` | 004 |
| paid_at | `TIMESTAMPTZ` | 004 |
| paid_by | `UUID REFERENCES users(id)` | 004 |
| created_at | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 004 |

İndeksler:
- `idx_agency_commissions_lookup (agency_id, period, status)`
- `idx_agency_commissions_broadcaster (broadcaster_id, period)`

## agency_dispute_events

Oluşturan: `148_agency_disputes.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| id | `BIGSERIAL PRIMARY KEY` | 148 |
| dispute_id | `UUID NOT NULL REFERENCES agency_disputes(id)` | 148 |
| actor_id | `UUID REFERENCES users(id)` | 148 |
| action | `TEXT NOT NULL CHECK (action IN ('opened', 'in_review', 'resolved', 'rejected'))` | 148 |
| note | `TEXT CHECK (note IS NULL OR char_length(note) <= 1000)` | 148 |
| created_at | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 148 |

İndeksler:
- `idx_agency_dispute_events (dispute_id, id)`

## agency_disputes

Oluşturan: `148_agency_disputes.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| id | `UUID PRIMARY KEY DEFAULT gen_random_uuid()` | 148 |
| agency_id | `UUID NOT NULL REFERENCES agencies(id)` | 148 |
| user_id | `UUID NOT NULL REFERENCES users(id)` | 148 |
| opened_by | `UUID NOT NULL REFERENCES users(id)` | 148 |
| opener_side | `TEXT NOT NULL CHECK (opener_side IN ('broadcaster', 'agency'))` | 148 |
| topic | `TEXT NOT NULL CHECK (topic IN ('transfer', 'earnings', 'contract', 'conduct', 'other'))` | 148 |
| transfer_id | `UUID REFERENCES agency_transfers(id)` | 148 |
| body | `TEXT NOT NULL CHECK (char_length(body) BETWEEN 10 AND 1000)` | 148 |
| status | `TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'in_review', 'resolved', 'rejected'))` | 148 |
| resolution | `TEXT CHECK (resolution IS NULL OR char_length(resolution) <= 1000)` | 148 |
| decided_by | `UUID REFERENCES users(id)` | 148 |
| decided_at | `TIMESTAMPTZ` | 148 |
| created_at | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 148 |
| updated_at | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 148 |

Kısıtlar: `CHECK ((status IN ('resolved', 'rejected')) = (decided_at IS NOT NULL AND resolution IS NOT NULL))`

İndeksler:
- `UNIQUE idx_agency_dispute_open (agency_id, user_id, topic) WHERE status IN ('open', 'in_review')`
- `idx_agency_dispute_status (status, created_at DESC)`
- `idx_agency_dispute_agency (agency_id, created_at DESC)`
- `idx_agency_dispute_user (user_id, created_at DESC)`
- `idx_agency_dispute_opener (opened_by) WHERE status IN ('open', 'in_review')`

## agency_requests

Oluşturan: `004_profile_wip_agency.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| id | `UUID PRIMARY KEY DEFAULT gen_random_uuid()` | 004 |
| agency_id | `UUID NOT NULL REFERENCES agencies(id) ON DELETE CASCADE` | 004 |
| user_id | `UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE` | 004 |
| direction | `VARCHAR(10) NOT NULL CHECK (direction IN ('invite','apply'))` | 004 |
| status | `VARCHAR(12) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','accepted','rejected','cancelled'))` | 004 |
| created_at | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 004 |
| responded_at | `TIMESTAMPTZ` | 004 |
| invited_by | `UUID REFERENCES users(id) ON DELETE SET NULL` | 047 |

İndeksler:
- `UNIQUE idx_agency_requests_one_pending (agency_id, user_id) WHERE status = 'pending'`
- `idx_agency_requests_user (user_id, status)`
- `idx_agency_requests_agency (agency_id, created_at DESC)`

## agency_settings

Oluşturan: `006_room_features_pk_games_agency.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| id | `INT PRIMARY KEY DEFAULT 1 CHECK (id = 1)` | 006 |
| cycle | `VARCHAR(10) NOT NULL DEFAULT 'monthly' CHECK (cycle IN ('weekly','monthly'))` | 006 |
| penalty_bps | `INT NOT NULL DEFAULT 5000 CHECK (penalty_bps BETWEEN 0 AND 10000)` | 006 |
| require_official_events | `BOOLEAN NOT NULL DEFAULT FALSE` | 006 |
| min_event_count | `INT NOT NULL DEFAULT 0 CHECK (min_event_count BETWEEN 0 AND 50)` | 006 |
| currency | `VARCHAR(3) NOT NULL DEFAULT 'USD'` | 006 |
| updated_at | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 006 |
| valid_day_minutes | `INT NOT NULL DEFAULT 60 CHECK (valid_day_minutes BETWEEN 1 AND 1440)` | 047 |
| require_game_hours | `BOOLEAN NOT NULL DEFAULT FALSE` | 047 |
| allow_balance_method | `BOOLEAN NOT NULL DEFAULT TRUE` | 047 |
| max_assistants | `INT NOT NULL DEFAULT 7 CHECK (max_assistants BETWEEN 0 AND 50)` | 047 |
| max_assistant_bps | `INT NOT NULL DEFAULT 5000 CHECK (max_assistant_bps BETWEEN 0 AND 10000)` | 047 |
| referral_bps | `INT NOT NULL DEFAULT 500 CHECK (referral_bps BETWEEN 0 AND 10000)` | 047 |
| transfer_wait_hours | `INT NOT NULL DEFAULT 72 CHECK (transfer_wait_hours BETWEEN 0 AND 720)` | 047 |
| agency_grades | `JSONB NOT NULL DEFAULT '[{"name":"D","min":"0"},{"name":"C","min":"50000000"},{"name":"B","min":"200000000"},{"name":"A","min":"1000000000"},{"name":"S","min":"3000000000"}]'::jsonb` | 047 |
| split_by_room_type | `BOOLEAN NOT NULL DEFAULT TRUE` | 076 |
| video_daily_cap_minutes | `INT NOT NULL DEFAULT 0` | 076 |
| video_min_session_minutes | `INT NOT NULL DEFAULT 0` | 076 |
| video_shortfall_cut_bps | `INT NOT NULL DEFAULT 0` | 076 |
| salary_weights | `JSONB NOT NULL DEFAULT '{"days":2500,"hours":2500,"diamonds":3000,"tasks":2000}'::jsonb` | 110 |
| salary_weighted_enabled | `BOOLEAN NOT NULL DEFAULT FALSE` | 110 |
| salary_auto_transfer | `BOOLEAN NOT NULL DEFAULT FALSE` | 110 |
| salary_transfer_day_from | `INT NOT NULL DEFAULT 1` | 110 |
| salary_transfer_day_to | `INT NOT NULL DEFAULT 3` | 110 |
| audio_shortfall_cut_bps | `INT NOT NULL DEFAULT 4000 CHECK (audio_shortfall_cut_bps BETWEEN 0 AND 10000)` | 112 |
| instant_salary_enabled | `BOOLEAN NOT NULL DEFAULT FALSE` | 113 |
| instant_salary_bps | `INT NOT NULL DEFAULT 5000 CHECK (instant_salary_bps BETWEEN 0 AND 10000)` | 113 |
| month_end_diamond_convert | `BOOLEAN NOT NULL DEFAULT TRUE` | 121 |
| auto_close_period | `BOOLEAN NOT NULL DEFAULT TRUE` | 121 |
| self_create_mode | `VARCHAR(10) NOT NULL DEFAULT 'auto'` | 175 |
| invite_other_agency | `BOOLEAN NOT NULL DEFAULT FALSE` | 175 |
| welcome_pack_count | `INTEGER NOT NULL DEFAULT 20` | 175 |
| welcome_pack_days | `INTEGER NOT NULL DEFAULT 7` | 175 |
| welcome_pack_wip_days | `INTEGER NOT NULL DEFAULT 7` | 180 |
| agency_levels_visible | `BOOLEAN NOT NULL DEFAULT FALSE` | 180 |

## agency_statements

Oluşturan: `006_room_features_pk_games_agency.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| id | `UUID PRIMARY KEY DEFAULT gen_random_uuid()` | 006 |
| period_id | `UUID NOT NULL REFERENCES payout_periods(id) ON DELETE CASCADE` | 006 |
| agency_id | `UUID NOT NULL REFERENCES agencies(id)` | 006 |
| team_diamonds | `BIGINT NOT NULL DEFAULT 0` | 006 |
| host_count | `INT NOT NULL DEFAULT 0` | 006 |
| commission_bps | `INT NOT NULL DEFAULT 0` | 006 |
| commission_diamonds | `BIGINT NOT NULL DEFAULT 0` | 006 |
| status | `VARCHAR(10) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','paid','void'))` | 006 |
| paid_at | `TIMESTAMPTZ` | 006 |
| paid_by | `UUID REFERENCES users(id)` | 006 |
| commission_cents | `BIGINT NOT NULL DEFAULT 0` | 047 |
| assistant_cents | `BIGINT NOT NULL DEFAULT 0` | 047 |
| owner_cents | `BIGINT NOT NULL DEFAULT 0` | 047 |
| details | `JSONB NOT NULL DEFAULT '[]'::jsonb` | 047 |
| pay_note | `TEXT` | 047 |

Kısıtlar: `UNIQUE (period_id, agency_id)`

İndeksler:
- `idx_agency_statements_agency (agency_id)`

## agency_task_rewards

Oluşturan: `175_agency_self_service.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| id | `UUID PRIMARY KEY DEFAULT gen_random_uuid()` | 175 |
| agency_id | `UUID NOT NULL REFERENCES agencies(id) ON DELETE CASCADE` | 175 |
| period_key | `VARCHAR(20) NOT NULL` | 175 |
| task | `VARCHAR(20) NOT NULL` | 175 |
| user_id | `UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE` | 175 |
| items | `JSONB NOT NULL DEFAULT '[]'::jsonb` | 175 |
| days | `INTEGER NOT NULL CHECK (days BETWEEN 1 AND 30)` | 175 |
| created_at | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 175 |

Kısıtlar: `UNIQUE (agency_id, period_key, task)`

## agency_transfers

Oluşturan: `047_agency_v2.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| id | `UUID PRIMARY KEY DEFAULT gen_random_uuid()` | 047 |
| user_id | `UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE` | 047 |
| from_agency_id | `UUID REFERENCES agencies(id) ON DELETE SET NULL` | 047 |
| to_agency_id | `UUID REFERENCES agencies(id) ON DELETE SET NULL` | 047 |
| kind | `VARCHAR(10) NOT NULL CHECK (kind IN ('join','transfer','leave','removed','admin'))` | 047 |
| status | `VARCHAR(16) NOT NULL DEFAULT 'approved' CHECK (status IN ('pending_source','pending_platform','approved','rejected','cancelled'))` | 047 |
| invited_by | `UUID REFERENCES users(id) ON DELETE SET NULL` | 047 |
| note | `TEXT` | 047 |
| created_at | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 047 |
| auto_at | `TIMESTAMPTZ` | 047 |
| decided_at | `TIMESTAMPTZ` | 047 |
| decided_by | `UUID REFERENCES users(id) ON DELETE SET NULL` | 047 |

İndeksler:
- `UNIQUE idx_agency_transfer_open (user_id) WHERE status IN ('pending_source','pending_platform')`
- `idx_agency_transfer_from (from_agency_id, created_at DESC)`
- `idx_agency_transfer_to (to_agency_id, created_at DESC)`
- `idx_agency_transfer_auto (auto_at) WHERE status = 'pending_source'`

## agency_welcome_packs

Oluşturan: `175_agency_self_service.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| id | `UUID PRIMARY KEY DEFAULT gen_random_uuid()` | 175 |
| agency_id | `UUID NOT NULL REFERENCES agencies(id) ON DELETE CASCADE` | 175 |
| user_id | `UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE` | 175 |
| sent_by | `UUID REFERENCES users(id) ON DELETE SET NULL` | 175 |
| items | `JSONB NOT NULL DEFAULT '[]'::jsonb` | 175 |
| days | `INTEGER NOT NULL CHECK (days BETWEEN 1 AND 30)` | 175 |
| created_at | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 175 |

Kısıtlar: `UNIQUE (agency_id, user_id)`

İndeksler:
- `idx_agency_welcome_packs_user (user_id)`

## alerts

Oluşturan: `103_observability.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| id | `BIGSERIAL PRIMARY KEY` | 103 |
| alert_key | `TEXT NOT NULL` | 103 |
| severity | `TEXT NOT NULL DEFAULT 'warn'` | 103 |
| title | `TEXT NOT NULL` | 103 |
| detail | `JSONB NOT NULL DEFAULT '{}'::jsonb` | 103 |
| started_at | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 103 |
| last_seen_at | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 103 |
| hit_count | `INTEGER NOT NULL DEFAULT 1` | 103 |
| resolved_at | `TIMESTAMPTZ` | 103 |
| acked_by | `UUID REFERENCES users(id) ON DELETE SET NULL` | 103 |
| acked_at | `TIMESTAMPTZ` | 103 |

İndeksler:
- `UNIQUE alerts_open_key (alert_key) WHERE resolved_at IS NULL`
- `alerts_recent (started_at DESC)`

## announcements

Oluşturan: `009_feed_banners_announcements.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| id | `UUID PRIMARY KEY DEFAULT gen_random_uuid()` | 009 |
| kind | `VARCHAR(10) NOT NULL CHECK (kind IN ('team', 'event', 'reward'))` | 009 |
| title | `VARCHAR(80) NOT NULL` | 009 |
| body | `TEXT NOT NULL CHECK (char_length(body) BETWEEN 1 AND 2000)` | 009 |
| created_by | `UUID REFERENCES users(id) ON DELETE SET NULL` | 009 |
| created_at | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 009 |
| image_url | `TEXT` | 031 |
| link_url | `TEXT` | 031 |
| meta | `JSONB` | 071 |

İndeksler:
- `announcements_idx (kind, created_at DESC)`
- `announcements_meta_week_idx ((meta->>'weekStart')) WHERE meta IS NOT NULL`

## app_config

Oluşturan: `027_sessions_presence_moderation.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| key | `VARCHAR(40) PRIMARY KEY` | 027 |
| value | `JSONB NOT NULL` | 027 |
| updated_by | `UUID REFERENCES users(id) ON DELETE SET NULL` | 027 |
| updated_at | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 027 |

## app_signers

Oluşturan: `169_app_check.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| sha256 | `CHAR(64) PRIMARY KEY CHECK (sha256 ~ '^[0-9A-F]{64}$')` | 169 |
| source | `VARCHAR(10) NOT NULL CHECK (source IN ('google', 'owner'))` | 169 |
| created_at | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 169 |

## asset_items

Oluşturan: `046_asset_items_play_mode.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| key | `VARCHAR(80) PRIMARY KEY` | 046 |
| kind | `VARCHAR(10) NOT NULL` | 046 |
| ref_id | `UUID` | 046 |
| version | `INT NOT NULL DEFAULT 1` | 046 |
| updated_at | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 046 |

## asset_seeds

Oluşturan: `045_asset_seeds.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| key | `VARCHAR(80) PRIMARY KEY` | 045 |
| created_at | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 045 |

## assistant_statements

Oluşturan: `047_agency_v2.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| id | `UUID PRIMARY KEY DEFAULT gen_random_uuid()` | 047 |
| period_id | `UUID NOT NULL REFERENCES payout_periods(id) ON DELETE CASCADE` | 047 |
| agency_id | `UUID NOT NULL REFERENCES agencies(id) ON DELETE CASCADE` | 047 |
| user_id | `UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE` | 047 |
| share_bps | `INT NOT NULL DEFAULT 0` | 047 |
| host_count | `INT NOT NULL DEFAULT 0` | 047 |
| base_cents | `BIGINT NOT NULL DEFAULT 0` | 047 |
| amount_cents | `BIGINT NOT NULL DEFAULT 0` | 047 |
| status | `VARCHAR(10) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','paid','void'))` | 047 |
| paid_at | `TIMESTAMPTZ` | 047 |
| paid_by | `UUID REFERENCES users(id)` | 047 |
| pay_note | `TEXT` | 047 |

Kısıtlar: `UNIQUE (period_id, agency_id, user_id)`

İndeksler:
- `idx_assistant_statements_user (user_id)`

## banners

Oluşturan: `009_feed_banners_announcements.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| id | `UUID PRIMARY KEY DEFAULT gen_random_uuid()` | 009 |
| image_url | `TEXT NOT NULL` | 009 |
| title | `VARCHAR(80)` | 009 |
| link_url | `TEXT` | 009 |
| sort_order | `INT NOT NULL DEFAULT 0` | 009 |
| is_active | `BOOLEAN NOT NULL DEFAULT TRUE` | 009 |
| created_at | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 009 |

## broadcast_sessions

Oluşturan: `004_profile_wip_agency.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| id | `UUID PRIMARY KEY DEFAULT gen_random_uuid()` | 004 |
| user_id | `UUID NOT NULL REFERENCES users(id)` | 004 |
| room_id | `UUID REFERENCES rooms(id)` | 004 |
| agency_id | `UUID REFERENCES agencies(id) ON DELETE SET NULL` | 004 |
| started_at | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 004 |
| ended_at | `TIMESTAMPTZ` | 004 |

İndeksler:
- `idx_broadcast_sessions_user (user_id, started_at DESC)`
- `idx_broadcast_sessions_open (room_id) WHERE ended_at IS NULL`

## broadcasters

Oluşturan: `004_profile_wip_agency.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| user_id | `UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE` | 004 |
| agency_id | `UUID REFERENCES agencies(id) ON DELETE SET NULL` | 004 |
| status | `VARCHAR(20) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected','suspended'))` | 004 |
| applied_at | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 004 |
| approved_by | `UUID REFERENCES users(id)` | 004 |
| approved_at | `TIMESTAMPTZ` | 004 |
| joined_agency_at | `TIMESTAMPTZ` | 004 |
| contract_tier | `INT` | 006 |
| invited_by | `UUID REFERENCES users(id) ON DELETE SET NULL` | 047 |
| pay_method_pref | `SMALLINT NOT NULL DEFAULT 0` | 047 |

İndeksler:
- `idx_broadcasters_agency (agency_id)`

## client_errors

Oluşturan: `027_sessions_presence_moderation.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| id | `BIGSERIAL PRIMARY KEY` | 027 |
| user_id | `UUID REFERENCES users(id) ON DELETE SET NULL` | 027 |
| app_version | `VARCHAR(20)` | 027 |
| device | `VARCHAR(80)` | 027 |
| source | `VARCHAR(80) NOT NULL` | 027 |
| message | `VARCHAR(1000) NOT NULL` | 027 |
| stack | `VARCHAR(2000)` | 027 |
| occurred_at | `TIMESTAMPTZ` | 027 |
| created_at | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 027 |

İndeksler:
- `idx_client_errors_created (created_at DESC)`

## coin_budgets

Oluşturan: `093_coin_budgets.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| key | `TEXT PRIMARY KEY` | 093 |
| name | `TEXT NOT NULL` | 093 |
| monthly_limit | `BIGINT NOT NULL DEFAULT 0` | 093 |
| enabled | `BOOLEAN NOT NULL DEFAULT TRUE` | 093 |
| note | `TEXT` | 093 |
| created_at | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 093 |
| updated_at | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 093 |

Kısıtlar: `CONSTRAINT coin_budgets_limit_valid CHECK (monthly_limit >= 0)`

## coin_debt_offsets

Oluşturan: `154_disputes_debts.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| id | `BIGSERIAL PRIMARY KEY` | 154 |
| debt_id | `UUID NOT NULL REFERENCES coin_debts(id)` | 154 |
| coins | `BIGINT NOT NULL CHECK (coins > 0)` | 154 |
| ref_type | `VARCHAR(30) NOT NULL` | 154 |
| ref_id | `VARCHAR(120) NOT NULL` | 154 |
| created_at | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 154 |

Kısıtlar: `UNIQUE (debt_id, ref_type, ref_id)`

## coin_debts

Oluşturan: `154_disputes_debts.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| id | `UUID PRIMARY KEY DEFAULT gen_random_uuid()` | 154 |
| dispute_id | `UUID NOT NULL UNIQUE REFERENCES payment_disputes(id)` | 154 |
| user_id | `UUID REFERENCES users(id)` | 154 |
| dealer_id | `UUID REFERENCES dealer_accounts(id)` | 154 |
| coins_owed | `BIGINT NOT NULL CHECK (coins_owed > 0)` | 154 |
| coins_recovered | `BIGINT NOT NULL DEFAULT 0 CHECK (coins_recovered >= 0 AND coins_recovered <= coins_owed)` | 154 |
| status | `VARCHAR(10) NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'settled', 'waived'))` | 154 |
| closed_by | `UUID REFERENCES users(id)` | 154 |
| closed_at | `TIMESTAMPTZ` | 154 |
| note | `TEXT` | 154 |
| created_at | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 154 |

Kısıtlar: `CHECK ((user_id IS NULL) <> (dealer_id IS NULL))`

İndeksler:
- `idx_coin_debts_user_open (user_id, created_at) WHERE status = 'open' AND user_id IS NOT NULL`
- `idx_coin_debts_dealer_open (dealer_id, created_at) WHERE status = 'open' AND dealer_id IS NOT NULL`

## coin_packages

Oluşturan: `024_levels_packages_support.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| id | `UUID PRIMARY KEY DEFAULT gen_random_uuid()` | 024 |
| coins | `BIGINT NOT NULL CHECK (coins > 0)` | 024 |
| price_cents | `BIGINT NOT NULL CHECK (price_cents >= 0)` | 024 |
| currency | `VARCHAR(3) NOT NULL DEFAULT 'TRY'` | 024 |
| is_active | `BOOLEAN NOT NULL DEFAULT TRUE` | 024 |
| sort_order | `INT NOT NULL DEFAULT 0` | 024 |
| play_product_id | `TEXT` | 125 |
| bonus_coins | `BIGINT NOT NULL DEFAULT 0 CHECK (bonus_coins >= 0)` | 125 |

İndeksler:
- `UNIQUE coin_packages_play_product_uq (play_product_id) WHERE play_product_id IS NOT NULL`

## contract_acceptances

Oluşturan: `119_contracts.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| id | `UUID PRIMARY KEY DEFAULT gen_random_uuid()` | 119 |
| contract_no | `TEXT NOT NULL UNIQUE` | 119 |
| user_id | `UUID NOT NULL` | 119 |
| template_id | `UUID NOT NULL REFERENCES contract_templates(id)` | 119 |
| kind | `TEXT NOT NULL` | 119 |
| version | `TEXT NOT NULL` | 119 |
| rendered_sha256 | `TEXT NOT NULL CHECK (rendered_sha256 ~ '^[0-9a-f]{64}$')` | 119 |
| template_sha256 | `TEXT NOT NULL CHECK (template_sha256 ~ '^[0-9a-f]{64}$')` | 119 |
| party | `JSONB NOT NULL` | 119 |
| method | `TEXT NOT NULL CHECK (method IN ('sms', 'password'))` | 119 |
| phone | `TEXT` | 119 |
| ip | `TEXT` | 119 |
| device | `JSONB NOT NULL DEFAULT '{}'::jsonb` | 119 |
| accepted_at | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 119 |
| pdf_sha256 | `TEXT NOT NULL CHECK (pdf_sha256 ~ '^[0-9a-f]{64}$')` | 119 |
| pdf | `BYTEA NOT NULL` | 119 |
| via | `TEXT` | 120 |

İndeksler:
- `idx_contract_acceptances_user (user_id, kind, accepted_at DESC)`
- `idx_contract_acceptances_template (template_id)`

## contract_templates

Oluşturan: `119_contracts.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| id | `UUID PRIMARY KEY DEFAULT gen_random_uuid()` | 119 |
| kind | `TEXT NOT NULL CHECK (kind IN ('broadcaster', 'agency', 'dealer'))` | 119 |
| version | `TEXT NOT NULL CHECK (version ~ '^[0-9]{1,3}(\.[0-9]{1,3}){0,2}$')` | 119 |
| title | `TEXT NOT NULL CHECK (length(title) BETWEEN 3 AND 200)` | 119 |
| body | `TEXT NOT NULL CHECK (length(body) BETWEEN 100 AND 200000)` | 119 |
| sha256 | `TEXT NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$')` | 119 |
| published_by | `UUID` | 119 |
| published_at | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 119 |
| title_en | `TEXT` | 175 |
| body_en | `TEXT` | 175 |
| builtin | `BOOLEAN NOT NULL DEFAULT FALSE` | 175 |

Kısıtlar: `UNIQUE (kind, version)`

İndeksler:
- `idx_contract_templates_kind (kind, published_at DESC)`

## cp_pairs

Oluşturan: `032_cp.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| user_a | `UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE` | 032 |
| user_b | `UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE` | 032 |
| exp | `BIGINT NOT NULL DEFAULT 0` | 032 |
| relation | `VARCHAR(8) NOT NULL DEFAULT 'none' CHECK (relation IN ('none', 'friend', 'cp'))` | 032 |
| relation_since | `TIMESTAMPTZ` | 032 |
| request_kind | `VARCHAR(8) CHECK (request_kind IN ('friend', 'cp'))` | 032 |
| request_from | `UUID REFERENCES users(id) ON DELETE SET NULL` | 032 |
| request_at | `TIMESTAMPTZ` | 032 |
| msg_day | `DATE` | 032 |
| msg_count | `INT NOT NULL DEFAULT 0` | 032 |
| created_at | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 032 |
| updated_at | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 032 |
| request_cost | `BIGINT NOT NULL DEFAULT 0` | 040 |

Kısıtlar: `PRIMARY KEY (user_a, user_b)`, `CHECK (user_a < user_b)`

İndeksler:
- `idx_cp_pairs_b (user_b)`
- `idx_cp_pairs_request (request_at DESC) WHERE request_kind IS NOT NULL`
- `idx_cp_pairs_rel_a (user_a, relation) WHERE relation <> 'none'`
- `idx_cp_pairs_rel_b (user_b, relation) WHERE relation <> 'none'`

## custom_room_themes

Oluşturan: `061_room_themes.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| id | `UUID PRIMARY KEY DEFAULT gen_random_uuid()` | 061 |
| user_id | `UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE` | 061 |
| days | `INT NOT NULL CHECK (days > 0)` | 061 |
| image_url | `TEXT` | 061 |
| status | `VARCHAR(20) NOT NULL DEFAULT 'granted' CHECK (status IN ('granted', 'pending', 'approved', 'rejected', 'expired'))` | 061 |
| review_note | `TEXT` | 061 |
| granted_by | `UUID REFERENCES users(id)` | 061 |
| reviewed_by | `UUID REFERENCES users(id)` | 061 |
| reviewed_at | `TIMESTAMPTZ` | 061 |
| expires_at | `TIMESTAMPTZ` | 061 |
| created_at | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 061 |

İndeksler:
- `idx_custom_themes_user (user_id, created_at DESC)`
- `idx_custom_themes_pending (status, created_at) WHERE status = 'pending'`
- `idx_custom_themes_active (user_id, expires_at) WHERE status = 'approved'`

## daily_checkins

Oluşturan: `066_setup_checkin.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| user_id | `UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE` | 066 |
| day | `DATE NOT NULL` | 066 |
| streak | `INT NOT NULL CHECK (streak BETWEEN 1 AND 7)` | 066 |
| coins | `BIGINT NOT NULL DEFAULT 0` | 066 |
| items | `JSONB NOT NULL DEFAULT '[]'::jsonb` | 066 |
| created_at | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 066 |
| silver | `BIGINT NOT NULL DEFAULT 0` | 082 |

Kısıtlar: `PRIMARY KEY (user_id, day)`

İndeksler:
- `idx_daily_checkins_day (day)`

## daily_progress

Oluşturan: `016_daily_luckybag.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| user_id | `UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE` | 016 |
| day | `DATE NOT NULL` | 016 |
| task_key | `VARCHAR(30) NOT NULL` | 016 |
| count | `INT NOT NULL DEFAULT 0` | 016 |
| done | `BOOLEAN NOT NULL DEFAULT FALSE` | 016 |

Kısıtlar: `PRIMARY KEY (user_id, day, task_key)`

## daily_streak

Oluşturan: `016_daily_luckybag.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| user_id | `UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE` | 016 |
| streak | `INT NOT NULL DEFAULT 0` | 016 |
| last_day | `DATE` | 016 |

## dealer_accounts

Oluşturan: `002_social_inventory.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| id | `UUID PRIMARY KEY DEFAULT gen_random_uuid()` | 002 |
| name | `VARCHAR(100) NOT NULL` | 002 |
| owner_user_id | `UUID REFERENCES users(id)` | 002 |
| coin_balance | `BIGINT NOT NULL DEFAULT 0` | 002 |
| commission_bps | `INT NOT NULL DEFAULT 0` | 002 |
| is_active | `BOOLEAN NOT NULL DEFAULT TRUE` | 002 |
| created_at | `TIMESTAMPTZ DEFAULT NOW()` | 002 |
| parent_dealer_id | `UUID REFERENCES dealer_accounts(id) ON DELETE SET NULL` | 109 |
| stock_cost_try | `NUMERIC(18,4) NOT NULL DEFAULT 0` | 122 |
| api_enabled | `BOOLEAN NOT NULL DEFAULT FALSE` | 123 |

İndeksler:
- `dealer_accounts_parent (parent_dealer_id) WHERE parent_dealer_id IS NOT NULL`

## dealer_api_keys

Oluşturan: `123_dealer_api.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| id | `UUID PRIMARY KEY DEFAULT gen_random_uuid()` | 123 |
| dealer_id | `UUID NOT NULL REFERENCES dealer_accounts(id)` | 123 |
| prefix | `VARCHAR(24) NOT NULL UNIQUE` | 123 |
| secret_hash | `CHAR(64) NOT NULL UNIQUE` | 123 |
| label | `VARCHAR(60) NOT NULL DEFAULT ''` | 123 |
| ip_allow | `TEXT[] NOT NULL DEFAULT '{}'` | 123 |
| daily_limit | `BIGINT NOT NULL DEFAULT 0 CHECK (daily_limit >= 0)` | 123 |
| created_by | `UUID REFERENCES users(id)` | 123 |
| created_at | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 123 |
| last_used_at | `TIMESTAMPTZ` | 123 |
| last_ip | `TEXT` | 123 |
| revoked_at | `TIMESTAMPTZ` | 123 |

İndeksler:
- `idx_dealer_api_keys_dealer (dealer_id)`

## dealer_api_orders

Oluşturan: `123_dealer_api.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| dealer_id | `UUID NOT NULL REFERENCES dealer_accounts(id)` | 123 |
| client_order_id | `VARCHAR(64) NOT NULL` | 123 |
| key_id | `UUID NOT NULL REFERENCES dealer_api_keys(id)` | 123 |
| user_id | `UUID NOT NULL REFERENCES users(id)` | 123 |
| coins | `BIGINT NOT NULL CHECK (coins > 0)` | 123 |
| transaction_id | `UUID REFERENCES dealer_transactions(id)` | 123 |
| created_at | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 123 |

Kısıtlar: `PRIMARY KEY (dealer_id, client_order_id)`

İndeksler:
- `idx_dealer_api_orders_key_time (key_id, created_at)`

## dealer_campaigns

Oluşturan: `122_payment_orders.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| id | `UUID PRIMARY KEY DEFAULT gen_random_uuid()` | 122 |
| title | `VARCHAR(80) NOT NULL` | 122 |
| applies_to | `VARCHAR(10) NOT NULL CHECK (applies_to IN ('dealer', 'user', 'all'))` | 122 |
| bonus_bps | `INT NOT NULL CHECK (bonus_bps BETWEEN 1 AND 5000)` | 122 |
| min_price_try | `NUMERIC(14,2) NOT NULL DEFAULT 0` | 122 |
| starts_at | `TIMESTAMPTZ NOT NULL` | 122 |
| ends_at | `TIMESTAMPTZ NOT NULL` | 122 |
| active | `BOOLEAN NOT NULL DEFAULT TRUE` | 122 |
| created_at | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 122 |

Kısıtlar: `CHECK (ends_at > starts_at)`

## dealer_packages

Oluşturan: `080_activities_links_dealer_center.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| code | `VARCHAR(40) PRIMARY KEY` | 080 |
| coins | `BIGINT NOT NULL CHECK (coins > 0)` | 080 |
| price_try | `NUMERIC(14,2) NOT NULL CHECK (price_try >= 0)` | 080 |
| list_try | `NUMERIC(14,2) NOT NULL DEFAULT 0` | 080 |
| label | `VARCHAR(80) NOT NULL DEFAULT ''` | 080 |
| active | `BOOLEAN NOT NULL DEFAULT TRUE` | 080 |
| sort_order | `INT NOT NULL DEFAULT 0` | 080 |
| bonus_coins | `BIGINT NOT NULL DEFAULT 0` | 122 |

## dealer_pay_methods

Oluşturan: `080_activities_links_dealer_center.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| id | `UUID PRIMARY KEY DEFAULT gen_random_uuid()` | 080 |
| name | `VARCHAR(60) NOT NULL` | 080 |
| icon | `TEXT NOT NULL DEFAULT '💳'` | 080 |
| url_template | `TEXT NOT NULL DEFAULT ''` | 080 |
| badge | `VARCHAR(30) NOT NULL DEFAULT ''` | 080 |
| active | `BOOLEAN NOT NULL DEFAULT TRUE` | 080 |
| sort_order | `INT NOT NULL DEFAULT 0` | 080 |
| created_at | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 080 |

## dealer_tiers

Oluşturan: `122_payment_orders.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| id | `SERIAL PRIMARY KEY` | 122 |
| name | `VARCHAR(40) NOT NULL` | 122 |
| min_month_try | `NUMERIC(14,2) NOT NULL CHECK (min_month_try >= 0)` | 122 |
| bonus_bps | `INT NOT NULL CHECK (bonus_bps BETWEEN 0 AND 3000)` | 122 |

Kısıtlar: `UNIQUE (min_month_try)`

## dealer_topup_requests

Oluşturan: `060_dealer_topup_requests.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| id | `UUID PRIMARY KEY DEFAULT gen_random_uuid()` | 060 |
| dealer_user_id | `UUID NOT NULL REFERENCES users(id)` | 060 |
| dealer_id | `UUID REFERENCES dealer_accounts(id)` | 060 |
| requested_coins | `BIGINT NOT NULL CHECK (requested_coins > 0)` | 060 |
| package_code | `VARCHAR(40)` | 060 |
| reference_note | `TEXT` | 060 |
| status | `VARCHAR(20) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected'))` | 060 |
| reviewed_by | `UUID REFERENCES users(id)` | 060 |
| reviewed_at | `TIMESTAMPTZ` | 060 |
| review_note | `TEXT` | 060 |
| created_at | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 060 |
| pay_method_id | `UUID REFERENCES dealer_pay_methods(id) ON DELETE SET NULL` | 080 |
| price_try | `NUMERIC(14,2)` | 080 |
| ref_code | `VARCHAR(20)` | 080 |

İndeksler:
- `idx_dealer_topup_pending (status, created_at) WHERE status = 'pending'`
- `idx_dealer_topup_owner (dealer_user_id, created_at DESC)`

## dealer_transactions

Oluşturan: `002_social_inventory.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| id | `UUID PRIMARY KEY DEFAULT gen_random_uuid()` | 002 |
| dealer_id | `UUID NOT NULL REFERENCES dealer_accounts(id)` | 002 |
| admin_id | `UUID REFERENCES users(id)` | 002 |
| user_id | `UUID REFERENCES users(id)` | 002 |
| type | `VARCHAR(30) NOT NULL` | 002 |
| coin_amount | `BIGINT NOT NULL` | 002 |
| description | `TEXT` | 002 |
| created_at | `TIMESTAMPTZ DEFAULT NOW()` | 002 |
| status | `VARCHAR(12) NOT NULL DEFAULT 'done'` | 080 |
| deliver_at | `TIMESTAMPTZ` | 080 |
| cost_try | `NUMERIC(18,4)` | 122 |
| price_try | `NUMERIC(14,2)` | 122 |
| order_id | `UUID REFERENCES payment_orders(id)` | 122 |

İndeksler:
- `idx_dealer_transactions_dealer_created (dealer_id,created_at DESC)`
- `idx_dealer_tx_scheduled (deliver_at) WHERE status = 'scheduled'`
- `idx_dealer_tx_dealer_time (dealer_id, created_at DESC)`
- `idx_dealer_tx_promo_created (created_at DESC) WHERE type = 'promo'`

## device_review_queue

Oluşturan: `154_disputes_debts.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| id | `BIGSERIAL PRIMARY KEY` | 154 |
| dispute_id | `UUID NOT NULL REFERENCES payment_disputes(id)` | 154 |
| source_user_id | `UUID NOT NULL REFERENCES users(id)` | 154 |
| device_id | `VARCHAR(64) NOT NULL` | 154 |
| related_user_id | `UUID REFERENCES users(id)` | 154 |
| sessions | `INT NOT NULL DEFAULT 0` | 154 |
| first_seen | `TIMESTAMPTZ` | 154 |
| last_seen | `TIMESTAMPTZ` | 154 |
| status | `VARCHAR(10) NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'dismissed', 'actioned'))` | 154 |
| decided_by | `UUID REFERENCES users(id)` | 154 |
| decided_at | `TIMESTAMPTZ` | 154 |
| note | `TEXT` | 154 |
| created_at | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 154 |

İndeksler:
- `UNIQUE uq_device_review (dispute_id, device_id, COALESCE(related_user_id, '00000000-0000-0000-0000-000000000000'::uuid))`
- `idx_device_review_open (created_at) WHERE status = 'open'`

## direct_messages

Oluşturan: `005_music_chat_social_security.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| id | `UUID PRIMARY KEY DEFAULT gen_random_uuid()` | 005 |
| sender_id | `UUID NOT NULL REFERENCES users(id)` | 005 |
| receiver_id | `UUID NOT NULL REFERENCES users(id)` | 005 |
| body | `VARCHAR(1000) NOT NULL` | 005 |
| created_at | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 005 |
| read_at | `TIMESTAMPTZ` | 005 |
| image_url | `TEXT` | 031 |

Kısıtlar: `CHECK (sender_id <> receiver_id)`

İndeksler:
- `idx_dm_pair (sender_id, receiver_id, created_at DESC)`
- `idx_dm_receiver (receiver_id, sender_id, created_at DESC)`
- `idx_dm_unread (receiver_id) WHERE read_at IS NULL`
- `idx_direct_messages_created (created_at)`

## dm_cleared

Oluşturan: `049_dm_cleared.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| user_id | `UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE` | 049 |
| peer_id | `UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE` | 049 |
| cleared_at | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 049 |

Kısıtlar: `PRIMARY KEY (user_id, peer_id)`

## dm_stranger_sends

Oluşturan: `177_stranger_messages.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| sender_id | `UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE` | 177 |
| receiver_id | `UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE` | 177 |
| sent | `SMALLINT NOT NULL CHECK (sent BETWEEN 1 AND 3)` | 177 |
| coins_spent | `BIGINT NOT NULL DEFAULT 0 CHECK (coins_spent >= 0)` | 177 |
| updated_at | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 177 |

Kısıtlar: `PRIMARY KEY (sender_id, receiver_id)`, `CHECK (sender_id <> receiver_id)`

İndeksler:
- `idx_dm_stranger_receiver (receiver_id)`

## email_codes

Oluşturan: `068_verification.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| id | `BIGSERIAL PRIMARY KEY` | 068 |
| email | `VARCHAR(254) NOT NULL` | 068 |
| purpose | `VARCHAR(16) NOT NULL` | 068 |
| user_id | `UUID REFERENCES users(id) ON DELETE CASCADE` | 068 |
| code_hash | `TEXT NOT NULL` | 068 |
| attempts | `INT NOT NULL DEFAULT 0` | 068 |
| created_at | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 068 |
| expires_at | `TIMESTAMPTZ NOT NULL` | 068 |
| used_at | `TIMESTAMPTZ` | 068 |

Kısıtlar: `CONSTRAINT email_codes_purpose_check CHECK (purpose IN ('verify', 'reset'))`

İndeksler:
- `idx_email_codes_lookup (lower(email), purpose, created_at DESC)`
- `idx_email_codes_expires (expires_at)`

## entrance_effects

Oluşturan: `002_social_inventory.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| id | `UUID PRIMARY KEY DEFAULT gen_random_uuid()` | 002 |
| name | `VARCHAR(100) NOT NULL` | 002 |
| animation_url | `TEXT NOT NULL` | 002 |
| duration_ms | `INT NOT NULL DEFAULT 4000` | 002 |
| is_active | `BOOLEAN NOT NULL DEFAULT TRUE` | 002 |

## families

Oluşturan: `002_social_inventory.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| id | `UUID PRIMARY KEY DEFAULT gen_random_uuid()` | 002 |
| name | `VARCHAR(80) UNIQUE NOT NULL` | 002 |
| logo_url | `TEXT` | 002 |
| owner_id | `UUID NOT NULL REFERENCES users(id)` | 002 |
| level | `INT NOT NULL DEFAULT 1` | 002 |
| total_points | `BIGINT NOT NULL DEFAULT 0` | 002 |
| is_active | `BOOLEAN NOT NULL DEFAULT TRUE` | 002 |
| created_at | `TIMESTAMPTZ DEFAULT NOW()` | 002 |
| description | `TEXT` | 004 |
| join_min_level | `INT NOT NULL DEFAULT 0` | 041 |
| public_id | `VARCHAR(12)` | 041 |
| leader_cashback | `BIGINT NOT NULL DEFAULT 0` | 041 |
| leader_spent | `BIGINT NOT NULL DEFAULT 0` | 041 |

İndeksler:
- `UNIQUE idx_families_name_active (lower(name)) WHERE is_active = TRUE`
- `UNIQUE idx_families_public_id (public_id) WHERE public_id IS NOT NULL`

## family_contrib_weekly

Oluşturan: `041_family_v2.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| family_id | `UUID NOT NULL REFERENCES families(id) ON DELETE CASCADE` | 041 |
| user_id | `UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE` | 041 |
| week_start | `DATE NOT NULL` | 041 |
| points | `BIGINT NOT NULL DEFAULT 0` | 041 |

Kısıtlar: `PRIMARY KEY (family_id, user_id, week_start)`

İndeksler:
- `idx_family_contrib_week (family_id, week_start)`

## family_daily_login

Oluşturan: `041_family_v2.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| user_id | `UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE` | 041 |
| day | `DATE NOT NULL` | 041 |

Kısıtlar: `PRIMARY KEY (user_id, day)`

## family_join_requests

Oluşturan: `041_family_v2.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| family_id | `UUID NOT NULL REFERENCES families(id) ON DELETE CASCADE` | 041 |
| user_id | `UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE` | 041 |
| created_at | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 041 |

Kısıtlar: `PRIMARY KEY (family_id, user_id)`

İndeksler:
- `idx_family_join_requests_user (user_id)`

## family_members

Oluşturan: `002_social_inventory.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| family_id | `UUID REFERENCES families(id) ON DELETE CASCADE` | 002 |
| user_id | `UUID REFERENCES users(id) ON DELETE CASCADE` | 002 |
| role | `VARCHAR(20) NOT NULL DEFAULT 'member'` | 002 |
| joined_at | `TIMESTAMPTZ DEFAULT NOW()` | 002 |
| total_contrib | `BIGINT NOT NULL DEFAULT 0` | 041 |
| chat_seen_id | `BIGINT NOT NULL DEFAULT 0` | 044 |

Kısıtlar: `PRIMARY KEY(family_id,user_id)`

İndeksler:
- `UNIQUE idx_family_members_one_family_per_user (user_id)`

## family_messages

Oluşturan: `044_family_chat_notifications.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| id | `BIGSERIAL PRIMARY KEY` | 044 |
| family_id | `UUID NOT NULL REFERENCES families(id) ON DELETE CASCADE` | 044 |
| user_id | `UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE` | 044 |
| body | `VARCHAR(500) NOT NULL` | 044 |
| created_at | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 044 |

İndeksler:
- `idx_family_messages_family (family_id, id DESC)`

## family_week_rewards

Oluşturan: `041_family_v2.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| family_id | `UUID NOT NULL REFERENCES families(id) ON DELETE CASCADE` | 041 |
| week_start | `DATE NOT NULL` | 041 |
| tier | `INT NOT NULL` | 041 |
| claimed_by | `UUID REFERENCES users(id) ON DELETE SET NULL` | 041 |
| coins | `BIGINT NOT NULL` | 041 |
| created_at | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 041 |

Kısıtlar: `PRIMARY KEY (family_id, week_start, tier)`

## favorite_hosts

Oluşturan: `008_favorites_recent_mic_queue.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| user_id | `UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE` | 008 |
| host_id | `UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE` | 008 |
| created_at | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 008 |

Kısıtlar: `PRIMARY KEY(user_id, host_id)`, `CHECK (user_id <> host_id)`

## feature_flag_audit

Oluşturan: `096_feature_flags.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| id | `bigserial PRIMARY KEY` | 096 |
| key | `text NOT NULL` | 096 |
| admin_id | `uuid REFERENCES users(id) ON DELETE SET NULL` | 096 |
| action | `text NOT NULL` | 096 |
| before | `jsonb` | 096 |
| after | `jsonb` | 096 |
| created_at | `timestamptz NOT NULL DEFAULT NOW()` | 096 |

İndeksler:
- `feature_flag_audit_key_idx (key, id DESC)`

## feature_flags

Oluşturan: `096_feature_flags.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| key | `text PRIMARY KEY CHECK (key ~ '^[a-z][a-z0-9_]{2,48}$')` | 096 |
| description | `text NOT NULL DEFAULT ''` | 096 |
| enabled | `boolean NOT NULL DEFAULT false` | 096 |
| rollout_percent | `smallint NOT NULL DEFAULT 0 CHECK (rollout_percent BETWEEN 0 AND 100)` | 096 |
| allow_user_ids | `uuid[] NOT NULL DEFAULT '{}'` | 096 |
| deny_user_ids | `uuid[] NOT NULL DEFAULT '{}'` | 096 |
| min_app_version | `text NOT NULL DEFAULT ''` | 096 |
| platforms | `text[] NOT NULL DEFAULT '{}'` | 096 |
| updated_at | `timestamptz NOT NULL DEFAULT NOW()` | 096 |
| updated_by | `uuid REFERENCES users(id) ON DELETE SET NULL` | 096 |

## finance_owners

Oluşturan: `128_finance_guard.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| user_id | `UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE` | 128 |
| added_at | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 128 |

## finance_restrictions

Oluşturan: `154_disputes_debts.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| id | `UUID PRIMARY KEY DEFAULT gen_random_uuid()` | 154 |
| user_id | `UUID NOT NULL REFERENCES users(id)` | 154 |
| kind | `VARCHAR(12) NOT NULL CHECK (kind IN ('gift_send', 'purchase', 'payout'))` | 154 |
| dispute_id | `UUID REFERENCES payment_disputes(id)` | 154 |
| reason | `TEXT NOT NULL` | 154 |
| created_by | `UUID REFERENCES users(id)` | 154 |
| created_at | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 154 |
| lifted_by | `UUID REFERENCES users(id)` | 154 |
| lifted_at | `TIMESTAMPTZ` | 154 |
| lift_note | `TEXT` | 154 |

İndeksler:
- `idx_finance_restrictions_active (user_id, kind) WHERE lifted_at IS NULL`

## finance_rollouts

Oluşturan: `164_finance_decisions_2188.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| key | `VARCHAR(60) PRIMARY KEY` | 164 |
| note | `TEXT NOT NULL DEFAULT ''` | 164 |
| created_at | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 164 |
| applied_at | `TIMESTAMPTZ` | 164 |
| applied_by | `UUID REFERENCES users(id) ON DELETE SET NULL` | 164 |
| result | `JSONB` | 164 |

## finance_switches

Oluşturan: `151_fx_rates.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| key | `VARCHAR(40) PRIMARY KEY CHECK (key IN ( 'fx_required_for_orders', 'fx_max_age_hours', 'fx_band_bps', 'fx_auto_fetch', 'withdraw_kyc_required', 'dealer_transfer_kyc_required'))` | 151 |
| value | `JSONB NOT NULL` | 151 |
| updated_by | `UUID REFERENCES users(id)` | 151 |
| updated_at | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 151 |

## financial_audit_logs

Oluşturan: `001_core.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| id | `UUID PRIMARY KEY DEFAULT gen_random_uuid()` | 001 |
| admin_id | `UUID REFERENCES users(id)` | 001 |
| user_id | `UUID REFERENCES users(id)` | 001 |
| action | `VARCHAR(80) NOT NULL` | 001 |
| reference_type | `VARCHAR(50)` | 001 |
| reference_id | `TEXT` | 001 |
| amount_coins | `BIGINT DEFAULT 0` | 001 |
| amount_diamonds | `BIGINT DEFAULT 0` | 001 |
| balance_before | `BIGINT` | 001 |
| balance_after | `BIGINT` | 001 |
| metadata | `JSONB` | 001 |
| created_at | `TIMESTAMPTZ DEFAULT NOW()` | 001 |

İndeksler:
- `idx_financial_audit_user_created (user_id,created_at DESC)`
- `idx_audit_created (created_at DESC)`
- `idx_audit_admin_created (admin_id, created_at DESC) WHERE admin_id IS NOT NULL`

## firewall_blocks

Oluşturan: `005_music_chat_social_security.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| id | `UUID PRIMARY KEY DEFAULT gen_random_uuid()` | 005 |
| ip | `INET NOT NULL UNIQUE` | 005 |
| reason | `VARCHAR(200)` | 005 |
| expires_at | `TIMESTAMPTZ` | 005 |
| created_by | `UUID REFERENCES users(id)` | 005 |
| created_at | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 005 |

## follows

Oluşturan: `004_profile_wip_agency.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| follower_id | `UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE` | 004 |
| followed_id | `UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE` | 004 |
| created_at | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 004 |

Kısıtlar: `PRIMARY KEY(follower_id, followed_id)`, `CHECK (follower_id <> followed_id)`

İndeksler:
- `idx_follows_followed (followed_id, created_at DESC)`

## frames

Oluşturan: `002_social_inventory.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| id | `UUID PRIMARY KEY DEFAULT gen_random_uuid()` | 002 |
| name | `VARCHAR(100) NOT NULL` | 002 |
| image_url | `TEXT NOT NULL` | 002 |
| is_active | `BOOLEAN NOT NULL DEFAULT TRUE` | 002 |

## friend_requests

Oluşturan: `021_friends.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| requester_id | `UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE` | 021 |
| target_id | `UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE` | 021 |
| status | `VARCHAR(10) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','accepted'))` | 021 |
| created_at | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 021 |
| responded_at | `TIMESTAMPTZ` | 021 |

Kısıtlar: `PRIMARY KEY(requester_id, target_id)`, `CHECK (requester_id <> target_id)`

İndeksler:
- `idx_friend_requests_target (target_id, status)`
- `idx_friend_requests_requester (requester_id, status)`
- `idx_friend_requests_pending (target_id, created_at DESC) WHERE status = 'pending'`

## fx_rates

Oluşturan: `151_fx_rates.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| id | `BIGSERIAL PRIMARY KEY` | 151 |
| base | `CHAR(3) NOT NULL DEFAULT 'USD' CHECK (base = 'USD')` | 151 |
| quote | `CHAR(3) NOT NULL CHECK (quote IN ('TRY', 'AZN', 'EUR'))` | 151 |
| rate_micro | `BIGINT NOT NULL CHECK (rate_micro > 0)` | 151 |
| source | `VARCHAR(10) NOT NULL CHECK (source IN ('tcmb', 'cba', 'manual'))` | 151 |
| source_ref | `JSONB NOT NULL DEFAULT '{}'::jsonb` | 151 |
| fetched_at | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 151 |
| valid_from | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 151 |
| version | `INT NOT NULL CHECK (version > 0)` | 151 |
| status | `VARCHAR(10) NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'pending', 'rejected'))` | 151 |
| created_by | `UUID REFERENCES users(id)` | 151 |
| approved_by | `UUID REFERENCES users(id)` | 151 |
| approved_at | `TIMESTAMPTZ` | 151 |
| note | `TEXT` | 151 |
| created_at | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 151 |

Kısıtlar: `UNIQUE (quote, version)`

İndeksler:
- `idx_fx_rates_current (quote, version DESC) WHERE status = 'active'`

## game_kv

Oluşturan: `086_game_wallet_kv.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| key | `TEXT PRIMARY KEY` | 086 |
| value | `JSONB NOT NULL` | 086 |
| updated_at | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 086 |
| plugin_id | `TEXT NOT NULL DEFAULT 'legacy'` | 104 |

## game_plugin_audit

Oluşturan: `095_plugin_audit.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| id | `BIGSERIAL PRIMARY KEY` | 095 |
| plugin_id | `TEXT NOT NULL` | 095 |
| action | `TEXT NOT NULL` | 095 |
| admin_id | `UUID REFERENCES users(id)` | 095 |
| version | `TEXT` | 095 |
| sha256 | `TEXT` | 095 |
| files | `INT` | 095 |
| bytes | `BIGINT` | 095 |
| detail | `JSONB` | 095 |
| created_at | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 095 |

İndeksler:
- `idx_plugin_audit_time (created_at DESC)`
- `idx_plugin_audit_plugin (plugin_id, created_at DESC)`

## game_plugin_files

Oluşturan: `089_game_plugins.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| plugin_id | `TEXT NOT NULL REFERENCES game_plugins(id) ON DELETE CASCADE` | 089 |
| path | `TEXT NOT NULL` | 089 |
| data | `BYTEA NOT NULL` | 089 |

Kısıtlar: `PRIMARY KEY(plugin_id, path)`

## game_plugins

Oluşturan: `089_game_plugins.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| id | `TEXT PRIMARY KEY` | 089 |
| name | `TEXT NOT NULL` | 089 |
| version | `TEXT NOT NULL DEFAULT ''` | 089 |
| enabled | `BOOLEAN NOT NULL DEFAULT TRUE` | 089 |
| manifest | `JSONB NOT NULL DEFAULT '{}'` | 089 |
| files | `INT NOT NULL DEFAULT 0` | 089 |
| bytes | `BIGINT NOT NULL DEFAULT 0` | 089 |
| installed_at | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 089 |
| IF | `NOT EXISTS sha256 TEXT` | 095 |
| uploaded_by | `UUID REFERENCES users(id)` | 095 |
| tables | `TEXT[] NOT NULL DEFAULT '{}'` | 104 |
| trusted | `BOOLEAN NOT NULL DEFAULT FALSE` | 104 |

## game_wallet_tx

Oluşturan: `086_game_wallet_kv.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| tx_id | `TEXT PRIMARY KEY` | 086 |
| user_id | `UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE` | 086 |
| delta | `BIGINT NOT NULL` | 086 |
| balance_after | `BIGINT NOT NULL` | 086 |
| created_at | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 086 |

İndeksler:
- `idx_game_wallet_tx_created (created_at)`

## gc_categories

Oluşturan: `138_game_center.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| id | `TEXT PRIMARY KEY CHECK (id ~ '^[a-z0-9_-]{2,30}$')` | 138 |
| name | `VARCHAR(40) NOT NULL` | 138 |
| sort_order | `INT NOT NULL DEFAULT 0` | 138 |
| enabled | `BOOLEAN NOT NULL DEFAULT TRUE` | 138 |

## gc_events

Oluşturan: `138_game_center.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| id | `BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY` | 138 |
| game_id | `UUID REFERENCES gc_games(id) ON DELETE SET NULL` | 138 |
| session_id | `UUID REFERENCES gc_sessions(id) ON DELETE SET NULL` | 138 |
| user_id | `UUID REFERENCES users(id) ON DELETE SET NULL` | 138 |
| source | `TEXT NOT NULL CHECK (source IN ('client', 'provider', 'server', 'security'))` | 138 |
| type | `TEXT NOT NULL CHECK (type ~ '^[a-z0-9_.-]{2,40}$')` | 138 |
| event_key | `TEXT` | 138 |
| payload | `JSONB` | 138 |
| created_at | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 138 |

İndeksler:
- `UNIQUE uq_gc_events_key (game_id, source, event_key) WHERE event_key IS NOT NULL`
- `idx_gc_events_game (game_id, created_at DESC)`
- `idx_gc_events_source (source, created_at DESC)`

## gc_favorites

Oluşturan: `138_game_center.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| user_id | `UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE` | 138 |
| game_id | `UUID NOT NULL REFERENCES gc_games(id) ON DELETE CASCADE` | 138 |
| created_at | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 138 |

Kısıtlar: `PRIMARY KEY (user_id, game_id)`

## gc_game_access

Oluşturan: `147_game_center_access.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| game_id | `UUID NOT NULL REFERENCES gc_games(id) ON DELETE CASCADE` | 147 |
| user_id | `UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE` | 147 |
| added_by | `UUID REFERENCES users(id)` | 147 |
| added_at | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 147 |

Kısıtlar: `PRIMARY KEY (game_id, user_id)`

İndeksler:
- `idx_gc_game_access_user (user_id)`

## gc_game_versions

Oluşturan: `138_game_center.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| game_id | `UUID NOT NULL REFERENCES gc_games(id) ON DELETE RESTRICT` | 138 |
| version | `INT NOT NULL` | 138 |
| snapshot | `JSONB NOT NULL` | 138 |
| published_by | `UUID REFERENCES users(id)` | 138 |
| published_at | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 138 |

Kısıtlar: `PRIMARY KEY (game_id, version)`

## gc_games

Oluşturan: `138_game_center.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| id | `UUID PRIMARY KEY DEFAULT gen_random_uuid()` | 138 |
| slug | `TEXT NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9-]{2,40}$')` | 138 |
| provider_id | `TEXT NOT NULL REFERENCES gc_providers(id)` | 138 |
| engine | `TEXT NOT NULL CHECK (engine ~ '^[a-z0-9_-]{2,30}$')` | 138 |
| title | `VARCHAR(60) NOT NULL` | 138 |
| subtitle | `VARCHAR(120) NOT NULL DEFAULT ''` | 138 |
| description | `TEXT NOT NULL DEFAULT ''` | 138 |
| icon_url | `TEXT NOT NULL DEFAULT ''` | 138 |
| cover_url | `TEXT NOT NULL DEFAULT ''` | 138 |
| category_id | `TEXT NOT NULL REFERENCES gc_categories(id)` | 138 |
| tags | `TEXT[] NOT NULL DEFAULT '{}'` | 138 |
| entry_url | `TEXT NOT NULL DEFAULT ''` | 138 |
| allowed_origins | `TEXT[] NOT NULL DEFAULT '{}'` | 138 |
| open_mode | `TEXT NOT NULL DEFAULT 'overlay' CHECK (open_mode IN ('overlay', 'full'))` | 138 |
| orientation | `TEXT NOT NULL DEFAULT 'portrait' CHECK (orientation IN ('portrait', 'landscape', 'any'))` | 138 |
| play_modes | `TEXT[] NOT NULL DEFAULT '{room}'` | 138 |
| min_players | `INT NOT NULL DEFAULT 1 CHECK (min_players BETWEEN 1 AND 50)` | 138 |
| max_players | `INT NOT NULL DEFAULT 1 CHECK (max_players BETWEEN 1 AND 50)` | 138 |
| mechanic | `TEXT NOT NULL DEFAULT 'skill' CHECK (mechanic IN ('skill', 'mixed', 'chance'))` | 138 |
| economy | `TEXT NOT NULL DEFAULT 'free' CHECK (economy IN ('free', 'fee', 'pool'))` | 138 |
| entry_options | `BIGINT[] NOT NULL DEFAULT '{}'` | 138 |
| house_fee_bps | `INT NOT NULL DEFAULT 0 CHECK (house_fee_bps BETWEEN 0 AND 3000)` | 138 |
| payout_bps | `INT[] NOT NULL DEFAULT '{10000}'` | 138 |
| result_source | `TEXT NOT NULL DEFAULT 'none' CHECK (result_source IN ('engine', 'provider_signed', 'none'))` | 138 |
| max_minutes | `INT NOT NULL DEFAULT 30 CHECK (max_minutes BETWEEN 1 AND 240)` | 138 |
| min_app_version | `TEXT NOT NULL DEFAULT ''` | 138 |
| countries | `TEXT[] NOT NULL DEFAULT '{}'` | 138 |
| langs | `TEXT[] NOT NULL DEFAULT '{}'` | 138 |
| platforms | `TEXT[] NOT NULL DEFAULT '{}'` | 138 |
| sort_order | `INT NOT NULL DEFAULT 0` | 138 |
| featured | `BOOLEAN NOT NULL DEFAULT FALSE` | 138 |
| status | `TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'test', 'published', 'disabled'))` | 138 |
| test_user_ids | `UUID[] NOT NULL DEFAULT '{}'` | 138 |
| compliance | `JSONB NOT NULL DEFAULT '{}'::jsonb` | 138 |
| revision | `INT NOT NULL DEFAULT 1` | 138 |
| published_version | `INT` | 138 |
| created_by | `UUID REFERENCES users(id)` | 138 |
| created_at | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 138 |
| updated_at | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 138 |
| maintenance | `BOOLEAN NOT NULL DEFAULT FALSE` | 145 |
| maintenance_note | `VARCHAR(160) NOT NULL DEFAULT ''` | 145 |
| external_id | `TEXT` | 145 |
| outcome_limits | `JSONB NOT NULL DEFAULT '{}'::jsonb` | 146 |
| visibility_mode | `TEXT NOT NULL DEFAULT 'all_users'` | 147 |
| min_level | `INT NOT NULL DEFAULT 0` | 147 |
| access_version | `INT NOT NULL DEFAULT 1` | 147 |
| access_updated_by | `UUID REFERENCES users(id)` | 147 |
| access_updated_at | `TIMESTAMPTZ` | 147 |

Kısıtlar: `CHECK (max_players >= min_players)`

İndeksler:
- `idx_gc_games_status (status, sort_order)`
- `UNIQUE uq_gc_games_external (provider_id, external_id) WHERE external_id IS NOT NULL`

## gc_invites

Oluşturan: `145_game_center_lobby.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| id | `UUID PRIMARY KEY DEFAULT gen_random_uuid()` | 145 |
| session_id | `UUID NOT NULL REFERENCES gc_sessions(id) ON DELETE CASCADE` | 145 |
| from_user_id | `UUID NOT NULL` | 145 |
| to_user_id | `UUID NOT NULL` | 145 |
| status | `TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'declined', 'expired', 'cancelled'))` | 145 |
| created_at | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 145 |
| expires_at | `TIMESTAMPTZ NOT NULL` | 145 |
| responded_at | `TIMESTAMPTZ` | 145 |

Kısıtlar: `CHECK (from_user_id <> to_user_id)`

İndeksler:
- `UNIQUE uq_gc_invites_pending (session_id, to_user_id) WHERE status = 'pending'`
- `idx_gc_invites_to (to_user_id, created_at DESC) WHERE status = 'pending'`
- `idx_gc_invites_session (session_id)`

## gc_launch_tickets

Oluşturan: `138_game_center.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| code_hash | `TEXT PRIMARY KEY` | 138 |
| session_id | `UUID NOT NULL REFERENCES gc_sessions(id) ON DELETE CASCADE` | 138 |
| user_id | `UUID NOT NULL REFERENCES users(id)` | 138 |
| expires_at | `TIMESTAMPTZ NOT NULL` | 138 |
| used_at | `TIMESTAMPTZ` | 138 |
| created_at | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 138 |

İndeksler:
- `idx_gc_launch_tickets_exp (expires_at)`

## gc_providers

Oluşturan: `138_game_center.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| id | `TEXT PRIMARY KEY CHECK (id ~ '^[a-z0-9_-]{2,40}$')` | 138 |
| name | `VARCHAR(80) NOT NULL` | 138 |
| kind | `TEXT NOT NULL CHECK (kind IN ('internal_room', 'internal_html5', 'external'))` | 138 |
| secret_env | `TEXT CHECK (secret_env IS NULL OR secret_env ~ '^GC_[A-Z0-9_]{2,60}$')` | 138 |
| enabled | `BOOLEAN NOT NULL DEFAULT TRUE` | 138 |
| note | `TEXT NOT NULL DEFAULT ''` | 138 |
| created_at | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 138 |
| updated_at | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 138 |
| health_url | `TEXT` | 145 |
| api_version | `TEXT NOT NULL DEFAULT '1'` | 145 |
| health_status | `TEXT NOT NULL DEFAULT 'unknown'` | 145 |
| health_checked_at | `TIMESTAMPTZ` | 145 |
| health_detail | `VARCHAR(200) NOT NULL DEFAULT ''` | 145 |
| adapter | `TEXT NOT NULL DEFAULT 'native'` | 146 |
| secret_env_next | `TEXT` | 146 |
| limits | `JSONB NOT NULL DEFAULT '{}'::jsonb` | 146 |
| wallet_enabled | `BOOLEAN NOT NULL DEFAULT FALSE` | 146 |

## gc_session_players

Oluşturan: `138_game_center.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| session_id | `UUID NOT NULL REFERENCES gc_sessions(id) ON DELETE RESTRICT` | 138 |
| user_id | `UUID NOT NULL REFERENCES users(id)` | 138 |
| seat | `INT NOT NULL` | 138 |
| pid | `TEXT NOT NULL` | 138 |
| attempt | `INT NOT NULL DEFAULT 1` | 138 |
| paid | `BIGINT NOT NULL DEFAULT 0` | 138 |
| refunded | `BIGINT NOT NULL DEFAULT 0` | 138 |
| payout | `BIGINT NOT NULL DEFAULT 0` | 138 |
| rank | `INT` | 138 |
| joined_at | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 138 |
| left_at | `TIMESTAMPTZ` | 138 |
| ready_at | `TIMESTAMPTZ` | 145 |
| kicked_at | `TIMESTAMPTZ` | 145 |

Kısıtlar: `PRIMARY KEY (session_id, user_id)`

İndeksler:
- `UNIQUE uq_gc_session_players_pid (session_id, pid)`
- `idx_gc_session_players_user (user_id, joined_at DESC)`

## gc_sessions

Oluşturan: `138_game_center.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| id | `UUID PRIMARY KEY DEFAULT gen_random_uuid()` | 138 |
| game_id | `UUID NOT NULL REFERENCES gc_games(id) ON DELETE RESTRICT` | 138 |
| game_version | `INT NOT NULL` | 138 |
| mode | `TEXT NOT NULL CHECK (mode IN ('room', 'lobby', 'solo'))` | 138 |
| room_id | `UUID REFERENCES rooms(id) ON DELETE SET NULL` | 138 |
| host_id | `UUID NOT NULL REFERENCES users(id)` | 138 |
| status | `TEXT NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting', 'playing', 'settling', 'finished', 'cancelled'))` | 138 |
| entry_coins | `BIGINT NOT NULL DEFAULT 0 CHECK (entry_coins >= 0)` | 138 |
| economy | `TEXT NOT NULL CHECK (economy IN ('free', 'fee', 'pool'))` | 138 |
| house_fee_bps | `INT NOT NULL DEFAULT 0` | 138 |
| payout_bps | `INT[] NOT NULL DEFAULT '{10000}'` | 138 |
| result_source | `TEXT NOT NULL` | 138 |
| min_players | `INT NOT NULL` | 138 |
| max_players | `INT NOT NULL` | 138 |
| engine_ref | `UUID` | 138 |
| result | `JSONB` | 138 |
| cancel_reason | `TEXT` | 138 |
| expires_at | `TIMESTAMPTZ NOT NULL` | 138 |
| created_at | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 138 |
| started_at | `TIMESTAMPTZ` | 138 |
| ended_at | `TIMESTAMPTZ` | 138 |
| rev | `BIGINT NOT NULL DEFAULT 0` | 145 |
| starts_at | `TIMESTAMPTZ` | 145 |

İndeksler:
- `idx_gc_sessions_open (status, expires_at) WHERE status IN ('waiting', 'playing', 'settling')`
- `idx_gc_sessions_room (room_id) WHERE status IN ('waiting', 'playing')`
- `idx_gc_sessions_game (game_id, created_at DESC)`
- `UNIQUE uq_gc_sessions_engine (engine_ref) WHERE engine_ref IS NOT NULL`
- `UNIQUE uq_gc_sessions_room_open (room_id) WHERE room_id IS NOT NULL AND status IN ('waiting', 'playing', 'settling')`
- `idx_gc_sessions_countdown (starts_at) WHERE starts_at IS NOT NULL AND status = 'waiting'`

## gc_wallet_tx

Oluşturan: `146_game_wallet_gateway.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| id | `BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY` | 146 |
| provider_id | `TEXT NOT NULL REFERENCES gc_providers(id)` | 146 |
| provider_tx_id | `TEXT NOT NULL CHECK (provider_tx_id ~ '^[A-Za-z0-9_.:-]{1,100}$')` | 146 |
| op | `TEXT NOT NULL CHECK (op IN ('debit', 'credit', 'rollback', 'refund', 'settle'))` | 146 |
| model | `TEXT CHECK (model IS NULL OR model IN ('pool', 'fee', 'outcome'))` | 146 |
| game_id | `UUID` | 146 |
| session_id | `UUID` | 146 |
| user_id | `UUID` | 146 |
| round_id | `TEXT CHECK (round_id IS NULL OR round_id ~ '^[A-Za-z0-9_-]{1,64}$')` | 146 |
| ref_tx_id | `TEXT CHECK (ref_tx_id IS NULL OR ref_tx_id ~ '^[A-Za-z0-9_.:-]{1,100}$')` | 146 |
| amount | `BIGINT NOT NULL DEFAULT 0` | 146 |
| request_hash | `TEXT NOT NULL CHECK (request_hash ~ '^[0-9a-f]{64}$')` | 146 |
| http_status | `INT NOT NULL` | 146 |
| response | `JSONB NOT NULL` | 146 |
| ledger_tx_id | `TEXT` | 146 |
| key_slot | `TEXT NOT NULL DEFAULT 'current' CHECK (key_slot IN ('current', 'next'))` | 146 |
| created_at | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 146 |

Kısıtlar: `UNIQUE (provider_id, provider_tx_id)`

İndeksler:
- `idx_gc_wallet_tx_round (provider_id, game_id, round_id) WHERE round_id IS NOT NULL`
- `idx_gc_wallet_tx_ref (provider_id, ref_tx_id) WHERE ref_tx_id IS NOT NULL`
- `idx_gc_wallet_tx_user (user_id, created_at DESC) WHERE user_id IS NOT NULL`
- `idx_gc_wallet_tx_session (session_id) WHERE session_id IS NOT NULL`
- `idx_gc_wallet_tx_time (provider_id, created_at DESC)`
- `idx_gc_wallet_tx_ledger (ledger_tx_id) WHERE ledger_tx_id IS NOT NULL`

## gift_transactions

Oluşturan: `001_core.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| id | `UUID PRIMARY KEY DEFAULT gen_random_uuid()` | 001 |
| room_id | `UUID REFERENCES rooms(id)` | 001 |
| sender_id | `UUID REFERENCES users(id)` | 001 |
| receiver_id | `UUID REFERENCES users(id)` | 001 |
| gift_id | `UUID REFERENCES gifts(id)` | 001 |
| quantity | `BIGINT NOT NULL CHECK(quantity>0)` | 001 |
| coin_amount | `BIGINT NOT NULL CHECK(coin_amount>0)` | 001 |
| created_at | `TIMESTAMPTZ DEFAULT NOW()` | 001 |
| receiver_agency_id | `UUID REFERENCES agencies(id) ON DELETE SET NULL` | 006 |
| diamond_amount | `BIGINT` | 029 |

İndeksler:
- `idx_gift_transactions_room_created (room_id,created_at DESC)`
- `idx_gift_tx_receiver_time (receiver_id, created_at)`
- `idx_gift_tx_agency_time (receiver_agency_id, created_at) WHERE receiver_agency_id IS NOT NULL`
- `idx_gift_tx_created (created_at DESC)`
- `idx_gift_tx_gift_time (gift_id, created_at)`
- `idx_gift_tx_sender_time (sender_id, created_at DESC)`

## gifts

Oluşturan: `001_core.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| id | `UUID PRIMARY KEY DEFAULT gen_random_uuid()` | 001 |
| name | `VARCHAR(80) NOT NULL` | 001 |
| coin_price | `BIGINT NOT NULL CHECK(coin_price>0)` | 001 |
| icon_url | `TEXT` | 001 |
| animation_url | `TEXT` | 001 |
| animation_format | `VARCHAR(20) DEFAULT 'lottie'` | 001 |
| has_alpha | `BOOLEAN DEFAULT TRUE` | 001 |
| is_active | `BOOLEAN NOT NULL DEFAULT TRUE` | 001 |
| category | `VARCHAR(20) NOT NULL DEFAULT 'popular' CHECK (category IN ('event', 'popular', 'private', 'vip'))` | 012 |
| play_mode | `VARCHAR(10) NOT NULL DEFAULT 'full'` | 046 |
| budget_exempt | `BOOLEAN NOT NULL DEFAULT FALSE` | 078 |

## global_gift_events

Oluşturan: `002_social_inventory.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| id | `UUID PRIMARY KEY DEFAULT gen_random_uuid()` | 002 |
| gift_transaction_id | `UUID REFERENCES gift_transactions(id)` | 002 |
| room_id | `UUID REFERENCES rooms(id)` | 002 |
| sender_id | `UUID REFERENCES users(id)` | 002 |
| receiver_id | `UUID REFERENCES users(id)` | 002 |
| coin_amount | `BIGINT NOT NULL` | 002 |
| display_level | `INT NOT NULL DEFAULT 1` | 002 |
| created_at | `TIMESTAMPTZ DEFAULT NOW()` | 002 |

İndeksler:
- `idx_global_gift_created (created_at DESC)`

## guardian_decay_runs

Oluşturan: `040_relations_guardian.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| week_start | `TIMESTAMPTZ PRIMARY KEY` | 040 |
| done_at | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 040 |

## guardians

Oluşturan: `040_relations_guardian.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| owner_id | `UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE` | 040 |
| guardian_id | `UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE` | 040 |
| points | `BIGINT NOT NULL DEFAULT 0` | 040 |
| last_gift_at | `TIMESTAMPTZ` | 040 |
| created_at | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 040 |
| updated_at | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 040 |

Kısıtlar: `PRIMARY KEY (owner_id, guardian_id)`, `CHECK (owner_id <> guardian_id)`

İndeksler:
- `idx_guardians_owner_points (owner_id, points DESC)`
- `idx_guardians_guardian (guardian_id)`

## host_badges

Oluşturan: `047_agency_v2.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| user_id | `UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE` | 047 |
| badge | `VARCHAR(10) NOT NULL CHECK (badge IN ('bronz','gumus','altin','super','ozel'))` | 047 |
| expires_at | `TIMESTAMPTZ NOT NULL` | 047 |
| source | `VARCHAR(10) NOT NULL DEFAULT 'salary'` | 047 |
| updated_at | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 047 |

## host_pay_levels

Oluşturan: `047_agency_v2.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| level | `INT PRIMARY KEY CHECK (level BETWEEN 1 AND 60)` | 047 |
| required_days | `INT CHECK (required_days IS NULL OR required_days BETWEEN 0 AND 31)` | 047 |
| required_hours | `INT CHECK (required_hours IS NULL OR required_hours BETWEEN 0 AND 744)` | 047 |
| game_hours | `INT NOT NULL DEFAULT 0 CHECK (game_hours BETWEEN 0 AND 744)` | 047 |
| diamonds | `BIGINT NOT NULL CHECK (diamonds >= 0)` | 047 |
| salary1_cents | `BIGINT NOT NULL DEFAULT 0 CHECK (salary1_cents >= 0)` | 047 |
| salary2_cents | `BIGINT NOT NULL DEFAULT 0 CHECK (salary2_cents >= 0)` | 047 |
| agency_cents | `BIGINT NOT NULL DEFAULT 0 CHECK (agency_cents >= 0)` | 047 |
| vip_level | `INT CHECK (vip_level IS NULL OR vip_level BETWEEN 1 AND 11)` | 047 |
| vip_days | `INT NOT NULL DEFAULT 0 CHECK (vip_days BETWEEN 0 AND 365)` | 047 |
| badge | `VARCHAR(10) CHECK (badge IS NULL OR badge IN ('bronz','gumus','altin','super','ozel'))` | 047 |
| special_id_days | `INT NOT NULL DEFAULT 0 CHECK (special_id_days BETWEEN 0 AND 365)` | 047 |
| special_id_count | `INT NOT NULL DEFAULT 1 CHECK (special_id_count BETWEEN 1 AND 5)` | 047 |

## host_pay_levels_video

Oluşturan: `076_voice_video_pay.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| LIKE | `host_pay_levels INCLUDING ALL` | 076 |

## host_salary_tiers

Oluşturan: `006_room_features_pk_games_agency.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| level | `INT PRIMARY KEY CHECK (level BETWEEN 1 AND 10)` | 006 |
| required_hours | `INT NOT NULL CHECK (required_hours >= 0)` | 006 |
| required_diamonds | `BIGINT NOT NULL CHECK (required_diamonds >= 0)` | 006 |
| salary_cents | `BIGINT NOT NULL CHECK (salary_cents >= 0)` | 006 |

## host_statements

Oluşturan: `006_room_features_pk_games_agency.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| id | `UUID PRIMARY KEY DEFAULT gen_random_uuid()` | 006 |
| period_id | `UUID NOT NULL REFERENCES payout_periods(id) ON DELETE CASCADE` | 006 |
| user_id | `UUID NOT NULL REFERENCES users(id)` | 006 |
| agency_id | `UUID REFERENCES agencies(id) ON DELETE SET NULL` | 006 |
| seconds | `BIGINT NOT NULL DEFAULT 0` | 006 |
| diamonds | `BIGINT NOT NULL DEFAULT 0` | 006 |
| tier_level | `INT` | 006 |
| base_salary_cents | `BIGINT NOT NULL DEFAULT 0` | 006 |
| penalty_applied | `BOOLEAN NOT NULL DEFAULT FALSE` | 006 |
| salary_cents | `BIGINT NOT NULL DEFAULT 0` | 006 |
| events_ok | `BOOLEAN NOT NULL DEFAULT TRUE` | 006 |
| status | `VARCHAR(10) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','paid','void'))` | 006 |
| paid_at | `TIMESTAMPTZ` | 006 |
| paid_by | `UUID REFERENCES users(id)` | 006 |
| valid_days | `INT NOT NULL DEFAULT 0` | 047 |
| game_seconds | `BIGINT NOT NULL DEFAULT 0` | 047 |
| balance_diamonds | `BIGINT NOT NULL DEFAULT 0` | 047 |
| IF | `NOT EXISTS level1 INT` | 047 |
| pay_method | `SMALLINT` | 047 |
| consumed_diamonds | `BIGINT NOT NULL DEFAULT 0` | 047 |
| rewards | `JSONB NOT NULL DEFAULT '{}'::jsonb` | 047 |
| pay_note | `TEXT` | 047 |
| audio_seconds | `BIGINT NOT NULL DEFAULT 0` | 076 |
| audio_diamonds | `BIGINT NOT NULL DEFAULT 0` | 076 |
| audio_cents | `BIGINT NOT NULL DEFAULT 0` | 076 |
| video_seconds | `BIGINT NOT NULL DEFAULT 0` | 076 |
| video_diamonds | `BIGINT NOT NULL DEFAULT 0` | 076 |
| video_level | `INT` | 076 |
| video_cents | `BIGINT NOT NULL DEFAULT 0` | 076 |
| video_shortfall | `BOOLEAN NOT NULL DEFAULT FALSE` | 076 |
| contract_tier | `INT` | 110 |
| base_tier_cents | `BIGINT` | 110 |
| required_days | `INT` | 110 |
| required_seconds | `BIGINT` | 110 |
| required_diamonds | `BIGINT` | 110 |
| diamond_target_ok | `BOOLEAN` | 110 |
| earned_bps | `INT` | 110 |
| weighted_cents | `BIGINT` | 110 |
| weight_parts | `JSONB` | 110 |
| salary_basis | `VARCHAR(10)` | 110 |
| advance_cents | `BIGINT NOT NULL DEFAULT 0` | 113 |
| converted_diamonds | `BIGINT NOT NULL DEFAULT 0` | 121 |
| converted_coins | `BIGINT NOT NULL DEFAULT 0` | 121 |

Kısıtlar: `UNIQUE (period_id, user_id)`

İndeksler:
- `idx_host_statements_user (user_id)`

## hourly_rank_config

Oluşturan: `159_hourly_rankings.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| id | `BOOLEAN PRIMARY KEY DEFAULT TRUE CHECK (id)` | 159 |
| enabled | `BOOLEAN NOT NULL DEFAULT FALSE` | 159 |
| min_total | `BIGINT NOT NULL DEFAULT 1 CHECK (min_total >= 1)` | 159 |
| tiers | `JSONB NOT NULL` | 159 |
| updated_at | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 159 |
| champion | `JSONB NOT NULL DEFAULT '{"pinMinutes":15,"rewardHours":24,"supporterRanks":3,"coinAmount":0,"coinMinTotal":1000000}'::jsonb` | 160 |

## hourly_rank_results

Oluşturan: `159_hourly_rankings.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| hour | `TIMESTAMPTZ NOT NULL REFERENCES hourly_rank_settlements(hour) ON DELETE CASCADE` | 159 |
| kind | `TEXT NOT NULL CHECK (kind IN ('receivers', 'senders'))` | 159 |
| rank | `SMALLINT NOT NULL CHECK (rank BETWEEN 1 AND 10)` | 159 |
| user_id | `UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE` | 159 |
| total | `BIGINT NOT NULL CHECK (total > 0)` | 159 |
| badge_until | `TIMESTAMPTZ` | 159 |
| rewards | `JSONB NOT NULL DEFAULT '[]'::jsonb` | 159 |
| coins | `BIGINT NOT NULL DEFAULT 0 CHECK (coins >= 0)` | 160 |

Kısıtlar: `PRIMARY KEY (hour, kind, rank)`, `UNIQUE (hour, kind, user_id)`

İndeksler:
- `idx_hourly_rank_results_user (user_id, badge_until)`

## hourly_rank_settlements

Oluşturan: `159_hourly_rankings.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| hour | `TIMESTAMPTZ PRIMARY KEY` | 159 |
| settled_at | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 159 |

## idempotency_keys

Oluşturan: `028_idempotency.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| user_id | `UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE` | 028 |
| key | `VARCHAR(64) NOT NULL` | 028 |
| endpoint | `VARCHAR(60) NOT NULL` | 028 |
| status_code | `INT` | 028 |
| response | `JSONB` | 028 |
| created_at | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 028 |

Kısıtlar: `PRIMARY KEY (user_id, key)`

İndeksler:
- `idx_idempotency_created (created_at)`

## image_moderation

Oluşturan: `162_image_moderation.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| id | `BIGSERIAL PRIMARY KEY` | 162 |
| user_id | `UUID REFERENCES users(id) ON DELETE CASCADE` | 162 |
| purpose | `TEXT NOT NULL` | 162 |
| verdict | `TEXT NOT NULL CHECK (verdict IN ('rejected', 'pending', 'approved', 'removed'))` | 162 |
| media_id | `UUID` | 162 |
| url | `TEXT` | 162 |
| scores | `JSONB` | 162 |
| reason | `TEXT` | 162 |
| reviewed_by | `UUID REFERENCES users(id) ON DELETE SET NULL` | 162 |
| reviewed_at | `TIMESTAMPTZ` | 162 |
| created_at | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 162 |
| scan_error | `TEXT` | 173 |
| scan_tries | `INT NOT NULL DEFAULT 0` | 173 |
| scan_next | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 173 |

İndeksler:
- `idx_image_moderation_pending (created_at) WHERE verdict = 'pending'`
- `idx_image_moderation_user (user_id, created_at DESC)`

## internal_idempotency

Oluşturan: `136_internal_api.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| idem_key | `text PRIMARY KEY CHECK (length(idem_key) BETWEEN 8 AND 200)` | 136 |
| route | `text NOT NULL` | 136 |
| status | `integer` | 136 |
| response | `jsonb` | 136 |
| created_at | `timestamptz NOT NULL DEFAULT NOW()` | 136 |

İndeksler:
- `internal_idempotency_created_idx (created_at)`

## internal_nonces

Oluşturan: `136_internal_api.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| nonce | `text PRIMARY KEY CHECK (nonce ~ '^[0-9a-f]{32}$')` | 136 |
| seen_at | `timestamptz NOT NULL DEFAULT NOW()` | 136 |

İndeksler:
- `internal_nonces_seen_idx (seen_at)`

## internal_outbox

Oluşturan: `136_internal_api.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| id | `bigserial PRIMARY KEY` | 136 |
| target | `text NOT NULL CHECK (target ~ '^[a-z][a-z0-9_]{0,31}$')` | 136 |
| path | `text NOT NULL CHECK (path ~ '^/internal/[a-z0-9_/-]{1,120}$')` | 136 |
| idem_key | `text NOT NULL UNIQUE CHECK (length(idem_key) BETWEEN 8 AND 200)` | 136 |
| body | `jsonb NOT NULL DEFAULT '{}'::jsonb` | 136 |
| status | `text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'sent', 'dead'))` | 136 |
| attempts | `integer NOT NULL DEFAULT 0` | 136 |
| next_attempt_at | `timestamptz NOT NULL DEFAULT NOW()` | 136 |
| last_error | `text` | 136 |
| created_at | `timestamptz NOT NULL DEFAULT NOW()` | 136 |
| sent_at | `timestamptz` | 136 |

İndeksler:
- `internal_outbox_due_idx (next_attempt_at) WHERE status = 'pending'`

## inventory_items

Oluşturan: `002_social_inventory.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| id | `UUID PRIMARY KEY DEFAULT gen_random_uuid()` | 002 |
| user_id | `UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE` | 002 |
| item_type | `VARCHAR(30) NOT NULL` | 002 |
| item_key | `VARCHAR(100) NOT NULL` | 002 |
| item_name | `VARCHAR(120) NOT NULL` | 002 |
| quantity | `INT NOT NULL DEFAULT 1` | 002 |
| starts_at | `TIMESTAMPTZ` | 002 |
| expires_at | `TIMESTAMPTZ` | 002 |
| is_active | `BOOLEAN NOT NULL DEFAULT TRUE` | 002 |
| metadata | `JSONB` | 002 |
| created_at | `TIMESTAMPTZ DEFAULT NOW()` | 002 |

İndeksler:
- `idx_inventory_user (user_id,is_active)`
- `idx_inventory_room_theme (user_id, item_key) WHERE item_type = 'room_theme'`

## kyc_profiles

Oluşturan: `153_kyc_payout_accounts.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| user_id | `UUID PRIMARY KEY REFERENCES users(id)` | 153 |
| legal_name_enc | `BYTEA NOT NULL` | 153 |
| legal_name_hash | `CHAR(64) NOT NULL` | 153 |
| key_id | `VARCHAR(16) NOT NULL` | 153 |
| id_country | `CHAR(2)` | 153 |
| document_type | `VARCHAR(20) CHECK (document_type IS NULL OR document_type IN ('national_id', 'passport', 'residence', 'other'))` | 153 |
| document_ref | `VARCHAR(80)` | 153 |
| status | `VARCHAR(10) NOT NULL CHECK (status IN ('approved', 'rejected', 'revoked'))` | 153 |
| verified_by | `UUID REFERENCES users(id)` | 153 |
| verified_at | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 153 |
| note | `TEXT` | 153 |
| created_at | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 153 |

## live_violations

Oluşturan: `163_live_violations.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| id | `BIGSERIAL PRIMARY KEY` | 163 |
| user_id | `UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE` | 163 |
| room_id | `UUID REFERENCES rooms(id) ON DELETE SET NULL` | 163 |
| category | `TEXT NOT NULL CHECK (category IN ('nudity', 'sexual', 'underage', 'drugs', 'weapon', 'violence', 'smoking', 'alcohol', 'suggestive', 'other'))` | 163 |
| source | `TEXT NOT NULL CHECK (source IN ('ai', 'report', 'moderator'))` | 163 |
| points | `SMALLINT NOT NULL DEFAULT 0` | 163 |
| action | `TEXT NOT NULL CHECK (action IN ('warning', 'ban'))` | 163 |
| ban_minutes | `INTEGER` | 163 |
| ban_until | `TIMESTAMPTZ` | 163 |
| scores | `JSONB` | 163 |
| report_id | `UUID` | 163 |
| note | `TEXT` | 163 |
| created_by | `UUID REFERENCES users(id) ON DELETE SET NULL` | 163 |
| revoked_at | `TIMESTAMPTZ` | 163 |
| revoked_by | `UUID REFERENCES users(id) ON DELETE SET NULL` | 163 |
| created_at | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 163 |

İndeksler:
- `idx_live_violations_user (user_id, created_at DESC)`
- `idx_live_violations_created (created_at DESC)`

## lucky_bag_claims

Oluşturan: `016_daily_luckybag.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| bag_id | `UUID NOT NULL REFERENCES lucky_bags(id) ON DELETE CASCADE` | 016 |
| user_id | `UUID NOT NULL REFERENCES users(id)` | 016 |
| amount | `BIGINT NOT NULL` | 016 |
| created_at | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 016 |

Kısıtlar: `PRIMARY KEY (bag_id, user_id)`

## lucky_bags

Oluşturan: `016_daily_luckybag.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| id | `UUID PRIMARY KEY DEFAULT gen_random_uuid()` | 016 |
| room_id | `UUID NOT NULL REFERENCES rooms(id) ON DELETE CASCADE` | 016 |
| sender_id | `UUID NOT NULL REFERENCES users(id)` | 016 |
| kind | `VARCHAR(10) NOT NULL CHECK (kind IN ('normal','super'))` | 016 |
| tier | `VARCHAR(10) NOT NULL` | 016 |
| total_coins | `BIGINT NOT NULL CHECK (total_coins > 0)` | 016 |
| slots | `INT NOT NULL CHECK (slots > 0)` | 016 |
| amounts | `BIGINT[] NOT NULL` | 016 |
| claimed_count | `INT NOT NULL DEFAULT 0` | 016 |
| note | `VARCHAR(100)` | 016 |
| status | `VARCHAR(10) NOT NULL DEFAULT 'open' CHECK (status IN ('open','done','expired'))` | 016 |
| expires_at | `TIMESTAMPTZ NOT NULL` | 016 |
| created_at | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 016 |
| opens_at | `TIMESTAMPTZ` | 017 |

İndeksler:
- `idx_lucky_open (status, expires_at)`
- `idx_lucky_room (room_id, status)`

## lucky_pools

Oluşturan: `069_lucky_pools.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| gift_id | `UUID PRIMARY KEY REFERENCES gifts(id) ON DELETE CASCADE` | 069 |
| base_balance | `BIGINT NOT NULL DEFAULT 0 CHECK (base_balance >= 0)` | 069 |
| jackpot_balance | `BIGINT NOT NULL DEFAULT 0 CHECK (jackpot_balance >= 0)` | 069 |
| total_in | `BIGINT NOT NULL DEFAULT 0` | 069 |
| total_out | `BIGINT NOT NULL DEFAULT 0` | 069 |
| seeded | `BIGINT NOT NULL DEFAULT 0` | 069 |
| jackpot_hits | `BIGINT NOT NULL DEFAULT 0` | 069 |
| updated_at | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 069 |

## media_access_stats

Oluşturan: `158_media_access_stats.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| user_id | `UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE` | 158 |
| hour | `TIMESTAMPTZ NOT NULL` | 158 |
| hits | `INTEGER NOT NULL DEFAULT 0 CHECK (hits >= 0)` | 158 |
| denied | `INTEGER NOT NULL DEFAULT 0 CHECK (denied >= 0)` | 158 |

Kısıtlar: `PRIMARY KEY (user_id, hour)`

İndeksler:
- `idx_media_access_stats_hour (hour)`

## media_delete_queue

Oluşturan: `118_media_delete_queue.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| storage_key | `TEXT PRIMARY KEY` | 118 |
| queued_at | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 118 |
| attempts | `INT NOT NULL DEFAULT 0` | 118 |
| last_error | `TEXT` | 118 |

İndeksler:
- `idx_media_delete_queue_order (attempts, queued_at)`

## media_files

Oluşturan: `018_media_files.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| id | `UUID PRIMARY KEY DEFAULT gen_random_uuid()` | 018 |
| kind | `VARCHAR(20) NOT NULL` | 018 |
| mime | `VARCHAR(60) NOT NULL` | 018 |
| ext | `VARCHAR(8) NOT NULL` | 018 |
| size_bytes | `INT NOT NULL` | 018 |
| data | `BYTEA NOT NULL` | 018 |
| meta | `JSONB NOT NULL DEFAULT '{}'::jsonb` | 018 |
| created_by | `UUID` | 018 |
| created_at | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 018 |
| storage_key | `text` | 097 |
| IF | `NOT EXISTS sha256 text` | 097 |
| offloaded_at | `timestamptz` | 097 |
| db_copy_dropped | `boolean NOT NULL DEFAULT false` | 097 |

İndeksler:
- `idx_media_created_by (created_by) WHERE created_by IS NOT NULL`
- `idx_media_backup ((meta->>'supersededBy')) WHERE meta ? 'supersededBy'`
- `media_files_pending_offload_idx (created_at) WHERE storage_key IS NULL`
- `idx_media_offload_pending (created_at) WHERE storage_key IS NULL`
- `idx_media_drop_candidates (offloaded_at) WHERE storage_key IS NOT NULL AND db_copy_dropped = false`

## mic_emojis

Oluşturan: `181_mic_emojis.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| id | `INTEGER GENERATED BY DEFAULT AS IDENTITY (START WITH 1001) PRIMARY KEY` | 181 |
| name | `VARCHAR(40) NOT NULL` | 181 |
| image_url | `TEXT NOT NULL` | 181 |
| min_wip | `SMALLINT NOT NULL DEFAULT 0 CHECK (min_wip BETWEEN 0 AND 11)` | 181 |
| sort_order | `INTEGER NOT NULL DEFAULT 0` | 181 |
| is_active | `BOOLEAN NOT NULL DEFAULT TRUE` | 181 |
| deleted_at | `TIMESTAMPTZ` | 181 |
| created_by | `UUID REFERENCES users(id) ON DELETE SET NULL` | 181 |
| created_at | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 181 |
| updated_at | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 181 |

Kısıtlar: `CHECK (id > 1000)`

## mic_sessions

Oluşturan: `006_room_features_pk_games_agency.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| id | `UUID PRIMARY KEY DEFAULT gen_random_uuid()` | 006 |
| user_id | `UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE` | 006 |
| room_id | `UUID NOT NULL REFERENCES rooms(id) ON DELETE CASCADE` | 006 |
| started_at | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 006 |
| ended_at | `TIMESTAMPTZ` | 006 |

İndeksler:
- `UNIQUE idx_mic_sessions_open (user_id, room_id) WHERE ended_at IS NULL`
- `idx_mic_sessions_user_time (user_id, started_at DESC)`
- `idx_mic_sessions_user_started (user_id, started_at)`

## mic_skins

Oluşturan: `062_mic_skins.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| key | `VARCHAR(20) PRIMARY KEY` | 062 |
| label | `VARCHAR(60) NOT NULL` | 062 |
| seat_count | `INT NOT NULL CHECK (seat_count BETWEEN 2 AND 30)` | 062 |
| price_coins | `BIGINT NOT NULL CHECK (price_coins >= 0)` | 062 |
| duration_days | `INT NOT NULL CHECK (duration_days > 0)` | 062 |
| is_active | `BOOLEAN NOT NULL DEFAULT TRUE` | 062 |
| sort_order | `INT NOT NULL DEFAULT 100` | 062 |

## moderation_actions

Oluşturan: `101_moderation_queue.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| id | `bigserial PRIMARY KEY` | 101 |
| moderator_id | `uuid REFERENCES users(id) ON DELETE SET NULL` | 101 |
| target_user_id | `uuid REFERENCES users(id) ON DELETE CASCADE` | 101 |
| action | `text NOT NULL` | 101 |
| reason | `text NOT NULL DEFAULT ''` | 101 |
| reports_closed | `int NOT NULL DEFAULT 0` | 101 |
| detail | `jsonb` | 101 |
| created_at | `timestamptz NOT NULL DEFAULT NOW()` | 101 |

İndeksler:
- `moderation_actions_target_idx (target_user_id, id DESC)`
- `moderation_actions_recent_idx (created_at DESC)`

## moderation_strikes

Oluşturan: `027_sessions_presence_moderation.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| id | `BIGSERIAL PRIMARY KEY` | 027 |
| user_id | `UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE` | 027 |
| kind | `VARCHAR(20) NOT NULL` | 027 |
| context | `VARCHAR(20) NOT NULL` | 027 |
| sample | `VARCHAR(300)` | 027 |
| created_at | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 027 |

İndeksler:
- `idx_strikes_user (user_id, created_at DESC)`
- `idx_strikes_created (created_at DESC)`

## music_tracks

Oluşturan: `005_music_chat_social_security.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| id | `UUID PRIMARY KEY DEFAULT gen_random_uuid()` | 005 |
| title | `VARCHAR(120) NOT NULL` | 005 |
| artist | `VARCHAR(120)` | 005 |
| url | `TEXT NOT NULL` | 005 |
| cover_url | `TEXT` | 005 |
| duration_ms | `INT NOT NULL CHECK (duration_ms > 0 AND duration_ms <= 7200000)` | 005 |
| license_note | `TEXT NOT NULL` | 005 |
| is_active | `BOOLEAN NOT NULL DEFAULT TRUE` | 005 |
| created_by | `UUID REFERENCES users(id)` | 005 |
| created_at | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 005 |
| is_temp | `BOOLEAN NOT NULL DEFAULT FALSE` | 014 |
| owner_room_id | `UUID REFERENCES rooms(id) ON DELETE CASCADE` | 014 |
| expires_at | `TIMESTAMPTZ` | 014 |
| size_bytes | `INT` | 014 |
| gain_db | `REAL` | 124 |

İndeksler:
- `idx_music_tracks_active (is_active, title)`
- `idx_music_tracks_temp (is_temp, expires_at) WHERE is_temp`

## oauth_states

Oluşturan: `035_social_login.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| state | `TEXT PRIMARY KEY` | 035 |
| poll_hash | `TEXT NOT NULL` | 035 |
| code_hash | `TEXT` | 035 |
| provider | `VARCHAR(16) NOT NULL` | 035 |
| status | `VARCHAR(10) NOT NULL DEFAULT 'pending'` | 035 |
| user_id | `UUID REFERENCES users(id) ON DELETE CASCADE` | 035 |
| error | `TEXT` | 035 |
| created_at | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 035 |
| expires_at | `TIMESTAMPTZ NOT NULL DEFAULT NOW() + INTERVAL '10 minutes'` | 035 |

İndeksler:
- `idx_oauth_states_expires (expires_at)`

## official_event_attendance

Oluşturan: `006_room_features_pk_games_agency.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| event_id | `UUID NOT NULL REFERENCES official_events(id) ON DELETE CASCADE` | 006 |
| user_id | `UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE` | 006 |
| marked_by | `UUID REFERENCES users(id)` | 006 |
| marked_at | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 006 |

Kısıtlar: `PRIMARY KEY (event_id, user_id)`

## official_events

Oluşturan: `006_room_features_pk_games_agency.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| id | `UUID PRIMARY KEY DEFAULT gen_random_uuid()` | 006 |
| title | `VARCHAR(120) NOT NULL` | 006 |
| starts_at | `TIMESTAMPTZ NOT NULL` | 006 |
| created_by | `UUID REFERENCES users(id)` | 006 |
| created_at | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 006 |

## payment_disputes

Oluşturan: `154_disputes_debts.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| id | `UUID PRIMARY KEY DEFAULT gen_random_uuid()` | 154 |
| source | `VARCHAR(16) NOT NULL CHECK (source IN ('payment_order', 'play_purchase'))` | 154 |
| order_id | `UUID REFERENCES payment_orders(id)` | 154 |
| play_token | `TEXT REFERENCES play_purchases(purchase_token)` | 154 |
| user_id | `UUID REFERENCES users(id)` | 154 |
| dealer_id | `UUID REFERENCES dealer_accounts(id)` | 154 |
| kind | `VARCHAR(16) NOT NULL CHECK (kind IN ('refund', 'partial_refund', 'chargeback'))` | 154 |
| status | `VARCHAR(12) NOT NULL CHECK (status IN ('open', 'won', 'lost', 'completed', 'cancelled'))` | 154 |
| amount_minor | `BIGINT NOT NULL CHECK (amount_minor >= 0)` | 154 |
| currency | `VARCHAR(8)` | 154 |
| coins_target | `BIGINT NOT NULL DEFAULT 0 CHECK (coins_target >= 0)` | 154 |
| coins_reversed | `BIGINT NOT NULL DEFAULT 0 CHECK (coins_reversed >= 0)` | 154 |
| coins_debt | `BIGINT NOT NULL DEFAULT 0 CHECK (coins_debt >= 0)` | 154 |
| provider | `VARCHAR(20)` | 154 |
| provider_ref | `VARCHAR(120)` | 154 |
| restrict_user | `BOOLEAN NOT NULL DEFAULT FALSE` | 154 |
| opened_by | `UUID REFERENCES users(id)` | 154 |
| decided_by | `UUID REFERENCES users(id)` | 154 |
| decided_at | `TIMESTAMPTZ` | 154 |
| evidence_ref | `VARCHAR(200)` | 154 |
| note | `TEXT` | 154 |
| created_at | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 154 |

Kısıtlar: `CHECK ((source = 'payment_order' AND order_id IS NOT NULL) OR (source = 'play_purchase' AND play_token IS NOT NULL))`, `CHECK (user_id IS NOT NULL OR dealer_id IS NOT NULL)`

İndeksler:
- `UNIQUE uq_payment_disputes_provider_ref (provider, provider_ref) WHERE provider_ref IS NOT NULL`
- `idx_payment_disputes_order (order_id) WHERE order_id IS NOT NULL`
- `UNIQUE uq_payment_disputes_play (play_token) WHERE play_token IS NOT NULL`
- `idx_payment_disputes_open (created_at) WHERE status = 'open'`

## payment_events

Oluşturan: `122_payment_orders.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| id | `BIGSERIAL PRIMARY KEY` | 122 |
| order_id | `UUID REFERENCES payment_orders(id)` | 122 |
| provider | `VARCHAR(20) NOT NULL` | 122 |
| kind | `VARCHAR(30) NOT NULL` | 122 |
| ok | `BOOLEAN NOT NULL` | 122 |
| data | `JSONB NOT NULL DEFAULT '{}'::jsonb` | 122 |
| created_at | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 122 |

İndeksler:
- `idx_payment_events_order (order_id, created_at)`

## payment_orders

Oluşturan: `122_payment_orders.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| id | `UUID PRIMARY KEY DEFAULT gen_random_uuid()` | 122 |
| order_no | `VARCHAR(32) NOT NULL UNIQUE` | 122 |
| kind | `VARCHAR(10) NOT NULL CHECK (kind IN ('dealer', 'user'))` | 122 |
| user_id | `UUID NOT NULL REFERENCES users(id)` | 122 |
| dealer_id | `UUID REFERENCES dealer_accounts(id)` | 122 |
| buyer_user_id | `UUID REFERENCES users(id)` | 122 |
| package_code | `VARCHAR(64) NOT NULL` | 122 |
| coins | `BIGINT NOT NULL CHECK (coins > 0)` | 122 |
| bonus_coins | `BIGINT NOT NULL DEFAULT 0 CHECK (bonus_coins >= 0)` | 122 |
| bonus_detail | `JSONB NOT NULL DEFAULT '{}'::jsonb` | 122 |
| price_try | `NUMERIC(14,2) NOT NULL CHECK (price_try >= 0)` | 122 |
| amount_minor | `BIGINT NOT NULL CHECK (amount_minor > 0)` | 122 |
| currency | `VARCHAR(8) NOT NULL CHECK (currency IN ('TRY', 'USDT'))` | 122 |
| provider | `VARCHAR(20) NOT NULL CHECK (provider IN ('paytr', 'usdt_trc20', 'bank'))` | 122 |
| status | `VARCHAR(12) NOT NULL DEFAULT 'created' CHECK (status IN ('created', 'paid', 'failed', 'expired', 'cancelled'))` | 122 |
| provider_ref | `TEXT` | 122 |
| pay_data | `JSONB NOT NULL DEFAULT '{}'::jsonb` | 122 |
| email | `VARCHAR(200)` | 122 |
| ip | `TEXT` | 122 |
| note | `TEXT` | 122 |
| expires_at | `TIMESTAMPTZ NOT NULL` | 122 |
| paid_at | `TIMESTAMPTZ` | 122 |
| decided_by | `UUID REFERENCES users(id)` | 122 |
| created_at | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 122 |
| market_code | `CHAR(2)` | 152 |
| user_declared_country | `CHAR(2)` | 152 |
| payment_country | `CHAR(2)` | 152 |
| usd_ref_cents | `BIGINT CHECK (usd_ref_cents IS NULL OR usd_ref_cents >= 0)` | 152 |
| fx_rate_id | `BIGINT REFERENCES fx_rates(id)` | 152 |
| fx_rate_micro | `BIGINT CHECK (fx_rate_micro IS NULL OR fx_rate_micro > 0)` | 152 |
| fx_quote | `CHAR(3)` | 152 |
| provider_fee_minor | `BIGINT CHECK (provider_fee_minor IS NULL OR provider_fee_minor >= 0)` | 152 |
| provider_fee_currency | `VARCHAR(8)` | 152 |
| settle_amount_minor | `BIGINT` | 152 |
| settle_currency | `VARCHAR(8)` | 152 |
| settle_rate_micro | `BIGINT` | 152 |

Kısıtlar: `CHECK ((kind = 'dealer') = (dealer_id IS NOT NULL))`

İndeksler:
- `idx_payment_orders_created (created_at DESC)`
- `idx_payment_orders_dealer (dealer_id, created_at DESC) WHERE dealer_id IS NOT NULL`
- `idx_payment_orders_user (user_id, created_at DESC)`
- `idx_payment_orders_open (provider, created_at) WHERE status IN ('created', 'expired')`
- `UNIQUE uq_payment_orders_ref (provider, provider_ref) WHERE provider_ref IS NOT NULL`
- `UNIQUE uq_payment_orders_usdt_amount (amount_minor) WHERE provider = 'usdt_trc20' AND status = 'created'`

## payout_accounts

Oluşturan: `153_kyc_payout_accounts.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| id | `UUID PRIMARY KEY DEFAULT gen_random_uuid()` | 153 |
| user_id | `UUID NOT NULL REFERENCES users(id)` | 153 |
| method | `VARCHAR(20) NOT NULL CHECK (method IN ('iban', 'other'))` | 153 |
| method_label | `VARCHAR(60) NOT NULL` | 153 |
| account_enc | `BYTEA NOT NULL` | 153 |
| account_hash | `CHAR(64) NOT NULL` | 153 |
| key_id | `VARCHAR(16) NOT NULL` | 153 |
| account_masked | `VARCHAR(120) NOT NULL` | 153 |
| iban_country | `CHAR(2)` | 153 |
| holder_name_hash | `CHAR(64)` | 153 |
| ownership | `VARCHAR(12) NOT NULL CHECK (ownership IN ('self', 'third_party', 'unknown'))` | 153 |
| status | `VARCHAR(10) NOT NULL CHECK (status IN ('verified', 'review', 'rejected', 'revoked'))` | 153 |
| evidence_ref | `VARCHAR(200)` | 153 |
| decided_by | `UUID REFERENCES users(id)` | 153 |
| decided_at | `TIMESTAMPTZ` | 153 |
| decision_note | `TEXT` | 153 |
| created_at | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 153 |

Kısıtlar: `UNIQUE (user_id, account_hash)`

İndeksler:
- `idx_payout_accounts_hash (account_hash)`
- `idx_payout_accounts_review (created_at) WHERE status = 'review'`

## payout_periods

Oluşturan: `006_room_features_pk_games_agency.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| id | `UUID PRIMARY KEY DEFAULT gen_random_uuid()` | 006 |
| period_key | `VARCHAR(16) NOT NULL UNIQUE` | 006 |
| cycle | `VARCHAR(10) NOT NULL CHECK (cycle IN ('weekly','monthly'))` | 006 |
| starts_at | `TIMESTAMPTZ NOT NULL` | 006 |
| ends_at | `TIMESTAMPTZ NOT NULL` | 006 |
| closed_by | `UUID REFERENCES users(id)` | 006 |
| closed_at | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 006 |
| config | `JSONB NOT NULL DEFAULT '{}'::jsonb` | 006 |
| wallet_mode | `BOOLEAN NOT NULL DEFAULT FALSE` | 076 |

## period_diamond_conversions

Oluşturan: `121_month_end_diamonds.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| period_id | `UUID NOT NULL REFERENCES payout_periods(id)` | 121 |
| user_id | `UUID NOT NULL REFERENCES users(id)` | 121 |
| diamonds | `BIGINT NOT NULL CHECK (diamonds > 0)` | 121 |
| coins | `BIGINT NOT NULL CHECK (coins > 0)` | 121 |
| created_at | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 121 |

Kısıtlar: `PRIMARY KEY (period_id, user_id)`

## pk_battles

Oluşturan: `006_room_features_pk_games_agency.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| id | `UUID PRIMARY KEY DEFAULT gen_random_uuid()` | 006 |
| room_a | `UUID NOT NULL REFERENCES rooms(id) ON DELETE CASCADE` | 006 |
| room_b | `UUID NOT NULL REFERENCES rooms(id) ON DELETE CASCADE` | 006 |
| host_a | `UUID NOT NULL REFERENCES users(id)` | 006 |
| host_b | `UUID NOT NULL REFERENCES users(id)` | 006 |
| status | `VARCHAR(12) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','active','finished','declined','cancelled'))` | 006 |
| duration_seconds | `INT NOT NULL CHECK (duration_seconds BETWEEN 60 AND 1800)` | 006 |
| score_a | `BIGINT NOT NULL DEFAULT 0 CHECK (score_a >= 0)` | 006 |
| score_b | `BIGINT NOT NULL DEFAULT 0 CHECK (score_b >= 0)` | 006 |
| winner_room | `UUID REFERENCES rooms(id)` | 006 |
| created_at | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 006 |
| started_at | `TIMESTAMPTZ` | 006 |
| ends_at | `TIMESTAMPTZ` | 006 |
| finished_at | `TIMESTAMPTZ` | 006 |

Kısıtlar: `CHECK (room_a <> room_b)`

İndeksler:
- `idx_pk_open_a (room_a) WHERE status IN ('pending','active')`
- `idx_pk_open_b (room_b) WHERE status IN ('pending','active')`

## pk_supporters

Oluşturan: `006_room_features_pk_games_agency.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| battle_id | `UUID NOT NULL REFERENCES pk_battles(id) ON DELETE CASCADE` | 006 |
| room_id | `UUID NOT NULL REFERENCES rooms(id) ON DELETE CASCADE` | 006 |
| user_id | `UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE` | 006 |
| coins | `BIGINT NOT NULL DEFAULT 0 CHECK (coins >= 0)` | 006 |

Kısıtlar: `PRIMARY KEY (battle_id, user_id)`

## play_purchases

Oluşturan: `125_play_billing.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| purchase_token | `TEXT PRIMARY KEY` | 125 |
| order_id | `TEXT` | 125 |
| user_id | `UUID NOT NULL REFERENCES users(id)` | 125 |
| product_id | `TEXT NOT NULL` | 125 |
| quantity | `INT NOT NULL DEFAULT 1` | 125 |
| coins | `BIGINT NOT NULL` | 125 |
| status | `TEXT NOT NULL DEFAULT 'credited' CHECK (status IN ('credited', 'voided'))` | 125 |
| consumed | `BOOLEAN NOT NULL DEFAULT FALSE` | 125 |
| voided_at | `TIMESTAMPTZ` | 125 |
| clawback_coins | `BIGINT NOT NULL DEFAULT 0` | 125 |
| created_at | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 125 |
| market_code | `CHAR(2)` | 152 |
| user_declared_country | `CHAR(2)` | 152 |
| payment_country | `CHAR(2)` | 152 |
| list_price_minor | `BIGINT` | 152 |
| list_currency | `CHAR(3)` | 152 |
| usd_ref_cents | `BIGINT` | 152 |
| fx_rate_id | `BIGINT REFERENCES fx_rates(id)` | 152 |
| fx_rate_micro | `BIGINT` | 152 |

İndeksler:
- `play_purchases_user_idx (user_id, created_at DESC)`
- `play_purchases_unconsumed_idx (created_at) WHERE consumed = FALSE`

## post_comments

Oluşturan: `009_feed_banners_announcements.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| id | `UUID PRIMARY KEY DEFAULT gen_random_uuid()` | 009 |
| post_id | `UUID NOT NULL REFERENCES posts(id) ON DELETE CASCADE` | 009 |
| user_id | `UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE` | 009 |
| body | `TEXT NOT NULL CHECK (char_length(body) BETWEEN 1 AND 300)` | 009 |
| created_at | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 009 |

İndeksler:
- `post_comments_idx (post_id, created_at)`

## post_likes

Oluşturan: `009_feed_banners_announcements.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| post_id | `UUID NOT NULL REFERENCES posts(id) ON DELETE CASCADE` | 009 |
| user_id | `UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE` | 009 |
| created_at | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 009 |

Kısıtlar: `PRIMARY KEY (post_id, user_id)`

## posts

Oluşturan: `009_feed_banners_announcements.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| id | `UUID PRIMARY KEY DEFAULT gen_random_uuid()` | 009 |
| user_id | `UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE` | 009 |
| body | `TEXT NOT NULL DEFAULT '' CHECK (char_length(body) <= 1000)` | 009 |
| image_url | `TEXT` | 009 |
| like_count | `INT NOT NULL DEFAULT 0 CHECK (like_count >= 0)` | 009 |
| comment_count | `INT NOT NULL DEFAULT 0 CHECK (comment_count >= 0)` | 009 |
| is_removed | `BOOLEAN NOT NULL DEFAULT FALSE` | 009 |
| created_at | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 009 |

Kısıtlar: `CHECK (char_length(body) > 0 OR image_url IS NOT NULL)`

İndeksler:
- `posts_created_idx (created_at DESC) WHERE is_removed = FALSE`
- `posts_user_idx (user_id, created_at DESC) WHERE is_removed = FALSE`

## profile_visitors

Oluşturan: `004_profile_wip_agency.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| profile_user_id | `UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE` | 004 |
| visitor_id | `UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE` | 004 |
| visit_count | `INT NOT NULL DEFAULT 1` | 004 |
| last_visited_at | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 004 |

Kısıtlar: `PRIMARY KEY(profile_user_id, visitor_id)`, `CHECK (profile_user_id <> visitor_id)`

İndeksler:
- `idx_profile_visitors_recent (profile_user_id, last_visited_at DESC)`

## publisher_accounts

Oluşturan: `171_publisher_guard.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| user_id | `UUID PRIMARY KEY REFERENCES users(id)` | 171 |
| status | `VARCHAR(10) NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'closed'))` | 171 |
| source | `VARCHAR(20) NOT NULL` | 171 |
| identity_fingerprint | `CHAR(64)` | 171 |
| contact_hashes | `TEXT[] NOT NULL DEFAULT '{}'` | 171 |
| reverify_reason | `VARCHAR(20)` | 171 |
| claimed_at | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 171 |
| closed_at | `TIMESTAMPTZ` | 171 |

İndeksler:
- `UNIQUE uq_publisher_accounts_person (identity_fingerprint) WHERE identity_fingerprint IS NOT NULL`
- `idx_publisher_accounts_contact USING GIN (contact_hashes)`

## publisher_challenges

Oluşturan: `171_publisher_guard.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| id | `UUID PRIMARY KEY DEFAULT gen_random_uuid()` | 171 |
| user_id | `UUID NOT NULL REFERENCES users(id)` | 171 |
| secret | `VARCHAR(64) NOT NULL UNIQUE` | 171 |
| expires_at | `TIMESTAMPTZ NOT NULL` | 171 |
| used_at | `TIMESTAMPTZ` | 171 |
| purpose | `VARCHAR(20)` | 172 |

İndeksler:
- `idx_publisher_challenges_expiry (expires_at)`

## publisher_devices

Oluşturan: `171_publisher_guard.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| id | `UUID PRIMARY KEY DEFAULT gen_random_uuid()` | 171 |
| user_id | `UUID NOT NULL REFERENCES publisher_accounts(user_id)` | 171 |
| device_ref | `CHAR(64) NOT NULL` | 171 |
| ref_kind | `VARCHAR(10) NOT NULL CHECK (ref_kind IN ('install', 'android'))` | 171 |
| platform | `VARCHAR(10)` | 171 |
| label | `VARCHAR(80)` | 171 |
| status | `VARCHAR(10) NOT NULL DEFAULT 'bound' CHECK (status IN ('bound', 'conflict', 'released'))` | 171 |
| attestation_status | `VARCHAR(12) NOT NULL DEFAULT 'none' CHECK (attestation_status IN ('none', 'ok', 'unknown', 'bad'))` | 171 |
| source | `VARCHAR(20) NOT NULL` | 171 |
| first_claimed_at | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 171 |
| last_verified_at | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 171 |
| released_by | `UUID REFERENCES users(id)` | 171 |
| released_at | `TIMESTAMPTZ` | 171 |
| release_reason | `TEXT` | 171 |

İndeksler:
- `UNIQUE uq_publisher_devices_owner (device_ref) WHERE status = 'bound'`
- `UNIQUE uq_publisher_devices_conflict (device_ref, user_id) WHERE status = 'conflict'`
- `idx_publisher_devices_user (user_id)`

## publisher_guard_settings

Oluşturan: `171_publisher_guard.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| id | `SMALLINT PRIMARY KEY DEFAULT 1 CHECK (id = 1)` | 171 |
| mode | `VARCHAR(10) NOT NULL DEFAULT 'observe' CHECK (mode IN ('off', 'observe', 'enforce'))` | 171 |
| attestation | `VARCHAR(10) NOT NULL DEFAULT 'review' CHECK (attestation IN ('off', 'review', 'required'))` | 171 |
| person_enabled | `BOOLEAN NOT NULL DEFAULT FALSE` | 171 |
| person_required | `BOOLEAN NOT NULL DEFAULT FALSE` | 171 |
| updated_by | `UUID REFERENCES users(id)` | 171 |
| updated_at | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 171 |
| pilot_user_ids | `UUID[] NOT NULL DEFAULT '{}'` | 172 |

Kısıtlar: `CHECK (person_enabled OR NOT person_required)`

## publisher_identity_claims

Oluşturan: `171_publisher_guard.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| user_id | `UUID PRIMARY KEY REFERENCES users(id)` | 171 |
| identity_fingerprint | `CHAR(64) NOT NULL` | 171 |
| verification_provider | `VARCHAR(40) NOT NULL` | 171 |
| provider_reference | `VARCHAR(120)` | 171 |
| verification_status | `VARCHAR(10) NOT NULL CHECK (verification_status IN ('verified', 'revoked'))` | 171 |
| verified_by | `UUID REFERENCES users(id)` | 171 |
| created_at | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 171 |
| updated_at | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 171 |

İndeksler:
- `idx_publisher_identity_fp (identity_fingerprint)`

## publisher_requests

Oluşturan: `171_publisher_guard.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| id | `UUID PRIMARY KEY DEFAULT gen_random_uuid()` | 171 |
| user_id | `UUID NOT NULL REFERENCES users(id)` | 171 |
| kind | `VARCHAR(16) NOT NULL CHECK (kind IN ('application', 'device_transfer', 'appeal', 'conflict'))` | 171 |
| status | `VARCHAR(10) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected'))` | 171 |
| risk_level | `VARCHAR(10) NOT NULL DEFAULT 'high' CHECK (risk_level IN ('low', 'medium', 'high', 'confirmed'))` | 171 |
| reasons | `TEXT[] NOT NULL DEFAULT '{}'` | 171 |
| old_device_refs | `TEXT[] NOT NULL DEFAULT '{}'` | 171 |
| new_device_refs | `TEXT[] NOT NULL DEFAULT '{}'` | 171 |
| device | `JSONB NOT NULL DEFAULT '{}'::jsonb` | 171 |
| message | `TEXT` | 171 |
| decided_by | `UUID REFERENCES users(id)` | 171 |
| decision_note | `TEXT` | 171 |
| used_at | `TIMESTAMPTZ` | 171 |
| created_at | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 171 |
| decided_at | `TIMESTAMPTZ` | 171 |

İndeksler:
- `UNIQUE uq_publisher_requests_open (user_id, kind) WHERE status = 'pending'`
- `idx_publisher_requests_list (status, created_at DESC)`

## publisher_security_events

Oluşturan: `171_publisher_guard.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| id | `BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY` | 171 |
| user_id | `UUID REFERENCES users(id)` | 171 |
| actor_id | `UUID REFERENCES users(id)` | 171 |
| event_type | `VARCHAR(40) NOT NULL` | 171 |
| risk_level | `VARCHAR(10) NOT NULL DEFAULT 'low'` | 171 |
| device_ref | `CHAR(64)` | 171 |
| details | `JSONB NOT NULL DEFAULT '{}'::jsonb` | 171 |
| created_at | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 171 |

İndeksler:
- `idx_publisher_events_user (user_id, created_at DESC)`
- `idx_publisher_events_time (created_at DESC)`

## push_messages

Oluşturan: `034_push.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| id | `BIGSERIAL PRIMARY KEY` | 034 |
| title | `VARCHAR(80) NOT NULL` | 034 |
| body | `VARCHAR(300) NOT NULL` | 034 |
| created_by | `UUID REFERENCES users(id) ON DELETE SET NULL` | 034 |
| created_at | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 034 |

İndeksler:
- `idx_push_messages_created (created_at DESC)`

## push_tokens

Oluşturan: `166_push_tokens.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| token | `TEXT PRIMARY KEY CHECK (length(token) BETWEEN 20 AND 4096)` | 166 |
| user_id | `UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE` | 166 |
| session_id | `UUID NOT NULL REFERENCES user_sessions(id) ON DELETE CASCADE` | 166 |
| created_at | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 166 |
| updated_at | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 166 |

İndeksler:
- `idx_push_tokens_user (user_id)`
- `idx_push_tokens_session (session_id)`

## recent_rooms

Oluşturan: `008_favorites_recent_mic_queue.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| user_id | `UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE` | 008 |
| host_id | `UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE` | 008 |
| room_name | `VARCHAR(120)` | 008 |
| room_type | `VARCHAR(20)` | 008 |
| visited_at | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 008 |

Kısıtlar: `PRIMARY KEY(user_id, host_id)`

İndeksler:
- `idx_recent_rooms_user (user_id, visited_at DESC)`

## recon_dealer_baseline

Oluşturan: `150_recon_usd_dealer.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| dealer_id | `UUID PRIMARY KEY REFERENCES dealer_accounts(id) ON DELETE CASCADE` | 150 |
| coin_balance | `BIGINT NOT NULL` | 150 |
| led_net | `BIGINT NOT NULL` | 150 |
| created_at | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 150 |

## recon_dealer_items

Oluşturan: `150_recon_usd_dealer.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| id | `BIGSERIAL PRIMARY KEY` | 150 |
| run_id | `BIGINT NOT NULL REFERENCES wallet_recon_runs(id) ON DELETE CASCADE` | 150 |
| dealer_id | `UUID NOT NULL REFERENCES dealer_accounts(id) ON DELETE CASCADE` | 150 |
| coin_diff | `BIGINT NOT NULL` | 150 |
| actual_balance | `BIGINT NOT NULL` | 150 |
| unknown_rows | `INT NOT NULL DEFAULT 0` | 150 |
| resolved | `BOOLEAN NOT NULL DEFAULT FALSE` | 150 |
| resolved_by | `UUID REFERENCES users(id)` | 150 |
| resolved_at | `TIMESTAMPTZ` | 150 |
| resolve_note | `TEXT` | 150 |
| created_at | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 150 |

İndeksler:
- `idx_recon_dealer_items_run (run_id)`
- `idx_recon_dealer_items_open (created_at DESC) WHERE NOT resolved`

## recon_usd_baseline

Oluşturan: `150_recon_usd_dealer.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| user_id | `UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE` | 150 |
| usd_cents | `BIGINT NOT NULL` | 150 |
| led_usd | `BIGINT NOT NULL` | 150 |
| created_at | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 150 |

## referral_statements

Oluşturan: `047_agency_v2.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| id | `UUID PRIMARY KEY DEFAULT gen_random_uuid()` | 047 |
| period_id | `UUID NOT NULL REFERENCES payout_periods(id) ON DELETE CASCADE` | 047 |
| agency_id | `UUID NOT NULL REFERENCES agencies(id) ON DELETE CASCADE` | 047 |
| invited_agency_id | `UUID NOT NULL REFERENCES agencies(id) ON DELETE CASCADE` | 047 |
| base_cents | `BIGINT NOT NULL DEFAULT 0` | 047 |
| bps | `INT NOT NULL DEFAULT 0` | 047 |
| amount_cents | `BIGINT NOT NULL DEFAULT 0` | 047 |
| status | `VARCHAR(10) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','paid','void'))` | 047 |
| paid_at | `TIMESTAMPTZ` | 047 |
| paid_by | `UUID REFERENCES users(id)` | 047 |
| pay_note | `TEXT` | 047 |

Kısıtlar: `UNIQUE (period_id, invited_agency_id)`

İndeksler:
- `idx_referral_statements_agency (agency_id)`

## reports

Oluşturan: `005_music_chat_social_security.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| id | `UUID PRIMARY KEY DEFAULT gen_random_uuid()` | 005 |
| reporter_id | `UUID NOT NULL REFERENCES users(id)` | 005 |
| kind | `VARCHAR(20) NOT NULL CHECK (kind IN ('user','room','room_message','dm'))` | 005 |
| target_user_id | `UUID REFERENCES users(id)` | 005 |
| room_id | `UUID REFERENCES rooms(id)` | 005 |
| message_id | `UUID` | 005 |
| reason | `VARCHAR(30) NOT NULL` | 005 |
| details | `VARCHAR(500)` | 005 |
| status | `VARCHAR(12) NOT NULL DEFAULT 'open' CHECK (status IN ('open','resolved','dismissed'))` | 005 |
| resolved_by | `UUID REFERENCES users(id)` | 005 |
| resolved_note | `VARCHAR(300)` | 005 |
| resolved_at | `TIMESTAMPTZ` | 005 |
| created_at | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 005 |
| evidence | `jsonb` | 101 |
| action | `text` | 101 |

İndeksler:
- `idx_reports_status (status, created_at DESC)`
- `idx_reports_target (target_user_id, created_at DESC) WHERE target_user_id IS NOT NULL`
- `idx_reports_room (room_id, created_at DESC) WHERE room_id IS NOT NULL`
- `idx_reports_created (created_at DESC)`
- `reports_open_target_idx (target_user_id, created_at DESC) WHERE status = 'open'`

## rocket_contrib

Oluşturan: `141_room_rocket.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| room_id | `UUID NOT NULL REFERENCES rooms(id) ON DELETE CASCADE` | 141 |
| round_start | `TIMESTAMPTZ NOT NULL` | 141 |
| level | `SMALLINT NOT NULL` | 141 |
| user_id | `UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE` | 141 |
| fuel | `BIGINT NOT NULL DEFAULT 0 CHECK (fuel >= 0)` | 141 |

Kısıtlar: `PRIMARY KEY (room_id, round_start, level, user_id)`

## rocket_explosions

Oluşturan: `141_room_rocket.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| id | `BIGSERIAL PRIMARY KEY` | 141 |
| room_id | `UUID NOT NULL REFERENCES rooms(id) ON DELETE CASCADE` | 141 |
| round_start | `TIMESTAMPTZ NOT NULL` | 141 |
| level | `SMALLINT NOT NULL` | 141 |
| exploded_by | `UUID REFERENCES users(id) ON DELETE SET NULL` | 141 |
| mvp_user_id | `UUID REFERENCES users(id) ON DELETE SET NULL` | 141 |
| total_fuel | `BIGINT NOT NULL` | 141 |
| grants | `JSONB NOT NULL DEFAULT '[]'` | 141 |
| created_at | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 141 |

Kısıtlar: `UNIQUE (room_id, round_start, level)`

İndeksler:
- `idx_rocket_explosions_created (created_at DESC)`

## rocket_fuel_log

Oluşturan: `141_room_rocket.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| tx_id | `UUID PRIMARY KEY` | 141 |
| room_id | `UUID NOT NULL` | 141 |
| created_at | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 141 |

İndeksler:
- `idx_rocket_fuel_log_created (created_at)`

## rocket_levels

Oluşturan: `141_room_rocket.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| level | `SMALLINT PRIMARY KEY CHECK (level BETWEEN 1 AND 5)` | 141 |
| target | `BIGINT NOT NULL CHECK (target > 0)` | 141 |
| updated_at | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 141 |

## rocket_rewards

Oluşturan: `141_room_rocket.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| id | `UUID PRIMARY KEY DEFAULT gen_random_uuid()` | 141 |
| level | `SMALLINT NOT NULL CHECK (level BETWEEN 1 AND 5)` | 141 |
| slot | `VARCHAR(8) NOT NULL CHECK (slot IN ('mvp', 'pool'))` | 141 |
| store_item_id | `UUID NOT NULL REFERENCES store_items(id) ON DELETE CASCADE` | 141 |
| days | `INT NOT NULL CHECK (days BETWEEN 1 AND 365)` | 141 |
| sort_order | `INT NOT NULL DEFAULT 0` | 141 |
| kind | `VARCHAR(8) NOT NULL DEFAULT 'item'` | 142 |
| coins | `BIGINT` | 142 |
| wip_level | `INT` | 142 |

İndeksler:
- `idx_rocket_rewards_level (level, slot, sort_order)`

## rocket_state

Oluşturan: `141_room_rocket.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| room_id | `UUID PRIMARY KEY REFERENCES rooms(id) ON DELETE CASCADE` | 141 |
| round_start | `TIMESTAMPTZ NOT NULL` | 141 |
| level | `SMALLINT NOT NULL DEFAULT 1 CHECK (level BETWEEN 1 AND 6)` | 141 |
| fuel | `BIGINT NOT NULL DEFAULT 0 CHECK (fuel >= 0)` | 141 |
| buff_until | `TIMESTAMPTZ` | 141 |
| updated_at | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 141 |

## room_bans

Oluşturan: `073_room_bans_modlog.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| owner_id | `UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE` | 073 |
| room_type | `VARCHAR(20) NOT NULL` | 073 |
| user_id | `UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE` | 073 |
| kind | `VARCHAR(10) NOT NULL CHECK (kind IN ('kick', 'block'))` | 073 |
| banned_by | `UUID REFERENCES users(id) ON DELETE SET NULL` | 073 |
| until | `TIMESTAMPTZ` | 073 |
| created_at | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 073 |

Kısıtlar: `PRIMARY KEY (owner_id, room_type, user_id)`

İndeksler:
- `idx_room_bans_user (user_id)`

## room_blocks

Oluşturan: `001_core.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| room_id | `UUID REFERENCES rooms(id) ON DELETE CASCADE` | 001 |
| blocked_user_id | `UUID REFERENCES users(id) ON DELETE CASCADE` | 001 |
| blocked_by_user_id | `UUID REFERENCES users(id)` | 001 |
| created_at | `TIMESTAMPTZ DEFAULT NOW()` | 001 |

Kısıtlar: `PRIMARY KEY(room_id,blocked_user_id)`

## room_game_players

Oluşturan: `006_room_features_pk_games_agency.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| game_id | `UUID NOT NULL REFERENCES room_games(id) ON DELETE CASCADE` | 006 |
| user_id | `UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE` | 006 |
| seat | `INT NOT NULL CHECK (seat BETWEEN 0 AND 3)` | 006 |
| joined_at | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 006 |
| silver_paid | `BIGINT NOT NULL DEFAULT 0` | 083 |

Kısıtlar: `PRIMARY KEY (game_id, user_id)`, `UNIQUE (game_id, seat)`

İndeksler:
- `idx_room_game_players_user (user_id)`

## room_games

Oluşturan: `006_room_features_pk_games_agency.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| id | `UUID PRIMARY KEY DEFAULT gen_random_uuid()` | 006 |
| room_id | `UUID NOT NULL REFERENCES rooms(id) ON DELETE CASCADE` | 006 |
| game_type | `VARCHAR(20) NOT NULL DEFAULT 'ludo' CHECK (game_type IN ('ludo'))` | 006 |
| status | `VARCHAR(12) NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting','playing','finished','cancelled'))` | 006 |
| state | `JSONB NOT NULL DEFAULT '{}'::jsonb` | 006 |
| created_by | `UUID NOT NULL REFERENCES users(id)` | 006 |
| winner_id | `UUID REFERENCES users(id)` | 006 |
| created_at | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 006 |
| started_at | `TIMESTAMPTZ` | 006 |
| finished_at | `TIMESTAMPTZ` | 006 |

İndeksler:
- `UNIQUE idx_room_games_open (room_id) WHERE status IN ('waiting','playing')`
- `idx_room_games_playing (id) WHERE status = 'playing'`

## room_gift_totals

Oluşturan: `006_room_features_pk_games_agency.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| room_id | `UUID NOT NULL REFERENCES rooms(id) ON DELETE CASCADE` | 006 |
| user_id | `UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE` | 006 |
| total_coins | `BIGINT NOT NULL DEFAULT 0 CHECK (total_coins >= 0)` | 006 |
| total_count | `BIGINT NOT NULL DEFAULT 0 CHECK (total_count >= 0)` | 006 |
| updated_at | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 006 |

Kısıtlar: `PRIMARY KEY (room_id, user_id)`

## room_members

Oluşturan: `001_core.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| room_id | `UUID REFERENCES rooms(id) ON DELETE CASCADE` | 001 |
| user_id | `UUID REFERENCES users(id) ON DELETE CASCADE` | 001 |
| role | `VARCHAR(20) NOT NULL DEFAULT 'user'` | 001 |
| microphone | `BOOLEAN NOT NULL DEFAULT FALSE` | 001 |
| seat_index | `INT` | 001 |
| joined_at | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 001 |
| chat_muted_until | `TIMESTAMPTZ` | 005 |
| last_seen_at | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 013 |

Kısıtlar: `PRIMARY KEY(room_id,user_id)`, `UNIQUE(room_id,seat_index)`

İndeksler:
- `idx_room_members_user (user_id)`
- `room_members_list_idx (room_id, seat_index NULLS LAST, joined_at)`

## room_messages

Oluşturan: `005_music_chat_social_security.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| id | `UUID PRIMARY KEY DEFAULT gen_random_uuid()` | 005 |
| room_id | `UUID NOT NULL REFERENCES rooms(id) ON DELETE CASCADE` | 005 |
| user_id | `UUID NOT NULL REFERENCES users(id)` | 005 |
| body | `VARCHAR(300) NOT NULL` | 005 |
| deleted | `BOOLEAN NOT NULL DEFAULT FALSE` | 005 |
| created_at | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 005 |
| sender_hidden | `BOOLEAN NOT NULL DEFAULT FALSE` | 057 |
| sender_alias | `VARCHAR(8)` | 057 |

İndeksler:
- `idx_room_messages_room (room_id, created_at DESC)`
- `idx_room_messages_created (created_at)`

## room_mic_queue

Oluşturan: `008_favorites_recent_mic_queue.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| room_id | `UUID NOT NULL REFERENCES rooms(id) ON DELETE CASCADE` | 008 |
| user_id | `UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE` | 008 |
| created_at | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 008 |

Kısıtlar: `PRIMARY KEY(room_id, user_id)`

İndeksler:
- `idx_room_mic_queue_order (room_id, created_at)`

## room_mod_logs

Oluşturan: `073_room_bans_modlog.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| id | `BIGSERIAL PRIMARY KEY` | 073 |
| owner_id | `UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE` | 073 |
| room_type | `VARCHAR(20) NOT NULL` | 073 |
| room_id | `UUID` | 073 |
| actor_id | `UUID REFERENCES users(id) ON DELETE SET NULL` | 073 |
| target_id | `UUID REFERENCES users(id) ON DELETE SET NULL` | 073 |
| action | `VARCHAR(20) NOT NULL` | 073 |
| detail | `JSONB NOT NULL DEFAULT '{}'::jsonb` | 073 |
| created_at | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 073 |

İndeksler:
- `idx_room_mod_logs_owner (owner_id, room_type, id DESC)`

## room_music

Oluşturan: `005_music_chat_social_security.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| room_id | `UUID PRIMARY KEY REFERENCES rooms(id) ON DELETE CASCADE` | 005 |
| track_id | `UUID REFERENCES music_tracks(id)` | 005 |
| status | `VARCHAR(10) NOT NULL DEFAULT 'stopped' CHECK (status IN ('playing','paused','stopped'))` | 005 |
| position_ms | `INT NOT NULL DEFAULT 0 CHECK (position_ms >= 0)` | 005 |
| updated_at | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 005 |
| controlled_by | `UUID REFERENCES users(id)` | 005 |
| volume | `REAL NOT NULL DEFAULT 1.0` | 056 |

## room_music_queue

Oluşturan: `005_music_chat_social_security.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| id | `UUID PRIMARY KEY DEFAULT gen_random_uuid()` | 005 |
| room_id | `UUID NOT NULL REFERENCES rooms(id) ON DELETE CASCADE` | 005 |
| track_id | `UUID NOT NULL REFERENCES music_tracks(id)` | 005 |
| added_by | `UUID NOT NULL REFERENCES users(id)` | 005 |
| created_at | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 005 |

İndeksler:
- `idx_room_music_queue_room (room_id, created_at)`

## room_mutes

Oluşturan: `026_hardening.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| room_id | `UUID NOT NULL REFERENCES rooms(id) ON DELETE CASCADE` | 026 |
| user_id | `UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE` | 026 |
| until | `TIMESTAMPTZ NOT NULL` | 026 |

Kısıtlar: `PRIMARY KEY (room_id, user_id)`

## room_pk

Oluşturan: `053_room_pk.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| id | `UUID PRIMARY KEY DEFAULT gen_random_uuid()` | 053 |
| room_id | `UUID NOT NULL REFERENCES rooms(id) ON DELETE CASCADE` | 053 |
| started_by | `UUID NOT NULL REFERENCES users(id)` | 053 |
| mode | `VARCHAR(10) NOT NULL CHECK (mode IN ('neutral','partisan'))` | 053 |
| owner_team | `VARCHAR(4) CHECK (owner_team IN ('red','blue'))` | 053 |
| status | `VARCHAR(10) NOT NULL DEFAULT 'active' CHECK (status IN ('active','finished','cancelled'))` | 053 |
| seat_count | `INT NOT NULL` | 053 |
| duration_seconds | `INT NOT NULL CHECK (duration_seconds BETWEEN 60 AND 3600)` | 053 |
| score_red | `BIGINT NOT NULL DEFAULT 0 CHECK (score_red >= 0)` | 053 |
| score_blue | `BIGINT NOT NULL DEFAULT 0 CHECK (score_blue >= 0)` | 053 |
| winner | `VARCHAR(5) CHECK (winner IN ('red','blue','draw'))` | 053 |
| mvp_user_id | `UUID REFERENCES users(id) ON DELETE SET NULL` | 053 |
| started_at | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 053 |
| ends_at | `TIMESTAMPTZ NOT NULL` | 053 |
| finished_at | `TIMESTAMPTZ` | 053 |

İndeksler:
- `UNIQUE uq_room_pk_active (room_id) WHERE status = 'active'`
- `idx_room_pk_room (room_id, started_at DESC)`
- `UNIQUE uq_room_pk_open (room_id) WHERE status IN ('preparing','active')`

## room_pk_points

Oluşturan: `053_room_pk.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| pk_id | `UUID NOT NULL REFERENCES room_pk(id) ON DELETE CASCADE` | 053 |
| kind | `VARCHAR(8) NOT NULL CHECK (kind IN ('support','receive'))` | 053 |
| team | `VARCHAR(4) NOT NULL CHECK (team IN ('red','blue'))` | 053 |
| user_id | `UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE` | 053 |
| points | `BIGINT NOT NULL DEFAULT 0` | 053 |

Kısıtlar: `PRIMARY KEY (pk_id, kind, team, user_id)`

## room_profiles

Oluşturan: `011_room_profiles_staff.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| owner_id | `UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE` | 011 |
| room_type | `VARCHAR(20) NOT NULL CHECK (room_type IN ('audio', 'video'))` | 011 |
| name | `VARCHAR(120) NOT NULL` | 011 |
| tags | `TEXT[] NOT NULL DEFAULT '{}'` | 011 |
| seat_count | `INT NOT NULL DEFAULT 8 CHECK (seat_count IN (2, 4, 5, 6, 8, 9, 12, 15, 20))` | 011 |
| theme | `VARCHAR(20) NOT NULL DEFAULT 'default'` | 011 |
| created_at | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 011 |
| updated_at | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 011 |
| room_number | `VARCHAR(12)` | 015 |
| announcement | `VARCHAR(200)` | 017 |
| cover_url | `TEXT` | 017 |
| layout | `VARCHAR(8) NOT NULL DEFAULT 'grid'` | 030 |
| chat_enabled | `BOOLEAN NOT NULL DEFAULT TRUE` | 033 |
| theme_image_url | `TEXT` | 033 |
| scoreboard_enabled | `BOOLEAN NOT NULL DEFAULT TRUE` | 033 |
| mic_request | `BOOLEAN NOT NULL DEFAULT FALSE` | 033 |
| locked_seats | `INT[] NOT NULL DEFAULT '{}'` | 033 |
| password_hash | `TEXT` | 033 |
| is_hidden | `BOOLEAN NOT NULL DEFAULT FALSE` | 033 |
| total_diamonds | `BIGINT NOT NULL DEFAULT 0` | 033 |
| cover_anim_url | `TEXT` | 178 |

Kısıtlar: `PRIMARY KEY (owner_id, room_type)`

İndeksler:
- `UNIQUE idx_room_profiles_number (room_number)`

## room_scoreboard_sessions

Oluşturan: `079_scoreboard_sessions.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| id | `UUID PRIMARY KEY DEFAULT gen_random_uuid()` | 079 |
| room_id | `UUID NOT NULL REFERENCES rooms(id) ON DELETE CASCADE` | 079 |
| started_by | `UUID REFERENCES users(id) ON DELETE SET NULL` | 079 |
| started_at | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 079 |
| ends_at | `TIMESTAMPTZ` | 079 |
| reset_on_seat_leave | `BOOLEAN NOT NULL DEFAULT TRUE` | 079 |
| reset_on_room_leave | `BOOLEAN NOT NULL DEFAULT FALSE` | 079 |
| status | `VARCHAR(10) NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'ended'))` | 079 |
| ended_at | `TIMESTAMPTZ` | 079 |
| ended_by | `UUID REFERENCES users(id) ON DELETE SET NULL` | 079 |
| results | `JSONB NOT NULL DEFAULT '[]'::jsonb` | 079 |

İndeksler:
- `UNIQUE uq_scoreboard_active (room_id) WHERE status = 'active'`
- `idx_scoreboard_room_time (room_id, started_at DESC)`
- `idx_scoreboard_due (ends_at) WHERE status = 'active' AND ends_at IS NOT NULL`

## room_staff

Oluşturan: `011_room_profiles_staff.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| owner_id | `UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE` | 011 |
| room_type | `VARCHAR(20) NOT NULL CHECK (room_type IN ('audio', 'video'))` | 011 |
| user_id | `UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE` | 011 |
| role | `VARCHAR(20) NOT NULL CHECK (role IN ('cohost', 'moderator'))` | 011 |
| created_at | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 011 |

Kısıtlar: `PRIMARY KEY (owner_id, room_type, user_id)`

## room_themes

Oluşturan: `061_room_themes.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| key | `VARCHAR(20) PRIMARY KEY` | 061 |
| label | `VARCHAR(60) NOT NULL` | 061 |
| colors | `JSONB NOT NULL DEFAULT '[]'` | 061 |
| image_url | `TEXT` | 061 |
| effect | `VARCHAR(20) NOT NULL DEFAULT 'none' CHECK (effect IN ('none', 'aurora', 'stars', 'bubbles', 'embers'))` | 061 |
| price_coins | `BIGINT NOT NULL DEFAULT 0 CHECK (price_coins >= 0)` | 061 |
| duration_days | `INT NOT NULL DEFAULT 30 CHECK (duration_days > 0)` | 061 |
| sort_order | `INT NOT NULL DEFAULT 100` | 061 |
| is_active | `BOOLEAN NOT NULL DEFAULT TRUE` | 061 |
| created_at | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 061 |
| thumb_url | `TEXT` | 063 |
| is_deleted | `BOOLEAN NOT NULL DEFAULT FALSE` | 063 |
| updated_at | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 063 |

## rooms

Oluşturan: `001_core.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| id | `UUID PRIMARY KEY DEFAULT gen_random_uuid()` | 001 |
| name | `VARCHAR(120) NOT NULL` | 001 |
| room_type | `VARCHAR(20) NOT NULL DEFAULT 'audio'` | 001 |
| seat_count | `INT NOT NULL DEFAULT 8 CHECK(seat_count IN(2,5,8,9,12,15,20))` | 001 |
| owner_id | `UUID NOT NULL REFERENCES users(id)` | 001 |
| is_active | `BOOLEAN NOT NULL DEFAULT TRUE` | 001 |
| created_at | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 001 |
| closed_at | `TIMESTAMPTZ` | 004 |
| tags | `TEXT[] NOT NULL DEFAULT '{}'` | 005 |
| password_hash | `TEXT` | 005 |
| chat_enabled | `BOOLEAN NOT NULL DEFAULT TRUE` | 005 |
| is_hidden | `BOOLEAN NOT NULL DEFAULT FALSE` | 006 |
| join_code | `VARCHAR(8)` | 006 |
| theme | `VARCHAR(20) NOT NULL DEFAULT 'default'` | 006 |
| theme_image_url | `TEXT` | 006 |
| scoreboard_enabled | `BOOLEAN NOT NULL DEFAULT TRUE` | 006 |
| locked_seats | `INT[] NOT NULL DEFAULT '{}'` | 007 |
| room_number | `VARCHAR(12)` | 015 |
| announcement | `VARCHAR(200)` | 017 |
| cover_url | `TEXT` | 017 |
| mic_request | `BOOLEAN NOT NULL DEFAULT FALSE` | 025 |
| layout | `VARCHAR(8) NOT NULL DEFAULT 'grid'` | 030 |
| muted_seats | `INT[] NOT NULL DEFAULT '{}'` | 043 |
| mic_skin | `VARCHAR(20)` | 062 |
| mic_skin_text | `VARCHAR(40)` | 062 |
| chat_cleared_at | `TIMESTAMPTZ` | 070 |

İndeksler:
- `UNIQUE idx_rooms_join_code (join_code) WHERE join_code IS NOT NULL AND is_active = TRUE`
- `idx_rooms_number (room_number)`
- `idx_rooms_owner_type (owner_id, room_type)`
- `idx_rooms_owner_created (owner_id, created_at DESC)`
- `idx_rooms_created (created_at DESC)`
- `idx_rooms_active_created (created_at DESC) WHERE is_active`

## salary_advances

Oluşturan: `113_instant_salary.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| id | `UUID PRIMARY KEY DEFAULT gen_random_uuid()` | 113 |
| user_id | `UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE` | 113 |
| period_key | `TEXT NOT NULL` | 113 |
| cents | `BIGINT NOT NULL CHECK (cents > 0)` | 113 |
| entitled_cents | `BIGINT NOT NULL` | 113 |
| floor_cents | `BIGINT NOT NULL` | 113 |
| created_at | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 113 |
| applied_period_id | `UUID REFERENCES payout_periods(id)` | 113 |
| locked_cents | `BIGINT NOT NULL DEFAULT 0 CHECK (locked_cents >= 0)` | 114 |
| diamonds_consumed | `BIGINT NOT NULL DEFAULT 0 CHECK (diamonds_consumed >= 0)` | 115 |

İndeksler:
- `idx_salary_advances_user (user_id, created_at)`
- `idx_salary_advances_open (created_at) WHERE applied_period_id IS NULL`
- `idx_salary_advances_locked (user_id) WHERE locked_cents > 0`

## salary_transfer_runs

Oluşturan: `110_salary_weights.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| period_key | `VARCHAR(16) PRIMARY KEY` | 110 |
| period_id | `UUID NOT NULL REFERENCES payout_periods(id) ON DELETE CASCADE` | 110 |
| started_at | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 110 |
| finished_at | `TIMESTAMPTZ` | 110 |
| started_by | `UUID REFERENCES users(id)` | 110 |
| trigger | `VARCHAR(10) NOT NULL DEFAULT 'auto' CHECK (trigger IN ('auto', 'manual'))` | 110 |
| paid_count | `INT NOT NULL DEFAULT 0` | 110 |
| paid_cents | `BIGINT NOT NULL DEFAULT 0` | 110 |
| skipped_count | `INT NOT NULL DEFAULT 0` | 110 |

İndeksler:
- `salary_transfer_runs_period (period_id)`

## screenshot_events

Oluşturan: `064_screenshot_events.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| id | `BIGSERIAL PRIMARY KEY` | 064 |
| user_id | `UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE` | 064 |
| screen | `VARCHAR(40) NOT NULL` | 064 |
| room_id | `UUID REFERENCES rooms(id) ON DELETE SET NULL` | 064 |
| target_user_id | `UUID REFERENCES users(id) ON DELETE SET NULL` | 064 |
| platform | `VARCHAR(10)` | 064 |
| app_version | `VARCHAR(20)` | 064 |
| created_at | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 064 |

İndeksler:
- `idx_screenshot_events_time (created_at DESC)`
- `idx_screenshot_events_user (user_id, created_at DESC)`
- `idx_screenshot_events_target (target_user_id, created_at DESC)`

## sdui_layout_history

Oluşturan: `099_sdui.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| id | `bigserial PRIMARY KEY` | 099 |
| screen | `text NOT NULL` | 099 |
| version | `text NOT NULL` | 099 |
| payload | `jsonb NOT NULL` | 099 |
| note | `text NOT NULL DEFAULT ''` | 099 |
| created_at | `timestamptz NOT NULL DEFAULT NOW()` | 099 |
| created_by | `uuid REFERENCES users(id) ON DELETE SET NULL` | 099 |

İndeksler:
- `sdui_history_screen_idx (screen, id DESC)`

## sdui_layouts

Oluşturan: `099_sdui.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| screen | `text PRIMARY KEY CHECK (screen ~ '^[a-z][a-z0-9_]{1,30}$')` | 099 |
| version | `text NOT NULL` | 099 |
| payload | `jsonb NOT NULL` | 099 |
| enabled | `boolean NOT NULL DEFAULT false` | 099 |
| updated_at | `timestamptz NOT NULL DEFAULT NOW()` | 099 |
| updated_by | `uuid REFERENCES users(id) ON DELETE SET NULL` | 099 |

## sdui_screen_versions

Oluşturan: `105_sdui_v2.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| id | `bigserial PRIMARY KEY` | 105 |
| screen_id | `text NOT NULL` | 105 |
| revision | `text NOT NULL` | 105 |
| payload | `jsonb NOT NULL` | 105 |
| rollout | `smallint NOT NULL DEFAULT 0` | 105 |
| min_app | `text NOT NULL DEFAULT '0.0.0'` | 105 |
| note | `text NOT NULL DEFAULT ''` | 105 |
| created_at | `timestamptz NOT NULL DEFAULT NOW()` | 105 |
| created_by | `uuid REFERENCES users(id) ON DELETE SET NULL` | 105 |

İndeksler:
- `sdui_screen_versions_idx (screen_id, id DESC)`

## sdui_screens

Oluşturan: `105_sdui_v2.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| screen_id | `text PRIMARY KEY CHECK (screen_id ~ '^[a-z][a-z0-9_]{1,30}$')` | 105 |
| draft | `jsonb NOT NULL DEFAULT '{"schemaVersion":2,"root":{"type":"column","children":[]}}'::jsonb` | 105 |
| draft_updated_at | `timestamptz NOT NULL DEFAULT NOW()` | 105 |
| draft_updated_by | `uuid REFERENCES users(id) ON DELETE SET NULL` | 105 |
| published | `jsonb` | 105 |
| revision | `text` | 105 |
| published_at | `timestamptz` | 105 |
| published_by | `uuid REFERENCES users(id) ON DELETE SET NULL` | 105 |
| rollout | `smallint NOT NULL DEFAULT 0 CHECK (rollout BETWEEN 0 AND 100)` | 105 |
| min_app | `text NOT NULL DEFAULT '0.0.0'` | 105 |
| note | `text NOT NULL DEFAULT ''` | 105 |

## security_events

Oluşturan: `005_music_chat_social_security.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| id | `BIGSERIAL PRIMARY KEY` | 005 |
| event_type | `VARCHAR(40) NOT NULL` | 005 |
| ip | `INET` | 005 |
| user_id | `UUID` | 005 |
| detail | `JSONB NOT NULL DEFAULT '{}'::jsonb` | 005 |
| created_at | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 005 |

İndeksler:
- `idx_security_events_time (created_at DESC)`
- `idx_security_events_type (event_type, created_at DESC)`

## silver_transactions

Oluşturan: `082_silver_and_activity_rounds.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| id | `UUID PRIMARY KEY DEFAULT gen_random_uuid()` | 082 |
| user_id | `UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE` | 082 |
| amount | `BIGINT NOT NULL` | 082 |
| balance_after | `BIGINT NOT NULL` | 082 |
| type | `VARCHAR(40) NOT NULL` | 082 |
| reference | `TEXT` | 082 |
| description | `TEXT` | 082 |
| created_at | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 082 |

İndeksler:
- `idx_silver_tx_user (user_id, created_at DESC)`

## special_ids

Oluşturan: `047_agency_v2.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| user_id | `UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE` | 047 |
| special_id | `VARCHAR(10) NOT NULL` | 047 |
| expires_at | `TIMESTAMPTZ NOT NULL` | 047 |
| source | `VARCHAR(10) NOT NULL DEFAULT 'salary'` | 047 |
| updated_at | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 047 |

İndeksler:
- `UNIQUE idx_special_ids_value (special_id)`

## store_items

Oluşturan: `022_store.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| id | `UUID PRIMARY KEY DEFAULT gen_random_uuid()` | 022 |
| category | `VARCHAR(30) NOT NULL CHECK (category IN ('frame','chat_bubble','entrance_effect','mini_card','mic_wave','vehicle'))` | 022 |
| name | `VARCHAR(100) NOT NULL` | 022 |
| image_url | `TEXT NOT NULL` | 022 |
| ref_id | `UUID` | 022 |
| price_coins | `BIGINT NOT NULL CHECK (price_coins >= 0)` | 022 |
| duration_days | `INT NOT NULL DEFAULT 14 CHECK (duration_days BETWEEN 1 AND 3650)` | 022 |
| is_active | `BOOLEAN NOT NULL DEFAULT TRUE` | 022 |
| sort_order | `INT NOT NULL DEFAULT 0` | 022 |
| created_at | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 022 |
| for_sale | `BOOLEAN NOT NULL DEFAULT TRUE` | 023 |

İndeksler:
- `idx_store_items_cat (category, is_active, sort_order, created_at DESC)`

## support_messages

Oluşturan: `024_levels_packages_support.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| id | `UUID PRIMARY KEY DEFAULT gen_random_uuid()` | 024 |
| user_id | `UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE` | 024 |
| from_staff | `BOOLEAN NOT NULL DEFAULT FALSE` | 024 |
| staff_id | `UUID REFERENCES users(id) ON DELETE SET NULL` | 024 |
| category | `VARCHAR(40)` | 024 |
| body | `TEXT NOT NULL` | 024 |
| created_at | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 024 |
| read_at | `TIMESTAMPTZ` | 024 |

İndeksler:
- `idx_support_user (user_id, created_at DESC)`

## totp_guard

Oluşturan: `157_totp_guard.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| user_id | `UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE` | 157 |
| fails | `INTEGER NOT NULL DEFAULT 0 CHECK (fails >= 0)` | 157 |
| locked_until | `TIMESTAMPTZ` | 157 |
| last_step | `BIGINT` | 157 |
| updated_at | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 157 |

## upload_owners

Oluşturan: `026_hardening.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| url | `TEXT PRIMARY KEY` | 026 |
| owner_id | `UUID REFERENCES users(id) ON DELETE SET NULL` | 026 |
| created_at | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 026 |

## usd_coin_exchanges

Oluşturan: `077_bean_coin_exchange.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| id | `UUID PRIMARY KEY DEFAULT gen_random_uuid()` | 077 |
| user_id | `UUID NOT NULL REFERENCES users(id)` | 077 |
| target_user_id | `UUID NOT NULL REFERENCES users(id)` | 077 |
| amount_cents | `BIGINT NOT NULL CHECK (amount_cents > 0)` | 077 |
| coins_per_usd | `BIGINT NOT NULL CHECK (coins_per_usd > 0)` | 077 |
| coins | `BIGINT NOT NULL CHECK (coins > 0)` | 077 |
| created_at | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 077 |

İndeksler:
- `idx_usd_ce_user (user_id, created_at DESC)`
- `idx_usd_ce_target (target_user_id, created_at DESC)`

## usd_dealer_transfers

Oluşturan: `075_usd_wallet.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| id | `UUID PRIMARY KEY DEFAULT gen_random_uuid()` | 075 |
| user_id | `UUID NOT NULL REFERENCES users(id)` | 075 |
| dealer_id | `UUID NOT NULL REFERENCES dealer_accounts(id)` | 075 |
| amount_cents | `BIGINT NOT NULL CHECK (amount_cents > 0)` | 075 |
| coins_per_usd | `BIGINT NOT NULL CHECK (coins_per_usd > 0)` | 075 |
| coins | `BIGINT NOT NULL CHECK (coins > 0)` | 075 |
| created_at | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 075 |

İndeksler:
- `idx_usd_dt_user (user_id, created_at DESC)`
- `idx_usd_dt_dealer (dealer_id, created_at DESC)`

## usd_transactions

Oluşturan: `075_usd_wallet.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| id | `UUID PRIMARY KEY DEFAULT gen_random_uuid()` | 075 |
| user_id | `UUID NOT NULL REFERENCES users(id)` | 075 |
| type | `VARCHAR(30) NOT NULL CHECK (type IN ('salary', 'agency_bonus', 'assistant_share', 'referral_bonus', 'withdraw_request', 'withdraw_refund', 'dealer_transfer', 'admin_adjust'))` | 075 |
| amount_cents | `BIGINT NOT NULL CHECK (amount_cents <> 0)` | 075 |
| balance_after | `BIGINT NOT NULL CHECK (balance_after >= 0)` | 075 |
| ref_type | `VARCHAR(30)` | 075 |
| ref_id | `UUID` | 075 |
| note | `TEXT` | 075 |
| created_by | `UUID REFERENCES users(id)` | 075 |
| created_at | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 075 |

İndeksler:
- `idx_usd_tx_user (user_id, created_at DESC)`
- `UNIQUE uq_usd_tx_once (type, ref_id) WHERE type IN ('salary', 'agency_bonus', 'assistant_share', 'referral_bonus', 'withdraw_request', 'withdraw_refund', 'dealer_transfer')`
- `UNIQUE uq_usd_tx_once (type, ref_id) WHERE type IN ('salary', 'agency_bonus', 'assistant_share', 'referral_bonus', 'withdraw_request', 'withdraw_refund', 'dealer_transfer', 'coin_exchange', 'coin_send')`

## usd_withdrawals

Oluşturan: `075_usd_wallet.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| id | `UUID PRIMARY KEY DEFAULT gen_random_uuid()` | 075 |
| user_id | `UUID NOT NULL REFERENCES users(id)` | 075 |
| amount_cents | `BIGINT NOT NULL CHECK (amount_cents > 0)` | 075 |
| method | `VARCHAR(60) NOT NULL` | 075 |
| account | `TEXT NOT NULL` | 075 |
| status | `VARCHAR(12) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'paid', 'rejected', 'cancelled'))` | 075 |
| admin_note | `TEXT` | 075 |
| decided_by | `UUID REFERENCES users(id)` | 075 |
| decided_at | `TIMESTAMPTZ` | 075 |
| created_at | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 075 |
| payout_account_id | `UUID REFERENCES payout_accounts(id)` | 153 |
| account_enc | `BYTEA` | 153 |
| account_key_id | `VARCHAR(16)` | 153 |
| account_hash | `CHAR(64)` | 153 |
| kyc_checked | `BOOLEAN NOT NULL DEFAULT FALSE` | 153 |

İndeksler:
- `idx_usd_wd_status (status, created_at)`
- `idx_usd_wd_user (user_id, created_at DESC)`

## user_blocks

Oluşturan: `005_music_chat_social_security.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| blocker_id | `UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE` | 005 |
| blocked_id | `UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE` | 005 |
| created_at | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 005 |
| was_hidden | `BOOLEAN NOT NULL DEFAULT FALSE` | 167 |

Kısıtlar: `PRIMARY KEY (blocker_id, blocked_id)`, `CHECK (blocker_id <> blocked_id)`

İndeksler:
- `idx_user_blocks_blocked (blocked_id)`

## user_identities

Oluşturan: `035_social_login.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| provider | `VARCHAR(16) NOT NULL` | 035 |
| subject | `TEXT NOT NULL` | 035 |
| user_id | `UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE` | 035 |
| email | `TEXT` | 035 |
| created_at | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 035 |

Kısıtlar: `PRIMARY KEY (provider, subject)`

İndeksler:
- `idx_user_identities_user (user_id)`

## user_notifications

Oluşturan: `039_user_notifications.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| id | `BIGSERIAL PRIMARY KEY` | 039 |
| user_id | `UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE` | 039 |
| kind | `VARCHAR(20) NOT NULL` | 039 |
| title | `VARCHAR(80) NOT NULL` | 039 |
| body | `VARCHAR(300) NOT NULL` | 039 |
| data | `JSONB NOT NULL DEFAULT '{}'::jsonb` | 039 |
| created_at | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 039 |

İndeksler:
- `idx_user_notifications_user (user_id, id)`
- `idx_user_notifications_created (created_at)`

## user_recovery_codes

Oluşturan: `100_admin_2fa.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| id | `bigserial PRIMARY KEY` | 100 |
| user_id | `uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE` | 100 |
| code_hash | `text NOT NULL` | 100 |
| used_at | `timestamptz` | 100 |
| created_at | `timestamptz NOT NULL DEFAULT NOW()` | 100 |

İndeksler:
- `recovery_codes_user_idx (user_id) WHERE used_at IS NULL`
- `UNIQUE recovery_codes_unique (user_id, code_hash)`

## user_sessions

Oluşturan: `027_sessions_presence_moderation.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| id | `UUID PRIMARY KEY DEFAULT gen_random_uuid()` | 027 |
| user_id | `UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE` | 027 |
| refresh_hash | `CHAR(64) NOT NULL` | 027 |
| prev_hash | `CHAR(64)` | 027 |
| rotated_at | `TIMESTAMPTZ` | 027 |
| device_id | `VARCHAR(64)` | 027 |
| device_name | `VARCHAR(80)` | 027 |
| platform | `VARCHAR(20)` | 027 |
| app_version | `VARCHAR(20)` | 027 |
| emulator | `BOOLEAN NOT NULL DEFAULT FALSE` | 027 |
| ip | `VARCHAR(64)` | 027 |
| created_at | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 027 |
| last_used_at | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 027 |
| expires_at | `TIMESTAMPTZ NOT NULL` | 027 |
| revoked_at | `TIMESTAMPTZ` | 027 |
| revoke_reason | `VARCHAR(30)` | 027 |
| legacy_hash | `CHAR(64)` | 027 |
| mfa_at | `TIMESTAMPTZ` | 126 |
| app_check | `VARCHAR(10)` | 169 |
| app_check_note | `VARCHAR(60)` | 169 |
| app_check_at | `TIMESTAMPTZ` | 169 |
| device_ref | `CHAR(64)` | 171 |

İndeksler:
- `UNIQUE idx_sessions_refresh (refresh_hash)`
- `idx_sessions_prev (prev_hash) WHERE prev_hash IS NOT NULL`
- `idx_sessions_user (user_id, last_used_at DESC)`
- `idx_sessions_device (device_id) WHERE device_id IS NOT NULL`
- `UNIQUE idx_sessions_legacy (legacy_hash) WHERE legacy_hash IS NOT NULL`

## user_wip

Oluşturan: `002_social_inventory.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| id | `UUID PRIMARY KEY DEFAULT gen_random_uuid()` | 002 |
| user_id | `UUID UNIQUE NOT NULL REFERENCES users(id) ON DELETE CASCADE` | 002 |
| level | `INT NOT NULL DEFAULT 1` | 002 |
| starts_at | `TIMESTAMPTZ NOT NULL` | 002 |
| expires_at | `TIMESTAMPTZ NOT NULL` | 002 |
| is_active | `BOOLEAN NOT NULL DEFAULT TRUE` | 002 |

İndeksler:
- `idx_user_wip_active (user_id,is_active,expires_at)`

## user_wip_paused

Oluşturan: `180_welcome_wip_and_levels.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| user_id | `UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE` | 180 |
| level | `INTEGER NOT NULL CHECK (level BETWEEN 1 AND 11)` | 180 |
| seconds_left | `BIGINT NOT NULL CHECK (seconds_left > 0)` | 180 |
| paused_at | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 180 |

## users

Oluşturan: `001_core.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| id | `UUID PRIMARY KEY DEFAULT gen_random_uuid()` | 001 |
| username | `VARCHAR(40) UNIQUE NOT NULL` | 001 |
| display_name | `VARCHAR(80) NOT NULL` | 001 |
| password_hash | `TEXT` | 001 |
| avatar_url | `TEXT` | 001 |
| bio | `TEXT` | 001 |
| language | `VARCHAR(10) NOT NULL DEFAULT 'tr'` | 001 |
| coins | `BIGINT NOT NULL DEFAULT 0` | 001 |
| diamonds | `BIGINT NOT NULL DEFAULT 0` | 001 |
| total_sent_coins | `BIGINT NOT NULL DEFAULT 0` | 001 |
| total_received_diamonds | `BIGINT NOT NULL DEFAULT 0` | 001 |
| coin_level | `INT NOT NULL DEFAULT 1` | 001 |
| gift_level | `INT NOT NULL DEFAULT 1` | 001 |
| is_hidden | `BOOLEAN NOT NULL DEFAULT FALSE` | 001 |
| account_status | `VARCHAR(20) NOT NULL DEFAULT 'active'` | 001 |
| system_role | `VARCHAR(20) NOT NULL DEFAULT 'user'` | 001 |
| created_at | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 001 |
| updated_at | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 001 |
| cover_url | `TEXT` | 004 |
| gender | `VARCHAR(10)` | 004 |
| birth_date | `DATE` | 004 |
| country | `VARCHAR(60)` | 004 |
| city | `VARCHAR(60)` | 004 |
| token_version | `INT NOT NULL DEFAULT 0` | 004 |
| last_seen_at | `TIMESTAMPTZ` | 004 |
| who_can_dm | `VARCHAR(10) NOT NULL DEFAULT 'everyone'` | 005 |
| kyc_status | `VARCHAR(12) NOT NULL DEFAULT 'none' CHECK (kyc_status IN ('none','pending','approved','rejected'))` | 006 |
| banned_until | `TIMESTAMPTZ` | 007 |
| ban_reason | `TEXT` | 007 |
| banned_by | `UUID REFERENCES users(id)` | 007 |
| announcements_seen_at | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 009 |
| public_id | `VARCHAR(20)` | 015 |
| xp | `BIGINT NOT NULL DEFAULT 0` | 016 |
| avatar_animated | `BOOLEAN NOT NULL DEFAULT FALSE` | 020 |
| static_avatar_url | `TEXT` | 020 |
| visitors_seen_at | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 021 |
| followers_seen_at | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 021 |
| show_presence | `BOOLEAN NOT NULL DEFAULT TRUE` | 027 |
| chat_restricted_until | `TIMESTAMPTZ` | 027 |
| ghost_mode | `BOOLEAN NOT NULL DEFAULT FALSE` | 029 |
| inbox_seen | `JSONB NOT NULL DEFAULT '{}'::jsonb` | 031 |
| cp_partner_id | `UUID REFERENCES users(id) ON DELETE SET NULL` | 032 |
| phone | `VARCHAR(20)` | 035 |
| wip_hidden | `JSONB NOT NULL DEFAULT '{}'::jsonb` | 037 |
| notify_prefs | `JSONB NOT NULL DEFAULT '{}'::jsonb` | 039 |
| guardian_enabled | `BOOLEAN NOT NULL DEFAULT TRUE` | 040 |
| guardian_shown_id | `UUID REFERENCES users(id) ON DELETE SET NULL` | 040 |
| notify_seen_id | `BIGINT NOT NULL DEFAULT 0` | 044 |
| hide_country | `BOOLEAN NOT NULL DEFAULT FALSE` | 048 |
| hide_visits | `BOOLEAN NOT NULL DEFAULT TRUE` | 048 |
| terms_version | `VARCHAR(20)` | 050 |
| terms_accepted_at | `TIMESTAMPTZ` | 050 |
| level_exp_bonus | `BIGINT NOT NULL DEFAULT 0` | 052 |
| host_level_exp_bonus | `BIGINT NOT NULL DEFAULT 0` | 052 |
| hidden_alias | `VARCHAR(8)` | 057 |
| country_code | `VARCHAR(2)` | 066 |
| setup_done | `BOOLEAN NOT NULL DEFAULT TRUE` | 066 |
| region | `VARCHAR(2) NOT NULL DEFAULT 'uz'` | 067 |
| email | `VARCHAR(254)` | 068 |
| email_verified_at | `TIMESTAMPTZ` | 068 |
| phone_verified_at | `TIMESTAMPTZ` | 068 |
| usd_cents | `BIGINT NOT NULL DEFAULT 0` | 075 |
| silver | `BIGINT NOT NULL DEFAULT 0 CHECK (silver >= 0)` | 082 |
| totp_secret | `text` | 100 |
| totp_enabled_at | `timestamptz` | 100 |
| live_banned_until | `TIMESTAMPTZ` | 163 |
| publisher_restricted_until | `TIMESTAMPTZ` | 171 |

İndeksler:
- `UNIQUE idx_users_username_lower (lower(username))`
- `idx_users_banned_until (banned_until) WHERE account_status = 'banned' AND banned_until IS NOT NULL`
- `UNIQUE idx_users_public_id (public_id)`
- `idx_users_created (created_at DESC)`
- `idx_users_last_seen (last_seen_at DESC) WHERE last_seen_at IS NOT NULL`
- `idx_users_ghost (id) WHERE ghost_mode`
- `UNIQUE uq_users_phone (phone) WHERE phone IS NOT NULL`
- `idx_users_region (region)`
- `UNIQUE uq_users_email (lower(email)) WHERE email IS NOT NULL`

## wallet_recon_baseline

Oluşturan: `092_wallet_reconcile.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| user_id | `UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE` | 092 |
| coins | `BIGINT NOT NULL` | 092 |
| diamonds | `BIGINT NOT NULL` | 092 |
| led_coins | `BIGINT NOT NULL` | 092 |
| led_diamonds | `BIGINT NOT NULL` | 092 |
| created_at | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 092 |
| led_activity | `BIGINT NOT NULL DEFAULT 0` | 132 |

## wallet_recon_items

Oluşturan: `092_wallet_reconcile.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| id | `BIGSERIAL PRIMARY KEY` | 092 |
| run_id | `BIGINT NOT NULL REFERENCES wallet_recon_runs(id) ON DELETE CASCADE` | 092 |
| user_id | `UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE` | 092 |
| coin_diff | `BIGINT NOT NULL` | 092 |
| diamond_diff | `BIGINT NOT NULL` | 092 |
| actual_coins | `BIGINT NOT NULL` | 092 |
| actual_diamonds | `BIGINT NOT NULL` | 092 |
| resolved | `BOOLEAN NOT NULL DEFAULT FALSE` | 092 |
| resolved_by | `UUID REFERENCES users(id)` | 092 |
| resolved_at | `TIMESTAMPTZ` | 092 |
| resolve_note | `TEXT` | 092 |
| created_at | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 092 |
| usd_diff | `BIGINT NOT NULL DEFAULT 0` | 150 |
| actual_usd | `BIGINT` | 150 |

İndeksler:
- `idx_recon_items_run (run_id)`
- `idx_recon_items_open (created_at DESC) WHERE NOT resolved`

## wallet_recon_runs

Oluşturan: `092_wallet_reconcile.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| id | `BIGSERIAL PRIMARY KEY` | 092 |
| started_at | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 092 |
| finished_at | `TIMESTAMPTZ` | 092 |
| users_checked | `INT NOT NULL DEFAULT 0` | 092 |
| users_new | `INT NOT NULL DEFAULT 0` | 092 |
| mismatches | `INT NOT NULL DEFAULT 0` | 092 |
| coin_diff | `BIGINT NOT NULL DEFAULT 0` | 092 |
| diamond_diff | `BIGINT NOT NULL DEFAULT 0` | 092 |
| total_coins | `BIGINT NOT NULL DEFAULT 0` | 092 |
| total_diamonds | `BIGINT NOT NULL DEFAULT 0` | 092 |
| manual | `BOOLEAN NOT NULL DEFAULT FALSE` | 092 |
| started_by | `UUID REFERENCES users(id)` | 092 |
| failed | `BOOLEAN NOT NULL DEFAULT FALSE` | 092 |
| note | `TEXT` | 092 |
| usd_diff | `BIGINT NOT NULL DEFAULT 0` | 150 |
| total_usd | `BIGINT NOT NULL DEFAULT 0` | 150 |
| dealers_checked | `INT NOT NULL DEFAULT 0` | 150 |
| dealer_mismatches | `INT NOT NULL DEFAULT 0` | 150 |
| dealer_diff | `BIGINT NOT NULL DEFAULT 0` | 150 |
| total_dealer_coins | `BIGINT NOT NULL DEFAULT 0` | 150 |
| dealer_unknown_rows | `INT NOT NULL DEFAULT 0` | 150 |

İndeksler:
- `idx_recon_runs_time (started_at DESC)`

## wallet_transactions

Oluşturan: `001_core.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| id | `UUID PRIMARY KEY DEFAULT gen_random_uuid()` | 001 |
| user_id | `UUID REFERENCES users(id)` | 001 |
| transaction_type | `VARCHAR(50) NOT NULL` | 001 |
| coin_amount | `BIGINT DEFAULT 0` | 001 |
| diamond_amount | `BIGINT DEFAULT 0` | 001 |
| reference_id | `TEXT` | 001 |
| description | `TEXT` | 001 |
| created_at | `TIMESTAMPTZ DEFAULT NOW()` | 001 |

İndeksler:
- `idx_wallet_user_created (user_id, created_at DESC)`
- `idx_wallet_type_created (transaction_type, created_at)`
- `idx_wallet_created (created_at DESC)`
- `wallet_tx_budget_idx (transaction_type, created_at) WHERE transaction_type IN ('system_test', 'event_reward', 'vip_compensation', 'marketing')`
- `wallet_tx_budget2_idx (transaction_type, created_at) WHERE transaction_type IN ('system_test', 'event_prize', 'vip_compensation', 'marketing', 'owner_adjust')`

## web_pay_codes

Oluşturan: `175_agency_self_service.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| id | `UUID PRIMARY KEY DEFAULT gen_random_uuid()` | 175 |
| user_id | `UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE` | 175 |
| code_hash | `TEXT NOT NULL` | 175 |
| attempts | `INTEGER NOT NULL DEFAULT 0` | 175 |
| ip | `TEXT` | 175 |
| created_at | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 175 |
| expires_at | `TIMESTAMPTZ NOT NULL` | 175 |
| used_at | `TIMESTAMPTZ` | 175 |

İndeksler:
- `idx_web_pay_codes_user (user_id, created_at DESC)`

## web_pay_sessions

Oluşturan: `175_agency_self_service.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| token_hash | `TEXT PRIMARY KEY` | 175 |
| user_id | `UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE` | 175 |
| ip | `TEXT` | 175 |
| created_at | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 175 |
| expires_at | `TIMESTAMPTZ NOT NULL` | 175 |

İndeksler:
- `idx_web_pay_sessions_user (user_id)`

## weekly_event_config

Oluşturan: `038_weekly_events.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| kind | `VARCHAR(10) PRIMARY KEY CHECK (kind IN ('couple', 'king', 'queen', 'star1', 'star2', 'star3', 'star4'))` | 038 |
| enabled | `BOOLEAN NOT NULL DEFAULT TRUE` | 038 |
| gift_id | `UUID REFERENCES gifts(id) ON DELETE SET NULL` | 038 |
| rewards | `JSONB NOT NULL DEFAULT '{}'::jsonb` | 038 |
| rules | `TEXT` | 038 |
| updated_at | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 038 |

## weekly_event_results

Oluşturan: `038_weekly_events.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| week_start | `TIMESTAMPTZ NOT NULL` | 038 |
| kind | `VARCHAR(10) NOT NULL` | 038 |
| rank | `INT NOT NULL CHECK (rank BETWEEN 1 AND 3)` | 038 |
| user_id | `UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE` | 038 |
| partner_id | `UUID REFERENCES users(id) ON DELETE SET NULL` | 038 |
| score | `BIGINT NOT NULL` | 038 |
| gift_id | `UUID REFERENCES gifts(id) ON DELETE SET NULL` | 038 |
| rewards | `JSONB NOT NULL DEFAULT '[]'::jsonb` | 038 |
| created_at | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 038 |

Kısıtlar: `PRIMARY KEY (week_start, kind, rank)`

İndeksler:
- `idx_weekly_event_results_user (user_id)`

## weekly_event_settlements

Oluşturan: `038_weekly_events.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| week_start | `TIMESTAMPTZ PRIMARY KEY` | 038 |
| settled_at | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | 038 |

## wip_plans

Oluşturan: `002_social_inventory.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| id | `UUID PRIMARY KEY DEFAULT gen_random_uuid()` | 002 |
| name | `VARCHAR(100) NOT NULL` | 002 |
| level | `INT NOT NULL DEFAULT 1` | 002 |
| duration_days | `INT NOT NULL` | 002 |
| price_coins | `BIGINT NOT NULL DEFAULT 0` | 002 |
| is_active | `BOOLEAN DEFAULT TRUE` | 002 |

## wip_tiers

Oluşturan: `004_profile_wip_agency.sql`

| Sütun | Tür / kural | Ekleyen |
|---|---|---|
| level | `INT PRIMARY KEY CHECK (level BETWEEN 1 AND 5)` | 004 |
| name | `VARCHAR(60) NOT NULL` | 004 |
| features | `JSONB NOT NULL DEFAULT '{}'::jsonb` | 004 |

