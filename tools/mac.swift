import AppKit
import WebKit

// Mirror the web preference so the startup screen and menus are localized
// before the local page has loaded.
private func localized(_ ru: String, _ en: String) -> String {
    UserDefaults.standard.string(forKey: "uiLanguage") == "en" ? en : ru
}

// The official site owns its session. It has no access to the local UI bridge.
enum MusicRoute {
    static let home = URL(string: "https://music.youtube.com/")!
    static let login = URL(string: "https://accounts.google.com/ServiceLogin?service=youtube&hl=ru&continue=https%3A%2F%2Fmusic.youtube.com%2F")!
    static let hosts: Set<String> = [
        "music.youtube.com", "www.youtube.com", "youtube.com", "accounts.youtube.com",
        "accounts.google.com", "myaccount.google.com", "consent.youtube.com", "consent.google.com"
    ]

    static func destination(_ command: String) -> URL? {
        if command == "music:login" { return login }
        if command == "music:home" { return home }
        let prefix = "music:track:"
        guard command.hasPrefix(prefix) else { return nil }
        let id = String(command.dropFirst(prefix.count))
        guard id.utf8.count == 11, id.range(of: "^[A-Za-z0-9_-]{11}$", options: .regularExpression) != nil
            else { return nil }
        return URL(string: "https://music.youtube.com/watch?v=" + id)
    }

    static func allows(_ url: URL?) -> Bool {
        guard let url, url.scheme == "https", url.user == nil, url.password == nil,
              url.port == nil || url.port == 443, let host = url.host else { return false }
        return hosts.contains(host.lowercased())
    }
}

@MainActor
final class MusicSite: NSObject, WKNavigationDelegate, NSWindowDelegate {
    private lazy var store = WKWebsiteDataStore(forIdentifier: UUID(uuidString:"4165862C-7BC0-42D1-928F-21F0C67929DC")!)
    private var window: NSWindow?
    private var browser: WKWebView?
    private weak var toolbar: NSStackView?

    func updateLanguage() {
        for case let button as NSButton in toolbar?.arrangedSubviews ?? [] {
            switch button.action {
            case #selector(back): button.title = localized("Назад", "Back")
            case #selector(reload): button.title = localized("Обновить", "Reload")
            case #selector(login): button.title = localized("Войти в YouTube", "Sign in to YouTube")
            default: break
            }
        }
    }

    private var destination = MusicRoute.home

    func open(_ url: URL) {
        guard MusicRoute.allows(url) else { return }
        if window == nil { createWindow() }
        if window?.isMiniaturized == true { window?.deminiaturize(nil) }
        window?.makeKeyAndOrderFront(nil)
        destination = url
        pause()
        window?.title = localized("YouTube Music · Загрузка…", "YouTube Music · Loading…")
        browser?.load(URLRequest(url: url))
    }

