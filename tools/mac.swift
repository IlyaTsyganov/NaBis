import AppKit
import WebKit

private let sidebar = Bundle.main.bundleIdentifier == "io.github.ilyatsyganov.nabis.sidebar"
private let product = sidebar ? "NaBis Sidebar" : "NaBis"
private let port: Int = {
    // A package test should not collide with a karaoke session on this Mac.
    if sidebar, CommandLine.arguments.contains("--self-test"),
       let raw = ProcessInfo.processInfo.environment["NABIS_TEST_PORT"],
       let value = Int(raw), (1024...65535).contains(value) { return value }
    return sidebar ? 8766 : 8765
}()

// Read the same bundled dictionaries as the web UI. The older uiLanguage
// value was written even when the user had never chosen a language.
private enum InterfaceLanguage {
    static let key = "uiLanguageOverride"
    static let supported = Set("ru en uk es pt de fr it pl ja ko zh tr nl sv fi ar hi el he id vi cs ro hu da no".split(separator:" ").map(String.init))
    static let system: String = {
        for tag in Locale.preferredLanguages {
            let code = String(tag.lowercased().prefix { $0 != "-" && $0 != "_" })
            let mapped = ["nb":"no", "nn":"no", "iw":"he", "in":"id"][code] ?? code
            if supported.contains(mapped) { return mapped }
        }
        return "en"
    }()
    static var choice: String {
        guard let value = UserDefaults.standard.string(forKey:key), supported.contains(value)
            else { return "system" }
        return value
    }
    static var current: String { choice == "system" ? system : choice }
    static func dictionary(_ language: String) -> [String:String] {
        guard language != "ru", language != "en", supported.contains(language),
              let url = Bundle.main.resourceURL?.appendingPathComponent("app/web/locales/\(language).json"),
              let data = try? Data(contentsOf:url),
              let strings = try? JSONDecoder().decode([String:String].self, from:data) else { return [:] }
        return strings
    }
    static var strings = dictionary(current)
    static func choose(_ language: String) {
        UserDefaults.standard.set(language,forKey:key)
        strings = dictionary(current)
    }
}

private func localized(_ ru: String, _ en: String) -> String {
    if InterfaceLanguage.current == "ru" { return ru }
    return InterfaceLanguage.strings[ru] ?? en
}


// Some input sources deliver the whole drag back to the view, without the
// Window Server moving the window. Resolve just those drops on mouse-up.
struct CaptionDrag {
    let frame: NSRect
    let start: NSPoint

    func destination(at point: NSPoint, display: NSRect, work: NSRect,
                     minimum: NSSize, tile: Bool) -> NSRect? {
        let dx = point.x - start.x, dy = point.y - start.y
        guard hypot(dx, dy) >= 4 else { return nil }
        let left = point.x <= display.minX + 2
        let right = point.x >= display.maxX - 2
        if tile && (left || right) && abs(dx) >= 4 && work.height >= minimum.height {
            let middle = work.minX + floor(work.width / 2)
            let x = left ? work.minX : middle
            let width = (left ? middle : work.maxX) - x
            if width >= minimum.width {
                return NSRect(x:x, y:work.minY, width:width, height:work.height)
            }
        }
        return frame.offsetBy(dx:dx, dy:dy)
    }
}

// The full-size WKWebView would otherwise consume drags below the native
// title bar. The standard buttons and the resize border stay with AppKit.
final class CaptionDragArea: NSView {
    static let height: CGFloat = 38
    weak var web: WKWebView?
    private var drag: CaptionDrag?

