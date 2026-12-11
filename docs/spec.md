# ТЗ: @redkern/node-red-flow-atlas

Статус: специфікація релізу 1.0.0 (2026-12-08, Yehor Roshcha). Формат як у ТЗ інших палітр redkern: кожна вимога має спосіб перевірки,
`npm run verify:requirements` звіряє прямі посилання на `ATL-*` поза специфікацією та попереджає про відсутні.
Наявність посилання сама по собі не підтверджує реалізацію або проходження вимоги.

## 1. Мета

Карта залежностей флоу Node-RED: які ресурси (Kafka topics, Redis-ключі і streams, Snowflake-таблиці, HTTP-маршрути,
env, context) використовує кожен tab і хто ще використовує той самий ресурс. Карта генерується на інстансі після
кожного deploy, лежить у проєкті поруч із `flows.json` і потрапляє в Git тим самим комітом, що й зміна флоу.

Питання, на які відповідає карта:

- хто пише в ресурс X і хто з нього читає;
- що зачепить зміна topic, таблиці, ключа або env;
- що споживає і що віддає tab;
- які tabs пов'язані через `global` context або link-ноди;
- що змінив коміт на рівні ресурсів (diff `atlas.json` поруч із diff `src/` від splitter-а).

Масштаб: 4 типи інстансів, найбільший має 180 tabs.

## 2. Рішення

- Один аналізатор у рантаймі Node.js. Editor і CLI використовують той самий код, другої реалізації в браузері немає.
- Аналіз статичний: флоу не виконуються, хуків рантайму немає, payload повідомлень не читається.
- Describers знаходяться автоматично, без реєстру в коді atlas: палітра оголошує свій describer полем `redkern.atlas`
  у `package.json` (розділ 6.2). Той самий механізм працює в рантаймі і в CLI, тож обидва дають однакові байти.
- Сторонні палітри поступово переходять в екосистему redkern. На перехідний період вони покриваються описами в
  проєкті (`.config.redkern-atlas.json`), чернетки яких генерує `redkern-atlas suggest`, і евристикою з позначкою
  `inferred` (розділ 6.3). Для кожної ноди у виході видно джерело опису.
- Пише лише інстанс із роллю `master`, як splitter. Atlas нічого не комітить: коміт робиться через Node-RED Projects.

## 3. Неймінг

| Що | Значення |
| --- | --- |
| npm / GitHub | `@redkern/node-red-flow-atlas` / `redkern/node-red-flow-atlas` |
| Тип пакета | Node-RED plugin (runtime + editor), node types не реєструє |
| ID плагіна | `redkern-flow-atlas` |
| Env | `REDKERN_ATLAS_ENABLED`, `REDKERN_ATLAS_ROLE`, `REDKERN_ATLAS_INSTANCE`, `REDKERN_ATLAS_DIR` |
| Логи | `[redkern:atlas]` |
| Вимоги | `ATL-*` |
| CLI | `redkern-atlas` |

Node.js ^22, ^24 or >=26; Node-RED >= 4.1.0 < 6.0.0. Перший продакшн-реліз 1.0.0.

## 4. Налаштування

Env має пріоритет над settings.js (конвенція kit), порожні значення пропускаються.

| Env | Дефолт | Зміст |
| --- | --- | --- |
| `REDKERN_ATLAS_ENABLED` | `true` | Вимикає плагін без зміни образу |
| `REDKERN_ATLAS_ROLE` | `worker` | Лише `master` пише файли; `worker` нічого не пише і не аналізує |
| `REDKERN_ATLAS_INSTANCE` | порожньо | Ім'я типу інстансу в `atlas.json` (обов'язкове для `master`) |
| `REDKERN_ATLAS_DIR` | `atlas` | Тека відносно каталогу проєкту (поруч із `flows.json`) |
| `REDKERN_ATLAS_INFER` | `true` | Евристика для нод без describer-а (розділ 6.3.4) |
| `REDKERN_ATLAS_PROJECT_JS` | `true` | JS-describers із репозиторію проєкту (ATL-EXT-3) |

- ATL-CFG-1. Без `REDKERN_ATLAS_ROLE=master` плагін не аналізує і не пише нічого; sidebar показує роль.
  *Перевірка:* integration.
- ATL-CFG-2. `master` без `REDKERN_ATLAS_INSTANCE` або з невалідним значенням (не `^[a-z0-9][a-z0-9-]{0,62}$`) не пише,
  `error` у лозі `ATLAS_INSTANCE_REQUIRED`. *Перевірка:* unit.
