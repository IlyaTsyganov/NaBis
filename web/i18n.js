'use strict';

// Keys are the original UI strings. Song titles, artists, lyrics, search
// queries and diagnostic logs never pass through the translation catalog.
const i18n = (() => {
  const english = {
    "На бис · Караоке": "NaBis · Karaoke",
    "на бис": "NaBis",
    "Устройства": "Devices",
    "Сохранённые": "Saved",
    "Вернуться": "Return",
    "Сейчас играет": "Now playing",
    "На паузе": "Paused",
    "Быстро · Fast": "Quick · Fast",
    "Баланс · Kim": "Balanced · Kim",
    "Максимальное качество · RoFormer": "Best quality · RoFormer",
    "Быстро отделяет голос. В сложных местах в минусе может остаться часть вокала.": "Separates vocals quickly. Some vocals may remain in complex passages.",
    "Для большинства песен. Сочетает качество разделения и скорость подготовки.": "For most songs. Balances separation quality and processing time.",
    "Для сложных аранжировок. Обработка обычно дольше и требует больше памяти.": "For complex arrangements. Processing usually takes longer and uses more memory.",
    "Выбор применяется только к новым песням.": "Applies only to new songs.",
    "Внешний вид": "Appearance",
    "Караоке": "Karaoke",
    "Дополнительно": "Advanced",
    "Телефон или телевизор в той же сети Wi-Fi.": "Connect a phone or TV on the same Wi-Fi network.",
    "Управляй подключённым экраном или отключи его.": "Control the connected screen or disconnect it.",
    "Использовать это окно как экран караоке.": "Use this window as a karaoke screen.",
    "Выбери или перетащи аудио или видео": "Choose or drop an audio or video file",
    "Выбери один файл.": "Choose a single file.",
    "Очистить очередь?": "Clear the queue?",
    "Текущая песня и подготовка продолжатся.": "Playback and ongoing preparation will continue.",
    "Поставить следующей": "Play next",
    "Очередь уже изменилась. Повтори действие.": "The queue has changed. Try again.",
    "Текст или метки уже изменились. Скопируй свои правки и открой редактор заново.": "The lyrics or timings have changed. Copy your edits and reopen the editor.",
    "Загрузка песни…": "Loading song…",
    "Выбери скорость и качество разделения голоса и музыки. Настройка действует только для новых песен.": "Choose the speed and quality of vocal separation. This only affects new songs.",
    "Ищи по названию или исполнителю. Песни из раздела «Не сохранённые» исчезнут при выходе. Нажми «Сохранить», чтобы перенести песню в «Сохранённые».": "Search by song or artist. Songs in Unsaved disappear when you quit. Click “Save” to move a song to Saved.",
    "Сетка или таблица": "Grid or table",
    "Выбери сетку обложек или таблицу с названиями и длительностью песен.": "Choose a grid of covers or a table with song titles and durations.",
    "Порядок песен": "Song order",
    "Перетащи песню или поставь её следующей кнопкой со стрелкой вверх.": "Drag a song to reorder it or use the up arrow to play it next.",
    "Подключи телефон или открой экран ТВ.": "Connect a phone or open the TV screen.",
    "Здесь можно снова открыть песню или повторить поиск.": "Open a song again or repeat a search here.",
    "Нажми на сердечко у песни, чтобы быстро найти её здесь.": "Click the heart next to a song to find it here quickly.",
    "Добавляй песни плюсом. Перетащи песню или поставь её следующей стрелкой вверх.": "Add songs with the plus button. Drag a song to reorder it or use the up arrow to play it next.",
    "Выбери светлую, тёмную или системную тему.": "Choose a light or dark theme, or follow your system settings.",
    "Здесь можно сменить язык и выбрать, как готовить новые песни.": "Change the language and choose how to prepare new songs.",
    "Подключить": "Connect",
    "устройство": "device",
    "Экран ТВ": "TV screen",
    "Как пользоваться": "How to use NaBis",
    "Песня или артист": "Song or artist",
    "Пропустить гид": "Skip tour",
    "Далее": "Next",
    "Назад": "Back",
    "Завершить": "Finish",
    "Отлично!": "Great job!",
    "А теперь давай споём!": "Now let’s sing!",
    "Микрофон твой!": "The mic is yours!",
    "Действия с песней": "Song actions",
    "Интерфейс": "Interface",
    "Подготовка песен": "Song preparation",
    "Смена языка сразу обновит меню и подсказки. Язык песни задаётся отдельно.": "Menus and hints update immediately. Set the song language separately.",
    "Выбери сетку обложек или таблицу. Переключать вид можно и в библиотеке.": "Choose an album grid or a table. You can also switch views in your library.",
    "Здесь выбирают модель для новых песен. Уже подготовленные записи останутся прежними.": "Select the model for new songs here. Existing recordings stay as they are.",
    "Оставь автоопределение или укажи язык, если слова распознаются неточно.": "Use automatic detection, or select a language if the lyrics are hard to recognize.",
    "Включи эту настройку, чтобы новые песни автоматически попадали в очередь.": "Turn this on to add new songs to the queue automatically.",
    "Изменения сохраняются сразу. Нажми «Настройки» ещё раз или Esc, чтобы вернуться.": "Changes are saved automatically. Click Settings again or press Esc to go back.",
    "Открой список справа, не прерывая песню. Нажми на активный раздел ещё раз, чтобы скрыть панель.": "Open the list on the right while singing. Click the active section again to close it.",
    "Найди новую песню прямо во время караоке. Быстрый вызов на Mac — ⌘K.": "Look for a song while singing. Press ⌘K on Mac for quick access.",
    "Ползунок добавляет голос к минусу. Кнопка рядом выключает вокал и возвращает прежний уровень.": "Use the slider to blend in the vocals. The button next to it mutes them or restores the previous level.",
    "Выбери место в песне. Текст, минус и вокал перейдут к нему вместе.": "Jump to a new position. The lyrics, backing and vocals move together.",
    "Нажми здесь или используй пробел, когда курсор вне поля ввода.": "Click here or press the space bar when you’re outside a text field.",
    "Открой библиотеку с мини-плеером. Нажатие на название вернёт тебя на сцену.": "Open the library with the mini player. Click the title to return to karaoke.",
    "Введи название, исполнителя, слова песни или ссылку. Подсказки покажут и сохранённые песни.": "Enter a title, artist, lyrics or link. Suggestions include your saved songs.",
    "Источник меняет только результаты из сети. Песни из твоей библиотеки остаются на месте.": "The source only filters online results. Songs from your library stay in place.",
    "Нажми на лупу или Enter. Готовые песни можно спеть сразу, а записи из сети сначала нужно подготовить.": "Click the magnifier or press Enter. Sing library songs right away or prepare online recordings first.",
    "Из сети": "Online",
    "Источник для поиска в сети": "Online search source",
    "Нажми «Найти», чтобы искать в сети.": "Click “Search” to look online.",
    "В сети нет других совпадений.": "No other matches online.",
    "Ничего не нашлось. Попробуй «Все источники».": "No matches. Try “All sources”.",
    "Часть источников недоступна.": "Some sources are unavailable.",
    "Не удалось проверить библиотеку.": "Couldn’t search the library.",
    "Убрано из очереди": "Removed from queue",
    "Подготовка…": "Preparing…",
    "Повторить поиск": "Retry search",
    "Можно подготовить караоке из своей записи и добавить локальный текст.": "Use your own recording and add lyrics from a local file.",
    "Здесь собраны готовые песни. Сохрани временную запись, чтобы она осталась после закрытия приложения.": "Find your prepared songs here. Save a temporary recording to keep it after you quit.",
    "Введи часть названия или имени исполнителя, чтобы отфильтровать список.": "Type part of a title or artist name to filter the list.",
    "Нажми на обложку или название. Выбор уже играющей песни вернёт на сцену без перезапуска.": "Click the cover or title. Selecting the current song returns you to karaoke without restarting it.",
    "Открой меню через троеточие или правой кнопкой мыши на песне.": "Click the ellipsis or right-click a song to open its menu.",
    "Плюс добавляет песню в очередь. Новая запись подготовится в фоне.": "Plus adds a song to the queue. New recordings are prepared in the background.",
    "Здесь виден порядок следующих песен. Лишние можно убрать из очереди.": "See what’s coming up and remove any songs you want to skip.",
    "Следи за ходом подготовки новых песен. Список открывается по нажатию.": "Click here to see how preparation is progressing.",
    "Пауза или воспроизведение": "Play or pause",
    "Следующий трек": "Next track",
    "Настройки ТВ": "TV settings",
    "Перемотка на телевизоре": "Seek on TV",
    "Название, слова, исполнитель или ссылка на песню": "Title, lyrics, artist or song link",
    "Найти песню или вставить ссылку": "Search for a song or paste a link",
    "Очистить поиск": "Clear search",
    "Найти": "Search",
    "Подходящие песни": "Matching songs",
    "Источник": "Source",
    "Модель подавления вокала": "Vocal removal model",
    "Параметры": "Settings",
    "НА БИС": "NABIS",
    "СТЕРЕО": "STEREO",
    "КАРАОКЕ": "KARAOKE",
    "Своя": "Your",
    "запись": "track",
    "Выбрать файл": "Choose file",
    "Результаты поиска": "Search results",
    "Закрыть результаты": "Close results",
    "Сохранить после подготовки": "Save after processing",
    "Без галочки песня доступна до закрытия программы.": "Otherwise, the song will be available until you quit NaBis.",
    "Подготовка": "Preparing",
    "Мои песни": "My songs",
    "Искать в моих песнях": "Search my songs",
    "Искать в сети": "Search online",
    "Нет совпадений": "No matches",
    "Скрыть панель": "Hide sidebar",
    "Нет активных задач": "No active tasks",
    "Ошибка подготовки": "Preparation error",
    "Очередь": "Queue",
    "Запустить": "Start",
    "Пробел": "Space",
    "Пауза": "Pause",
    "На весь экран": "Full screen",
    "Код входа": "Access code",
    "Введи шесть цифр из окна «Подключить устройство» на компьютере.": "Enter the six digits shown under “Connect device” on your computer.",
    "Войти": "Join",
    "Экран подключён": "Screen connected",
    "Выбери песню на телефоне или компьютере.": "Choose a song on your phone or computer.",
    "Свернуть": "Minimize",
    "Вернуть вокал": "Restore vocals",
    "Громкость вокала": "Vocal volume",
    "Сохранить": "Save",
    "Развернуть экран": "Expand screen",
    "Отключить экран": "Disconnect screen",
    "Остановить": "Stop",
    "Перемотка": "Seek",
    "Звук": "Audio",
    "Громкость": "Volume",
    "Сначала": "Restart",
    "Следующая песня": "Next song",
    "Синхронизация": "Sync",
    "3. Нажми на песню, чтобы открыть караоке. Нажми правой кнопкой мыши или на «…», чтобы открыть действия с песней. Кнопка «+» добавляет песню в очередь.": "3. Click a song to open karaoke. Right-click it or click “…” for song actions. Use “+” to add it to the queue.",
    "Не нашёл общий ритм с клипом.": "Couldn’t match the beat to the video.",
    "Начать воспроизведение": "Play",
    "Закрыть": "Close",
    "Минус · ": "Instrumental · ",
    "Готовый минус": "Ready-made instrumental",
    "Свой минус": "Your instrumental",
    " · Вокал · ": " · Vocals · ",
    "Авто": "Auto",
    "Испанский (Испания)": "Spanish (Spain)",
    "Испанский (Мексика)": "Spanish (Mexico)",
    "Португальский (Португалия)": "Portuguese (Portugal)",
    "Португальский (Бразилия)": "Portuguese (Brazil)",
    "Польский": "Polish",
    "Турецкий": "Turkish",
    "Нидерландский": "Dutch",
    "Шведский": "Swedish",
    "Финский": "Finnish",
    "Арабский": "Arabic",
    "Хинди": "Hindi",
    "Греческий": "Greek",
    "Иврит": "Hebrew",
    "Индонезийский": "Indonesian",
    "Вьетнамский": "Vietnamese",
    "Чешский": "Czech",
    "Румынский": "Romanian",
    "Венгерский": "Hungarian",
    "Датский": "Danish",
    "Норвежский": "Norwegian",
    "Русский": "Russian",
    "Английский": "English",
    "Украинский": "Ukrainian",
    "Испанский": "Spanish",
    "Немецкий": "German",
    "Французский": "French",
    "Итальянский": "Italian",
    "Японский": "Japanese",
    "Корейский": "Korean",
    "Китайский": "Chinese",
    "Португальский": "Portuguese",
    "Подавление вокала": "Vocal removal",
    "Fast — быстрая подготовка. Kim — баланс качества и скорости. RoFormer — для мощного ПК с видеокартой. Выбор применяется к новым песням.": "Fast is the quickest. Kim balances quality and speed. RoFormer works best on a powerful computer with a GPU. Applies to new songs.",
    "Язык песни": "Song language",
    "Нет связи с программой. Проверь компьютер и сеть.": "Can’t connect to NaBis. Check your computer and network.",
    "Введи код заново.": "Enter the code again.",
    "Не удалось получить ответ от программы.": "No response from NaBis.",
    "Ошибка запроса": "Request failed",
    "Песня сохранена на компьютере": "Song saved to this computer",
    "Другие ролики": "Other videos",
    "Выбрать свой файл": "Choose your own file",
    "Спеть": "Sing",
    "Отменить или скрыть": "Cancel or hide",
    "Клип": "Video",
    "Фон": "Background",
    "Без текста": "No lyrics",
    "Не сохранённые": "Unsaved",
    "Не сохранена": "Unsaved",
    "В очередь": "Add to queue",
    "Подробнее": "Details",
    "Здесь будут готовые песни": "Your songs will appear here",
    "Новые песни доступны до закрытия программы. Нажми «Сохранить», чтобы оставить песню на компьютере.": "New songs are available until you quit NaBis. Click “Save” to keep a song on this computer.",
    "Запись недоступна": "Recording unavailable",
    "Убрать из очереди": "Remove from queue",
    "Очередь пуста": "The queue is empty",
    "Нажми «+» у готовой песни, чтобы она прозвучала следующей.": "Click “+” next to a song to play it next.",
    "Доступ в домашней сети включён": "Local network access is on",
    "Подключить устройство": "Connect device",
    "Локальное караоке": "Local karaoke",
    "Экран ТВ подключён": "TV screen connected",
    "Выбери песню для телевизора": "Choose a song for the TV",
    " с": " s",
    "Подготовка продолжится в фоне. Когда песня будет готова, нажми «Спеть».": "We’ll keep working in the background. Click “Sing” when the song is ready.",
    "Песня готова. Выбери экран и нажми «Спеть».": "Your song is ready. Choose a screen and click “Sing”.",
    "Подготовка началась": "Preparing your song",
    "Экран отключён": "Screen disconnected",
    "Экран": "Karaoke",
    "караоке": "screen",
    "Настройки": "Settings",
    "Поиск и подготовка": "Search and preparation",
    "Подсказки из интернета при вводе": "Show online suggestions as I type",
    "Для ссылок и роликов YouTube искать студийный звук отдельно": "Look for studio audio for YouTube videos and links",
    "Сначала искать готовый минус": "Look for an existing instrumental first",
    "При ошибке искать ту же песню в другом сервисе": "Try another service if a song is unavailable",
    "Показывать клип, если доступен": "Show the music video when available",
    "Добавлять готовые песни в очередь": "Add songs to the queue when ready",
    "В студийном режиме клип используется только для изображения. Если клип недоступен, появится динамический фон. Отключи студийный режим, чтобы взять звук прямо из выбранного ролика.": "Studio mode pairs studio audio with a muted video or an animated background. Turn it off to use the audio from the selected video.",
    "Свой трек": "Your track",
    "Запись с вокалом · аудио или видео": "Recording with vocals · audio or video",
    "Это уже минус": "This is already an instrumental",
    "Текст с метками LRC или обычный TXT · по желанию": "Timed LRC or plain TXT lyrics · optional",
    "Клип · звук будет отключён": "Video · sound will be muted",
    "Отдельный минус к студийной записи": "Separate instrumental for the studio recording",
    "Искать недостающие материалы в сети": "Find missing files online",
    "Добавить в очередь после подготовки": "Add to queue when ready",
    "Исполнитель": "Artist",
    "Название": "Title",
    "Если загрузишь ролик, звук пойдёт на разделение, а изображение останется фоном.": "If you upload a video, we’ll separate its audio and use the video as the background.",
    "Свой клип, минус и язык": "Custom video, instrumental and language",
    "До 12 минут и 650 МБ в сумме. Для готового минуса без голоса нужен LRC.": "Up to 12 minutes and 650 MB total. Instrumentals without vocals require an LRC file.",
    "До 12 минут и 650 МБ в сумме. Для готового минуса без голоса нужен LRC. Если отключить поиск, модели всё равно могут потребовать разовой загрузки.": "Up to 12 minutes and 650 MB total. Instrumentals without vocals require an LRC file. Models may need a one-time download even with online search off.",
    "Подготовить": "Prepare",
    "Загружаю…": "Uploading…",
    "Свой файл": "Local file",
    "Трек добавлен в обработку": "Track added for processing",
    "Как петь": "How to sing",
    "1. Введи название, имя исполнителя или несколько слов подряд. Для обычного YouTube выбери «YouTube» под поиском или вставь ссылку на один ролик. Выбери подсказку или нажми «Найти». Режим «Все источники» проверяет доступные сервисы. Сверь исполнителя, источник и длительность. Если песня уже есть в «Моих песнях», можно петь сразу.": "1. Enter a title, an artist or a few consecutive words. To search YouTube, select it below the search bar or paste a video link. Choose a suggestion or click “Search”. “All sources” checks available services. Check the artist, source and duration. If the song is in “My songs”, you can sing right away.",
    "В строку поиска можно вставить прямую ссылку на трек из Apple Music или Spotify либо на клип из VK Видео, RUTUBE или YouTube. Для караоке программа отдельно подберёт доступную студийную запись.": "You can also paste a track link from Apple Music or Spotify, or a video link from VK Video, RUTUBE or YouTube. NaBis will look for a studio recording for karaoke.",
    "2. Нажми «Спеть» для подготовки и перехода к караоке. Пока программа открыта, песню можно повторять. Чтобы оставить её на следующий раз, отметь «Сохранить после подготовки» или нажми «Сохранить» у готовой песни.": "2. Click “Sing” to prepare a song and start karaoke. You can sing it again until you quit. To keep it, select “Save after processing” or click “Save” once it’s ready.",
    "3. Нажми ▶ у готового трека. В плеере можно сдвигать отдельно текст и видео. Кнопка «+» добавляет трек в очередь.": "3. Click ▶ next to a song to play it. You can adjust lyric and video timing separately in the player. Click “+” to add it to the queue.",
    "4. Для телевизора открой «Подключить устройство» на компьютере. На ТВ открой показанный адрес и нажми «Экран ТВ». Теперь с телефона можно выбирать песни.": "4. To use a TV, open “Connect device” on your computer. Open the address on your TV and select “TV screen”. You can now choose songs from your phone.",
    "Используй музыку и видео, на обработку которых у тебя есть разрешение. В плеере добавь голос ползунком «Вокал» или оставь только минус. Настройки звука и модель можно поменять в параметрах.": "Use music and videos you have permission to process. Use the Vocals slider in the player to add the voice or leave just the instrumental. You can change audio settings and the model in Settings.",
    "Открой адрес на телевизоре или отсканируй код телефоном в той же сети Wi-Fi.": "Open this address on your TV or scan the code with a phone on the same Wi-Fi network.",
    "QR для входа": "QR code to join",
    "На телевизоре нажми «Экран ТВ». Теперь на телефоне появится пульт. При отключении доступа все устройства выйдут из комнаты.": "Select “TV screen” on the TV. Your phone will show a remote control. Turning off access disconnects all devices.",
    "Отключить доступ": "Turn off access",
    "Домашняя сеть": "Home network",
    "Выбери адрес компьютера в домашней сети. Другие устройства смогут открыть караоке по шестизначному коду.": "Choose your computer’s local address. Other devices can join karaoke using a six-digit code.",
    "Адрес компьютера": "Computer address",
    "Подключай только доверенные устройства. В локальной сети используется HTTP. Гостям доступны песни, поиск и управление очередью.": "Only connect trusted devices. Local connections use HTTP. Guests can browse songs, search and manage the queue.",
    "Включить доступ": "Turn on access",
    "Не нашёл локальный адрес. Подключи компьютер к домашней сети и открой это окно снова.": "No local address found. Connect your computer to your home network and reopen this window.",
    "Клип без звука": "Muted video",
    "Динамический фон": "Animated background",
    "Модель выделения вокала ·": "Vocal separation model ·",
    "Публикация ·": "Published ·",
    "В плеере можно добавить голос ползунком «Вокал». Начальная громкость — 0%.": "Use the Vocals slider in the player to bring the voice back in. It starts at 0%.",
    "Отдельного вокала нет. Для его регулировки подготовь песню заново из записи с голосом.": "No separate vocal track. To adjust vocals, prepare the song again using a recording with vocals.",
    "Песня доступна до закрытия программы.": "This song is available until you quit NaBis.",
    "Сохранить песню": "Save song",
    "Сохранить текст LRC": "Save LRC lyrics",
    "Сверить с вокалом": "Sync to vocals",
    "Изменить текст и время": "Edit lyrics and timing",
    "Удалить песню": "Delete song",
    "Текст и время —": "Lyrics and timing —",
    "Сверка с вокалом": "Sync to vocals",
    "Текст и время": "Lyrics and timing",
    "Метки уточнены по отдельной дорожке голоса. Нажми «Сохранить», чтобы применить их, или закрой окно, чтобы оставить прежние.": "Timing was adjusted using the separate vocal track. Click “Save” to apply it or close this window to keep the previous timing.",
    "Измени только время в квадратных скобках, чтобы сдвинуть всю строку. Если меняешь и угловые метки, время слов задают они. Можно вставить свой LRC целиком.": "To move the whole line, change only the time in square brackets. If you also edit the times in angle brackets, those set the word timings. You can paste an entire LRC file.",
    "Метки LRC": "LRC timestamps",
    "[00:01.00]Первая строка": "[00:01.00]First line",
    "Текст обновлён до закрытия программы": "Lyrics updated until you quit",
    "Текст сохранён": "Lyrics saved",
    "Сверяю слова с вокалом…": "Aligning words to vocals…",
    "Уверенных поправок нет. Метки остались прежними.": "No reliable adjustments found. Timing is unchanged.",
    "Удалить песню?": "Delete song?",
    "Минус, клип и текст «": "The instrumental, video and lyrics for “",
    "» будут удалены из караоке. Исходный файл останется на месте.": "” will be removed from karaoke. Your original file will stay in place.",
    "Удалить": "Delete",
    "Добавлено в очередь": "Added to queue",
    "Убрать вокал": "Mute vocals",
    "Часть звуковых эффектов недоступна. Проверь громкость.": "Some audio effects are unavailable. Check the volume.",
    "Не получилось включить вокал. Минус продолжает играть.": "Couldn’t turn on vocals. The instrumental will keep playing.",
    "Песни в очереди ещё готовятся": "Songs in the queue are still being prepared",
    "Убрана одна копия. Песня осталась в очереди.": "One entry removed. The song is still in the queue.",
    "В очереди пока нет песен": "The queue is empty",
    "Отправлено на экран": "Sent to screen",
    "Громкость вокала · синхронное воспроизведение": "Vocal volume · synchronized playback",
    "Часть меток приблизительная. В меню песни можно уточнить время слов.": "Some timestamps are approximate. You can adjust word timing in the song menu.",
    "Трек получен из ": "Track from ",
    ". Подробнее в меню песни.": ". See the song menu for details.",
    "Текст не найден. Можно добавить LRC в меню песни.": "No lyrics found. You can add an LRC file in the song menu.",
    "−0,1 с": "−0.1 s",
    "+0,1 с": "+0.1 s",
    "Пульт ТВ": "TV remote",
    "Вокал на ТВ": "TV vocals",
    "Текст": "Lyrics",
    "Вокал и минус синхронизированы по одним часам.": "Vocals and instrumental share a playback clock.",
    "Вокал и минус воспроизводятся отдельно с коррекцией времени.": "Vocals and instrumental play separately with timing correction.",
    "Переключить клип и фон": "Switch between video and background",
    "Громкость ТВ": "TV volume",
    "Остановить песню": "Stop song",
    "−20 мс": "−20 ms",
    "Точная настройка": "Fine-tune",
    "+20 мс": "+20 ms",
    "«+» покажет текст или кадры раньше. «−» задержит их.": "“+” shows lyrics or video earlier. “−” delays them.",
    "Сбросить сдвиг": "Reset timing",
    "Этот браузер не поддерживает полноэкранный режим страницы.": "This browser doesn’t support full screen.",
    "Экран уже подключён": "A screen is already connected",
    "Можно управлять им с этой страницы или отключить его.": "You can control it from this page or disconnect it.",
    "Отключить": "Disconnect",
    "Другой экран уже подключён": "Another screen is already connected",
    "Клип не открылся. Включён динамический фон.": "Couldn’t open the video. Using an animated background.",
    "ИНСТРУМЕНТАЛ": "INSTRUMENTAL",
    "Возможно": "Possible match",
    "Подсказок найдено — ": "Suggestions found — ",
    "Пока нет совпадений. Введи ещё пару слов.": "No matches yet. Try adding a few words.",
    "Ищу песни…": "Searching for songs…",
    "Каталоги долго отвечают. Нажми «Найти», чтобы повторить поиск.": "The catalogs are taking too long. Click “Search” to try again.",
    "Подсказки из сети недоступны. Нажми «Найти» или вставь ссылку на YouTube.": "Online suggestions are unavailable. Click “Search” or paste a YouTube link.",
    "В этом сервисе запись не нашлась.": "No recording found on this service.",
    "Название найдено. Подходящую запись подобрать не удалось. Вставь ссылку на YouTube.": "Found the title but couldn’t find a matching recording. Paste a YouTube link.",
    "Искать везде": "Search everywhere",
    "На YouTube": "On YouTube",
    "Канал ": "Channel ",
    "Загрузил ": "Uploaded by ",
    "По словам": "Lyrics match",
    "Звук подберём из студийной записи": "We’ll use studio audio",
    "Проверить ролик ↗": "Preview video ↗",
    "Для караоке подберём отдельную студийную запись": "We’ll look for a studio recording for karaoke",
    "Открыть на сайте ↗": "Open on site ↗",
    "Подготовить и добавить в очередь": "Prepare and add to queue",
    "Введи название, исполнителя или несколько слов.": "Enter a title, artist or a few words.",
    "Можно петь": "Ready to sing",
    "Выбери запись": "Choose a recording",
    "Проверяю доступные записи": "Checking available recordings",
    "Ищу в ": "Searching ",
    "Подходящие ролики не нашлись. Попробуй другое название или вставь ссылку на видео.": "No matching videos found. Try a different title or paste a video link.",
    "Запись не нашлась. Попробуй другую строчку, уточни название или смени источник.": "Recording not found. Try another line, refine the title or change the source.",
    "Ищу…": "Search…",
    "Скопировать лог": "Copy log",
    "Диагностика YouTube Music": "YouTube Music diagnostics",
    "Показать лог": "Show log",
    "Лог скопирован": "Log copied",
    "Скопируй выделенный текст": "Copy the selected text",
    "Подключаюсь к YouTube Music…": "Connecting to YouTube Music…",
    "Подготовка караоке": "Preparing karaoke",
    "Отменить": "Cancel",
    "Готовим сцену": "Setting the stage",
    "Готовимся к выходу на сцену": "Getting ready to sing",
    "Управление окном": "Window controls",
    "Свернуть окно": "Minimize window",
    "Развернуть окно": "Maximize window",
    "Закрыть окно": "Close window",
    "Восстановить окно": "Restore window",
    "Сетка": "Grid",
    "Таблица": "Table",
    "Светлая": "Light",
    "Тёмная": "Dark",
    "Как в системе": "System",
    "Поиск": "Search",
    "История": "History",
    "Избранное": "Favorites",
    "Разделы": "Sections",
    "Тема": "Theme",
    "Вид библиотеки": "Library view",
    "Песни": "Songs",
    "Запросы": "Searches",
    "Очистить": "Clear",
    "Песня, исполнитель, слова или ссылка": "Song, artist, lyrics or link",
    "Песня или исполнитель": "Song or artist",
    "Очистить историю поиска?": "Clear search history?",
    "Очистить историю исполнений?": "Clear singing history?",
    "Песни и избранное сохранятся.": "Your songs and favorites will be kept.",
    "Убрать из избранного": "Remove from favorites",
    "В избранное": "Add to favorites",
    "Когда": "When",
    "Песня": "Song",
    "Длительность": "Duration",
    "Действия": "Actions",
    "Здесь появятся запросы": "Your searches will appear here",
    "Найди песню в разделе «Поиск».": "Look up a song in Search.",
    "Нет избранных песен": "No favorites yet",
    "Нажми на сердечко в поиске или в списке песен.": "Click the heart in search results or your song list.",
    "Пока нет исполнений": "No performances yet",
    "Здесь появятся песни, которые ты пел на этом устройстве.": "Songs you’ve sung on this device will appear here.",
    "Язык интерфейса": "Interface language",
    "Все источники": "All sources",
    "Это действие доступно на компьютере с запущенной программой.": "Only available on the computer running NaBis.",
    "Песня больше не доступна. Обнови список.": "This song is no longer available. Refresh the list.",
    "Подготовка отменена.": "Preparation canceled.",
    "Готово": "Ready",
    "Готово · до закрытия программы": "Ready · temporary",
    "Готово · сохранено": "Ready · saved",
    "Ошибка подготовки. Подробности в окне запуска на компьютере.": "Couldn’t prepare this song. See the startup window on your computer for details.",
    "Эта запись уже добавлена в подготовку.": "This recording is already being prepared.",
    "Попробовать ещё раз": "Try again",
    "Не удалось начать подготовку": "Couldn’t start preparing the song",
    "Результаты поиска устарели": "These results have expired",
    "Очередь заполнена": "The queue is full",
    "Убери одну песню из очереди и попробуй ещё раз.": "Remove one song from the queue and try again.",
    "Проверь формат и размер файла.": "Check the file format and size.",
    "Не удалось подготовить клип": "Couldn’t prepare the video",
    "Попробуй подготовить песню без клипа.": "Try preparing the song without a video.",
    "Не удалось подготовить текст": "Couldn’t prepare the lyrics",
    "Проверь язык песни или добавь свой файл с текстом.": "Check the song language or add your own lyrics file.",
    "Не удалось сохранить звук": "Couldn’t save the audio",
    "Освободи место на диске и повтори попытку.": "Free up some disk space and try again.",
    "Не удалось отделить вокал": "Couldn’t separate the vocals",
    "Не удалось загрузить модель": "Couldn’t download the model",
    "Проверь запись или выбери другую модель в настройках и начни заново.": "Check the recording or choose another model in Settings and start over.",
    "Не удалось подготовить минус": "Couldn’t prepare the backing track",
    "Попробуй другую запись или добавь готовый минус.": "Try a different recording or add your own backing track.",
    "Сервис не ответил": "The service didn’t respond",
    "Проверь подключение к интернету и попробуй ещё раз.": "Check your internet connection and try again.",
    "Сервис временно ограничил запросы": "The service is temporarily limiting requests",
    "Подожди несколько минут и попробуй ещё раз.": "Wait a few minutes and try again.",
    "Не удалось прочитать файл": "Couldn’t read the file",
    "Проверь, есть ли в файле звук, или выбери другую запись.": "Make sure the file contains audio or choose another recording.",
    "Не удалось получить запись из YouTube Music": "Couldn’t get the recording from YouTube Music",
    "Не удалось получить запись из YouTube": "Couldn’t get the recording from YouTube",
    "Не удалось получить запись": "Couldn’t get the recording",
    "Выбери другую версию песни или добавь свой файл.": "Choose a different version of the song or add your own file.",
    "В очереди на обработку": "Queued for processing",
    "Слишком много песен в обработке. Подожди немного.": "Too many songs are being processed. Try again in a moment.",
    "Не найден адрес домашней сети. Проверь подключение к Wi-Fi.": "Home network address not found. Check your Wi-Fi connection.",
    "Не удалось открыть выбранный адрес. Проверь доступ к сети.": "Couldn’t open this address. Check your network connection.",
    "Превышен размер запроса. Для файлов вместе доступно 650 МБ.": "The combined file size exceeds 650 MB.",
    "Введи код с компьютера.": "Enter the code from your computer.",
    "Слишком много попыток. Подожди минуту.": "Too many attempts. Wait a minute.",
    "Код не подошёл. Сверь цифры на компьютере.": "Incorrect code. Check the digits on your computer.",
    "Сначала включи доступ.": "Turn on access first.",
    "Источник не подключён.": "This source isn’t connected.",
    "Выбери песню в списке ещё раз.": "Select the song again.",
    "Выполни поиск ещё раз.": "Run the search again.",
    "Неизвестный формат файла. Для текста используй LRC или TXT.": "Unknown file format. Use LRC or TXT for lyrics.",
    "Выбери аудио или видео с вокалом.": "Choose audio or video with vocals.",
    "Для сверки нужны отдельный вокал и текст с метками времени.": "Sync requires isolated vocals and timed lyrics.",
    "Сверка уже идёт. Дождись её завершения.": "Sync in progress. Wait for it to finish.",
    "Не удалось сверить слова с вокалом. Прежние метки сохранены.": "Couldn’t align the words to the vocals. Previous timing kept.",
    "Нужны метки времени LRC. Например, [00:01.00]Первая строка.": "LRC timestamps required. For example, [00:01.00]First line.",
    "Свой LRC": "Your LRC",
    "по строкам": "Line timing",
    "метки слов": "Word timing",
    "Экран уже подключён. Отключи режим ТВ на другом устройстве.": "A screen is already connected. Turn off TV mode on the other device.",
    "В очереди уже 80 треков.": "The queue already has 80 tracks.",
    "Очередь уже играет на экране ТВ.": "The queue is already playing on the TV.",
    "Сначала включи режим экрана на телевизоре или компьютере.": "Enable screen mode on the TV or computer first.",
    "Громкость вокала должна быть от 0 до 100%.": "Vocal volume must be between 0 and 100%.",
    "У этой песни нет отдельной дорожки вокала.": "This song has no separate vocal track.",
    "Отменяю…": "Canceling…",
    "Невозможно удалить эту песню.": "Can’t delete this song.",
    "Сначала останови песню на ТВ.": "Stop playback on the TV first.",
    "Останови воспроизведение и попробуй ещё раз.": "Stop playback and try again.",
    "Команда недоступна.": "Command unavailable.",
    "Слишком большой файл с текстом. Нужен LRC или TXT до 256 КБ.": "Lyrics file too large. Choose an LRC or TXT file up to 256 KB.",
    "Ищу студийную запись": "Looking for a studio recording",
    "Получаю аудиорелиз": "Loading the audio release",
    "Первый источник недоступен. Подобрана другая публикация": "The first source was unavailable. Using another release",
    "Не удалось получить полную студийную запись. Уточни исполнителя и название или добавь аудиофайл через «Свой файл».": "Couldn’t get a full studio recording. Check the artist and title or choose your own audio file.",
    "Длина записи отличается от релиза. Возможно, сервис отдал фрагмент. Выбери другую версию.": "The duration doesn’t match the release. This may be a preview. Choose another version.",
    "Получаю видео со звуком": "Loading video with audio",
    "Пробую извлечь звук из полного видео": "Trying to extract audio from the full video",
    "Получаю аудиодорожку": "Loading the audio track",
    "Запрашиваю звук того же ролика отдельно": "Requesting the audio separately",
    "Проверяю, доступно ли изображение отдельно": "Checking for a separate video stream",
    "Получен только звук ролика. Включён динамический фон.": "Only the audio was available. Using an animated background.",
    "YouTube отклонил оба запроса (HTTP 403). Выбери другой ролик или свой файл.": "YouTube rejected both requests (HTTP 403). Choose another video or a local file.",
    "Не получилось извлечь звук из видео и получить аудио отдельно.": "Couldn’t extract audio from the video or load it separately.",
    "Читаю исходную запись": "Reading the original recording",
    "Свой текст": "Your lyrics",
    "Проверяю минусовку": "Checking the instrumental",
    "Свой минус не удалось совместить по звуку. Начало совмещено по нулевой отметке.": "Couldn’t align your instrumental by sound. Starting both tracks at zero.",
    "Ищу готовый инструментал": "Looking for an instrumental",
    "Сверяю ритм и длительность минуса": "Checking the beat and duration of the instrumental",
    "Подготавливаю разделение вокала": "Preparing to separate vocals",
    "Минус": "Instrumental",
    "Подготавливаю голос для регулятора вокала": "Preparing vocals for the volume control",
    "Сохраняю готовый минус": "Saving the existing instrumental",
    "Не получилось выделить вокал. Готовый минус доступен без регулятора голоса.": "Couldn’t isolate the vocals. The instrumental is available without a vocal volume control.",
    "Сохраняю инструментал": "Saving the instrumental",
    "Сохраняю отдельную дорожку вокала": "Saving the vocal track",
    "Не удалось записать вокал. Инструментал доступен без голоса.": "Couldn’t save the vocals. The instrumental is still available.",
    "Сравниваю варианты текста и метки времени": "Comparing lyrics and timestamps",
    "Настраиваю подсветку слов": "Setting up word highlighting",
    "К готовому минусу нужен текст с метками времени в формате LRC.": "This instrumental needs timed lyrics in LRC format.",
    "В минусе нет голоса. Подсветка внутри строк приблизительная.": "This instrumental has no vocals. Word timing is approximate.",
    "Сверяю слоги с вокалом": "Checking syllables against vocals",
    "Проверяю видеоряд": "Checking the video",
    "Официальный клип не найден или недоступен. Включён динамический фон.": "Official video unavailable. Using an animated background.",
    "Совмещаю клип со студийной версией": "Syncing the video to the studio recording",
    "Сохраняю клип без звука": "Saving the muted video",
    "Не нашёл общий ритм с клипом. Задержку видео можно настроить в плеере.": "Couldn’t match the beat to the video. You can adjust the video offset in the player.",
    "Не удалось открыть клип. Включён динамический фон.": "Couldn’t open the video. Using an animated background.",
    "Студийный минус": "Studio instrumental",
    "Метки слов": "Word timing",
    "Файл модели загружен не полностью. Повтори попытку.": "Incomplete model download. Try again.",
    "Не получилось прочитать или преобразовать файл. Проверь формат и наличие звука.": "Couldn’t read or convert this file. Check its format and make sure it contains audio.",
    "Преобразование заняло слишком много времени.": "Conversion timed out.",
    "Не удалось записать звук. Проверь место на диске.": "Couldn’t save the audio. Check free disk space.",
    "Не найден обработчик разделения. Повтори установку «На бис».": "Separation tool missing. Reinstall NaBis.",
    "Отделяю голос": "Separating vocals",
    "В исходной записи есть повреждённые отсчёты.": "The recording contains corrupted audio samples.",
    "Модель вернула некорректный звук. Выбери другую модель.": "The model returned invalid audio. Choose another model.",
    "Эта модель не установлена. Выбери Kim Vocal 2 или обнови сборку.": "This model isn’t installed. Choose Kim Vocal 2 or update NaBis.",
    "Не удалось отделить вокал. Проверь исходный файл.": "Couldn’t separate the vocals. Check the source file.",
    "YouTube Music требует входа. NaBis готовит караоке без аккаунта.": "YouTube Music requires sign-in. NaBis prepares karaoke using guest access.",
    "YouTube Music требует подтверждения возраста для этой записи.": "YouTube Music requires age verification for this recording.",
    "YouTube Music требует подтверждения для этой записи.": "YouTube Music requires verification for this recording.",
    "YouTube Music ограничил доступ к этой записи.": "YouTube Music restricted access to this recording.",
    "YouTube Music не разрешил воспроизведение этой записи.": "YouTube Music blocked playback of this recording.",
    "YouTube Music не предоставил прямой аудиопоток.": "YouTube Music didn’t provide a direct audio stream.",
    "YouTube Music вернул неверный адрес аудиопотока.": "YouTube Music returned an invalid audio stream address.",
    "Истекло время ожидания YouTube Music.": "YouTube Music timed out.",
    "Соединение с YouTube Music прервалось.": "The connection to YouTube Music was interrupted.",
    "YouTube Music вернул некорректные данные записи.": "YouTube Music returned invalid recording details.",
    "Выбери запись YouTube Music из списка.": "Select a YouTube Music recording from the list.",
    "YouTube Music не создал сеанс воспроизведения. Повтори попытку.": "YouTube Music didn’t start a playback session. Try again.",
    "YouTube Music не предоставил аудиопоток. Повтори попытку.": "YouTube Music didn’t provide an audio stream. Try again.",
    "YouTube просит подтвердить, что запрос отправил человек. Выбери другую запись или свой файл.": "YouTube wants to verify that you’re human. Choose another recording or your own file.",
    "YouTube пометил запись как частную. Нужен аккаунт с доступом к ней.": "This YouTube recording is private. An account with access is required.",
    "YouTube Music вернул другую запись. Повтори поиск.": "YouTube Music returned a different recording. Search again.",
    "YouTube Music не предоставил прямой AAC-аудиопоток этой записи.": "YouTube Music didn’t provide a direct AAC stream for this recording.",
    "YouTube Music вернул неверную длину аудиопотока.": "YouTube Music returned an invalid audio stream length.",
    "YouTube Music перенаправил запрос на другой фрагмент аудио.": "YouTube Music redirected the request to a different audio segment.",
    "YouTube Music не указал адрес перенаправления аудиопотока.": "YouTube Music didn’t provide a redirect address for the audio stream.",
    "Срок действия ссылки истёк во время запроса (HTTP 403).": "The link expired during the request (HTTP 403).",
    "YouTube Music отказал в доступе к аудиопотоку.": "YouTube Music denied access to the audio stream.",
    "Ссылка YouTube Music больше не действует (HTTP 410).": "This YouTube Music link is no longer valid (HTTP 410).",
    "Слишком много запросов к YouTube Music (HTTP 429). Подожди и повтори попытку.": "Too many requests to YouTube Music (HTTP 429). Wait and try again.",
    "YouTube Music вернул другой фрагмент аудио.": "YouTube Music returned a different audio segment.",
    "YouTube Music не подтвердил запрошенный диапазон аудио.": "YouTube Music didn’t confirm the requested audio range.",
    "YouTube Music вернул неверную длину фрагмента аудио.": "YouTube Music returned an invalid audio segment length.",
    "YouTube Music вернул слишком большой фрагмент аудио.": "YouTube Music returned an oversized audio segment.",
    "YouTube Music вернул слишком много перенаправлений аудиопотока.": "YouTube Music redirected the audio stream too many times.",
    "Аудиопоток YouTube Music изменился. Повтори подготовку.": "The YouTube Music stream changed. Try preparing the song again.",
    "Срок действия ссылки YouTube Music истёк.": "The YouTube Music link expired.",
    "Аудиозапись превышает допустимый размер 85 МБ.": "Audio exceeds the 85 MB limit.",
    "YouTube Music не ответил вовремя. Повтори подготовку.": "YouTube Music timed out. Try preparing the song again.",
    "Введи название, исполнителя или несколько слов песни.": "Enter a title, an artist or a few lyrics.",
    "Источник временно недоступен.": "This source is temporarily unavailable.",
    "Поиск занят. Попробуй ещё раз.": "Search is busy. Try again.",
    "YouTube не ответил. Проверь соединение или вставь ссылку на видео.": "YouTube didn’t respond. Check your connection or paste a video link.",
    "YouTube Music не ответил. Проверь подключение или повтори поиск.": "YouTube Music didn’t respond. Check your connection or search again.",
    "YouTube Music долго отвечает. Попробуй ещё раз.": "YouTube Music is taking too long. Try again.",
    "Этой записи больше нет в выдаче YouTube Music. Обнови поиск.": "This recording is no longer in YouTube Music results. Search again.",
    "Нет ответа от каталогов. Проверь подключение к интернету.": "The catalogs didn’t respond. Check your internet connection.",
    "Сервисы не ответили. Проверь подключение к интернету.": "The services didn’t respond. Check your internet connection.",
    "Неверная ссылка в каталоге.": "Invalid catalog link.",
    "YouTube не вернул подходящий файл. Выбери обычный ролик до 12 минут без прямой трансляции.": "No suitable YouTube file found. Choose a video under 12 minutes that isn’t a live stream.",
    "YouTube отказал в доступе к медиадорожке (HTTP 403). Открой «Свой файл» и выбери доступное видео или аудио.": "YouTube denied media access (HTTP 403). Choose a local audio or video file.",
    "YouTube требует авторизацию. Выбери общедоступный ролик или «Свой файл».": "YouTube requires sign-in. Choose a public video or a local file.",
    "YouTube не отдал звук ролика. Проверь доступ к видео или воспользуйся кнопкой «Свой файл».": "YouTube didn’t provide audio. Check video access or choose a local file.",
    "YouTube не ответил вовремя. Повтори подготовку или выбери «Свой файл».": "YouTube timed out. Try again or choose a local file.",
    "VK Видео": "VK Video",
    "Нужна прямая ссылка на одну песню или один клип. Можно также ввести исполнителя и название.": "Paste a direct link to one song or video, or enter the artist and title.",
    "Выбери обычный клип без прямого эфира, кавера или концерта.": "Choose a music video without a live stream, cover or concert.",
    "Выбери студийную песню с вокалом.": "Choose a studio recording with vocals.",
    "Нужна полная песня длительностью до 12 минут.": "Choose a full song up to 12 minutes long.",
    "Вставь ссылку на один ролик YouTube, например полную ссылку с watch?v= или короткую youtu.be.": "Paste a link to a single YouTube video, such as a watch?v= or youtu.be link.",
    "Сайт не поддерживается. Введи исполнителя и название песни.": "Unsupported website. Enter the artist and song title.",
    "YouTube не ответил на запрос о ролике. Проверь ссылку и доступ к видео.": "YouTube didn’t respond. Check the link and video access.",
    "По названию это концерт, другая версия или видео без студийной песни. Выбери запись с исходным вокалом.": "The title suggests a live performance, alternate version or non-studio video. Choose a recording with original vocals.",
    "Сверяю слова с голосом": "Matching words to vocals",
    "Распознаю слова по вокалу": "Transcribing vocals",
    "Проверяю метки Whisper": "Checking Whisper timestamps",
    "Уточнение русских слов недоступно. Оставлены метки Whisper.": "Russian word alignment unavailable. Keeping Whisper timestamps.",
    "Проверяю повторы припева": "Checking repeated choruses",
    "Сверяю границы фраз и повторы с вокалом": "Matching phrases and repeats to vocals",
    "уточнение по вокалу": "Vocal timing refinement",
    "Не получилось уверенно сопоставить текст с вокалом. Показано распознавание.": "Couldn’t reliably match the lyrics to the vocals. Showing the transcription.",
    "Сверяю границы фраз с вокалом": "Matching phrase boundaries to vocals",
    "Whisper недоступен. Время слов рассчитано приблизительно по строкам.": "Whisper unavailable. Estimating word timing from line timestamps.",
    "Не удалось запустить распознавание. Можно подключить свой LRC.": "Couldn’t start transcription. You can add your own LRC file.",
    "Слова не найдены. Готовый минус можно слушать или добавить к нему LRC.": "Lyrics not found. Play the instrumental or add an LRC file.",
    "сверка вариантов текста": "Lyrics comparison",
    "Не удалось сохранить песню. Она доступна до закрытия программы. Проверь место на диске и повтори попытку.": "Couldn’t save this song. It’s available until you quit. Check free disk space and try again.",
    "Уточняю начало слов по звукам речи": "Refining word onsets using speech sounds",
    "YouTube Music отказал в доступе к данным записи.": "YouTube Music denied access to recording details.",
    "YouTube Music не вернул данные записи.": "YouTube Music didn’t return recording details.",
    "YouTube Music не вернул запрошенный фрагмент аудио.": "YouTube Music didn’t return the requested audio segment.",
    "Что споём?": "What do you wanna sing?",
    "Что напеваешь?": "What’s that song?",
    "Хором или соло?": "Wanna sing solo or together?",
    "Берём повыше?": "Wanna try a higher key?",
    "Кому посвятим?": "Who are we singing this one for?",
    "Твой выход!": "You’re up!",
    "Дадим жару?": "Let’s get loud!",
    "Споём на бис?": "Got one more in you?",
    "Кот подпоёт?": "Can the cat sing backup?",
    "Слова подскажем!": "We’ve got the lyrics right here!",
    "Ещё одну?": "Wanna sing another one?",
    "На бис": "NaBis",
    "На бис · Открываем сцену": "NaBis · Setting the stage",
    "На бис · Проверяем компоненты": "NaBis · Checking components",
    "Первая установка · Загружаем компоненты": "First launch · Downloading components",
    "Загружаем и проверяем три модели разделения": "Downloading and verifying three separation models",
    "Проверяем звук и скорость Kim Vocal 2": "Testing Kim Vocal 2 audio and speed",
    "Открываем «На бис»": "Opening NaBis",
    "Текст.lrc": "Lyrics.lrc",
    "Не удалось открыть «На бис»": "Couldn’t open NaBis",
    "Проверь интернет и свободное место. Подробности в ~/Library/Application Support/NaBis/setup.log и kim-plan.log.": "Check your connection and free disk space. See setup.log and kim-plan.log in ~/Library/Application Support/NaBis.",
    "Закрой предыдущую копию программы и запусти караоке снова.": "Quit the previous instance and open NaBis again.",
    "Несохранённых песен — ": "Unsaved songs — ",
    "Подготовка ещё идёт": "Preparation is still running",
    "При выходе временные песни будут удалены.": "Temporary songs will be deleted when you quit.",
    "Незавершённые задания будут прерваны.": "Unfinished jobs will stop.",
    "Сохранить все": "Save all",
    "Отмена": "Cancel",
    "Выйти без сохранения": "Quit without saving",
    "Прервать и выйти": "Stop and quit",
    "Не удалось проверить сохранение песен": "Couldn’t verify saved songs",
    "При выходе временные песни могут быть потеряны. Проверь «Мои песни» и свободное место.": "Unsaved songs may be lost. Check My songs and available storage.",
    "Остаться": "Stay",
    "Завершить «На бис»": "Quit NaBis",
    "Правка": "Edit",
    "Отменить действие": "Undo",
    "Повторить действие": "Redo",
    "Вырезать": "Cut",
    "Копировать": "Copy",
    "Вставить": "Paste",
    "Выделить всё": "Select All",
    "Строка {0}. Проверь текст и метки времени.": "Line {0}. Check the lyrics and timestamps.",
    "Не удалось проверить результат сверки. Повтори сверку с вокалом.": "Couldn’t verify the alignment. Try syncing the vocals again.",
    "Язык системы": "System language",
  };
  // Interface locales are independent of recognition and of saved song data.
  const names = Object.freeze({
    ru:'Русский', en:'English', uk:'Українська', es:'Español', de:'Deutsch',
    fr:'Français', it:'Italiano', ja:'日本語', ko:'한국어', zh:'中文（简体）',
    pt:'Português', pl:'Polski', tr:'Türkçe', nl:'Nederlands', sv:'Svenska',
    fi:'Suomi', ar:'العربية', hi:'हिन्दी', el:'Ελληνικά', he:'עברית',
    id:'Bahasa Indonesia', vi:'Tiếng Việt', cs:'Čeština', ro:'Română',
    hu:'Magyar', da:'Dansk', no:'Norsk',
  });
  const key = 'nabis.uiLanguage';
  const native = globalThis.NaBisLocale;
  function detect() {
    const browser = globalThis.navigator;
    const preferred = native?.languages ?? browser?.languages ?? [browser?.language];
    for (const tag of preferred) {
      const code = String(tag).toLowerCase().split(/[-_]/)[0];
      const mapped = {nb:'no',nn:'no',iw:'he',in:'id'}[code] || code;
      if (Object.hasOwn(names, mapped)) return mapped;
    }
    return preferred.some(Boolean) ? 'en' : 'ru';
  }
  const system = detect();
  let selection = native?.selection;
  try {
    selection = JSON.parse(localStorage.getItem(key)) ?? selection;
  } catch { /* The native preference also works when storage is disabled. */ }
  if (!Object.hasOwn(names, selection)) selection = 'system';
  let lang = selection === 'system' ? system : selection;
  let catalog, serial = 0;
  async function load(code) {
    const response = await fetch('/locales/' + code + '.json');
    if (!response.ok) throw new Error('Missing language ' + code);
    const data = await response.json();
    if (typeof data['Настройки'] !== 'string') throw new Error('Invalid language ' + code);
    return data;
  }
  // Download only the selected dictionary from the local NaBis server.
  // Never write a detected or fallback language as a manual choice.
  let ready;
  if (lang !== 'ru' && lang !== 'en') {
    ready = load(lang).then(data => { catalog = data; }, () => { lang = 'en'; })
      .finally(() => { ready = null; });
  }
  function options() {
    const entries = {system:text('Язык системы') + ' · ' + names[system], ...names};
    return Object.entries(entries).map(([v,n]) =>
      '<option value="' + v + '"' + (v === selection ? ' selected' : '') + '>' + n + '</option>').join('');
  }
  function text(source) {
    if (lang === 'ru') return source;
    if (catalog && Object.hasOwn(catalog,source)) return catalog[source];
    return Object.hasOwn(english, source) ? english[source] : source;
  }
  function format(pattern, ...values) {
    return text(pattern).replace(/\{(\d+)\}/g, (_, i) => values[i]);
  }
  function message(value) {
    if (lang === 'ru' || !value || !/[а-яё]/i.test(value)) return value;
    if (Object.hasOwn(english, value)) return text(value);
    const invalid = value.match(/^Строка (\d+)\. Проверь текст и метки времени\.$/);
    if (invalid) return format('Строка {0}. Проверь текст и метки времени.', invalid[1]);
    // Keep diagnostics, model names and network response codes intact.
    const range = value.match(/^Получение AAC, байты ([\d–-]+)\. (.+)$/);
    if (range) return format('Fetching AAC, bytes {0}. {1}', range[1], message(range[2]));
    const http = value.match(/^(.+) \(HTTP (\d+)\)\.(?: По оценке NaBis, до истечения ссылки оставалось (\d+) с\.)?$/);
    if (http) {
      const detail = text(http[1] + '.').replace(/\.$/, '');
      return detail + ' (HTTP ' + http[2] + ').' +
        (http[3] ? ' ' + format('Estimated time before the link expired: {0} s.',http[3]) : '');
    }
    const model = value.match(/^Загружаю модель (вокала|текста) · (\d+) МБ$/);
    if (model) return format(model[1] === 'вокала' ? 'Downloading vocal model · {0} MB' : 'Downloading lyrics model · {0} MB',model[2]);
    if (value.includes(' · ')) return value.split(' · ').map(message).join(' · ');
    const retry = value.match(/^Временный сбой YouTube Music\. Повтор (\d+) из (\d+) через ([\d,.]+) с\.$/);
    if (retry) return format('Temporary YouTube Music error. Retry {0} of {1} in {2} s.',retry[1],retry[2],retry[3].replace(',', '.'));
    const patterns = [
      [/^Запускаю (.+)$/, 'Starting {0}'],
      [/^Не удалось запустить (.+)\. Проверь файлы приложения\.$/, 'Couldn’t start {0}. Check the app files.'],
      [/^Ошибка (.+)\. Проверь папку модели или выбери другую в настройках\.$/, '{0} failed. Check the model folder or choose another model in Settings.'],
      [/^(.+) не отвечает\. Попробуй другую модель\.$/, '{0} isn’t responding. Try another model.'],
      [/^Не удалось загрузить модель с (.+)\. Проверь соединение и место на диске\.$/, 'Couldn’t download the model from {0}. Check your connection and free disk space.'],
      [/^Нужна запись длиной от 1 секунды до (\d+) минут\.$/, 'Choose a recording between 1 second and {0} minutes long.'],
      [/^Повтор (\d+) из (\d+)$/, 'Retry {0} of {1}'],
      [/^Клип выбран отдельно\. Источник звука — (.*)$/, 'Video selected separately. Audio source: {0}'],
      [/^Песня определена по ссылке на (.+)\. Источник звука — (.*)$/, 'Song identified via {0}. Audio source: {1}'],
      [/^По звукам речи уточнено (\d+) из (\d+) слов\. У остальных время приблизительное\.$/, 'Refined {0} of {1} words using speech sounds. Other timings are approximate.'],
      [/^По совпадению вокала восстановлены пропущенные строки \((\d+)\)\.$/, 'Missing lines restored by matching vocals: {0}.'],
      [/^Приблизительная подсветка в (\d+) из (\d+) строк\.$/, 'Approximate highlighting in {0} of {1} lines.'],
      [/^Нет ответа от (.+)\. Попробуй другой источник\.$/, 'No response from {0}. Try another source.'],
      [/^Нет ответа от (.+)\. Попробуй «Все источники»\.$/, 'No response from {0}. Try “All sources”.'],
      [/^(.+) не отдал запись\. Попробуй другую версию, другой сервис или свой аудиофайл\.$/, '{0} didn’t provide a recording. Try another version, another service or your own file.'],
      [/^(.+) не вернул данные записи\. Введи исполнителя и название вручную или выбери другой сайт\.$/, '{0} didn’t return track details. Enter the artist and title or choose another website.'],
    ];
    for (const [pattern, translation] of patterns) {
      const m = value.match(pattern);
      if (m) return format(translation, ...m.slice(1));
    }
    return value.replace(/^Свой LRC \+ /, text('Your LRC') + ' + ')
      .replace(/^Свой текст \+ /, text('Your lyrics') + ' + ');
  }

  const listeners = new Set();
  let applyStatic;
  function onChange(listener) {
    listeners.add(listener);
  }
  function set(value) {
    if (value !== 'system' && !Object.hasOwn(names, value)) return;
    const code = value === 'system' ? system : value;
    const request = ++serial;
    function apply(data) {
      if (request !== serial) return;
      selection = value;
      lang = code;
      catalog = data;
      try { localStorage.setItem(key,JSON.stringify(selection)); } catch {}
      applyStatic?.();
      for (const listener of listeners) listener(lang);
    }
    if (code === lang) return apply(catalog);
    if (code === 'ru' || code === 'en') return apply(null);
    return load(code).then(apply);
  }

  // Capture static controls once, after desktop captions have been cloned
  // and before the first API call. Preserve icons, nested spans and focus.
  function bind(root) {
    const labels = [];
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (node.parentElement.closest('#searchTitle')) continue;
      const original = node.nodeValue, key = original.trim();
      if (Object.hasOwn(english, key))
        labels.push(() => { node.nodeValue = original.replace(key, text(key)); });
    }
    for (const attr of ['aria-label', 'title', 'placeholder', 'alt']) {
      for (const el of root.querySelectorAll('[' + attr + ']')) {
        const original = el.getAttribute(attr);
        if (Object.hasOwn(english, original))
          labels.push(() => el.setAttribute(attr, text(original)));
      }
    }
    applyStatic = () => {
      document.documentElement.lang = lang;
      document.documentElement.dir = lang === 'ar' || lang === 'he' ? 'rtl' : 'ltr';
      document.title = text('На бис · Караоке');
      for (const update of labels) update();
    };
    applyStatic();
  }
  return {get lang() { return lang; }, get selection() { return selection; },
    get ready() { return ready; }, options, text, message, set, onChange, bind};
})();
const tr = i18n.text;