    override var mouseDownCanMoveWindow: Bool { false }
    override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }
    override func hitTest(_ point: NSPoint) -> NSView? {
        guard let window, !window.styleMask.contains(.fullScreen),
              web?.fullscreenState == .notInFullscreen else { return nil }
        return super.hitTest(point)
    }
    override func mouseDown(with event: NSEvent) {
        drag = nil
        guard let window, !window.styleMask.contains(.fullScreen),
              web?.fullscreenState == .notInFullscreen else { return }
        if event.clickCount == 2 { window.performZoom(nil); return }
        // Give the original mouse-down to the Window Server for edge tiling.
        // Moving the frame again in mouseDragged fights the system drag.
        drag = CaptionDrag(frame:window.frame, start:window.convertPoint(toScreen:event.locationInWindow))
        window.performDrag(with: event)
    }
    override func mouseUp(with event: NSEvent) {
        defer { drag = nil }
        guard let drag, let window, window.frame == drag.frame,
              !window.styleMask.contains(.fullScreen),
              web?.fullscreenState == .notInFullscreen else { return }
        let point = event.cgEvent?.unflippedLocation ?? window.convertPoint(toScreen:event.locationInWindow)
        guard let screen = NSScreen.screens.first(where: { $0.frame.contains(point) }) else { return }
        let prefs = UserDefaults.standard.persistentDomain(forName:"com.apple.WindowManager")
        let tile = prefs?["EnableTilingByEdgeDrag"] as? Bool ?? true
        guard let target = drag.destination(at:point, display:screen.frame, work:screen.visibleFrame,
                                           minimum:window.minSize, tile:tile) else { return }
        window.setFrame(window.constrainFrameRect(target, to:screen), display:true)
    }
}

// WebKit reapplies the system background during layout and live resize.
// Keep the backing layer in sync even before the next page frame arrives.
final class StageWebView: WKWebView {
    // Keep a strip of already painted page outside the native clip while
    // dragging. AppKit can expose it before the next WebKit frame arrives.
    // Let the page lay out its controls inside the visible rectangle.
    // WebKit's obscuredContentInsets would also crop the extra artwork.
    private(set) var hasResizeMargin = false
    func resizeMargin(_ value: CGFloat) {
        guard let host = superview, hasResizeMargin != (value > 0) else { return }
        hasResizeMargin = value > 0
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        frame = NSRect(x:0, y:host.isFlipped ? 0 : -value,
                       width:host.bounds.width + value, height:host.bounds.height + value)
        CATransaction.commit()
        evaluateJavaScript("""
            document.documentElement.style.setProperty('--resize-margin','\(value)px');
            document.documentElement.classList.toggle('liveResize',\(value > 0 ? "true" : "false"))
            """)
    }

    var paper: NSColor? {
        didSet {
            underPageBackgroundColor = paper
            syncPaper()
        }
    }

    private func syncPaper() {
        guard let paper, let layer, layer.backgroundColor != paper.cgColor else { return }
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        layer.backgroundColor = paper.cgColor
        CATransaction.commit()
    }

    override func updateLayer() {
        super.updateLayer()
        syncPaper()
    }

    override func layout() {
        super.layout()
        syncPaper()
    }
}

final class Host: NSObject, NSApplicationDelegate, NSWindowDelegate, WKUIDelegate, WKNavigationDelegate, WKDownloadDelegate, WKScriptMessageHandler {
    let task = Process(), input = Pipe(), output = Pipe()
    var window: NSWindow!
    var web: StageWebView!
    var ending = false, started = false, loaded = false, installing = false
    private var sidebarVisible = false
    private var escapeMonitor: Any?
    let installStatus = NSTextField(labelWithString: "")
    let indicator = NSProgressIndicator()
    let launchTime = ProcessInfo.processInfo.systemUptime
    var serverMS = 0, pageMS = 0
    var elapsedMS: Int { Int((ProcessInfo.processInfo.systemUptime - launchTime) * 1000) }
    let test = CommandLine.arguments.contains("--self-test")
    let probe = CommandLine.arguments.contains("--self-test") && CommandLine.arguments.contains("--update-probe")
    let address = URL(string: "http://127.0.0.1:\(port)/")!
    #if NABIS_UPDATES
    private var startup: Task<Void,Never>?
    #endif

