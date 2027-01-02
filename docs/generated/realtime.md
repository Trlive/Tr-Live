# Gerçek zamanlı olaylar (WebSocket `/ws`)

> Otomatik üretildi: `node backend/scripts/gen_docs.mjs`. Elle düzenlemeyin.

Bağlantı: `wss://SUNUCU/ws?token=JWT`. Mesajlar JSON, her mesajda `type` alanı var.

## İstemciden sunucuya

- `ping`
- `room_unsubscribe`
- `presence_watch`
- `typing`
- `room_subscribe`

## Sunucudan istemciye (67 tür)

| Tür | Kime | Gönderen dosya |
|---|---|---|
| `agency_assistant_invite` | kişiye | modules/agencies/agency_center.routes.js |
| `agency_created` | kişiye | modules/admin/admin_agencies.routes.js |
| `agency_invite` | kişiye | modules/agencies/agency_invites.service.js |
| `agency_update` | kişiye | modules/admin/admin_agencies.routes.js, modules/agencies/agencies.routes.js, modules/agencies/agency_center.routes.js, modules/agencies/agency_create.service.js, modules/agencies/agency_ops.service.js |
| `chat_restricted` | kişiye | modules/admin/admin_security.routes.js, modules/moderation/moderation.service.js |
| `connected` | bağlantıya | infrastructure/websocket/realtime.js |
| `cp_request` | kişiye | modules/relations/cp.routes.js |
| `cp_update` | kişiye | modules/relations/cp.routes.js |
| `dealer_balance` | kişiye | modules/dealers/dealers.routes.js, modules/payments/payments.service.js |
| `dm` | kişiye | modules/messaging/messages.routes.js |
| `dm_read` | kişiye | modules/messaging/messages.routes.js |
| `error` | bağlantıya | infrastructure/websocket/realtime.js |
| `event_reward` | kişiye | modules/events/weekly_events.service.js |
| `family_chat` | kişiye | modules/families/families.routes.js |
| `family_request` | kişiye | modules/families/families.routes.js |
| `friend_update` | kişiye | modules/messaging/friends.routes.js, modules/store/store.routes.js |
| `gc_invite` | kişiye | modules/game_center/sessions.service.js |
| `gc_invite_declined` | kişiye | modules/game_center/sessions.service.js |
| `gc_kicked` | kişiye | modules/game_center/sessions.service.js |
| `gc_result` | odaya | modules/game_center/sessions.service.js |
| `gc_session` | odaya, kişiye | modules/game_center/sessions.service.js |
| `hourly_rank_reward` | kişiye | modules/analytics/hourly_rank.service.js |
| `inbox_update` | herkese | modules/admin/admin_security.routes.js |
| `live_violation` | kişiye | modules/moderation/live_moderation.service.js |
| `lucky_bag_claimed` | odaya | modules/gifts/luckybag.routes.js |
| `lucky_bag_ended` | odaya | modules/gifts/luckybag.routes.js |
| `lucky_bag_global` | herkese | modules/gifts/luckybag.routes.js |
| `lucky_bag_new` | odaya | modules/gifts/luckybag.routes.js |
| `lucky_gift_win` | herkese | modules/gifts/gifts.routes.js |
| `mic_invite` | kişiye | modules/rooms/micqueue.service.js, modules/rooms/rooms_moderation.routes.js |
| `mic_request_declined` | kişiye | modules/rooms/rooms_mic.routes.js |
| `notify` | kişiye | modules/notifications/notify.service.js |
| `pk_invite` | kişiye | modules/rooms/pk.routes.js |
| `pk_state` | odaya | modules/gifts/gifts.routes.js |
| `pong` | bağlantıya | infrastructure/websocket/realtime.js |
| `presence` | izleyenlere | infrastructure/websocket/realtime.js |
| `presence_state` | bağlantıya | infrastructure/websocket/realtime.js |
| `push` | herkese | modules/admin/admin_security.routes.js |
| `rocket_boom_global` | herkese | modules/rooms/rocket.service.js |
| `room_chat_cleared` | odaya | modules/messaging/chat.routes.js |
| `room_chat_muted` | kişiye | modules/messaging/chat.routes.js |
| `room_closed` | odaya | modules/rooms/rooms.service.js |
| `room_host_rank` | odaya | modules/analytics/hourly_rank.service.js |
| `room_kicked` | kişiye | modules/admin/admin_panel.routes.js |
| `room_member_joined` | odaya | modules/rooms/ghost.service.js, modules/rooms/rooms.routes.js, modules/rooms/rooms_mic.routes.js |
| `room_member_left` | odaya | modules/rooms/ghost.service.js, modules/rooms/rooms.routes.js, modules/rooms/rooms.service.js, modules/rooms/rooms.shared.js |
| `room_member_updated` | odaya | modules/users/users.service.js |
| `room_message` | odaya | modules/messaging/chat.routes.js |
| `room_message_deleted` | odaya | modules/admin/admin_panel.routes.js, modules/messaging/chat.routes.js |
| `room_mic_emoji` | odaya | modules/rooms/rooms_mic.routes.js |
| `room_mic_queue` | odaya | modules/rooms/micqueue.service.js |
| `room_music_state` | odaya | modules/music/music.service.js |
| `room_pk_state` | odaya | modules/rooms/room_pk.service.js |
| `room_pk_tick` | odaya | modules/rooms/room_pk.service.js |
| `room_rocket` | odaya | modules/rooms/rocket.service.js |
| `room_rocket_boom` | odaya | modules/rooms/rocket.service.js |
| `room_role_changed` | odaya | modules/rooms/rooms.routes.js, modules/rooms/rooms_moderation.routes.js |
| `room_scoreboard` | odaya | modules/rooms/rooms_scoreboard.routes.js, modules/rooms/scoreboard.service.js |
| `room_seat_changed` | odaya | modules/rooms/rooms.routes.js, modules/rooms/rooms.shared.js, modules/rooms/rooms_mic.routes.js |
| `room_seats_locked` | odaya | modules/rooms/rooms_moderation.routes.js |
| `room_seats_muted` | odaya | modules/rooms/rooms_moderation.routes.js |
| `room_settings` | odaya | modules/rooms/rooms.routes.js |
| `room_subscribed` | bağlantıya | infrastructure/websocket/realtime.js |
| `scoreboard_session` | odaya | modules/rooms/scoreboard.service.js |
| `support_message` | kişiye | modules/admin/admin_support.routes.js |
| `typing` | kişiye | infrastructure/websocket/realtime.js |
| `wallet` | kişiye | modules/dealers/dealer_api.routes.js, modules/dealers/dealers.routes.js, modules/game_center/coin_adapter.js, modules/games/activities.routes.js, modules/games/activity_coins.service.js, modules/games/games.service.js, modules/gifts/luckybag.routes.js, modules/payments/payments.service.js, modules/payments/play_billing.service.js |
