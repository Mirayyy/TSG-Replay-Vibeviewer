# Формат replay-лога

## 1. Назначение replay-лога

Replay-лог — это файл, в котором записана история игровой сессии или миссии. Он нужен для последующего воспроизведения боя, анализа действий игроков, отображения перемещений объектов на карте, построения статистики и разделения событий по времени.

Лог хранит не видео, а структурированные данные:

- общую информацию о миссии;
- начальные маркеры карты;
- последовательность кадров по времени;
- события внутри каждого кадра;
- состояние объектов в каждом кадре.

Проще говоря, replay-лог отвечает на вопросы:

- на какой карте была миссия;
- как называлась миссия;
- когда был записан replay;
- какие маркеры были на карте в начале;
- что происходило на каждой секунде;
- где находились юниты, техника и другие сущности;
- кто кого убил, кто кого ранил, какие действия произошли.

## 2. Общая структура файла

Replay-лог представляет собой JSON-подобную структуру: большой массив, внутри которого лежат другие массивы.

В общем виде:

```json
[
  header,
  frame_1,
  frame_2,
  frame_3
]
```

Первый элемент массива — это `header`, то есть заголовок replay-файла.

Все последующие элементы — это кадры (`frames`). Каждый кадр описывает состояние replay в определённый момент времени.

Схематично:

```text
log[0]     = header
log[1]     = первый кадр данных
log[2]     = второй кадр данных
log[3]     = третий кадр данных
...
log[N]     = последний кадр данных
```

## 3. Что такое кадр

Кадр — это снимок состояния replay на конкретном времени.

Один кадр может содержать:

- время кадра;
- список событий, произошедших в этот момент;
- список состояний объектов.

Общая структура кадра:

```json
[
  timeSec,
  events,
  entityState_1,
  entityState_2,
  entityState_3
]
```

Расшифровка:

```text
frame[0]    = время кадра в секундах
frame[1]    = массив событий
frame[2...] = состояния объектов
```

Пример кадра:

```json
[
  15.25,
  [
    [0, "Сообщение в логе"],
    [4, 15.25, 101, 205, "rhs_weap_ak74m", "rhs_30Rnd_545x39", 83.4]
  ],
  [101, 3450.5, 6210.2, 0, 180],
  [205, 3460.0, 6200.8, 0, 90]
]
```

Здесь:

- `15.25` — время кадра;
- второй элемент — два события;
- далее идут два состояния объектов.

## 4. Header — заголовок replay-лога

Первый элемент всего файла — это заголовок.

Формат:

```json
[
  mapName,
  missionName,
  replayTimestamp,
  gameTime,
  loggerVersion,
  initialMarkers
]
```

Расшифровка полей:

| Индекс | Поле | Описание |
|---:|---|---|
| `0` | `mapName` | Название карты или мира |
| `1` | `missionName` | Название миссии |
| `2` | `replayTimestamp` | Время записи replay или идентификатор времени |
| `3` | `gameTime` | Игровая дата и время |
| `4` | `loggerVersion` | Версия логгера |
| `5` | `initialMarkers` | Начальные маркеры карты |

Пример:

```json
[
  "Altis",
  "Operation Iron Hill",
  "2026-05-10T18:30:00Z",
  [2035, 6, 12, 14, 45],
  "1.0.0",
  []
]
```

## 5. GameTime — игровое время

`gameTime` — это массив из пяти чисел:

```json
[
  year,
  month,
  day,
  hour,
  minute
]
```

Расшифровка:

| Индекс | Поле | Описание |
|---:|---|---|
| `0` | `year` | Игровой год |
| `1` | `month` | Игровой месяц |
| `2` | `day` | Игровой день |
| `3` | `hour` | Игровой час |
| `4` | `minute` | Игровая минута |

Пример:

```json
[2035, 6, 12, 14, 45]
```

Это означает: 12 июня 2035 года, 14:45 по игровому времени.

## 6. Маркеры карты