    func applicationDidFinishLaunching(_ note: Notification) {
        installMenu()
        window = NSWindow(contentRect: NSRect(x:0,y:0,width:1180,height:755),
            styleMask:[.titled,.closable,.resizable,.miniaturizable,.fullSizeContentView],backing:.buffered,defer:false)
        window.title = sidebar ? product : localized("На бис", "NaBis")
        window.minSize = NSSize(width:680,height:540)
        window.isMovable = true
        window.delegate = self
        window.isReleasedWhenClosed = false
        // AppKit retains the real traffic lights, drag area and resizing edges.
        window.titleVisibility = .hidden
        window.titlebarAppearsTransparent = true
        window.titlebarSeparatorStyle = .none
        window.backgroundColor = NSColor(srgbRed:17/255,green:17/255,blue:21/255,alpha:1)
        let config = WKWebViewConfiguration()
        // WKWebView can report a reduced language list. Use the Mac's
        // preferred language order on first launch, without changing it.
        let locale: [String:Any] = ["languages":Locale.preferredLanguages,
                                    "selection":test ? "system" : InterfaceLanguage.choice]
        if let data = try? JSONSerialization.data(withJSONObject:locale),
           let json = String(data:data,encoding:.utf8) {
            config.userContentController.addUserScript(WKUserScript(
                source:"window.NaBisLocale = " + json, injectionTime:.atDocumentStart, forMainFrameOnly:true))
        }
        config.userContentController.add(self, name:"nabisWindow")
        config.mediaTypesRequiringUserActionForPlayback = []
        if test { config.websiteDataStore = .nonPersistent() }
        config.preferences.isElementFullscreenEnabled = true
        web = StageWebView(frame:window.contentView!.bounds,configuration:config)
        if sidebar {
            // In element fullscreen WebKit consumes Esc before the page sees it.
            // Only take the unmodified key while the stage has an open panel.
            escapeMonitor = NSEvent.addLocalMonitorForEvents(matching: .keyDown) { [weak self] event in
                guard event.keyCode == 53,
                      event.modifierFlags.intersection([.command, .option, .control, .shift]).isEmpty,
                      let self, self.sidebarVisible, self.localPage(self.web.url),
                      self.web.fullscreenState != .notInFullscreen || self.window.styleMask.contains(.fullScreen),
                      self.window.attachedSheet == nil, NSApp.modalWindow == nil else { return event }
                if !event.isARepeat { self.web.evaluateJavaScript("window.NaBisSidebar?.nativeEscape()") }
                return nil
            }
        }
        web.uiDelegate = self
        web.navigationDelegate = self
        web.paper = window.backgroundColor
        web.autoresizingMask = [.width, .height]
        let content = window.contentView!
        content.wantsLayer = true
        if sidebar {
            content.clipsToBounds = true
            window.preservesContentDuringLiveResize = false
        }
        content.layer?.backgroundColor = window.backgroundColor.cgColor
        content.addSubview(web)
        let strip = CaptionDragArea()
        strip.web = web
        strip.translatesAutoresizingMaskIntoConstraints = false
        content.addSubview(strip)
        NSLayoutConstraint.activate([
            strip.topAnchor.constraint(equalTo:content.topAnchor, constant:5),
            strip.leadingAnchor.constraint(equalTo:content.leadingAnchor, constant:88),
            strip.trailingAnchor.constraint(equalTo:content.trailingAnchor, constant:-7),
            strip.bottomAnchor.constraint(equalTo:content.topAnchor, constant:CaptionDragArea.height)
        ])
        installStatus.textColor = .white
        installStatus.font = .systemFont(ofSize:16, weight:.medium)
        installStatus.alignment = .center
        installStatus.stringValue = localized("На бис · Открываем сцену", "NaBis · Setting the stage")
        indicator.style = .spinning
        indicator.appearance = NSAppearance(named:.darkAqua)
        indicator.startAnimation(nil)
        for view in [indicator, installStatus] as [NSView] {
            view.translatesAutoresizingMaskIntoConstraints = false
            web.addSubview(view)
            view.centerXAnchor.constraint(equalTo:web.centerXAnchor).isActive = true
        }
        indicator.centerYAnchor.constraint(equalTo:web.centerYAnchor,constant:-28).isActive = true
        installStatus.topAnchor.constraint(equalTo:indicator.bottomAnchor,constant:20).isActive = true
        window.center()
        if probe {
            window.alphaValue = 0
            window.ignoresMouseEvents = true
            window.orderBack(nil)
        } else {
            window.makeKeyAndOrderFront(nil)
            NSApp.activate(ignoringOtherApps:true)
        }
        #if NABIS_UPDATES
        if sidebar && !test {
            startup = Task { @MainActor in
                let open = await MacUpdates.shared.launch { version, percent in
                    self.installStatus.stringValue = percent < 100
                        ? "NaBis \(version)  ↓  \(percent)%"
                        : localized("На бис · Проверяем компоненты", "NaBis · Checking components")
                }
                guard open, !self.ending, !Task.isCancelled else { return }
                self.installStatus.stringValue = localized("На бис · Открываем сцену", "NaBis · Setting the stage")
                self.startServer()
            }
            return
        }
        #endif
        startServer()
    }