- ATL-CFG-3. `REDKERN_ATLAS_DIR` не може вказувати всередину теки splitter-а (`destinationFolder` з
  `.config.redkern-splitter.json`, дефолт `src`) і за межі проєкту; інакше плагін не пише, `error`
  `ATLAS_DIR_CONFLICT`. Причина: файли в `src/` splitter вважає дрейфом. *Перевірка:* unit.

## 5. Модель

Граф із вузлів і ребер:

- вузли: `flow` (tab), `subflow`, `resource { kind, name, connection?, dynamic, expr? }`;
- ребра: `reads`, `writes`, `consumes`, `produces`, `calls`, `serves`, `links`, `uses-env`, `uses-context`,
  кожне з посиланням на ID ноди і tab.

Типи ресурсів (`kind`): `kafka-topic`, `kafka-group`, `schema-subject`, `redis-key`, `redis-stream`, `redis-group`,
`redis-channel`, `snowflake-table`, `mongo-collection`, `http-route`, `http-host`, `env`, `context-global`, `context-flow`, `link`,
`schedule`, `job-queue`, `journey`, `metric`, `flag`, `lib`.
Вбудовані contrib-описи також використовують `sql-table` і `mail-server`.

- ATL-MOD-1. Якщо значення ресурсу задане з `msg`, `flow`, `global` або обчислюється в коді, ресурс позначається
  `dynamic: true` з виразом у `expr`, а `name` дорівнює `*`. *Перевірка:* unit.
- ATL-MOD-2. Для нод усередині subflow ребро записується на шаблон subflow; окремо фіксується, у яких tabs стоять
  його екземпляри, тож пошук по ресурсу показує і subflow, і tabs. *Перевірка:* unit.
- ATL-MOD-3. `connection` ідентифікує кластер чи сервер ресурсу (хост брокера, Redis, Mongo, акаунт Snowflake без
  облікових даних), щоб однакові імена на різних кластерах не склеювались у `merge`. Береться з config-ноди
  describer-ом; без неї поле відсутнє. *Перевірка:* unit.
- ATL-MOD-4. Кожне ребро несе `source`: `palette`, `project`, `builtin` або `inferred` (розділ 6.4). *Перевірка:* unit.

## 6. Описи нод (describers)

### 6.1. Core

- ATL-CORE-1. `http in`: `serves http-route` (метод і шлях). `http request`: `calls http-host` (лише схема і хост,
  без шляху і query). *Перевірка:* unit.
- ATL-CORE-2. `link out`/`link in`/`link call`: ребра `links` між tabs; link-out без цілі дає попередження.
  *Перевірка:* unit.
- ATL-CORE-3. `change`, `switch`, `inject` і TypedInput інших нод: `uses-context` для `flow`/`global` (читання чи
  запис за дією ноди), `uses-env` для `env` і плейсхолдерів `${VAR}` у будь-якому рядковому полі. *Перевірка:* unit.
- ATL-CORE-4. `inject` з repeat або cron: ресурс `schedule` з виразом. *Перевірка:* unit.
- ATL-CORE-5. `function`: AST-розбір (`acorn`) коду `func`, `initialize`, `finalize` для `global.get/set/keys`,
  `flow.get/set/keys`, `env.get`, плюс `libs` ноди як `lib`. Ключ-літерал дає конкретний ресурс, інший вираз дає
  `dynamic`. Синтаксична помилка в коді не ламає аналіз: нода отримує позначку `unparsed`. *Перевірка:* unit.
- ATL-CORE-6. `catch`, `status`, `complete` зі scope: ребро на ноди, які вони охоплюють, у звіті tab-а.
  *Перевірка:* unit.

### 6.2. Палітри: автопошук через `package.json`

Палітра оголошує describer декларативно, без виконання коду при старті:

```json
"redkern": { "atlas": "./lib/atlas.js" }
```

Модуль експортує `{ version: 1, types: ['redkern-redis', ...], describe(node, ctx) }`. `describe` це чиста функція
без залежності від `RED`: отримує ноду і `ctx.getNode(id)` для config-нод, повертає масив
`{ kind, name, edge, connection?, dynamic?, expr? }`.

