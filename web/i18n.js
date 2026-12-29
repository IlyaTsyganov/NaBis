'use strict';

// Keys are the original UI strings. Song titles, artists, lyrics, search
// queries and diagnostic logs never pass through the translation catalog.
const i18n = (() => {
  const english = {
    "На бис · Караоке": "NaBis · Karaoke",
    "на бис": "NaBis",
    "Подключить": "Connect",
    "устройство": "device",
    "Экран ТВ": "TV screen",
    "Как пользоваться": "How to use NaBis",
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
    "Начать воспроизведение": "Play",
    "Закрыть": "Close",
    "Минус · ": "Instrumental · ",
    "Готовый минус": "Ready-made instrumental",
    "Свой минус": "Your instrumental",
    " · Вокал · ": " · Vocals · ",
    "Авто": "Auto",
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
    "До закрытия": "Temporary",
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
    "Пропустить": "Skip",
    "Открыть сайт": "Open site",
    "Войти позже можно в настройках.": "You can sign in later in Settings.",
    "По кнопке «Слушать»": "When I click “Listen”",
    "Аудиоплеер «На бис»": "NaBis audio player",
    "Сайт YouTube Music": "YouTube Music website",
    "Вход действует в отдельном окне сайта YouTube Music. Аудиоплеер «На бис» и «Спеть» работают без аккаунта.": "Sign-in applies only to the separate YouTube Music window. The NaBis audio player and “Sing” use guest access.",
    "Войти в YouTube": "Sign in to YouTube",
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
    "Используй музыку и видео, на обработку которых у тебя есть разрешение. «Слушать» открывает исходную запись в аудиоплеере. «Спеть» запускает отдельную подготовку. Настройки звука и модель можно поменять в параметрах.": "Use music and videos you have permission to process. “Listen” plays the original recording. “Sing” prepares it for karaoke. You can change audio settings and the model in Settings.",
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
    "В квадратных скобках — начало строки, в угловых — границы слов. Можно вставить свой LRC целиком.": "Square brackets mark the start of a line. Angle brackets mark word boundaries. You can paste an entire LRC file.",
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
    "Слушать": "Listen",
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
    "Управление прослушиванием": "Playback controls",
    "Воспроизвести": "Play",
    "Позиция в записи": "Playback position",
    "Выключить звук": "Mute",
    "Громкость прослушивания": "Playback volume",
    "Включить звук": "Unmute",
    " из ": " of ",
    "В этой записи нет идентификатора YouTube Music.": "This recording has no YouTube Music ID.",
    "Аудиоплеер YouTube Music": "YouTube Music audio player",
    "Воспроизведение · ": "Playing · ",
    "Оригинал": "Original",
    "Закрыть плеер": "Close player",
    "Подключаюсь к YouTube Music…": "Connecting to YouTube Music…",
    "Запись YouTube Music": "YouTube Music recording",
    "К поиску": "Back to search",
    "Открыть в YouTube Music": "Open in YouTube Music",
    "Открыть трек в YouTube Music": "Open track in YouTube Music",
    " Вход действует только в окне сайта.": " Sign-in only applies to the website window.",
    "Открыть YouTube Music в браузере": "Open YouTube Music in a browser",
    " Для караоке выбери свой аудиофайл.": " Choose your own audio file for karaoke.",
    "Воспроизведение прервалось. Открой запись заново.": "Playback was interrupted. Open the recording again.",
    "Загрузка аудио остановилась. Открой запись заново.": "Audio stopped loading. Open the recording again.",
    "Воспроизведение оригинала": "Playing the original",
    "Буферизация…": "Buffering…",
    "Запись завершена": "Playback ended",
    "Нажми ▶, чтобы начать воспроизведение.": "Press ▶ to start playback.",
    "YouTube Music не ответил.": "YouTube Music didn’t respond.",
    "Не удалось открыть аудиопоток YouTube Music.": "Couldn’t open the YouTube Music audio stream.",
    "Загружаю аудиопоток…": "Loading audio…",
    "Подготовка караоке": "Preparing karaoke",
    "Отменить": "Cancel",
    "Готовим сцену": "Setting the stage",
    "Готовимся к выходу на сцену": "Getting ready to sing",
    "Некорректный идентификатор YouTube Music.": "Invalid YouTube Music ID.",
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
    "В очереди на обработку": "Queued for processing",
    "Слишком много песен в обработке. Подожди немного.": "Too many songs are being processed. Try again in a moment.",
    "Не найден адрес домашней сети. Проверь подключение к Wi-Fi.": "Home network address not found. Check your Wi-Fi connection.",
    "Не удалось открыть выбранный адрес. Проверь доступ к сети.": "Couldn’t open this address. Check your network connection.",
    "Превышен размер запроса. Для файлов вместе доступно 650 МБ.": "The combined file size exceeds 650 MB.",
    "Введи код с компьютера.": "Enter the code from your computer.",
    "Слишком много попыток. Подожди минуту.": "Too many attempts. Wait a minute.",
    "Код не подошёл. Сверь цифры на компьютере.": "Incorrect code. Check the digits on your computer.",
    "Открой запись заново.": "Open the recording again.",
    "Сначала включи доступ.": "Turn on access first.",
    "Источник не подключён.": "This source isn’t connected.",
    "Выбери песню в списке ещё раз.": "Select the song again.",
    "Выполни поиск ещё раз.": "Run the search again.",
    "Неизвестный формат файла. Для текста используй LRC или TXT.": "Unknown file format. Use LRC or TXT for lyrics.",
    "Выбери аудио или видео с вокалом.": "Choose audio or video with vocals.",
    "Для сверки нужны отдельный вокал и автоматическая разметка.": "Sync requires isolated vocals and automatic timing.",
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
    "Проверяю видеоряд": "Checking the video",
    "Официальный клип не найден или недоступен. Включён динамический фон.": "Official video unavailable. Using an animated background.",
    "Совмещаю клип со студийной версией": "Syncing the video to the studio recording",
    "Сохраняю клип без звука": "Saving the muted video",
    "Не нашёл общий ритм с клипом. Задержку видео можно настроить в плеере.": "Couldn’t match the beat to the video. You can adjust the video offset in the player.",
    "Не удалось открыть клип. Включён динамический фон.": "Couldn’t open the video. Using an animated background.",
    "Демо": "Demo",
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
    "YouTube Music требует входа. Встроенный аудиоплеер NaBis работает в гостевом режиме.": "YouTube Music requires sign-in. The NaBis audio player uses guest access.",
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
    "YouTube просит подтвердить, что запрос отправил человек. Этот запрос отправлен без аккаунта. Вход на сайте на него не влияет.": "YouTube wants to verify that you’re human. This request used guest access. Signing in on the website won’t affect it.",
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
    "Аудиопоток YouTube Music изменился. Открой запись заново.": "The YouTube Music stream changed. Open the recording again.",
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
  };
  const key = 'nabis.uiLanguage';
  let lang = 'ru';
  try {
    if (JSON.parse(localStorage.getItem(key)) === 'en') lang = 'en';
  } catch { /* Storage can be disabled on a guest device. */ }

  function text(source) {
    return lang === 'en' && Object.hasOwn(english, source) ? english[source] : source;
  }
  function message(value) {
    if (lang !== 'en' || !value || !/[а-яё]/i.test(value)) return value;
    if (Object.hasOwn(english, value)) return text(value);
    // Keep diagnostics, model names and network response codes intact.
    const range = value.match(/^Получение AAC, байты ([\d–-]+)\. (.+)$/);
    if (range) return 'Fetching AAC, bytes ' + range[1] + '. ' + message(range[2]);
    const http = value.match(/^(.+) \(HTTP (\d+)\)\.(?: По оценке NaBis, до истечения ссылки оставалось (\d+) с\.)?$/);
    if (http) {
      const detail = text(http[1] + '.').replace(/\.$/, '');
      return detail + ' (HTTP ' + http[2] + ').' +
        (http[3] ? ' Estimated time before the link expired: ' + http[3] + ' s.' : '');
    }
    const model = value.match(/^Загружаю модель (вокала|текста) · (\d+) МБ$/);
    if (model) return 'Downloading ' + (model[1] === 'вокала' ? 'vocal' : 'lyrics') + ' model · ' + model[2] + ' MB';
    if (value.includes(' · ')) return value.split(' · ').map(message).join(' · ');
    const retry = value.match(/^Временный сбой YouTube Music\. Повтор (\d+) из (\d+) через ([\d,.]+) с\.$/);
    if (retry) return `Temporary YouTube Music error. Retry ${retry[1]} of ${retry[2]} in ${retry[3].replace(',', '.')} s.`;
    return value
      .replace(/^Свой LRC \+ /, 'Your LRC + ')
      .replace(/^Свой текст \+ /, 'Your lyrics + ')
      .replace(/^Запускаю (.+)$/, 'Starting $1')
      .replace(/^Не удалось запустить (.+)\. Проверь файлы приложения\.$/, 'Couldn’t start $1. Check the app files.')
      .replace(/^Ошибка (.+)\. Проверь папку модели или выбери другую в настройках\.$/, '$1 failed. Check the model folder or choose another model in Settings.')
      .replace(/^(.+) не отвечает\. Попробуй другую модель\.$/, '$1 isn’t responding. Try another model.')
      .replace(/^Не удалось загрузить модель с (.+)\. Проверь соединение и место на диске\.$/, 'Couldn’t download the model from $1. Check your connection and free disk space.')
      .replace(/^Нужна запись длиной от 1 секунды до (\d+) минут\.$/, 'Choose a recording between 1 second and $1 minutes long.')
      .replace(/^Повтор (\d+) из (\d+)$/, 'Retry $1 of $2')
      .replace(/^Клип выбран отдельно\. Источник звука — /, 'Video selected separately. Audio source: ')
      .replace(/^Песня определена по ссылке на (.+)\. Источник звука — /, 'Song identified via $1. Audio source: ')
      .replace(/^По звукам речи уточнено (\d+) из (\d+) слов\. У остальных время приблизительное\.$/, 'Refined $1 of $2 words using speech sounds. Other timings are approximate.')
      .replace(/^По совпадению вокала восстановлены пропущенные строки \((\d+)\)\.$/, 'Missing lines restored by matching vocals: $1.')
      .replace(/^Приблизительная подсветка в (\d+) из (\d+) строк\.$/, 'Approximate highlighting in $1 of $2 lines.')
      .replace(/^Нет ответа от (.+)\. Попробуй другой источник\.$/, 'No response from $1. Try another source.')
      .replace(/^Нет ответа от (.+)\. Попробуй «Все источники»\.$/, 'No response from $1. Try “All sources”.')
      .replace(/^(.+) не отдал запись\. Попробуй другую версию, другой сервис или свой аудиофайл\.$/, '$1 didn’t provide a recording. Try another version, another service or your own file.')
      .replace(/^(.+) не вернул данные записи\. Введи исполнителя и название вручную или выбери другой сайт\.$/, '$1 didn’t return track details. Enter the artist and title or choose another website.');
  }

  const listeners = new Set();
  let applyStatic;
  function onChange(listener) {
    listeners.add(listener);
  }
  function set(value) {
    if ((value !== 'ru' && value !== 'en') || value === lang) return;
    lang = value;
    try { localStorage.setItem(key, JSON.stringify(lang)); } catch {}
    applyStatic?.();
    for (const listener of listeners) listener(lang);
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
      document.title = text('На бис · Караоке');
      for (const update of labels) update();
    };
    applyStatic();
  }
  return {get lang() { return lang; }, text, message, set, onChange, bind};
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
    const all = titles[i18n.lang];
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
    heading.firstChild.nodeValue = title.slice(0, -1);
    heading.lastElementChild.textContent = title.at(-1);
    heading.dataset.long = String(title.length >= 27);
    seen.add(title);
    pref.set(key, [...seen]);
  };
})();