    private func startServer() {
        let root = Bundle.main.resourceURL!
        task.executableURL = root.appendingPathComponent("runtime/bin/python3.12")
        task.currentDirectoryURL = root.appendingPathComponent("app")
        task.arguments = ["-E","-s","-B","-X","utf8","server.py","--desktop","--no-browser"]
        var env = ProcessInfo.processInfo.environment
        if sidebar {
            // Keep the preview independent even when launched next to the normal app.
            let folder = FileManager.default.homeDirectoryForCurrentUser
                .appendingPathComponent("Library/Application Support").appendingPathComponent(product)
            let home = test ? (env["NABIS_HOME"] ?? folder.path) : folder.path
            env["NABIS_HOME"] = home
            env["NABIS_MODELS"] = root.appendingPathComponent("app/models").path
            env["NABIS_SIDEBAR"] = "1"
            task.arguments?.append(contentsOf: ["--port", String(port)])
        }
        let setup = root.appendingPathComponent("setup/tools/mac_setup.py")
        if FileManager.default.fileExists(atPath: setup.path) {
            installing = true
            task.arguments = ["-I", "-B", "-u", setup.path]
            installStatus.stringValue = localized("На бис · Проверяем компоненты", "NaBis · Checking components")
        } else {
            env["SSL_CERT_FILE"] = root.appendingPathComponent("runtime/lib/python3.12/site-packages/certifi/cacert.pem").path
        }
        task.environment = env
        task.standardInput = input
        task.standardOutput = output
        task.terminationHandler = { _ in
            DispatchQueue.main.async { if !self.ending { self.fail() } }
        }
        do { try task.run() } catch { fail(); return }
        DispatchQueue.global().async {
            let stream = self.output.fileHandleForReading
            var lines = ""
            while true {
                let data = stream.availableData
                if data.isEmpty { return }
                lines += String(decoding:data, as:UTF8.self)
                while let newline = lines.firstIndex(of:"\n") {
                    let line = String(lines[..<newline])
                    lines.removeSubrange(...newline)
                    DispatchQueue.main.async { self.serverMessage(line) }
                }
                if lines.count > 4096 { lines = "" }
            }
        }
        if !installing { startTimeout() }
    }

    private func serverMessage(_ line: String) {
        guard !ending && !started else { return }
        switch line {
        case "NABIS_SETUP packages":
            installStatus.stringValue = localized("Первая установка · Загружаем компоненты", "First launch · Downloading components")
        case "NABIS_SETUP weights":
            installStatus.stringValue = localized("Загружаем и проверяем три модели разделения", "Downloading and verifying three separation models")
        case "NABIS_SETUP verify":
            installStatus.stringValue = localized("Проверяем звук и скорость Kim Vocal 2", "Testing Kim Vocal 2 audio and speed")
        case "NABIS_SETUP ready":
            installing = false
            installStatus.stringValue = localized("Открываем «На бис»", "Opening NaBis")
            startTimeout()
        case "NABIS_READY":
            started = true
            serverMS = elapsedMS
            web.load(URLRequest(url:address))
        default: break
        }
    }

    func startTimeout() {
        DispatchQueue.main.asyncAfter(deadline:.now()+180) {
            if !self.started || (self.test && !self.loaded) { self.fail() }
        }
    }

