# Сборка «На бис» 1.6.0

Пользовательские файлы, ключи и скачанные модели не входят в исходники. Готовые установочные файлы находятся в [релизах](https://github.com/IlyaTsyganov/NaBis/releases).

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

Кнопка «Слушать» использует встроенный аудиоплеер и модуль `music_stream.py`, а не видеоплеер YouTube. Этот же источник AAC применяется при подготовке записи из YouTube Music. Нативный маршрут следует подходу NabyTune: гостевые метаданные проигрывателя, прямой AAC-поток и чтение по диапазонам байтов. Для проверки транспорта без сети и музыки служат `tests/test_music_stream.py` и `node tests/listen.cjs`.

Kim Vocal 2 и Mel-RoFormer используют DirectML в отдельном процессе. Если DirectML недоступен при создании сессии, сохраняется запуск на CPU. Веса, точность, размеры окон и перекрытия при этом не меняются. Верхняя панель использует перетаскиваемые области WebView2 и ограниченный канал команд управления окном; самопроверка также проверяет панель и правила выделения текста.

До открытия рабочего интерфейса Windows подготавливаются все десять инструментов, их материалы, геометрия, текстуры, полноразмерные поверхности, шрифт и звуковые сигналы. Во время запуска виден экран с названием приложения; кнопки управления окном доступны. `NaBis.exe --self-test` ждёт окончания подготовки и печатает `NABIS_STARTUP` с количеством инструментов и длительностью графической подготовки. Задержка первого использования не переносится на нажатие «Спеть».

Текущее состояние Windows и задачи переноса на MacBook описаны в [HANDOFF.md](HANDOFF.md). Готовый промпт для продолжения — [NEW_CHAT_PROMPT.md](NEW_CHAT_PROMPT.md).

## macOS на Apple Silicon

В GitHub Actions выбери **macOS ARM64** и **Run workflow**. Сценарий запускается вручную. На машине с macOS 15 и новее, Xcode и uv можно выполнить `bash tools/mac.sh`. Сборщик собирает приложение со встроенным Python и интерфейсом WKWebView, подписывает его локально, монтирует DMG и проверяет запуск окна с тестовой библиотекой. Скачай артефакт `mac-arm64` в течение суток.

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
node tests/listen.cjs
node tests/limiter.cjs
javac -encoding UTF-8 -d build/classes android/src/Timeline.java android/TestTimeline.java
java -ea -cp build/classes io.github.ilyatsyganov.nabis.TestTimeline
```

Перед публикацией проверь размеры и SHA-256 каждого файла в черновике релиза.
