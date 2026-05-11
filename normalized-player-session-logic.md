# Normalized Player Session Logic

Этот документ фиксирует логику нормализации игроков, `entity`, сессий и подключений для слоя `normalized`.

## 1. Базовые сущности

### 1.1. `entities`

`entities` описывает физические объекты replay:

- юниты;
- технику;
- прочие runtime-объекты, если они участвуют в replay.

Для `unit` именно `entity` является носителем слота:

- `group` принадлежит `unit entity`;
- `slot` принадлежит `unit entity`;
- игрок не "владеет слотом как абстракцией", а временно владеет конкретным `unit entity`.

### 1.2. `players`

`players` хранит только канонических игроков:

- `playerId` (`steamId64`);
- `displayName`.

Не хранить в `players` данные, которые не используются:

- старые бот-имена;
- алиасы, если они не нужны replay, статистике или админ-процессу;
- технические следы из `parsed`.

### 1.3. `playerSessions`

`playerSession` описывает участие игрока в миссии.

Одна запись `playerSession`:

- принадлежит одному игроку;
- покрывает его участие в миссии во времени;
- содержит один или несколько `unitSessions`.

### 1.4. `unitSessions`

`unitSession` описывает непрерывный период владения конкретным `entityId`.

Ключевая идея:

- `playerSession` отвечает на вопрос "игрок участвует в миссии";
- `unitSession` отвечает на вопрос "каким именно `unit entity` он владеет сейчас или владел в этом непрерывном интервале".

Если игрок:

- остаётся на том же юните, это тот же `unitSession`;
- временно вылетает, но ownership не прервался, это всё ещё тот же `unitSession`;
- переходит на другой `entityId`, старый `unitSession` закрывается, новый открывается;
- позже возвращается на старый `entityId`, это уже новый `unitSession`, например `us-13-1`, а не продолжение `us-13-0`.

## 2. Состояния подключения и владения

### 2.1. Не смешивать connection и ownership

Нельзя смешивать:

- сетевое подключение игрока;
- владение конкретным юнитом.

Это два разных понятия.

### 2.2. Connection

Connection описывает только присутствие игрока в миссии как клиента:

- `connected`;
- `disconnected`.

Connection не говорит автоматически, владеет ли игрок юнитом.

### 2.3. Ownership внутри `unitSession`

Ownership живёт внутри сегментов `unitSession`.

Для сегментов использовать смысловые состояния:

- `connected`
  - игрок подключён и владеет этим `entity`;
- `disconnected_owned`
  - игрок отключён, но этот `entity` всё ещё считается его юнитом.

Важно:

- `disconnected_owned` это не connection-event;
- `disconnected_owned` это состояние ownership-сегмента внутри `unitSession`.

## 3. Основные сценарии

### 3.1. Инициализация юнита

Когда бот заспавнен:

- в `entities` появляется `unit entity`;
- игрока может ещё не быть;
- `playerSession` и `unitSession` могут отсутствовать.

### 3.2. Игрок занял слот

Когда игрок впервые занимает юнит:

- создаётся запись в `players`, если игрок ещё неизвестен;
- создаётся `playerSession`, если это первое участие игрока в миссии;
- создаётся первый `unitSession` для этого `entityId`.

### 3.3. Игрок вылетел

Если игрок вылетел, но его бот продолжает существовать как его юнит:

- `playerSession` не закрывается;
- `unitSession` не закрывается;
- внутри `unitSession` начинается сегмент `disconnected_owned`.

Следствия:

- убийство этого бота = убийство игрока;
- смерть этого бота = смерть игрока;
- любые видимые боевые факты продолжают относиться к этому игроку, пока ownership не завершён.

### 3.4. Игрок вернулся в тот же `entityId`

Если игрок вернулся на тот же юнит:

- это тот же `unitSession`;
- добавляется новый сегмент `connected` после `disconnected_owned`.

### 3.5. Игрок вернулся на другой `entityId`

Если игрок после выхода в лобби или реконнекта заходит уже на другой юнит:

- старый `unitSession` закрывается;
- новый `unitSession` открывается на новом `entityId`.

Если позже он снова вернётся на старый `entityId`:

- создаётся ещё один новый `unitSession`;
- старый `unitSession` не переоткрывается.

Пример:

- `us-13-0` -> игрок сначала владел `entityId: 13`;
- `us-88-0` -> потом перешёл на `entityId: 88`;
- `us-13-1` -> потом снова вернулся на `entityId: 13`.