    private func localPage(_ url: URL?) -> Bool {
        guard let url else { return false }
        return url.scheme == address.scheme && url.host == address.host &&
            url.port == address.port && url.path == "/" && url.user == nil && url.password == nil
    }
    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.name == "nabisWindow", message.webView === web, message.frameInfo.isMainFrame,
              localPage(message.frameInfo.request.url), localPage(web.url) else { return }
        guard let command = message.body as? String else { return }
        if command.hasPrefix("language:") {
            guard !test else { return }
            let language = String(command.dropFirst("language:".count))
            guard language == "system" || InterfaceLanguage.supported.contains(language) else { return }
            if language != InterfaceLanguage.choice {
                InterfaceLanguage.choose(language)
                window.title = sidebar ? product : localized("На бис", "NaBis")
                installMenu()
            }
            return
        }
        if command == "state" { syncWindow(); return }
        if sidebar && (command == "sidebar:open" || command == "sidebar:closed") {
            sidebarVisible = command == "sidebar:open"
            return
        }
        if command == "theme:light" || command == "theme:dark" {
            let light = command == "theme:light"
            let paper = light ? NSColor(srgbRed:249/255,green:246/255,blue:240/255,alpha:1)
                              : NSColor(srgbRed:17/255,green:17/255,blue:21/255,alpha:1)
            CATransaction.begin()
            CATransaction.setDisableActions(true)
            window.backgroundColor = paper
            window.contentView?.layer?.backgroundColor = paper.cgColor
            web.paper = paper
            CATransaction.commit()
            return
        }
    }
    func windowWillStartLiveResize(_ note: Notification) {
        if sidebar, web.fullscreenState == .notInFullscreen, !window.styleMask.contains(.fullScreen) {
            web.resizeMargin(96)
        }
    }
    func windowDidEndLiveResize(_ note: Notification) {
        if sidebar { web.resizeMargin(0) }
    }
    func windowDidEnterFullScreen(_ note: Notification) { syncWindow() }
    func windowDidExitFullScreen(_ note: Notification) { syncWindow() }
    func syncWindow() {
        guard localPage(web.url) else { return }
        let full = window.styleMask.contains(.fullScreen) ? "true" : "false"
        web.evaluateJavaScript("window.dispatchEvent(new CustomEvent('nabis-fullscreen',{detail:" + full + "}))")
    }
    func webView(_ view:WKWebView, decidePolicyFor action:WKNavigationAction,
                 decisionHandler:@escaping(WKNavigationActionPolicy)->Void) {
        guard let url = action.request.url else { decisionHandler(.cancel); return }
        if url.scheme == "http" && url.host == address.host && url.port == address.port {
            decisionHandler(action.shouldPerformDownload ? .download : .allow)
        } else {
            if url.scheme == "https" && action.navigationType == .linkActivated { NSWorkspace.shared.open(url) }
            decisionHandler(.cancel)
        }
    }
    func webView(_ view:WKWebView, navigationAction:WKNavigationAction, didBecome download:WKDownload) {
        download.delegate = self
    }
    func download(_ download:WKDownload, decideDestinationUsing response:URLResponse,
                  suggestedFilename:String, completionHandler:@escaping(URL?)->Void) {
        let save=NSSavePanel()
        save.nameFieldStringValue = localized("Текст.lrc", "Lyrics.lrc")
        save.beginSheetModal(for:window) { answer in completionHandler(answer == .OK ? save.url : nil) }
    }
    func webView(_ view:WKWebView, runOpenPanelWith parameters:WKOpenPanelParameters,
                 initiatedByFrame frame:WKFrameInfo, completionHandler:@escaping([URL]?)->Void) {
        let panel = NSOpenPanel()
        panel.allowsMultipleSelection = parameters.allowsMultipleSelection
        panel.beginSheetModal(for:window) { answer in completionHandler(answer == .OK ? panel.urls : nil) }
    }
    func webView(_ view:WKWebView, didCommit navigation:WKNavigation!) {
        pageMS = elapsedMS
        indicator.stopAnimation(nil)
        indicator.removeFromSuperview()
        installStatus.removeFromSuperview()
    }
    func webView(_ view:WKWebView, didFailProvisionalNavigation navigation:WKNavigation!, withError error:Error) {
        if (error as NSError).code != NSURLErrorCancelled { fail() }
    }
    func webView(_ view:WKWebView, didFinish navigation:WKNavigation!) {
        syncWindow()
        checkInterface()
    }
    func checkInterface(_ attempts: Int = 400) {
        guard !ending && localPage(web.url) else { return }
        guard attempts > 0 else {
            #if NABIS_UPDATES
            if !test && MacUpdates.shared.startupFailed() { NSApp.terminate(nil) }
            #endif
            return
        }
        let probe = """
        (() => {
          const root=document.documentElement, one=s=>document.querySelector(s);
          if (!root.classList.contains('motion-ready') || one('#startupCover')) return '';
          const warm=window.Encore?.warmup;
          const versionRect=one('#windowBar #appVersion')?.getBoundingClientRect();
          const ok = warm && !warm.fallback && (warm.prepared===10 || warm.reduced) &&
            warm.sounds===3 && warm.worklets===2 && warm.fonts>0 &&
            root.classList.contains('mac-window') && one('#windowBar') && !one('.windowGrip') &&
            (root.classList.contains('native-fullscreen') || one('#windowBar').offsetHeight===\(Int(CaptionDragArea.height))) &&
            !one('main footer .shortcuts').getClientRects().length &&
            document.scrollingElement.scrollWidth<=innerWidth+1 &&
            typeof window.NaBisDesktop?.loadPair==='function' && window.NaBisSky && one('#deskNav') && one('#themePicker') &&
            (!\(sidebar ? "true" : "false") || (window.NaBisSidebar && window.NaBisLibrary && !window.NaBisSidebar.open() &&
              one('#windowBar #appVersion')?.textContent === '\(Bundle.main.object(forInfoDictionaryKey:"CFBundleShortVersionString") as? String ?? "")' &&
              (root.classList.contains('native-fullscreen') ||
                (versionRect.width>0 && versionRect.right<=innerWidth-8 && versionRect.right>=innerWidth-24)) &&
              window.NaBisFinder && one('#onlineGroup #onlineHits') && !one('#source') && one('#savedHits') && one('#tempHits') &&
              one('#songActions') && one('#emptyQueue') && one('#sideFilter') && one('#display')?.hidden &&
              one('header #deskNav [data-view=mine]') && one('header #deskTasks') &&
              one('main #preferences')?.hidden && !one('#prefsBack') && one('#compactTip')?.hidden &&
              window.NaBisGuide && !window.NaBisGuide.active() && one('#guideFlight #guideLine') &&
              typeof createGuideEffect==='function' && one('#guideFX')?.hidden && one('#guideGreeting')?.hidden &&
              !one('#sideSwitch') && !one('#tune') && one('#sideJobs #working') && !one('main #working'))) &&
            (\(sidebar ? "true" : "false") ?
              !one('#modelChoice') : one('#source option') && one('#modelChoice option[value=kim]')) &&
            one('#countArc') && one('#songProgress') && !one('#wordLine') &&
            document.scrollingElement.scrollHeight<=innerHeight+1 &&
            getComputedStyle(one('#library')).overflowY==='auto' &&
            getComputedStyle(one('#query')).webkitUserSelect==='text' &&
            getComputedStyle(document.body).webkitUserSelect==='none';
          return JSON.stringify({ok:!!ok,warm,theme:root.dataset.theme,serverMS:\(serverMS),pageMS:\(pageMS),readyMS:\(elapsedMS)});
        })()
        """
        web.evaluateJavaScript(probe) { result,err in
            if let error = err {
                if self.test { print(error); self.fail() }
                #if NABIS_UPDATES
                if !self.test && MacUpdates.shared.startupFailed() { NSApp.terminate(nil) }
                #endif
                return
            }
            if let report = result as? String, !report.isEmpty {
                if !self.test {
                    // Local warmup measurements only. Never record titles, URLs or library data.
                    if let root = FileManager.default.urls(for:.applicationSupportDirectory, in:.userDomainMask).first {
                        let folder = root.appendingPathComponent(product, isDirectory:true)
                        try? FileManager.default.createDirectory(at:folder, withIntermediateDirectories:true)
                        try? Data(report.utf8).write(to:folder.appendingPathComponent("startup.json"), options:.atomic)
                    }
                    #if NABIS_UPDATES
                    // The startup cover is gone. Layout assertions below are
                    // for the isolated preflight, never a reason to interrupt
                    // someone who already opened a panel or started karaoke.
                    MacUpdates.shared.ready()
                    #endif
                    return
                }
                print("NABIS_STARTUP " + report)
                guard let decoded = try? JSONSerialization.jsonObject(with: Data(report.utf8)) as? [String:Any],
                      decoded["ok"] as? Bool == true,
                      self.window.standardWindowButton(.closeButton) != nil,
                      self.window.styleMask.contains(.resizable) else { self.fail(); return }
                self.loaded = true
                print("NABIS_GUI_OK")
                NSApp.terminate(nil)
            } else {
                DispatchQueue.main.asyncAfter(deadline:.now()+0.2) { self.checkInterface(attempts - 1) }
            }
        }
    }
    func fail() {
        if ending { return }
        #if NABIS_UPDATES
        if !test && MacUpdates.shared.startupFailed() {
            NSApp.terminate(nil)
            return
        }
        #endif
        if test { print("NABIS_GUI_FAILED") } else {
            let alert = NSAlert()
            alert.messageText = localized("Не удалось открыть «На бис»", "Couldn’t open NaBis")
            alert.informativeText = installing
                ? localized("Проверь интернет и свободное место. Подробности в ~/Library/Application Support/NaBis/setup.log и kim-plan.log.", "Check your connection and free disk space. See setup.log and kim-plan.log in ~/Library/Application Support/NaBis.")
                : localized("Закрой предыдущую копию программы и запусти караоке снова.", "Quit the previous instance and open NaBis again.")
            alert.runModal()
        }
        NSApp.terminate(nil)
    }
    // Both the red close button and Cmd-Q must go through the same gate,
    // while the window and the worker are still alive.
    private var checkingQuit = false
    func windowShouldClose(_ sender: NSWindow) -> Bool {
        guard sidebar, started, !test, !ending, task.isRunning else { return true }
        if !checkingQuit { NSApp.terminate(self) }
        return false
    }

    private struct Session: Decodable { let ids: [String]; let busy: Bool }
    private func session(_ saving: [String]? = nil) async throws -> Session {
        var request = URLRequest(url:address.appendingPathComponent("api/control"))
        request.httpMethod = "POST"
        request.timeoutInterval = saving == nil ? 6 : 180
        request.setValue("1", forHTTPHeaderField:"X-Nabis")
        request.setValue("application/json", forHTTPHeaderField:"Content-Type")
        request.httpBody = try JSONSerialization.data(withJSONObject:[
            "op":saving == nil ? "session" : "save_session", "ids":saving ?? []
        ] as [String:Any])
        let (data, response) = try await URLSession.shared.data(for:request)
        guard (response as? HTTPURLResponse)?.statusCode == 200 else {
            throw URLError(.badServerResponse)
        }
        return try JSONDecoder().decode(Session.self, from:data)
    }
    @MainActor private func confirmQuit() async -> Bool {
        do {
            var state = try await session()
            while !state.ids.isEmpty || state.busy {
                let canSave = !state.ids.isEmpty
                let alert = NSAlert()
                alert.messageText = canSave
                    ? localized("Несохранённых песен — ", "Unsaved songs — ") + String(state.ids.count)
                    : localized("Подготовка ещё идёт", "Preparation is still running")
                alert.informativeText = [
                    canSave ? localized("При выходе временные песни будут удалены.", "Temporary songs will be deleted when you quit.") : "",
                    state.busy ? localized("Незавершённые задания будут прерваны.", "Unfinished jobs will stop.") : ""
                ].joined(separator:" ").trimmingCharacters(in:.whitespaces)
                if canSave {
                    alert.addButton(withTitle:localized("Сохранить все", "Save all"))
                }
                let cancel = alert.addButton(withTitle:localized("Отмена", "Cancel"))
                if canSave { cancel.keyEquivalent = "\u{1b}" }
                let quit = alert.addButton(withTitle:canSave
                    ? localized("Выйти без сохранения", "Quit without saving")
                    : localized("Прервать и выйти", "Stop and quit"))
                quit.hasDestructiveAction = true
                let result = alert.runModal()
                if result == (canSave ? .alertThirdButtonReturn : .alertSecondButtonReturn) { return true }
                guard canSave, result == .alertFirstButtonReturn else { return false }
                state = try await session(state.ids)
            }
            return true
        } catch {
            let alert = NSAlert()
            alert.messageText = localized("Не удалось проверить сохранение песен", "Couldn’t verify saved songs")
            alert.informativeText = localized("При выходе временные песни могут быть потеряны. Проверь «Мои песни» и свободное место.", "Unsaved songs may be lost. Check My songs and available storage.")
            alert.addButton(withTitle:localized("Остаться", "Stay"))
            alert.addButton(withTitle:localized("Выйти без сохранения", "Quit without saving")).hasDestructiveAction = true
            return alert.runModal() == .alertSecondButtonReturn
        }
    }
    func applicationShouldTerminate(_ sender: NSApplication) -> NSApplication.TerminateReply {
        guard sidebar, !ending, started, task.isRunning, !test else { return .terminateNow }
        if !checkingQuit {
            checkingQuit = true
            Task { @MainActor in
                let allowed = await self.confirmQuit()
                self.checkingQuit = false
                sender.reply(toApplicationShouldTerminate:allowed)
            }
        }
        return .terminateLater
    }
    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { true }
    func applicationWillTerminate(_ note: Notification) {
        ending = true
        if let escapeMonitor { NSEvent.removeMonitor(escapeMonitor) }
        web.configuration.userContentController.removeScriptMessageHandler(forName:"nabisWindow")
        input.fileHandleForWriting.closeFile()
        if installing && task.isRunning { task.terminate() }
        if task.isRunning { task.waitUntilExit() }
        #if NABIS_UPDATES
        startup?.cancel()
        if !test { MacUpdates.shared.stop() }
        #endif
    }
}

