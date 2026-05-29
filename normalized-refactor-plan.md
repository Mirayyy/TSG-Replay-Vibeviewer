# Normalized Refactor Plan

Этот документ фиксирует практический план рефакторинга `normalize-replay.js` и структуры слоя `normalized`.

Цель:

- снизить сложность кода;
- отделить policy logic от механики сборки JSON;
- подготовить переход к `audit/review` boundary;
- подготовить безопасный переход к delta-states;
- не ломать текущий pipeline раньше времени.

## 1. Принятые ограничения

Эти решения уже считаются утверждёнными:

- один `playerSession` на игрока на миссию;
- anomalous / inferred logic должна в итоге жить за `audit/review` boundary;
- `states` могут стать delta-based, но каждый state change обязан сохраняться.

Это значит:

- refactor не должен пытаться поддержать multi-session-per-player модель;
- refactor не должен ещё больше встраивать review logic внутрь боевых событий;
- refactor не должен удалять state changes ради "компактности".

## 2. Что сейчас не так

### 2.1. Проблемы кода

Текущий `normalize-replay.js` одновременно делает:

- CLI parsing;
- file IO;
- runtime state management;
- identity/session policy;
- attribution policy;
- despawn policy;
- review-case management;
- debug splitting;
- JSON serialization.

Из-за этого:

- policy сложно reviewить отдельно;
- любая новая эвристика начинает лезть в один большой файл;
- сложно писать tests на отдельные куски логики;
- любое изменение опасно, потому что затрагивает и data flow, и policy одновременно.

### 2.2. Проблемы структуры `normalized`

Сейчас в одном и том же full-file смешаны:

- replay truth;
- stats truth hints;
- anomalous inferred attribution;
- review cases;
- debug-oriented metadata.

Это создаёт две проблемы:

- consumer не видит чёткую границу между direct truth и inferred review material;
- full normalized растёт быстрее, чем реально полезная truth.

### 2.3. Проблемы "воды"

Основная "вода" сейчас живёт не в количестве событий, а в:

- full-frame `states`;
- дублирующих event fields;
- review/inference material прямо в combat events.

Больше всего дублирования сейчас в:

- `victimEntityKind`, `victimClassName`, `victimDisplayType`;
- `displayName` внутри некоторых normalized events;
- повторяющихся attribution blocks.

## 3. Что НЕ менять в первом проходе

Первый рефакторинг не должен менять контракт `normalized.v1`.

Сохраняем:

- текущий top-level layout:
  - `schemaVersion`
  - `revision`
  - `source`
  - `header`
  - `entities`
  - `players`
  - `playerSessions`
  - `reviewCases`
  - `frames`
- текущие event names;
- текущий словарь `status/reason/mode`;
- текущее поведение pipeline `parsed -> normalized`;
- текущие debug outputs.

Иначе вы не сможете отличить structural refactor от semantic change.

## 4. Целевая разбивка кода

Рекомендуемая структура:

```text
normalize-replay.js
src/normalized/
  cli/
    run-normalizer.js
  runtime/
    create-runtime.js
    runtime-indexes.js
  policies/
    identity-policy.js
    session-policy.js
    attribution-policy.js
    vehicle-inference-policy.js
    lifecycle-policy.js
  builders/
    event-builders.js
    state-builders.js
    review-case-builders.js
  serialization/
    build-normalized.js
    build-debug-views.js
  utils/
    ids.js
    names.js
    markers.js
    sorting.js
```

### 4.1. `normalize-replay.js`

Должен стать thin entrypoint:

- parse CLI args;
- read input file;
- call normalizer;
- write outputs.

### 4.2. `runtime/`

Хранит in-memory mutable state:

- `players`
- `playerSessions`
- `entities`
- `reviewCases`
- active maps
- indexes

Важно:

- runtime не должен решать policy;
- runtime должен только хранить и быстро находить данные.

### 4.3. `policies/`

Тут должна жить domain logic.

Отдельные policy files:

- `identity-policy.js`
  - `eventId = 3`
  - reconnect/disconnect/unconfirmed/post_death_cleanup
- `session-policy.js`
  - open/close/reuse/switch `unitSession`
- `attribution-policy.js`
  - direct attribution
  - posthumous attribution
  - resolved-source fallback
- `vehicle-inference-policy.js`
  - crew snapshot inference
  - nearby crew activity scoring
- `lifecycle-policy.js`
  - death closes session
  - despawn detection
  - freeze cleanup

### 4.4. `builders/`

Никакой policy. Только shaping output payload:

- build raw event
- build normalized event
- build state object
- build reviewCase object

### 4.5. `serialization/`

Должна отвечать только за:

- final object assembly;
- debug split files;
- state chunking.

## 5. Порядок рефакторинга

### Phase 0. Freeze behavior

До начала активного рефакторинга зафиксировать:

- один или несколько replay fixtures;
- expected normalized snapshots;
- список key scenarios.

Минимальный fixture set:

1. обычный connect -> disconnect_owned -> reconnect;
2. disconnected_unowned;
3. post_death_cleanup;
4. switched_entity;
5. posthumous kill;
6. vehicle-origin hit/kill with direct attribution;
7. vehicle-origin anomalous inference;
8. freeze_cleanup despawn;
9. unconfirmed_identity review case.

### Phase 1. Extract pure helpers

Без смены поведения вынести:

- `normalizePlayerId`
- `normalizePlayerName`
- `stripBotPrefix`
- `botNameContainsPlayerIdentity`
- `normalizeMarker`
- `compareSortValues`
- `mapToSortedObject`
- `padNumber`

