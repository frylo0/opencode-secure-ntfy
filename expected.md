# Опции ntfy: спецификация

Все ключи ниже живут в `options.ntfy` у записи плагина в `opencode.jsonc`.
Значения по умолчанию повторяют поведение плагина; без блока `ntfy` push
выключен.

## Полный конфиг

Показаны все ключи с дефолтными значениями. `server` / `topic` заданы во всех
трёх видах только для демонстрации приоритета — рабочий конфиг оставляет один.

```json
{
  "package": "./plugins/opencode-secure-ntfy",
  "options": {
    "ntfy": {
      "server": "https://ntfy.frylo.ru",
      "serverFile": "./secrets/ntfy-server.txt",
      "serverEnv": "NTFY_SERVER",

      "topic": "oc-lnv",
      "topicFile": "./secrets/ntfy-topic.txt",
      "topicEnv": "NTFY_TOPIC",

      "basicAuth": "user:password",
      "basicAuthFile": "./secrets/ntfy-auth.txt",
      "basicAuthEnv": "NTFY_AUTH",
      "tokenEnv": "OPENCODE_NOTIFY_TOKEN",

      "send": {
        "questionText": "{full}",
        "questionBtns": true,
        "permissionText": "{full}",
        "permissionBtns": true,
        "idleText": "{full}",
        "failText": "{full}",
        "title": "{session}",

        "events": {
          "idle": true,
          "fail": true,
          "question": true,
          "permission": true
        },

        "redact": {
          "presets": {},
          "patterns": {}
        },

        "projects": {
          "exclude": [],
          "include": ["*"]
        }
      },

      "click": true,
      "maxMessageBytes": 3800
    }
  }
}
```

`send` — уровень вложенности. `server*`, `topic*`, `basicAuth*`, `tokenEnv`,
`click`, `maxMessageBytes` лежат прямо в `ntfy`.

## Служебные значения

`{full}`, `{session}`, `{project}` — литеральные строки. Совпадение точное,
с учётом регистра: `"full"`, `"{FULL}"`, `"{ full }"` — обычный текст.

## Тексты: `questionText`, `permissionText`, `idleText`, `failText`

| Значение            | Тело пуша                                 |
| ------------------- | ----------------------------------------- |
| `"{full}"`          | содержимое события (см. ниже)             |
| любая другая строка | ровно эта строка, без содержимого события |
| `false`             | тело не показывается — только `Title`     |

`false` не выключает событие: пуш уходит с одним заголовком. ntfy заменяет
пустое тело на текст `triggered`, поэтому вместо пустой строки отправляется
невидимый zero-width space — на телефоне виден только `Title`. Если и
`title` пустой/`false` — отправлять нечего, пуш пропускается.

Содержимое `{full}`:

- `questionText` — последний ответ агента (до 400 байт), текст вопроса и
  варианты ответа; при `questionBtns: true` добавляется подсказка «как
  ответить»;
- `permissionText` — последний ответ агента (до 400 байт), имя разрешения и
  patterns; при `permissionBtns: true` добавляется подсказка «как ответить»;
- `idleText` — последний ответ агента в сессии;
- `failText` — `Session failed: <error.message>`; при отсутствии ошибки —
  `Session failed`.

Содержимое `{full}` обрезается по `maxMessageBytes` (байты, не символы).

### Режимы вопросов и пермишенов

| Намерение                            | `*Text`     | `*Btns` |
| ------------------------------------ | ----------- | ------- |
| содержимое + ответ с телефона        | `"{full}"`  | `true`  |
| содержимое, ответ только в TUI       | `"{full}"`  | `false` |
| «возник вопрос» / «нужно разрешение» | своя строка | `false` |
| только заголовок                     | `false`     | `false` |

## Кнопки: `questionBtns`, `permissionBtns`

- `true` — создаётся pending-запрос, в пуш ставятся кнопки, `Click` на
  web-view reply-топика, работает поллинг ответов;
- `false` — ни кнопок, ни `Click`, ни поллинга; ответ только в TUI.

Подписи кнопок всегда реальные, без заменителей вида `Option 1`:

- пермишены: `Approve once`, `Always` (если применимо), `Reject`;
- вопросы: реальные лейблы опций, максимум три (ограничение ntfy).

Следствие: при `questionText: false` и `questionBtns: true` тело пустое
(виден только `Title`), но лейблы опций уходят в заголовке `Actions`. Это
ожидаемо — кнопки либо смысловые, либо их нет.

## `title`

| Значение            | `Title`                                                              |
| ------------------- | -------------------------------------------------------------------- |
| `"{session}"`       | название сессии → `opencode`                                         |
| `"{project}"`       | basename `session.location.directory` → название сессии → `opencode` |
| любая другая строка | ровно эта строка                                                     |
| `false`             | заголовок не ставится                                                |

Basename: `/home/u/Code/work/wb/projectName-supplier` → `projectName-supplier`. Если basename
пустой (корень `/`) или сессия не найдена в `session.list()`, работает
следующий источник цепочки. Тот же `title` применяется к подтверждениям
reply-канала («Approved bash (once)», «Answered: …»).

Название новой сессии OpenCode генерирует асинхронно, уже после создания.
Push для `{session}`/`{project}` перепроверяет его перед публикацией (до 4 с);
если названия так и нет — остаётся `opencode`.

## `events`