// Keep independent cycles across launches. A poll, keystroke or resize
// must never advance a cycle or change the current title.
const changeSearchTitle = (() => {
  const titles = {
    ru: [
      'Что споём?', 'Что напеваешь?', 'Хором или соло?',
      'Берём повыше?', 'Кому посвятим?', 'Микрофон твой!',
      'Твой выход!', 'Дадим жару?', 'Споём на бис?',
      'Кот подпоёт?', 'Слова подскажем!', 'Ещё одну?',
    ],
    en: [
      'What do you wanna sing?', 'What’s that song?', 'Wanna sing solo or together?',
      'Wanna try a higher key?', 'Who are we singing this one for?', 'The mic’s all yours!',
      'You’re up!', 'Let’s get loud!', 'Got one more in you?',
      'Can the cat sing backup?', 'We’ve got the lyrics right here!', 'Wanna sing another one?',
    ],
  };
  const cycles = new Map();
  return () => {
    if (i18n.ready) return i18n.ready.then(changeSearchTitle);
    // Only the search headline uses the English set outside Russian.
    const titleLang = i18n.lang === 'ru' ? 'ru' : 'en';
    const all = titles[titleLang];
    const key = 'seenTitles.' + i18n.lang;
    if (!cycles.has(key)) {
      const saved = pref.get(key, []);
      cycles.set(key, new Set(Array.isArray(saved) ? saved.filter(t => all.includes(t)) : []));
    }
    const seen = cycles.get(key);
    let choices = all.filter(t => !seen.has(t));
    if (!choices.length) {
      const previous = [...seen].at(-1);
      seen.clear();
      choices = all.filter(t => t !== previous);
    }
    const title = choices[Math.floor(Math.random() * choices.length)];
    const heading = $('searchTitle');
    heading.lang = titleLang;
    heading.dir = 'ltr';
    const mark = title.match(/[?!？！؟।…]$/u)?.[0] || '';
    heading.firstChild.nodeValue = title.slice(0, title.length - mark.length);
    heading.lastElementChild.textContent = mark;
    heading.dataset.long = String(title.length >= 27);
    seen.add(title);
    pref.set(key, [...seen]);
  };
})();