Это самый безопасный шаг.

### Phase 2. Extract runtime operations

Вынести:

- `ensureEntityExists`
- `ensurePlayer`
- `ensurePlayerSession`
- `openUnitSession`
- `closeUnitSession`
- `transitionUnitSessionPresence`
- `findLatestClosedAssignmentByEntityId`
- `findAssignmentCoveringFrame`

После этого `processIdentityEvent()` уже станет заметно короче.

### Phase 3. Split event processing by policy

Разбить `processParsedEvent()` на dispatch + handlers:

- `handleMessageEvent`
- `handleUnitInitEvent`
- `handleVehicleInitEvent`
- `handleIdentityEvent`
- `handleKillEvent`
- `handleHitEvent`
- `handleMarkerEvent`
- `handleActionEvent`

Смысл:

- switch остаётся только как router;
- policy не живёт в dispatcher.

### Phase 4. Refactor identity/session policy

Самая важная часть.

Нужно разбить `processIdentityEvent()` на более мелкие decision blocks:

- `handleEmptySteamIdentityChange`
- `handleConfirmedIdentityChange`
- `resolveDisconnectOwnership`
- `resolveReconnectOnSameEntity`
- `resolveSwitchToOtherEntity`
- `resolveUnconfirmedIdentity`

Цель:

- сделать каждую ветку обозримой;
- убрать giant-branch style;
- упростить review.

### Phase 5. Refactor attribution policy

Разделить direct attribution и inferred attribution.

Сделать отдельные функции:

- `lookupDirectAttribution`
- `lookupPosthumousAttribution`
- `lookupResolvedSourceAttribution`
- `lookupReviewBoundAttribution`
- `lookupVehicleCrewInference`

Тогда `normalizeKillEvent()` и `normalizeHitEvent()` будут просто:

- собрать input;
- вызвать attribution policy;
- построить event payload.

### Phase 6. Introduce audit/review boundary

Это уже не просто code cleanup, а semantic cleanup.

Целевая модель:

- replay truth остаётся в `frames.events`;
- review material собирается отдельно.

Варианты:

1. сохранить `reviewCases` top-level, но вынести туда inference detail;
2. добавить top-level `audit`;
3. держать в event только:
   - `status`
   - `reviewCaseId`
   - минимальный `mode`

И не держать там лишний inferred explanation.

Рекомендуемый target:

- событие хранит only minimal review linkage;
- подробная мотивация inference живёт в review object.

### Phase 7. Prepare delta states

Не переключать сразу full normalized на sparse states.

Сначала:

- сделать внутренний state model совместимым с delta-stream;
- отделить `state change detection` от `state serialization`;
- ввести invariants:
  - every change is emitted;
  - no change means no state entry;
  - despawn remains explicit;
  - death remains explicit.

После этого уже можно решать:

- оставить full `normalized/full`
- и добавить separate delta representation;
- или выпускать новый schema version.

## 6. Recommended schema cleanup

### 6.1. `playerSessions`

Так как one-player-one-session уже утверждён:

- текущий top-level `playerSessions` можно оставить в `v1`;
- но в следующей schema revision стоит решить, не лучше ли embed session into `players[playerId]`.

Пока:

- не менять, чтобы не ломать consumers.

### 6.2. Combat events

В full normalized стоит постепенно убирать event payload fields, которые можно восстановить по registry.

Хорошие кандидаты на сокращение:

- `victimEntityKind`
- `victimClassName`
- `victimDisplayType`
- аналогичные display-oriented дубли

Оставлять только то, что реально влияет на:

- replay truth;
- attribution truth;
- deterministic downstream processing.

### 6.3. `reviewCases`

Сейчас `reviewCases` уже полезны, но они ещё слишком "live runtime shaped".

Нужно привести их к более ясной review model:

- stable case kind;
- evidence list;
- inferred candidate list;
- optional final resolution;
- no accidental coupling to active runtime maps.

## 7. Test strategy

Сейчас у normalizer нет нормальной regression safety net.

Это надо исправить до больших semantic changes.

Минимально:

- fixture-based tests;
- snapshot-like checks на конкретные subtrees;
- scenario assertions instead of full-file byte snapshots.

Примеры assertions:

- `entity 127 despawns at freeze end`
- `post_death_cleanup does not open reviewCase`
- `disconnected_unowned closes unitSession`
- `vehicle-origin inferred hit is anomalous and statsCountable=false`
- `posthumous kill stays confirmed`

Рекомендуемая структура:

```text
tests/
  fixtures/
    parsed/
    normalized/
  normalized/
    identity.test.js
    sessions.test.js
    attribution.test.js
    vehicle-inference.test.js
    lifecycle.test.js
```

## 8. Recommended first implementation step

Если начинать прямо сейчас, оптимальный первый технический шаг:

1. вынести pure helpers;
2. вынести runtime operations;
3. сократить `processIdentityEvent()` и `lookupAttribution()`;
4. только после этого трогать schema boundary.

Причина:

- это даёт резкий выигрыш в читаемости;
- почти не меняет behavior;
- минимизирует риск сломать `normalized.v1`.

## 9. Success criteria

Рефакторинг можно считать удачным, если:

1. `normalize-replay.js` становится thin runner, а не giant script;
2. identity/session/attribution/lifecycle policy reviewable по отдельности;
3. direct truth и review/inference boundary становятся явнее;
4. можно добавить новую эвристику без правок в пяти несвязанных местах;
5. delta-state migration становится возможной без переписывания всей модели;
6. появляются replay-based regression tests.