- ATL-RK-1. Рантайм зіставляє тип ноди з модулем через реєстр Node-RED (API реєстру або `.config.nodes.json` у
  userDir, рішення за spike, розділ 15), читає `package.json` модуля і завантажує `redkern.atlas`. *Перевірка:*
  integration на NR 4.1 і 5.x.
- ATL-RK-2. CLI проходить `node_modules/*/package.json` (і scoped-пакети) у каталозі проєкту після `npm ci` і шукає те
  саме поле. Без встановлених залежностей CLI завершується з помилкою `ATLAS_DEPS_MISSING`, а не мовчки дає неповну
  карту. *Перевірка:* unit.
- ATL-RK-3. Помилка завантаження модуля, невідома `version`, виняток або невалідний результат `describe` дають
  `warnOnce` і перехід до наступного джерела за пріоритетом (розділ 6.4) для цієї ноди. *Перевірка:* unit.
- ATL-RK-4. Вбудовані describers для redkern-палітр (redis, kafka, snowflake, gateway, scheduler, jobs, journey,
  flow-control, prometheus, declension) лишаються як fallback для версій палітр без поля `redkern.atlas`.
  *Перевірка:* unit на кожну палітру.
- ATL-RK-5. Snowflake: таблиці з SQL через розбір `FROM`, `JOIN`, `INSERT INTO`, `UPDATE`, `MERGE INTO`, `COPY INTO`
  (`reads`/`writes`); текст запиту у вихід не потрапляє. Парсер експортується з atlas (`@redkern/node-red-flow-atlas/sql`)
  для describers палітр і проєктів. *Перевірка:* unit на наборі запитів із продових флоу.
- ATL-RK-6. Вимога в стандарт kit (`standard.md`): кожна redkern-палітра постачає `lib/atlas.js` і поле
  `redkern.atlas`; перевірка в `check:pack` палітри. *Перевірка:* поза цим пакетом.

### 6.3. Сторонні палітри

#### 6.3.1. Декларативні описи в проєкті

Файл `.config.redkern-atlas.json` поруч із `flows.json`, у Git, проходить рев'ю разом із флоу:

```json
{
  "describers": {
    "mongodb4": {
      "resources": [
        {
          "kind": "mongo-collection",
          "nameFrom": "collection",
          "edgeFrom": { "field": "operation", "map": { "find": "reads", "aggregate": "reads", "insertOne": "writes", "updateMany": "writes" }, "default": "uses" }
        }
      ],
      "connectionFrom": { "configNode": "connection", "field": "uri", "keep": "host" }
    }
  }
}
```

- ATL-EXT-1. Ключ це тип ноди. `nameFrom` бере значення з поля ноди; TypedInput не-`str` дає `dynamic`.
  `edgeFrom` задає ребро мапою за значенням іншого поля з `default`; без нього ребро фіксоване (`edge`).
  `connectionFrom` бере поле config-ноди; `keep: "host"` залишає лише хост, userinfo і query відкидаються.
  *Перевірка:* unit.
- ATL-EXT-2. Файл валідується JSON Schema з пакета (`schema/config.schema.json`); невалідний файл не зупиняє аналіз,
  дає `error` `ATLAS_CONFIG_INVALID` і ігнорування лише невалідних записів. *Перевірка:* unit.
- ATL-EXT-3. Для складних випадків: JS-describer у `<REDKERN_ATLAS_DIR>/describers/<тип>.js` з тим самим контрактом,
  що й у палітр. Це код у репозиторії проєкту, який виконується на master: README вимагає рев'ю, як для коду в флоу.
  Вимикається `REDKERN_ATLAS_PROJECT_JS=false`. *Перевірка:* unit, README.
- ATL-EXT-4. Якщо опис у проєкті перекриває describer палітри (палітра переїхала в redkern), у `warnings` з'являється
  `PROJECT_OVERRIDES_PALETTE`, щоб опис у проєкті видалили. *Перевірка:* unit.

#### 6.3.2. `redkern-atlas suggest`

- ATL-SUG-1. Для типів нод без describer-а CLI збирає реально заповнені поля і зразки значень (без секретів, за
  правилами ATL-OUT-4) і генерує чернетку записів для `.config.redkern-atlas.json` за евристикою 6.3.4. Вихід у
  окремий файл `atlas/suggested.config.json`, наявний `.config` не змінюється. *Перевірка:* unit.