## 4. Выход после смерти

Если игрок умер, а потом вышел:

- disconnect действительно произошёл;
- но ownership его юнита уже закончился в момент смерти.

Следствие:

- после смерти не должно возникать `disconnected_owned`;
- смерть закрывает `unitSession`;
- последующий выход в лобби не продлевает владение юнитом.

Это критичное правило.

Правильная последовательность:

1. событие смерти;
2. закрытие `unitSession` по причине смерти;
3. при необходимости отдельное событие про disconnect игрока;
4. без нового сегмента `disconnected_owned`.

## 5. Переключение слота через лобби

Если игрок меняет слот не напрямую, а через лобби, то модель должна это отражать явно.

Правильная цепочка:

1. игрок владеет `entityId: A` в состоянии `connected`;
2. игрок выходит в лобби;
3. старый `unitSession` переходит в `disconnected_owned`, если бот остаётся его;
4. потом игрок заходит на `entityId: B`;
5. старый `unitSession` закрывается;
6. новый `unitSession` открывается.

Если между выходом и новым входом старый бот:

- убил кого-то;
- умер;
- получил урон;

то это всё ещё должно относиться к старому владельцу, пока старый `unitSession` не закрыт.

## 6. Как трактовать ботов

### 6.1. Бот, которого никогда не занимал игрок

Если юнит никогда не был занят игроком:

- `unitSession` не создаётся;
- убийства и смерти такого бота не относятся к игроку.

### 6.2. Бот, которого раньше занимал игрок

Если юнит был занят игроком, потом игрок вылетел, а бот остался:

- пока активен `unitSession` с состоянием `disconnected_owned`, бот считается юнитом игрока;
- убийство такого бота = смерть игрока;
- килл, сделанный таким ботом = килл игрока.

## 7. События normalized

Минимальные canonical event names:

- `message`
- `unitInitialized`
- `vehicleInitialized`
- `identityChanged`
- `playerAssigned`
- `playerConnectionChanged`
- `playerSwitchedEntity`
- `kill`
- `hit`
- `markerChanged`
- `action`
- `entityDespawned`

## 8. Назначение событий

### 8.1. `identityChanged`

Это replay-visible событие для `eventId = 3`.

Оно должно сохраняться в `normalized` даже в аномальных случаях:

- пустой `steamId64`;
- смена имени на стадии подключения;
- disconnect во время join;
- любые спорные переходы ownership.

`identityChanged` хранит:

- `entityId`;
- `oldName`;
- `newName`;
- `steamId64`;
- `resolution`.

`resolution` описывает текущую интерпретацию:

- `assigned`;
- `reconnected`;
- `switched_entity`;
- `disconnected_owned`;
- `anomalous`.

### 8.2. `playerAssigned`

Это normalizer-generated событие.

Используется, когда:

- игрок подтверждён по `steamId64`;
- для него открыт `playerSession`;
- для текущего `entityId` открыт новый `unitSession`.

Это событие не заменяет `identityChanged`, а дополняет его.

### 8.3. `playerConnectionChanged`

Это normalizer-generated событие про смену connection state игрока на конкретном `entity`.

Минимальная семантика:

- `connection: "connected"`
- `connection: "disconnected"`

Дополнительная семантика ownership:

- `ownership: "owned"`
- `ownership: "unowned"`

Пример:

- игрок вылетел, бот продолжает считаться его ботом
  - `connection: "disconnected"`
  - `ownership: "owned"`
- игрок вылетел, бот сразу потерял player-identity
  - `connection: "disconnected"`
  - `ownership: "unowned"`

### 8.4. `playerSwitchedEntity`

Это normalizer-generated событие.

Используется, когда:

- один и тот же `playerId` подтверждён сначала на одном `entityId`;
- потом подтверждён на другом `entityId`;
- старый `unitSession` закрывается;
- новый `unitSession` открывается.

### 8.5. `entityDespawned`

Это normalizer-generated событие.

Используется, когда:

- `entity` исчез из мира;
- при этом это не смерть;
- момент исчезновения определяется по последнему кадру, где у `entity` ещё был `state`.

Примеры:

- бот, никогда не занятый игроком, исчез после фризтайма
  - `reason: "freeze_cleanup"`
- обычное исчезновение объекта
  - `reason: "despawned"`

Если `entity` умер:

- отдельный `entityDespawned` не обязателен;
- смерть уже отражается через `kill` или `lifeState: "dead"`.

## 9. Truth rules for `normalized`

