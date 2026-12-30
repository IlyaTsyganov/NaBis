# Сборка «На бис» 1.6.0

Пользовательские файлы, ключи и скачанные модели не входят в исходники. Готовые установочные файлы находятся в [релизах](https://github.com/IlyaTsyganov/NaBis/releases).

## Послоговая сверка

Для китайского, японского, корейского и песен с текстом латиницей можно отдельно установить [MMS-300M Forced Aligner INT8](https://huggingface.co/stxpan/mms-300m-fa-onnx-int8) от Meta AI в конвертации stxpan. Веса распространяются по [CC BY-NC 4.0](https://creativecommons.org/licenses/by-nc/4.0/) для некоммерческого использования. В сборки веса не входят.

Сохрани [mms_300m_fa_int8.onnx](https://huggingface.co/stxpan/mms-300m-fa-onnx-int8/resolve/0aab547834730318b4bcb41fad26df5ac07d7dc1/mms_300m_fa_int8.onnx) (364 МБ) в `~/.nabis/models` на Mac или `%USERPROFILE%\.nabis\models` на Windows. Если задана `NABIS_MODELS` или используется локальная папка `models` у исходников, положи файл туда. Программа сверяет SHA-256 `207154a4ba7f05e825c23455ea8df3fe3c98975773f9eddc41c421f1c003ff66` перед загрузкой через ONNX Runtime на CPU.

Для текста латиницей модель сначала проверяет несколько фрагментов длинной песни. Уже обработанные фрагменты используются повторно при полном проходе. Без файла остаётся прежняя сверка по вокалу. Сохранённые интервалы воспроизводятся без повторного анализа. Для автономной проверки служат `python -m unittest discover -s tests -p test_syllable_timing.py` и `node tests/parallel.cjs`.

## Windows x64

Для сборки нужен 64-разрядный CPython 3.11 или 3.12, компилятор C# из .NET Framework 4 и пакет Microsoft.Web.WebView2 версии 1.0.4314.35. По умолчанию сборщик ищет пакет в профиле NuGet. Через `WEBVIEW2_SDK` можно указать другую папку распакованного пакета с этим SDK.

Перед сборкой укажи в `NABIS_SEPARATOR_ASSETS` папку с локальными ресурсами разделения. По умолчанию используется `dist/NabyTune-Karaoke-Models/app`. В ней нужны следующие файлы и каталоги.

- В `weights` положи `Kim_Vocal_2.onnx`, `urktv-sep-fast-v2.onnx`, `mel-roformer.fp16.onnx`, `URKTV-LICENSE.txt` и `Mel-LICENSE.txt`. Сборщик сверяет SHA-256 всех трёх моделей.
- В `dml/onnxruntime` помести пакет ONNX Runtime DirectML для версии Python из сборки. Обработчик `NabyTune-Karaoke/separate.py` запускается отдельным процессом.

Создай чистое виртуальное окружение, установи в него только зависимости проекта и запусти сборку из корня репозитория.

```powershell
py -3.11 -m venv .venv
.\.venv\Scripts\python.exe -m pip install --only-binary=:all: -r requirements.txt
.\.venv\Scripts\python.exe tools\windows.py
```

Сборщик проверяет комплектный Python, FFmpeg, Node.js и запуск сервера с временной библиотекой. ZIP появится в `dist`. Для проверки окна распакуй архив и запусти `NaBis.exe --self-test` с отдельной временной папкой в `NABIS_HOME`. Останови другие копии «На бис» до самопроверки.

Для подготовки караоке из YouTube Music модуль `music_stream.py` получает метаданные гостевого сеанса и читает AAC по диапазонам байтов. Транспорт проверяется без сети в `tests/test_music_stream.py`. Тест `node tests/ready.cjs` проверяет выбор звукового режима на каждой платформе. Тест `node tests/paired.cjs` проверяет общий запуск, паузы и перемотку обеих дорожек на Mac.

Kim Vocal 2 и Mel-RoFormer используют DirectML в отдельном процессе. Если DirectML недоступен при создании сессии, сохраняется запуск на CPU. Веса, точность, размеры окон и перекрытия при этом не меняются. Верхняя панель использует перетаскиваемые области WebView2 и ограниченный канал команд управления окном; самопроверка также проверяет панель и правила выделения текста.

До открытия рабочего интерфейса Windows подготавливаются все десять инструментов, их материалы, геометрия, текстуры, полноразмерные поверхности, шрифт и звуковые сигналы. Во время запуска виден экран с названием приложения; кнопки управления окном доступны. `NaBis.exe --self-test` ждёт окончания подготовки и печатает `NABIS_STARTUP` с количеством инструментов и длительностью графической подготовки. Задержка первого использования не переносится на нажатие «Спеть».

Текущее состояние Windows и задачи переноса на MacBook описаны в [HANDOFF.md](HANDOFF.md). Готовый промпт для продолжения — [NEW_CHAT_PROMPT.md](NEW_CHAT_PROMPT.md).

## macOS на Apple Silicon

Нужны macOS 15+, инструменты разработчика Apple со Swift и переносимый Python 3.12 для ARM64. По умолчанию сборщик получает Python через uv. Существующую автономную установку python-build-standalone можно указать в `NABIS_PYTHON_ROOT`. Не указывай здесь системный Python или виртуальную среду.

- `bash tools/mac.sh --app` собирает локальный `dist/NaBis.app` с модельными файлами, запускает проверку сервера и окна с временной библиотекой и сравнивает работу Kim на синтетическом блоке.
- `bash tools/mac.sh --offline-app` использует готовый Python со всеми пакетами из `NABIS_PYTHON_ROOT` и файлы из `NABIS_SEPARATOR_ASSETS/weights`. Проверяет импорты, контрольные суммы и локальную подпись. Окно и замер Kim в этом режиме запускаются отдельно.
- `bash tools/mac.sh --bootstrap` собирает компактную версию `dist/NaBis.app` со встроенным Python. При первом открытии она устанавливает пакеты PyPI и три модели, сверяет SHA-256, запускает замер Kim и открывает окно. Интернет нужен при установке. Данные компонентов и диагностика хранятся в `~/Library/Application Support/NaBis`. При следующем запуске готовое окружение используется повторно. Сама сборка в этом режиме не подтверждает удачную установку.
- `bash tools/mac.sh --dmg` создаёт полный локальный образ с проверкой на смонтированном томе. Это режим по умолчанию. Подпись локальная, без нотариального заверения Apple.

Полная сборка берёт веса из `.work/assets/weights` или `$NABIS_SEPARATOR_ASSETS/weights`. При отсутствии файлов она загружает их из [UVR](https://github.com/TRvlvr/model_repo/releases/tag/all_public_uvr_models), [URKTV](https://huggingface.co/urktv/urktv-separation) и [audiojs](https://huggingface.co/audiojs/mel-roformer). Повреждённые файлы прерывают сборку. Для Fast и Mel в комплект включены уведомления MIT. Для Kim Vocal 2 отдельное разрешение на распространение не подтверждено. До уточнения лицензии используй полные сборки только локально.

В `tools/benchmark_kim.py` сравниваются CPU и автоматический выбор Core ML на одном шестисекундном стереоблоке шума. Первая обработка и медиана трёх последующих измеряются отдельно. Файлы `kim.json` и `kim-plan.log` лежат в `.work` для полной сборки или в папке компонентов для компактной. Наличие провайдера в списке не подтверждает ускорение. Смотри число исполнявшихся узлов в `active_nodes` и план Core ML в журнале. Это измерение одного блока, время обработки целой песни будет другим.

Для проверки интерфейса останови другие копии NaBis и запусти `NABIS_HOME="$(mktemp -d)" dist/NaBis.app/Contents/MacOS/NaBis --self-test`. Проверка выводит `NABIS_STARTUP` и `NABIS_GUI_OK` при успешном прогреве, проверяет готовность звуков и разметку окна. Отдельно проверь первый клик свежего запуска на локальной записи, изменение размера и сворачивание.

## Android и Android TV

Нужны JDK 17 или 18, Android SDK Platform 35, Build Tools 35.0.0 и Python 3.11+. Задай `JAVA_HOME` и `ANDROID_HOME`. Команда `python tools/android.py` создаст `dist/unsigned.apk`. Запусти `tools/sign-android.ps1` на Windows в том же профиле, в котором была подписана предыдущая версия. Для обновления приложения используй исходный ключ. Утилита проверит подпись готового APK.

Ключ и защищённый Windows пароль хранятся в `%LOCALAPPDATA%\NaBis\Signing`. Храни их отдельно от исходников и не загружай в GitHub. Файл пароля привязан к профилю Windows. Для переноса подписи на другой компьютер потребуется отдельно организовать защищённый перенос ключа и пароля.

Сценарий **Android playback controls** в GitHub Actions собирает тестовую копию с одноразовой подписью и проверяет управление на двух эмуляторах. Ключ релиза для этого не используется.

## iPhone 15 Pro Max

Для установки на iPhone следуй [инструкции по подписи](ios/README.md). Для проверки сборки выбери в GitHub Actions **iPhone 15 Pro Max** и **Run workflow**. Сценарий `tools/ios.sh` собирает приложение для ARM64, упаковывает IPA без подписи и проверяет интерфейс в симуляторе. Артефакт `iphone-15-pro-max` доступен сутки.

## Локальные проверки

```shell
python -m unittest discover -s tests
node tests/player.cjs
node tests/windows.cjs
node tests/turn.cjs
node tests/startup.cjs
node tests/ready.cjs
node tests/window.cjs
node tests/paired.cjs
node tests/limiter.cjs
javac -encoding UTF-8 -d build/classes android/src/Timeline.java android/TestTimeline.java
java -ea -cp build/classes io.github.ilyatsyganov.nabis.TestTimeline
```

Перед публикацией проверь размеры и SHA-256 каждого файла в черновике релиза.