Маркеры используются для отображения точек, зон, линий или подписей на карте.

Маркеры могут быть:

- начальными — лежат в `header.initialMarkers`;
- динамическими — приходят как отдельные события во время replay.

Формат маркера:

```json
[
  markerId,
  shape,
  icon,
  brush,
  color,
  position,
  size,
  dir,
  text,
  alpha
]
```

Расшифровка:

| Индекс | Поле | Описание |
|---:|---|---|
| `0` | `markerId` | Уникальный идентификатор маркера |
| `1` | `shape` | Форма маркера |
| `2` | `icon` | Иконка маркера |
| `3` | `brush` | Тип заливки или штриховки |
| `4` | `color` | Цвет маркера |
| `5` | `position` | Позиция маркера `[x, y, z]` |
| `6` | `size` | Размер маркера `[x, y]` |
| `7` | `dir` | Направление/поворот в градусах |
| `8` | `text` | Текст подписи |
| `9` | `alpha` | Прозрачность |

Пример:

```json
[
  "marker_objective_1",
  "ICON",
  "mil_objective",
  "Solid",
  "ColorRed",
  [3450.5, 6210.2, 0],
  [1, 1],
  0,
  "Цель Alpha",
  1
]
```

## 7. Position — координаты

Позиция объекта или маркера задаётся массивом:

```json
[x, y, z]
```

Расшифровка:

| Индекс | Поле | Описание |
|---:|---|---|
| `0` | `x` | Координата X на карте |
| `1` | `y` | Координата Y на карте |
| `2` | `z` | Высота или координата Z |

Пример:

```json
[3450.5, 6210.2, 0]
```

## 8. Size — размер маркера

Размер маркера задаётся массивом:

```json
[x, y]
```

Расшифровка:

| Индекс | Поле | Описание |
|---:|---|---|
| `0` | `x` | Размер по X |
| `1` | `y` | Размер по Y |

Пример:

```json
[50, 30]
```

## 9. Состояние объекта

Состояние объекта описывает, где объект находится в конкретном кадре и в каком направлении он смотрит.

Формат:

```json
[
  entityId,
  x,
  y,
  z,
  dir,
  stateValue,
  linkedEntityId
]
```

Обязательные поля:

| Индекс | Поле | Описание |
|---:|---|---|
| `0` | `entityId` | Идентификатор объекта |
| `1` | `x` | Координата X |
| `2` | `y` | Координата Y |
| `3` | `z` | Координата Z или высота |
| `4` | `dir` | Направление объекта в градусах |

Опциональные поля:

| Индекс | Поле | Описание |
|---:|---|---|
| `5` | `stateValue` | Состояние (0, isAlive, 1 - isDead, 2 - isUnconscious) |
| `6` | `linkedEntityId` | ID связанного объекта, обычно техника |

Минимальный пример:

```json
[101, 3450.5, 6210.2, 0, 180]
```

Расширенный пример:

```json
[101, 3450.5, 6210.2, 0, 180, 0.75, 202]
```

Возможные интерпретации `stateValue` зависят от проекта. Обычно это может быть:

- состояние здоровья.

`linkedEntityId` может использоваться для связи объекта с другим объектом. Например:

- юнит находится в машине;
- объект прикреплён к другому объекту;
- сущность связана с носителем, источником или целью.

## 10. События

События описывают то, что произошло в конкретном кадре.

Каждое событие — это массив, где первый элемент всегда `eventId`.

Общая структура:

```json
[
  eventId,
  value_1,
  value_2,
  value_3
]
```

`eventId` определяет тип события и структуру остальных полей.

События лежат внутри кадра во втором элементе:

```json
[
  timeSec,
  [
    event_1,
    event_2,
    event_3
  ],
  state_1,
  state_2
]
```

## 11. Event 0 — текстовое сообщение

Формат:

```json
[
  0,
  message
]
```

Поля:

| Индекс | Поле | Описание |
|---:|---|---|
| `0` | `eventId` | Всегда `0` |
| `1` | `message` | Текст сообщения |