Этот раздел фиксирует не целевую абстрактную модель, а именно текущее поведение `normalized`, которое уже внедрено в коде.

### 9.1. Основной принцип

`normalized` хранит:

- replay-visible факты;
- финальную игровую truth, если она уже однозначна;
- аномальные и inferred случаи, если они нужны для replay и дальнейшего review.

`normalized` не должен:

- удалять странные события только потому, что они неудобны для статистики;
- скрывать аномалии;
- сразу превращать каждый спорный случай в stats-ready truth.

### 9.2. Что считается `confirmed`

`confirmed` используется только когда attribution опирается на достаточно прямую связь.

Сейчас к `confirmed` относятся:

- активный `unitSession` на том же `entityId`;
- posthumous attribution после смерти игрока, если событие произошло позже, но относится к его последнему death-closed `unitSession`;
- reconnect на тот же `entityId`;
- switch на другой `entityId` после подтверждённого нового `steamId64`;
- `disconnected_owned` и `disconnected_unowned` как подтверждённые identity/ownership transitions.

### 9.3. Что считается `anomalous`

`anomalous` используется для случаев, где replay-visible факт остаётся, но player attribution уже основан не на прямом источнике, а на inference или review-required логике.

Сейчас к `anomalous` относятся:

- `unconfirmed_identity`
  - есть `identityChanged`, но нельзя надёжно подтвердить игрока;
- `vehicle_crew_activity`
  - hit/kill/vehicle destruction пришёл от техники или static weapon;
  - прямого player attribution нет;
  - attribution восстановлен через snapshot экипажа и nearby combat activity.

Общее правило:

- `anomalous` не должен автоматически считаться в статистику;
- `statsCountable` в таких случаях по умолчанию `false`.

### 9.4. Что считается `ignored`

`ignored` означает, что событие replay-visible и сохраняется, но не должно участвовать в статистической правде.

Сейчас основной пример:

- `post_death_cleanup`
  - после смерти entity приходит `identityChanged` с очисткой имени и пустым `steamId64`;
  - это не новая аномалия и не новый disconnect scenario;
  - это informational cleanup after death.

### 9.5. Что считается `none`

`none` используется, когда attribution отсутствует и inference не дал результата.

Типичный пример:

- kill/hit от техники;
- прямого игрока нет;
- nearby crew activity не дала одного уверенного кандидата.

## 10. Identity and disconnect rules

### 10.1. Empty Steam ID

Если приходит `identityChanged` с пустым `steamId64`, normalizer не считает это автоматически одинаковым сценарием.

Нужно различать минимум четыре случая.

### 10.2. `disconnected_owned`

Если:

- игрок был подтверждён на `entity`;
- пришёл `identityChanged` с пустым `steamId64`;
- новое бот-имя всё ещё содержит player-identity;

то это:

- `disconnected_owned`;
- `unitSession` остаётся открыт;
- kill/death такого бота продолжают относиться к игроку.

### 10.3. `disconnected_unowned`

Если:

- игрок был подтверждён на `entity`;
- пришёл `identityChanged` с пустым `steamId64`;
- новое бот-имя больше не содержит player-identity;
- бот вернулся к обычному бот-имени;

то это:

- `disconnected_unowned`;
- связь игрока с этим ботом считается снятой;
- `unitSession` закрывается в этот момент;
- дальнейшие kill/death этого бота больше не идут игроку.

Это правило было добавлено специально для сценариев вида:

- игрок зашёл на юнита;
- потом вылетел;
- бот переименовался обратно в собственное имя;
- значит бот уже не является "ботом этого игрока".

### 10.4. `post_death_cleanup`

Если пустой `steamId64` приходит уже после смерти entity:

- это не disconnect anomaly;
- это cleanup after death;
- событие сохраняется;
- `resolution.status = "ignored"`;
- `reason = "post_death_cleanup"`.

### 10.5. `unconfirmed_identity`

Если пустой `steamId64` приходит:

- без активного `unitSession`;
- и без понятного post-death cleanup context;

то это:

- `anomalous`;
- создаётся `reviewCase`.

## 11. Death and posthumous rules

### 11.1. Death closes `unitSession`

Если `state.lifeState` стал `dead`:

- активный `unitSession` для этого `entity` закрывается по `death`.

### 11.2. Posthumous attribution

Если боевой эффект пришёл уже после смерти игрока, но относится к его последнему death-closed `unitSession`, attribution сохраняется.

Это нужно для сценариев типа:

- игрок выстрелил;
- сам умер;
- жертва умерла чуть позже;
- kill всё ещё должен идти этому игроку.

Это правило применяется к обычным unit-origin событиям как `confirmed` с `reason: "posthumous"`.

## 12. Vehicle and static weapon logic

Это самый нестабильный и review-sensitive кусок текущего `normalized`.

### 12.1. Destruction event kinds

`eventId = 4` не всегда остаётся `kill`.

Сейчас:

- victim `unit` -> `kill`
- victim `vehicle` -> `vehicleDestroyed`
- victim `staticWeapon` -> `staticWeaponDestroyed`

### 12.2. Direct attribution for vehicle hits

Если raw `hit` уже пришёл от unit-экипажа:

- например, source это crew unit;
- или `resolvedSourceId` позволяет прямой fallback;

то attribution остаётся обычным `confirmed`.

### 12.3. Vehicle-origin anomalous inference

Если `hit` или `kill` пришёл от:

- `vehicle`;
- `staticWeapon`;

и при этом:

- прямого player attribution нет;

то normalizer может попытаться восстановить игрока через inference.

Текущая схема:

1. берётся snapshot экипажа на текущем кадре;
2. выбираются crew unit, у которых:
   - `linkedEntityId == killerEntityId` или `sourceEntityId`;
   - есть подтверждённый player session на этот frame;
3. normalizer смотрит nearby combat activity этих crew unit:
   - сначала этот кадр;
   - потом назад и вперёд на ограниченное число кадров;
   - типы evidence:
     - `hit`
     - `kill`
     - `vehicleDestroyed`
     - `staticWeaponDestroyed`
4. если находится один лучший кандидат без tie:
   - заполняются обычные `killerPlayerId`/`sourcePlayerId` поля;
   - attribution становится `status: "anomalous"`;
   - `reason: "vehicle_crew_activity"`;
   - `mode: "crew_snapshot_activity"`;
   - `statsCountable: false`;
   - создаётся `reviewCase`.

### 12.4. Why this is anomalous

Такая атрибуция не считается direct truth, потому что она основана не на raw field itself, а на inference:

- кто был экипажем;
- кто рядом по времени делал hits/kills;
- кто, вероятнее всего, был источником этого vehicle-origin эффекта.

Поэтому даже если player attribution восстановлен:

- он не считается stats-ready автоматически;
- он должен быть reviewable.

### 12.5. What is intentionally not used

Role-based fallback вида:

- "если танк, значит credit gunner"

сейчас не считается надёжным и не должен использоваться как основной источник truth.

## 13. Entity lifetime rules

### 13.1. `despawnFrameIndex`

Если entity не умер и не имеет явного despawn event в raw:

- `despawnFrameIndex` ставится по последнему кадру, где entity ещё встречался в `states`;
- а не по концу миссии.

Это особенно важно для:

- never-claimed freeze bots;
- временных runtime-объектов;
- техники/юнитов, которые исчезают без explicit death fact.

### 13.2. `entityDespawned`

Для исчезновения без смерти добавляется explicit normalized event:

- `kind: "entityDespawned"`

Это нужно, чтобы replay/debug не догадывались об исчезновении только по отсутствию state.

### 13.3. Freeze cleanup

Если:

- `entity.kind === "unit"`
- `neverClaimedByPlayer === true`
- entity исчез на кадре конца фризтайма;

то:

- `entityDespawned.reason = "freeze_cleanup"`.

## 14. Minimal status vocabulary

Для дальнейшей переработки кода стоит считать текущий статусный словарь таким:

### 14.1. `resolution.status`

Для `identityChanged`:

- `confirmed`
- `anomalous`
- `ignored`

`reason` уточняет подтип:

- `reconnected`
- `switched_entity`
- `disconnected_owned`
- `disconnected_unowned`
- `post_death_cleanup`
- `unconfirmed_identity`

### 14.2. `...Attribution.status`

Для `killerAttribution`, `sourceAttribution`, `targetAttribution`, `victimAttribution`:

- `confirmed`
- `anomalous`
- `none`

`reason` и `mode` уточняют источник:

- `posthumous`
- `vehicle_crew_activity`
- `mode: "resolved_source"`
- `mode: "crew_snapshot_activity"`

## 15. What needs review later

Этот раздел специально нужен как checklist перед рефакторингом.

### 15.1. Potentially too-smart logic

Требует отдельной оценки:

- vehicle/static weapon anomalous inference;
- posthumous attribution scope;
- `disconnected_unowned` name matching rule;
- `entityDespawned` generation purely from missing states.

### 15.2. Potential schema cleanup

Нужно решить отдельно:

- оставить ли `reviewCases` в том же файле;
- держать ли anomalous inferred attribution прямо в боевых событиях;
- нужен ли отдельный `audit` слой;
- надо ли делить "replay truth" и "stats truth".

### 15.3. Current safe assumption

До рефакторинга считать так:

- replay-visible facts должны сохраняться;
- direct truth можно считать `confirmed`;
- любой smart inference должен оставаться `anomalous` и `statsCountable: false`, пока вы это отдельно не утвердите.

Используется, когда игрок занял конкретный `unit entity`.

Это обычно соответствует:

- первому занятию слота;
- подтверждённому назначению игрока на юнит;
- входу игрока на новый `entityId`.

### 8.3. `playerConnectionChanged`

Описывает только сетевое состояние игрока:

- `connected`;
- `disconnected`.

Это событие не должно само по себе означать ownership.

### 8.4. `playerSwitchedEntity`

Описывает факт, что игрок прекратил владеть одним `entityId` и начал владеть другим.

Это useful normalized-event, даже если в raw он не выражен напрямую.

### 8.5. `entityDespawned`

Описывает исчезновение или закрытие `entity`.

Полезно как canonical факт, если:

- юнит исчез;
- техника удалена;
- объект больше не существует в мире.

## 9. Аномальные случаи и review

Если replay показывает событие, но identity игрока не подтверждена, `normalized` не должен удалять такой факт.

Для этого нужен top-level слой `reviewCases`.

Пример случая:

- пришёл `identityChanged`;
- `steamId64` пустой;
- бот не исчез;
- позже бот убит или сам кого-то убивает.

Тогда:

- событие `identityChanged` сохраняется;
- создаётся `reviewCase`;
- боевые события получают attribution со статусом:
  - `statsCountable: false`;
  - `reviewCaseId`.

Это позволяет:

- показать факт в replay;
- не засчитать его напрямую в stats;
- потом доразрешить кейс через admin fix.

## 10. Правила атрибуции для событий

Все видимые боевые факты в `normalized` уже должны иметь resolved attribution.

Для событий типа:

- `kill`;
- `hit`;
- `action`;

нужно хранить привязку не только к `entityId`, но и к игроку, если он определён:

- `sourceEntityId` / `killerEntityId`;
- `sourcePlayerId` / `killerPlayerId`;
- `sourcePlayerSessionId` / `killerPlayerSessionId`;
- `sourceUnitSessionId` / `killerUnitSessionId`.

Аналогично для цели:

- `targetEntityId` / `victimEntityId`;
- `targetPlayerId` / `victimPlayerId`;
- `targetPlayerSessionId` / `victimPlayerSessionId`;
- `targetUnitSessionId` / `victimUnitSessionId`.

Дополнительно нужно хранить attribution status:

- `status`;
- `statsCountable`;
- `reviewCaseId`.

Это нужно затем, чтобы `derived` ничего не расследовал.

Принцип:

- `normalized` уже знает, чей это килл;
- `derived` только считает `+1 kill`, `+1 death`, `+1 hit`.

## 11. Инварианты

Обязательные правила консистентности:

- один `playerSession` принадлежит одному `playerId`;
- у одного `playerSession` в один кадр не должно быть более одного активного `unitSession`;
- один `unitSession` относится ровно к одному `entityId`;
- смена `entityId` всегда закрывает старый `unitSession`;
- возврат на старый `entityId` всегда создаёт новый `unitSession`;
- смерть юнита закрывает активный `unitSession`;
- выход после смерти не создаёт `disconnected_owned`;
- если `entity` никогда не был занят игроком, player-attribution у его боевых событий должен быть `null`;
- если identity не подтверждена, replay-visible событие сохраняется, а stats-attribution помечается как `statsCountable: false`.

## 12. Главное правило truth-layer

В `normalized` должны жить все видимые и статистические факты:

- кто кем владел;
- когда игрок был disconnected;
- когда ownership продолжался после disconnect;
- чей это килл;
- чья это смерть;
- кто в какой момент был привязан к какому `entity`.

`derived` не должен:

- догадываться, кому засчитать килл;
- расследовать ownership;
- выводить player-attribution из сырых имён или косвенных признаков.

`derived` должен только читать truth из `normalized` и считать агрегаты.