- ATL-SUG-2. Кожен запропонований запис має коментар-поле `_evidence`: кількість нод, tabs, поля-сигнали. Розробник
  переносить запис у `.config` вручну, `_evidence` при цьому ігнорується валідатором. *Перевірка:* unit.

#### 6.3.3. Вбудовані описи contrib-палітр

- ATL-BI-1. Пакет містить describers для поширених contrib-палітр (mongodb, mysql, postgres, email, поширені kafka- і
  redis-палітри); нові додаються через PR за тим самим контрактом. Список і версії у README. *Перевірка:* unit на
  кожен describer.

#### 6.3.4. Евристика

- ATL-INF-1. Для нод без жодного describer-а (при `REDKERN_ATLAS_INFER=true`) ресурс виводиться з пари сигналів: назва
  поля ноди і тип її config-ноди.

| Поле ноди | Тип config-ноди містить | Висновок |
| --- | --- | --- |
| `topic`, `topics` | `kafka` | `kafka-topic` |
| `key`, `stream`, `channel` | `redis` | `redis-key`, `redis-stream`, `redis-channel` |
| `collection` | `mongo` | `mongo-collection` |
| `table`, `query`, `sql` | `snowflake`, `sql`, `postgres`, `mysql` | таблиці через SQL-парсер (ATL-RK-5) |
| `url`, `host`, `endpoint` | будь-який | `http-host` |

  *Перевірка:* unit на кожен рядок.
- ATL-INF-2. Напрямок для евристики завжди `uses`; ребро має `source: "inferred"`. *Перевірка:* unit.
- ATL-INF-3. Поле без парного сигналу (наприклад `topic` без config-ноди Kafka) ресурсу не дає: краще пропуск, ніж
  хибне ребро. Виняток: `url`/`host`/`endpoint`. *Перевірка:* unit.
- ATL-INF-4. Коли для типу з'являється describer з вищим пріоритетом, `inferred`-ребра цього типу зникають на
  наступному проході. *Перевірка:* integration.

### 6.4. Пріоритет і покриття

- ATL-SRC-1. Для кожного типу ноди використовується одне джерело, перше доступне: `palette` (поле в `package.json`) →
  `project` (`.config.redkern-atlas.json`, потім `describers/*.js`) → `builtin` (redkern fallback і contrib) →
  `inferred` → `undescribed`. *Перевірка:* unit.
- ATL-UNK-1. Ноди без жодного джерела потрапляють у `undescribed` (тип, кількість, tabs). *Перевірка:* unit.
- ATL-COV-1. `atlas.json` і `ATLAS.md` містять покриття: частку нод за кожним джерелом і окремо дві цифри: точно описані
  (`palette` + `project` + `builtin`) і описані хоча б евристично. Перелік сторонніх типів із кількістю нод є планом
  заміни на redkern-палітри. *Перевірка:* unit.

## 7. Вихідні файли

У теці `REDKERN_ATLAS_DIR` проєкту:

| Файл | Зміст |
| --- | --- |
| `atlas.json` | Повний граф: `schemaVersion`, `instance`, `flows`, `subflows`, `resources`, `edges`, `undescribed`, `warnings` |
| `ATLAS.md` | Людський звіт: таблиця tabs → ресурси, таблиця ресурс → tabs і ноди, попередження, покриття |

- ATL-OUT-1. Детермінованість: ті самі флоу дають ті самі байти. Жодних міток часу, хоста чи користувача у файлах;
  масиви відсортовані за стабільним ключем; JSON з відступом 2 пробіли, LF, фінальний перенос рядка. *Перевірка:* unit
  (двічі той самий вхід, повна перестановка порядку нод на вході).
- ATL-OUT-2. Перейменування tab змінює лише рядки цього tab-а, а не весь файл (ключі за ID, назва як поле).
  *Перевірка:* unit (diff після перейменування).
- ATL-OUT-3. Запис атомарний (тимчасовий файл і `rename`); файл перезаписується лише при зміні хеша вмісту, тож
  deploy без зміни ресурсів не змінює `git status`. *Перевірка:* integration.
- ATL-OUT-4. Секрети не потрапляють у вихід: credentials не читаються, query-рядки і userinfo URL відкидаються,
  SQL і код functions не копіюються, лише імена ресурсів. *Перевірка:* unit з фікстурою, що містить токен у URL.
- ATL-OUT-5. `atlas.json` має JSON Schema в пакеті (`schema/atlas.schema.json`); `schemaVersion` росте лише при
  несумісній зміні. *Перевірка:* валідація виходу схемою в тестах.