Пример:

```json
[0, "Mission started"]
```

Назначение:

- системные сообщения;
- сообщения логгера;
- отладочные записи;
- текстовые события без отдельной структуры.

## 12. Event 1 — регистрация юнита

Формат:

```json
[
  1,
  entityId,
  initialName,
  unitClassname,
  sideId,
  unitType,
  group,
  slot,
  owner
]
```

Поля:

| Индекс | Поле | Описание |
|---:|---|---|
| `0` | `eventId` | Всегда `1` |
| `1` | `entityId` | ID созданного или зарегистрированного юнита |
| `2` | `initialName` | Начальное имя юнита |
| `3` | `unitClassname` | Classname юнита |
| `4` | `sideId` | Сторона/фракция в числовом виде |
| `5` | `displayType` | Тип иконки в реплее |
| `6` | `group` | Группа |
| `7` | `slot` | Слот |
| `8` | `owner` | Сетевой владелец объекта |

Пример:

```json
[
  1,
  101,
  "Alpha 1-1:1",
  "B_Soldier_F",
  1,
  "rifleman",
  "Alpha 1-1",
  "Rifleman",
  "PlayerName"
]
```

Назначение:

- создать запись об объекте-юните;
- связать `entityId` с classname, группой и игроком;
- показать юнита на карте и в списках участников.

## 13. Event 2 — регистрация техники

Поддерживаются два совместимых формата.

Legacy:

```json
[
  2,
  entityId,
  vehicleClassname,
  vehicleType,
  owner
]
```

Expanded:

```json
[
  2,
  entityId,
  vehicleName,
  vehicleClassname,
  vehicleType,
  owner
]
```

Поля:

| Индекс | Поле | Описание |
|---:|---|---|
| `0` | `eventId` | Всегда `2` |
| `1` | `entityId` | ID техники |
| `2` | `vehicleClassname` или `vehicleName` | В legacy это classname техники, в expanded это отображаемое имя |
| `3` | `displayType` или `vehicleClassname` | В legacy это тип иконки, в expanded это classname техники |
| `4` | `owner` или `displayType` | В legacy это владелец, в expanded это тип иконки |
| `5` | `owner` | Только в expanded: сетевой владелец объекта |

Пример:

```json
[
  2,
  301,
  "M2A3 Bradley",
  "B_MRAP_01_F",
  "car",
  "BLUFOR"
]
```

Назначение:

- создать запись о технике;
- отображать технику на карте;
- отличать технику от пехоты.

## 14. Event 3 — изменение имени / идентификация игрока

Формат:

```json
[
  3,
  entityId,
  oldName,
  newName,
  steamId64
]
```

Поля:

| Индекс | Поле | Описание |
|---:|---|---|
| `0` | `eventId` | Всегда `3` |
| `1` | `entityId` | ID объекта или игрока |
| `2` | `oldName` | Старое имя |
| `3` | `newName` | Новое имя |
| `4` | `steamId64` | SteamID64 игрока |

Пример:

```json
[
  3,
  101,
  "Alpha 1-1:1",
  "Ivan",
  "76561198000000000"
]
```

Назначение:

- обновить имя игрока;
- связать игровую сущность со SteamID;
- исправить временное имя на реальное имя игрока.

## 15. Event 4 — убийство

Поддерживаются два совместимых формата.

Legacy:

```json
[
  4,
  eventTime,
  killerId,
  victimId,
  weapon,
  magazine,
  distance
]
```

Expanded:

```json
[
  4,
  eventTime,
  killerId,
  victimId,
  weapon,
  weaponClassname,
  ammoClass,
  distance
]
```

Поля:

| Индекс | Поле | Описание |
|---:|---|---|
| `0` | `eventId` | Всегда `4` |
| `1` | `eventTime` | Время события |
| `2` | `killerId` | ID убийцы |
| `3` | `victimId` | ID жертвы |
| `4` | `weapon` | Оружие |
| `5` | `magazine` или `weaponClassname` | В legacy это магазин/боеприпас, в expanded это classname оружия |
| `6` | `distance` или `ammoClass` | В legacy это дистанция, в expanded это classname боеприпаса |
| `7` | `distance` | Только в expanded: дистанция |

Пример:

```json
[
  4,
  423.6,
  101,
  205,
  "AK-74M",
  "rhs_weap_ak74m",
  "rhs_B_545x39_7N10_Ball",
  83.4
]
```

Назначение:

- построение kill feed;
- статистика убийств;
- анализ дистанций;
- определение оружия и боеприпаса.

## 16. Event 5 — попадание / урон

Поддерживаются два совместимых формата.

Legacy:

```json
[
  5,
  eventTime,
  sourceId,
  targetId,
  weapon,
  magazine,
  distance,
  value,
  isUnconscious,
  damageSource,
  resolvedSourceId
]
```

Expanded:

```json
[
  5,
  eventTime,
  sourceId,
  targetId,
  weapon,
  weaponClassname,
  distance,
  value,
  isUnconscious,
  damageSource,
  resolvedSourceId
]
```

Поля:

| Индекс | Поле | Описание |
|---:|---|---|
| `0` | `eventId` | Всегда `5` |
| `1` | `eventTime` | Время события |
| `2` | `sourceId` | ID атакующего или источника действия |
| `3` | `targetId` | ID цели |
| `4` | `weapon` | Оружие |
| `5` | `magazine` или `weaponClassname` | В legacy это магазин/боеприпас, в expanded это classname оружия |
| `6` | `distance` | Дистанция |
| `7` | `value` | Значение урона или эффекта |
| `8` | `isUnconscious` | Признак бессознательного состояния цели |
| `9` | `damageSource` | Причина урона или classname боеприпаса |
| `10` | `resolvedSourceId` | Привязанный к sourceId entity, обычно стрелок техники или наоборот |

Пример:

```json
[
  5,
  418.2,
  101,
  205,
  "AK-74M",
  "rhs_weap_ak74m",
  80.1,
  0.35,
  false,
  "rhs_B_545x39_7N10_Ball",
  101
]
```

Назначение:

- анализ попаданий;
- расчёт урона;
- статистика ранений;
- определение источника урона;
- фиксация бессознательного состояния.

## 17. Event 6 — изменение или создание маркера

Формат:

```json
[
  6,
  reservedArray,
  marker
]
```

Поля:

| Индекс | Поле | Описание |
|---:|---|---|
| `0` | `eventId` | Всегда `6` |
| `1` | `reservedArray` | Зарезервированный массив |
| `2` | `marker` | Маркер в стандартном формате |

Пример:

```json
[
  6,
  [],
  [
    "marker_lz",
    "ICON",
    "mil_pickup",
    "Solid",
    "ColorBlue",
    [4000, 5000, 0],
    [1, 1],
    0,
    "LZ",
    1
  ]
]
```

Назначение:

- добавить маркер во время replay;
- изменить положение маркера;
- изменить текст, цвет, размер или иконку маркера;
- отобразить динамические задачи или отметки командиров.

## 18. Event 7 — действие или статусное событие

Формат:

```json
[
  7,
  eventTime,
  medicId,
  patientId,
  action,
  value,
  isUnconscious,
  isPlayer
]
```

Поля:

| Индекс | Поле | Описание |
|---:|---|---|
| `0` | `eventId` | Всегда `7` |
| `1` | `eventTime` | Время события |
| `2` | `medicId` | ID источника действия |
| `3` | `patientId` | ID цели действия |
| `4` | `action` | Название действия |
| `5` | `value` | Значение действия |
| `6` | `isUnconscious` | Признак бессознательного состояния |
| `7` | `isPlayer` | Признак, что объект является игроком |

Пример:

```json
[
  7,
  530.0,
  101,
  205,
  "heal",
  0.5,
  false,
  true
]
```

Назначение:

- медицинские действия;
- взаимодействия между игроками;
- вспомогательные игровые события;
- изменение состояния цели.

## 19. Неизвестные события

Если встречается событие с неизвестным `eventId`, его всё равно стоит сохранять.

Общий формат:

```json
[
  eventId,
  value_1,
  value_2,
  value_3
]
```

Рекомендуемая нормализованная форма:

```json
{
  "eventId": 99,
  "values": ["some", "raw", "values"]
}
```

Такой подход позволяет не терять данные даже при появлении новых типов событий.

## 20. Полный пример минимального replay-лога

```json
[
  [
    "Altis",
    "Operation Example",
    "2026-05-10T18:30:00Z",
    [2035, 6, 12, 14, 45],
    "1.0.0",
    []
  ],
  [
    0,
    [
      [0, "Mission started"],
      [1, 101, "Alpha 1-1:1", "B_Soldier_F", 1, "rifleman", "Alpha 1-1", "Rifleman", "Ivan"]
    ],
    [101, 3450.5, 6210.2, 0, 180]
  ],
  [
    1,
    [],
    [101, 3451.0, 6211.0, 0, 181]
  ],
  [
    2,
    [
      [4, 2, 101, 205, "rhs_weap_ak74m", "rhs_30Rnd_545x39_7N10_AK", 83.4]
    ],
    [101, 3452.0, 6212.0, 0, 182],
    [205, 3460.0, 6200.0, 0, 90]
  ]
]
```

## 21. Как читать такой лог вручную

Алгоритм чтения:

1. Открыть внешний массив.
2. Первый элемент считать как `header`.
3. Из `header` взять карту, название миссии, время, версию логгера и начальные маркеры.
4. Начиная со второго элемента, читать каждый элемент как кадр.
5. В каждом кадре:
   - взять `frame[0]` как время;
   - взять `frame[1]` как массив событий;
   - всё после `frame[1]` считать состояниями объектов.
6. Каждое событие читать по первому числу `eventId`.
7. Каждое состояние объекта читать как `[entityId, x, y, z, dir, ...]`.

## 22. Как строить timeline

Для построения временной шкалы нужно пройти по кадрам по порядку.

Псевдологика:

```text
для каждого кадра:
  timeSec = frame[0]
  events = frame[1]
  states = frame[2...]

  применить события к модели replay
  обновить позиции объектов по states
  отрисовать состояние на timeSec
```

Важно: события и состояния находятся в одном кадре, но их семантика может отличаться:

- событие — это факт, который произошёл в момент времени;
- состояние — это положение или статус объекта на этот момент.

## 23. Как связать события и объекты

Главный ключ связи — `entityId`.

Например, событие регистрации юнита:

```json
[1, 101, "Alpha 1-1:1", "B_Soldier_F", 1, "rifleman", "Alpha 1-1", "Rifleman", "Ivan"]
```

создаёт объект с ID `101`.

Дальше состояние:

```json
[101, 3450.5, 6210.2, 0, 180]
```

обновляет позицию того же объекта.

А событие убийства:

```json
[4, 423.6, 101, 205, "rhs_weap_ak74m", "rhs_30Rnd_545x39_7N10_AK", 83.4]
```

означает, что объект `101` убил объект `205`.

## 24. Рекомендуемая нормализованная модель

Хотя исходный лог хранится как массивы, внутри приложения удобнее преобразовать его в объекты.

В текущем парсере используется 0-based `frameIndex`, то есть:

- первый кадр имеет `frameIndex: 0`;
- второй кадр имеет `frameIndex: 1`;
- последний кадр имеет индекс `frames.length - 1`.

Пример нормализованного кадра:

```json
{
  "frameIndex": 0,
  "timeSec": 0,
  "events": [
    {
      "eventId": 0,
      "message": "Mission started"
    },
    {
      "eventId": 1,
      "entityId": 101,
      "initialName": "Alpha 1-1:1",
      "unitClassname": "B_Soldier_F",
      "sideId": 1,
      "displayType": "rifleman",
      "group": "Alpha 1-1",
      "slot": "Rifleman",
      "owner": "Ivan"
    }
  ],
  "states": [
    {
      "entityId": 101,
      "x": 3450.5,
      "y": 6210.2,
      "z": 0,
      "dir": 180,
      "stateValue": null,
      "linkedEntityId": null
    }
  ]
}
```

Особенности этой нормализованной формы:

- `timeSec` хранится на уровне кадра;
- `events` внутри кадра не дублируют `frameIndex`, `eventIndex` и `timeSec`;
- `type` не хранится, так как тип события однозначно определяется по `eventId`;
- `states` всегда содержат одинаковые ключи, а опциональные значения заполняются `null`, если их нет.

Пример нормализованного header:

```json
{
  "mapName": "Altis",
  "missionName": "Operation Example",
  "replayTimestamp": "2026-05-10T18:30:00Z",
  "gameTime": {
    "year": 2035,
    "month": 6,
    "day": 12,
    "hour": 14,
    "minute": 45
  },
  "loggerVersion": "1.0.0",
  "initialMarkers": []
}
```

## 25. Валидация replay-лога

Минимальные проверки:

- файл не пустой;
- верхний уровень является массивом;
- первый элемент верхнего массива является массивом header;
- после header есть ноль или больше кадров;
- каждый кадр является массивом;
- у каждого кадра есть минимум два элемента: `timeSec` и `events`;
- `events` является массивом;
- каждое событие является массивом;
- первый элемент события — число `eventId`;
- каждое состояние объекта является массивом;
- у состояния объекта есть минимум пять элементов: `entityId`, `x`, `y`, `z`, `dir`.

## 26. Частые ошибки в данных

### 26.1. Лог обрезан в конце

Признаки:

- JSON не парсится;
- не хватает закрывающих `]`;
- файл заканчивается на середине массива.

Возможная причина:

- replay был сохранён не полностью;
- запись была прервана;
- файл скопирован частично.

### 26.2. Несколько массивов склеены без запятой

Проблемный вид:

```text
[...][...]
```

Корректный вид внутри общего массива:

```text
[...],[...]
```

### 26.3. Специальные числовые значения

Иногда в логах могут встретиться невалидные для JSON значения, например:

```text
-1.#IND
```

Для совместимости такие значения обычно заменяют на `0` или `null`.

### 26.4. Мусор в конце файла

В конце файла могут оказаться лишние символы:

- пробелы;
- переносы строк;
- нулевые байты;
- случайные кавычки;
- запятые.

Перед парсингом такой хвост обычно обрезают.

## 27. Рекомендации по хранению

Для исходного replay-лога:

- хранить оригинальный файл без изменений;
- отдельно хранить нормализованную версию;
- отдельно хранить ошибки восстановления, если они были;
- не удалять неизвестные события.

Для производительности:

- большие массивы состояний лучше делить на чанки;
- события можно хранить отдельно от состояний;
- начальные события регистрации объектов можно вынести отдельно;
- частые кадры можно индексировать по `timeSec` и `frameIndex`.

## 28. Рекомендуемые папки и выходные файлы

Итоговый layout:

```text
raw/
  log.txt

parsed/
  full/
    log.parsed.json
  debug/
    log.meta.json
    log.markers.json
    log.init.json
    log.main.json
    log.state.0000-0249.json
    log.state.0250-0383.json
    log.debug.json

normalized/
  full/
    log.normalized.json
  debug/
    log.meta.json
    log.markers.json
    log.init.json
    log.main.json
    log.state.0000-0249.json
    log.state.0250-0383.json
    log.normalized.debug.json
```

### 28.1. Raw

`raw` содержит только неизменяемый оригинал:

```text
raw/log.txt
```

### 28.2. Parsed full

Полный технически прочитанный replay:

```text
parsed/full/log.parsed.json
```

Содержит:

- `header`;
- все `frames`;
- у каждого кадра: `frameIndex`, `timeSec`, `events`, `states`.

### 28.3. Parsed debug

Split-файлы для удобного чтения:

```text
parsed/debug/log.meta.json
parsed/debug/log.markers.json
parsed/debug/log.init.json
parsed/debug/log.main.json
parsed/debug/log.state.0000-0249.json
parsed/debug/log.state.0250-0383.json
parsed/debug/log.debug.json
```

Правила разбиения:

- `meta`
  - информация о replay, игре, парсере и логгере;
- `markers`
  - только маркеры из `header`;
- `init`
  - только `frameIndex = 0`;
  - только события `eventId = 0, 1, 2, 3`;
- `main`
  - только `frameIndex >= 1`;
  - все события этих кадров;
- `state.*`
  - все `states`, разделённые на чанки по диапазонам `frameIndex`;
- `log.debug.json`
  - технический отчёт о parsing.

Пример `meta`:

```json
{
  "sourceFile": "log.txt",
  "parseMode": "raw",
  "mapName": "Altis",
  "missionName": "Operation Example",
  "replayTimestamp": "2026-05-10T18:30:00Z",
  "gameTime": {
    "year": 2035,
    "month": 6,
    "day": 12,
    "hour": 14,
    "minute": 45
  },
  "loggerVersion": "1.0.0",
  "counts": {
    "frames": 384,
    "initEvents": 162,
    "mainEvents": 269,
    "markers": 54,
    "totalStates": 37225,
    "stateChunkSize": 250,
    "stateChunks": 2
  },
  "timeline": {
    "firstFrameIndex": 0,
    "firstFrameTimeSec": 0,
    "lastFrameIndex": 383,
    "lastFrameTimeSec": 1924
  }
}
```

Пример `markers`:

```json
{
  "headerMarkers": []
}
```

Пример `init`:

```json
{
  "frames": [
    {
      "frameIndex": 0,
      "timeSec": 0,
      "events": [
        {
          "eventId": 1,
          "entityId": 101
        }
      ]
    }
  ]
}
```

Пример `main`:

```json
{
  "frames": [
    {
      "frameIndex": 32,
      "timeSec": 161,
      "events": [
        {
          "eventId": 5,
          "eventTime": 159,
          "sourceId": 101,
          "targetId": 205
        }
      ]
    }
  ]
}
```

Пример `state.*`:

```json
{
  "frameRange": {
    "start": 0,
    "end": 249
  },
  "frames": [
    {
      "frameIndex": 0,
      "timeSec": 0,
      "states": [
        {
          "entityId": 101,
          "x": 3450.5,
          "y": 6210.2,
          "z": 0,
          "dir": 180,
          "stateValue": null,
          "linkedEntityId": null
        }
      ]
    }
  ]
}
```

### 28.4. Normalized full

Каноническая truth-версия replay:

```text
normalized/full/log.normalized.json
```

Содержит:

- `schemaVersion`;
- `revision`;
- `source`;
- `header`;
- `entities`;
- `players`;
- `playerSessions`;
- `reviewCases`;
- `frames`.

### 28.5. Normalized debug

Split-файлы для быстрого просмотра normalized:

```text
normalized/debug/log.meta.json
normalized/debug/log.markers.json
normalized/debug/log.init.json
normalized/debug/log.main.json
normalized/debug/log.state.0000-0249.json
normalized/debug/log.state.0250-0383.json
normalized/debug/log.normalized.debug.json
```

Правила разбиения такие же, как у `parsed/debug`:

- `meta`
  - информация о replay, игре, нормализаторе и логгере;
- `markers`
  - только маркеры из `header`;
- `init`
  - только `frameIndex = 0`;
  - только события `eventId = 0, 1, 2, 3`;
- `main`
  - только `frameIndex >= 1`;
  - все события этих кадров;
- `state.*`
  - все `states`, разделённые на чанки по диапазонам `frameIndex`;