// AppKit updates undo/redo titles in its own language during validation.
// Keep the app's chosen translations, while leaving command validation and
// the responder chain to AppKit. A language change creates a fresh menu.
private final class LocalizedEditItem: NSMenuItem {
    override var title: String {
        get { super.title }
        set { if super.title.isEmpty { super.title = newValue } }
    }
}

let app = NSApplication.shared
let delegate = Host()
app.setActivationPolicy(delegate.probe ? .prohibited : .regular)
app.delegate = delegate
@MainActor private func installMenu() {
    let menu = NSMenu()
    let item = menu.addItem(withTitle:localized("На бис", "NaBis"),action:nil,keyEquivalent:"")
    let sub = NSMenu()
    sub.addItem(withTitle:localized("Завершить «На бис»", "Quit NaBis"),action:#selector(NSApplication.terminate(_:)),keyEquivalent:"q")
    item.submenu = sub
    let edit = menu.addItem(withTitle:localized("Правка", "Edit"),action:nil,keyEquivalent:"")
    let em = NSMenu(title:localized("Правка", "Edit"))
    if sidebar {
        // Let the focused WebKit control manage its own native undo history.
        let undo = LocalizedEditItem(title:localized("Отменить действие", "Undo"),
                                     action:NSSelectorFromString("undo:"),keyEquivalent:"z")
        let redo = LocalizedEditItem(title:localized("Повторить действие", "Redo"),
                                     action:NSSelectorFromString("redo:"),keyEquivalent:"z")
        redo.keyEquivalentModifierMask = [.command, .shift]
        em.addItem(undo)
        em.addItem(redo)
        em.addItem(.separator())
    }
    for (name, action, key) in [(localized("Вырезать", "Cut"),"cut:","x"),(localized("Копировать", "Copy"),"copy:","c"),(localized("Вставить", "Paste"),"paste:","v"),(localized("Выделить всё", "Select All"),"selectAll:","a")] {
        em.addItem(withTitle:name,action:NSSelectorFromString(action),keyEquivalent:key)
    }
    edit.submenu = em
    app.mainMenu = menu
}
app.run()
if delegate.test && !delegate.loaded { exit(1) }