## 8. Рантайм

- ATL-RT-1. Тригер: `flows:started`. Обробник лише ставить задачу в чергу; серія deploy-ів згортається в один поточний
  і один очікуваний прохід. *Перевірка:* integration.
- ATL-RT-2. Вхід: запущені флоу з рантайму, а не `src/` і не `flows.json` на диску. *Перевірка:* integration.
- ATL-RT-3. Аналіз не блокує event loop довше ніж на 20 мс поспіль (розбиття на частини через `setImmediate`);
  повний прохід для 180 tabs укладається в 2 с на bench-фікстурі. *Перевірка:* bench.
- ATL-RT-4. Будь-яка помилка аналізу чи запису не впливає на флоу: `error` у лозі, статус у sidebar, попередні файли
  лишаються як були. *Перевірка:* integration з інжекцією помилки.
- ATL-RT-5. Sidebar показує стан `Analyzing` / `Complete` / `Error`, щоб коміт через Projects не захопив половину
  проходу (та сама практика, що й у splitter). *Перевірка:* рев'ю в редакторі.

## 9. Editor

- ATL-UI-1. Вкладка sidebar «Atlas» (`RED.sidebar.addTab`): пошук ресурсу за назвою і типом; для ресурсу список
  tabs і нод з ребром; клік відкриває ноду (`RED.view.reveal`). *Перевірка:* `check:editor`, рев'ю.
- ATL-UI-2. Режим «цей tab»: ресурси активного tab-а, згруповані за `kind` і ребром, а також tabs, з якими він
  поділяє ресурси. *Перевірка:* рев'ю.
- ATL-UI-3. Дані приходять з admin-роуту `GET /redkern/atlas` з правом `redkern.atlas.read` (через kit). Роут віддає
  останній результат аналізу з пам'яті, на `worker` відповідає 409 `ATLAS_NOT_MASTER`. *Перевірка:* integration.
- ATL-UI-4. Якщо в редакторі є незадеплоєні зміни, sidebar показує банер «карта відповідає задеплоєному стану».
  *Перевірка:* рев'ю.
- ATL-UI-5. Вигляд за дизайн-кодом екосистеми; рядки інтерфейсу в англомовному message catalog (en-US). *Перевірка:*
  `check:editor`, рев'ю.

## 10. CLI

- ATL-CLI-1. `redkern-atlas build <projectDir>` будує ті самі `atlas.json` і `ATLAS.md` з `flows.json` (той самий код,
  що й рантайм; describers знаходяться за ATL-RK-2, описи проєкту з `.config.redkern-atlas.json`). *Перевірка:* unit
  (рантайм і CLI дають однакові байти).
- ATL-CLI-2. `redkern-atlas check <projectDir>` завершується з кодом 1, якщо закомічений atlas не відповідає
  `flows.json`; для CI-перевірки, що коміт не забув atlas. *Перевірка:* unit.
- ATL-CLI-3. `redkern-atlas diff <old.json> <new.json>` виводить зміни на рівні ресурсів і ребер (додано запис у topic,
  прибрано читання таблиці). *Перевірка:* unit.
- ATL-CLI-4. `redkern-atlas merge <atlas.json>...` об'єднує карти 4 типів інстансів у платформну карту (JSON і MD):
  ресурс (з урахуванням `connection`) → інстанси → tabs; окремо ресурси, які один інстанс пише, а інший читає. *Перевірка:* unit.
- ATL-CLI-5. `redkern-atlas suggest <projectDir>` за ATL-SUG-1, ATL-SUG-2. *Перевірка:* unit.

## 11. Попередження

Інформаційні, нічого не блокують, у `warnings` і `ATLAS.md`:

- ATL-WARN-1. link-out без цілі; link-in без джерела.
- ATL-WARN-2. Ключ context пишеться, але не читається в межах інстансу, або навпаки (без `dynamic`).
- ATL-WARN-3. Дубль `http in` (метод і шлях).
- ATL-WARN-4. Зв'язок tabs через `global` context (список пар tabs із ключем).

*Перевірка:* unit на кожне правило.

## 12. Відповідність стандартам