    private func createWindow() {
        let w = NSWindow(contentRect: NSRect(x:0, y:0, width:1020, height:680),
            styleMask:[.titled,.closable,.resizable,.miniaturizable], backing:.buffered, defer:false)
        w.minSize = NSSize(width:680, height:460)
        w.isReleasedWhenClosed = false
        w.delegate = self
        let config = WKWebViewConfiguration()
        config.websiteDataStore = store
        config.mediaTypesRequiringUserActionForPlayback = .all
        config.preferences.isElementFullscreenEnabled = true
        let view = WKWebView(frame:.zero, configuration:config)
        view.navigationDelegate = self
        let bar = NSStackView(views:[
            NSButton(title:localized("Назад", "Back"), target:self, action:#selector(back)),
            NSButton(title:localized("Обновить", "Reload"), target:self, action:#selector(reload)),
            NSButton(title:"YouTube Music", target:self, action:#selector(home)),
            NSButton(title:localized("Войти в YouTube", "Sign in to YouTube"), target:self, action:#selector(login))
        ])
        toolbar = bar
        let root = w.contentView!
        for item in [bar, view] as [NSView] {
            item.translatesAutoresizingMaskIntoConstraints = false
            root.addSubview(item)
        }
        NSLayoutConstraint.activate([
            bar.leadingAnchor.constraint(equalTo:root.leadingAnchor, constant:12),
            bar.topAnchor.constraint(equalTo:root.topAnchor, constant:8),
            view.topAnchor.constraint(equalTo:bar.bottomAnchor, constant:8),
            view.leadingAnchor.constraint(equalTo:root.leadingAnchor),
            view.trailingAnchor.constraint(equalTo:root.trailingAnchor),
            view.bottomAnchor.constraint(equalTo:root.bottomAnchor)
        ])
        w.center()
        window = w
        browser = view
    }

    @objc private func home() { open(MusicRoute.home) }
    @objc private func login() { open(MusicRoute.login) }
    @objc private func back() { if browser?.canGoBack == true { browser?.goBack() } }
    @objc private func reload() {
        if browser?.url == nil { open(destination) } else { browser?.reload() }
    }
    func pause() { browser?.pauseAllMediaPlayback() }
    func close() { window?.close() }
    func windowDidMiniaturize(_ note: Notification) { pause() }
    func windowWillClose(_ note: Notification) {
        pause()
        browser?.stopLoading()
        browser?.navigationDelegate = nil
        browser?.removeFromSuperview()
        browser = nil
        window = nil
        destination = MusicRoute.home
    }

    func webView(_ view:WKWebView, decidePolicyFor action:WKNavigationAction,
                 decisionHandler:@escaping(WKNavigationActionPolicy)->Void) {
        guard let url = action.request.url, !action.shouldPerformDownload else {
            decisionHandler(.cancel)
            return
        }
        if action.targetFrame?.isMainFrame == false {
            decisionHandler(url.scheme == "https" || url.absoluteString == "about:blank" ? .allow : .cancel)
            return
        }
        guard MusicRoute.allows(url) else {
            decisionHandler(.cancel)
            if action.navigationType == .linkActivated { window?.title = localized("Ссылка вне YouTube и Google", "Link outside YouTube and Google") }
            return
        }
        if action.targetFrame == nil {
            decisionHandler(.cancel)
            if action.navigationType == .linkActivated { view.load(action.request) }
            return
        }
        decisionHandler(.allow)
    }
    func webView(_ view:WKWebView, decidePolicyFor response:WKNavigationResponse,
                 decisionHandler:@escaping(WKNavigationResponsePolicy)->Void) {
        let allowed = !response.isForMainFrame || MusicRoute.allows(response.response.url)
        decisionHandler(allowed && response.canShowMIMEType ? .allow : .cancel)
    }
    func webView(_ view:WKWebView, didCommit navigation:WKNavigation!) {
        window?.title = "YouTube Music · " + (view.url?.host ?? "")
    }
    private func failed(_ error: Error) {
        if (error as NSError).code == NSURLErrorCancelled { return }
        window?.title = localized("Нет соединения с YouTube или Google · Нажми «Обновить»", "Can’t connect to YouTube or Google · Click Reload")
    }
    func webView(_ view:WKWebView, didFailProvisionalNavigation navigation:WKNavigation!, withError error:Error) {
        failed(error)
    }
    func webView(_ view:WKWebView, didFail navigation:WKNavigation!, withError error:Error) {
        failed(error)
    }
    func webViewWebContentProcessDidTerminate(_ view:WKWebView) {
        window?.title = localized("Страница закрылась · Нажми «Обновить»", "Page closed · Click Reload")
    }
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
    private let musicSite = MusicSite()
    let task = Process(), input = Pipe(), output = Pipe()
    var window: NSWindow!
    var web: StageWebView!
    var ending = false, started = false, loaded = false, installing = false
    let installStatus = NSTextField(labelWithString: "")
    let indicator = NSProgressIndicator()
    let launchTime = ProcessInfo.processInfo.systemUptime
    var serverMS = 0, pageMS = 0
    var elapsedMS: Int { Int((ProcessInfo.processInfo.systemUptime - launchTime) * 1000) }
    let test = CommandLine.arguments.contains("--self-test")
    let address = URL(string: "http://127.0.0.1:8765/")!

    func applicationDidFinishLaunching(_ note: Notification) {
        installMenu()
        window = NSWindow(contentRect: NSRect(x:0,y:0,width:1180,height:755),
            styleMask:[.titled,.closable,.resizable,.miniaturizable,.fullSizeContentView],backing:.buffered,defer:false)
        window.title = localized("На бис", "NaBis")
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
        config.userContentController.add(self, name:"nabisWindow")
        config.mediaTypesRequiringUserActionForPlayback = []
        if test { config.websiteDataStore = .nonPersistent() }
        config.preferences.isElementFullscreenEnabled = true
        web = StageWebView(frame:window.contentView!.bounds,configuration:config)
        web.uiDelegate = self
        web.navigationDelegate = self
        web.paper = window.backgroundColor
        web.autoresizingMask = [.width, .height]
        let content = window.contentView!
        content.wantsLayer = true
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
        window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps:true)
        let root = Bundle.main.resourceURL!
        task.executableURL = root.appendingPathComponent("runtime/bin/python3.12")
        task.currentDirectoryURL = root.appendingPathComponent("app")
        task.arguments = ["-E","-s","-B","-X","utf8","server.py","--desktop","--no-browser"]
        var env = ProcessInfo.processInfo.environment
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
        if command == "language:en" || command == "language:ru" {
            guard !test else { return }
            let language = String(command.suffix(2))
            if language != UserDefaults.standard.string(forKey: "uiLanguage") {
                UserDefaults.standard.set(language, forKey: "uiLanguage")
                window.title = localized("На бис", "NaBis")
                installMenu()
                musicSite.updateLanguage()
            }
            return
        }
        if command == "state" { syncWindow(); return }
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
        guard !ending, !test else { return }
        if command == "music:close" { musicSite.close() }
        else if let url = MusicRoute.destination(command) { musicSite.open(url) }
    }
    func windowWillClose(_ note: Notification) { musicSite.close() }
    func applicationDidHide(_ note: Notification) { musicSite.pause() }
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
        guard !ending && attempts > 0 && localPage(web.url) else { return }
        let probe = """
        (() => {
          const root=document.documentElement, one=s=>document.querySelector(s);
          if (!root.classList.contains('motion-ready') || one('#startupCover')) return '';
          const warm=window.Encore?.warmup;
          const ok = warm && !warm.fallback && (warm.prepared===10 || warm.reduced) &&
            warm.sounds===3 && warm.worklets===2 && warm.fonts>0 &&
            root.classList.contains('mac-window') && one('#windowBar') && !one('.windowGrip') &&
            (root.classList.contains('native-fullscreen') || one('#windowBar').offsetHeight===\(Int(CaptionDragArea.height))) &&
            !one('main footer .shortcuts').getClientRects().length &&
            document.scrollingElement.scrollWidth<=innerWidth+1 &&
            window.NaBisDesktop && window.NaBisListen && window.NaBisSky && one('#deskNav') && one('#themePicker') &&
            one('#source option') && one('#modelChoice option[value=kim]') &&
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
                return
            }
            if let report = result as? String, !report.isEmpty {
                if !self.test {
                    // Local warmup measurements only. Never record titles, URLs or library data.
                    if let root = FileManager.default.urls(for:.applicationSupportDirectory, in:.userDomainMask).first {
                        let folder = root.appendingPathComponent("NaBis", isDirectory:true)
                        try? FileManager.default.createDirectory(at:folder, withIntermediateDirectories:true)
                        try? Data(report.utf8).write(to:folder.appendingPathComponent("startup.json"), options:.atomic)
                    }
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
    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { true }
    func applicationWillTerminate(_ note: Notification) {
        ending = true
        musicSite.close()
        web.configuration.userContentController.removeScriptMessageHandler(forName:"nabisWindow")
        input.fileHandleForWriting.closeFile()
        if installing && task.isRunning { task.terminate() }
        if task.isRunning { task.waitUntilExit() }
    }
}

let app = NSApplication.shared
let delegate = Host()
app.setActivationPolicy(.regular)
app.delegate = delegate
@MainActor private func installMenu() {
    let menu = NSMenu()
    let item = menu.addItem(withTitle:localized("На бис", "NaBis"),action:nil,keyEquivalent:"")
    let sub = NSMenu()
    sub.addItem(withTitle:localized("Завершить «На бис»", "Quit NaBis"),action:#selector(NSApplication.terminate(_:)),keyEquivalent:"q")
    item.submenu = sub
    let edit = menu.addItem(withTitle:localized("Правка", "Edit"),action:nil,keyEquivalent:"")
    let em = NSMenu(title:localized("Правка", "Edit"))
    for (name, action, key) in [(localized("Вырезать", "Cut"),"cut:","x"),(localized("Копировать", "Copy"),"copy:","c"),(localized("Вставить", "Paste"),"paste:","v"),(localized("Выделить всё", "Select All"),"selectAll:","a")] {
        em.addItem(withTitle:name,action:NSSelectorFromString(action),keyEquivalent:key)
    }
    edit.submenu = em
    app.mainMenu = menu
}
app.run()
if delegate.test && !delegate.loaded { exit(1) }