| Ключ         | Событие                                                         |
| ------------ | --------------------------------------------------------------- |
| `idle`       | `session.execution.succeeded` / `session.execution.interrupted` |
| `fail`       | `session.execution.failed`                                      |
| `question`   | `form.created` (`question.asked`)                               |
| `permission` | `permission.asked`                                              |

`false` — пуш по этому событию не отправляется вообще. `events` —
единственный выключатель события целиком; `*Text: false` оставляет пуш с
одним заголовком.

## `redact`

`presets` и `patterns` — объекты «что заменяем → на что заменяем». Ключ
`presets` — имя пресета, ключ `patterns` — регулярка в синтаксисе JS-литерала,
значение — строка замены.

```json
"redact": {
  "presets": {
    "tokens": "[token]",
    "emails": "[email]",
    "urls": "[url]",
    "abs-paths": "[path]"
  },
  "patterns": {
    "/sk-[A-Za-z0-9_-]{16,}/": "[key]",
    "/Bearer\\s+\\S+/i": "Bearer [redacted]",
    "/-----BEGIN [A-Z ]+PRIVATE KEY-----[\\s\\S]*?-----END [A-Z ]+PRIVATE KEY-----/": "[private-key]"
  }
}
```

Формат ключа `patterns`: `/регулярка/флаги`, закрывающий `/` обязателен,
флаги опциональны.

- `/abc/` — без флагов;
- `/abc/i` — без учёта регистра;
- `abc` (без слэшей) — невалидный ключ, предупреждение при старте, правило
  пропускается;
- экранированный слэш внутри регулярки — `\/`, как в JS;
- допустимые флаги: `i`, `m`, `s`, `u`, `g`; `g` действует всегда;
- `y` не поддерживается — предупреждение, правило пропускается;
- пустая регулярка `//` — предупреждение, правило пропускается;
- битый regex — предупреждение при старте, правило пропускается, остальные
  работают; падения нет.

Остальные правила:

- применяется к `Title`, телу и подписям кнопок;
- порядок: сначала `presets`, затем `patterns`; внутри объекта — в порядке
  записи;
- отсутствующий блок или пустой объект — выключено;
- неизвестное имя пресета — предупреждение при старте, запись пропускается;
- значения пресетов — литеральные строки, `$` в них не подставляется;
- в `patterns` значение работает как замена в `String.replace`: доступны
  `$1`, `$&` и остальные подстановки;
- redact выполняется до обрезки по `maxMessageBytes`.

Пресеты:

| Ключ        | Что матчит                                   |
| ----------- | -------------------------------------------- |
| `tokens`    | `sk-…`, `ghp_…`, `tk_…`, `AKIA…`, `Bearer …` |
| `emails`    | адреса почты                                 |
| `urls`      | `http://`, `https://` ссылки                 |
| `abs-paths` | абсолютные пути файловой системы             |

## `projects`

```json
"projects": {
  "exclude": ["*/personal/*", "*/secrets/*"],
  "include": ["*"]
}
```

- матч по абсолютному `session.location.directory`;
- `*` — любое количество любых символов;
- `include` по умолчанию `["*"]`;
- `exclude` приоритетнее: `allowed = matches(include) && !matches(exclude)`;
- отфильтрованная сессия не пушится вообще;
- неизвестный `location` (сессия не найдена) фильтром не отсекается.

## `server*` и `topic*`

Приоритет как у `basicAuth`: inline → `File` → `Env`.

- `server` / `serverFile` / `serverEnv`, `topic` / `topicFile` / `topicEnv`;
- файл: `~/…` от домашнего каталога, абсолютный как есть, относительный — от
  глобального конфиг-каталога OpenCode;
- содержимое файла тримится, берётся как есть (одна строка);
- настроенный, но нечитаемый/пустой файл — предупреждение при старте и
  отключение ntfy; тихого отката на `Env` нет;
- пустой `topic` или невалидное имя топика — ntfy отключён с предупреждением.

## Без изменений

- `click: true` — в пуш ставится `Click` на web-view reply-топика (тап →
  набор текста). `false` — только кнопки. Ключ не действует при `*Btns: false`.
- `maxMessageBytes: 3800` — кап тела после redact.

## Порядок сборки пуша

1. `events.<type>` — событие выключено, пуш не отправляется.
2. `projects` — сессия отфильтрована, пуш не отправляется.
3. Собрать `title` и тело по `*Text`.
4. `redact` (title, тело, подписи кнопок).
5. Обрезать тело по `maxMessageBytes`.
6. Если заголовок пуст и тело пусто — пуш не отправляется. Если тело пусто,
   а заголовок есть — вместо тела уходит zero-width space, чтобы ntfy не
   подставил `triggered`.
7. Если `*Btns: true` → pending-запрос, кнопки, `Click`.
8. Публикация.

## Крайние случаи

- `questionText: false`, `questionBtns: true`: виден только `Title`, кнопки с
  реальными лейблами, ответ с телефона работает.
- `questionText: false`, `questionBtns: false`: пуш с одним `Title`.
- `title: false`, `questionText: false`: пуша нет.
- `idleText: "{full}"` при пустом ответе агента: пуш с одним `Title`.
- `failText: "{full}"` без `error.message`: тело `Session failed`.
- Закрытая сессия/сессия вне `session.list()`: `{project}` откатывается на
  название сессии.