- `log.normalized.debug.json`
  - технический отчёт о normalizing.

Дополнение для `normalized`:

- replay-visible аномальные события не удаляются;
- `eventId = 3` может быть сохранён как `identityChanged` даже при пустом `steamId64`;
- спорные случаи выносятся в `reviewCases`;
- боевые события в таких случаях должны иметь attribution со статусом `statsCountable: false`, пока кейс не разрешён.

## 29. Практический пример чтения кадра

Исходный кадр:

```json
[
  120.5,
  [
    [5, 120.5, 101, 205, "rhs_weap_m4a1", "rhs_mag_30Rnd", 45.2, 0.2, false, "bullet", 101]
  ],
  [101, 1000, 2000, 0, 90],
  [205, 1050, 2020, 0, 270, 0.8]
]
```

Читается так:

- время кадра: `120.5` секунд;
- в кадре одно событие;
- событие `5` означает попадание или урон;
- источник действия: объект `101`;
- цель: объект `205`;
- оружие: `rhs_weap_m4a1`;
- дистанция: `45.2`;
- значение урона: `0.2`;
- объект `101` находится на координатах `[1000, 2000, 0]` и смотрит на `90` градусов;
- объект `205` находится на координатах `[1050, 2020, 0]`, смотрит на `270` градусов и имеет дополнительное состояние `0.8`.

## 30. Краткая шпаргалка

```text
log[0] = header
log[1..N] = frames

header[0] = mapName
header[1] = missionName
header[2] = replayTimestamp
header[3] = [year, month, day, hour, minute]
header[4] = loggerVersion
header[5] = initialMarkers

frame[0] = timeSec
frame[1] = events
frame[2..N] = entity states

state[0] = entityId
state[1] = x
state[2] = y
state[3] = z
state[4] = dir
state[5] = optional stateValue
state[6] = optional linkedEntityId

marker[0] = markerId
marker[1] = shape
marker[2] = icon
marker[3] = brush
marker[4] = color
marker[5] = [x, y, z]
marker[6] = [x, y]
marker[7] = dir
marker[8] = text
marker[9] = alpha

event[0] = eventId
```

## 31. Таблица типов событий

| Event ID | Назначение | Краткий формат |
|---:|---|---|
| `0` | Сообщение | `[0, message]` |
| `1` | Регистрация юнита | `[1, entityId, initialName, unitClassname, sideId, unitType, group, slot, owner]` |
| `2` | Регистрация техники | Legacy: `[2, entityId, vehicleClassname, vehicleType, owner]`; Expanded: `[2, entityId, vehicleName, vehicleClassname, vehicleType, owner]` |
| `3` | Изменение имени / SteamID | `[3, entityId, oldName, newName, steamId64]` |
| `4` | Убийство | Legacy: `[4, eventTime, killerId, victimId, weapon, magazine, distance]`; Expanded: `[4, eventTime, killerId, victimId, weapon, weaponClassname, ammoClass, distance]` |
| `5` | Попадание / урон | Legacy: `[5, eventTime, actorEntityId, targetId, weapon, magazine, distance, value, isUnconscientious, reasonOrAmmoClass, resolvedSourceEntityId]`; Expanded: `[5, eventTime, actorEntityId, targetId, weapon, weaponClassname, distance, value, isUnconscientious, reasonOrAmmoClass, resolvedSourceEntityId]` |
| `6` | Маркер | `[6, reservedArray, marker]` |
| `7` | Действие / статус | `[7, eventTime, sourceId, targetId, action, value, isUnconscientious, isPlayer]` |
| другое | Неизвестное событие | `[eventId, ...values]` |

## 32. Главное правило

Replay-лог нужно воспринимать как временной поток:

```text
header задаёт контекст миссии,
frames задают развитие replay во времени,
events объясняют, что произошло,
states показывают, где и в каком состоянии находились объекты.
```

Если приложение корректно умеет читать `entityId`, `timeSec`, `events` и `states`, оно уже может построить базовый replay-viewer.