- ATL-NR-1. Пакет відповідає правилам [Node-RED Creating Nodes](https://nodered.org/docs/creating-nodes/) за переліком
  KIT-NR-1..17 стандарту kit у частині, що стосується плагінів; `npx node-red-dev validate` у CI без помилок.
  Відступи фіксуються в розділі 15 з причиною (KIT-NR-17). *Перевірка:* CI.
- Код у `.html` в IIFE; `files`-whitelist; приклади в `examples/`.

## 13. Критерії приймання

1. Фікстура найбільшого інстансу (180 tabs): аналіз за 2 с; покриття точними і евристичними описами разом не менше
   95% нод, обидві цифри в звіті.
2. Deploy без зміни ресурсів не змінює файли; зміна topic у ноді kafka змінює рівно відповідні рядки `atlas.json`.
3. Перестановка порядку нод у `flows.json` не змінює байти виходу.
4. `worker` не пише нічого і відповідає 409 на admin-роут.
5. `REDKERN_ATLAS_DIR=src` дає `ATLAS_DIR_CONFLICT`, splitter не бачить дрейфу.
6. Токен у URL `http request` і SQL-текст не з'являються у виході.
7. `check` у CI падає, якщо `flows.json` змінено без оновлення atlas.
8. `merge` чотирьох карт показує ресурс, який пише один інстанс, а читає інший; однакові імена на різних `connection`
   не склеюються.
9. Палітра з полем `redkern.atlas`, встановлена після релізу atlas, з'являється в карті без зміни atlas; рантайм і CLI
   дають однакові байти.
10. Запис у `.config.redkern-atlas.json` перекриває евристику; describer палітри перекриває запис проєкту з
    попередженням `PROJECT_OVERRIDES_PALETTE`.
11. `suggest` на копії продових флоу дає чернетки для всіх сторонніх типів із сигналами.

Критерії 1-7, 9, 10 покриті автотестами; 1, 8 і 11 додатково на копіях продових флоу 4 інстансів (етап rc.1).

## 14. Етапи

| Версія | Обсяг |
| --- | --- |
| 1.0.0-alpha.1 | модель, core describers, `function` через AST, CLI `build` |
| 1.0.0-alpha.2 | автопошук через `redkern.atlas`, вбудовані describers redkern, `.config.redkern-atlas.json`, евристика, рантайм-запис файлів, CLI `check`, `diff`, `suggest` |
| 1.0.0-beta.1 | sidebar, admin-роут, попередження |
| 1.0.0-rc.1 | `merge`, вбудовані contrib-describers, перевірка на копіях продових флоу 4 інстансів |
| 1.0.0 | продакшн-реліз |
| 1.1.0 | відстеження констант у межах tab (нода `change` ставить `msg.topic` перед kafka: ресурс стає конкретним), HTML-граф навколо обраного вузла |

## 15. Spike перед alpha.1

1. Як плагін у рантаймі надійно зіставляє тип ноди з модулем на NR 4.1 і 5.x: API реєстру, доступне плагіну, чи
   читання `.config.nodes.json`.
2. Чи доступні в рантаймі всі встановлені модулі для `require` з каталогу userDir (Projects, глобальна установка).
3. Як `npm ci` у CI для репозиторію проєкту вплине на час пайплайну; чи достатньо `--ignore-scripts`.

## 16. Відступи (KIT-NR-17)

- Admin-роут реалізовано як `GET /redkern/atlas/status`: kit 1.5.x вимагає непорожній статичний suffix.
  Право `redkern.atlas.read` та fail-closed поведінку kit збережено; безпечний alias кореневого роуту kit не надає.
- `node-red-dev validate` попереджає про відсутність node types у plugin-only пакеті та keyword `node-red`
  у prerelease. Валідацію Node-RED 4.1/5.x і production dependencies проходить.
- Запис двох файлів має staging і rollback при помилках, але не є транзакцією файлової системи при аварійній
  зупинці процесу чи для одночасного читача. Sidebar позначає Complete лише після завершення запису обох файлів.
- Рантайм ізолює повний прохід у worker thread замість лише `setImmediate`: це захищає event loop також від
  сторонніх синхронних describers. Прохід має timeout 30 с; bench вимірює також запуск worker і запис файлів.

## 17. Відкриті питання

1. Платформна карта з `merge`: де вона живе (окремий репозиторій чи генерується локально на запит)?
2. Чи вмикати `check` у CI всіх 4 репозиторіїв одразу, чи спершу в режимі попередження?
3. Ім'я `REDKERN_ATLAS_INSTANCE` для кожного з 4 типів: узгодити список.
