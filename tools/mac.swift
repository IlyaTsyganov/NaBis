import AppKit
import WebKit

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
    private var destination = MusicRoute.home

    func open(_ url: URL) {
        guard MusicRoute.allows(url) else { return }
        if window == nil { createWindow() }
        if window?.isMiniaturized == true { window?.deminiaturize(nil) }
        window?.makeKeyAndOrderFront(nil)
        destination = url
        pause()
        window?.title = "YouTube Music · Загрузка…"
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
            NSButton(title:"Назад", target:self, action:#selector(back)),
            NSButton(title:"Обновить", target:self, action:#selector(reload)),
            NSButton(title:"YouTube Music", target:self, action:#selector(home)),
            NSButton(title:"Войти в YouTube", target:self, action:#selector(login))
        ])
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
            if action.navigationType == .linkActivated { window?.title = "Ссылка вне YouTube и Google" }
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
        window?.title = "Нет соединения с YouTube или Google · Нажми «Обновить»"
    }
    func webView(_ view:WKWebView, didFailProvisionalNavigation navigation:WKNavigation!, withError error:Error) {
        failed(error)
    }
    func webView(_ view:WKWebView, didFail navigation:WKNavigation!, withError error:Error) {
        failed(error)
    }
    func webViewWebContentProcessDidTerminate(_ view:WKWebView) {
        window?.title = "Страница закрылась · Нажми «Обновить»"
    }
}

final class Host: NSObject, NSApplicationDelegate, NSWindowDelegate, WKUIDelegate, WKNavigationDelegate, WKDownloadDelegate, WKScriptMessageHandler {
    private let musicSite = MusicSite()
    let task = Process(), input = Pipe(), output = Pipe()
    var window: NSWindow!
    var web: WKWebView!
    var ending = false, started = false, loaded = false, installing = false
    let installStatus = NSTextField(labelWithString: "")
    let indicator = NSProgressIndicator()
    let launchTime = ProcessInfo.processInfo.systemUptime
    var serverMS = 0, pageMS = 0
    var elapsedMS: Int { Int((ProcessInfo.processInfo.systemUptime - launchTime) * 1000) }
    let test = CommandLine.arguments.contains("--self-test")
    let address = URL(string: "http://127.0.0.1:8765/")!

    func applicationDidFinishLaunching(_ note: Notification) {
        window = NSWindow(contentRect: NSRect(x:0,y:0,width:1180,height:755),
            styleMask:[.titled,.closable,.resizable,.miniaturizable,.fullSizeContentView],backing:.buffered,defer:false)
        window.title = "На бис"
        window.minSize = NSSize(width:620,height:450)
        window.delegate = self
        window.isReleasedWhenClosed = false
        // AppKit retains the real traffic lights, drag area and resizing edges.
        window.titleVisibility = .hidden
        window.titlebarAppearsTransparent = true
        window.titlebarSeparatorStyle = .none
        window.backgroundColor = NSColor(srgbRed:0.067,green:0.067,blue:0.078,alpha:1)
        let config = WKWebViewConfiguration()
        config.userContentController.add(self, name:"nabisWindow")
        config.mediaTypesRequiringUserActionForPlayback = []
        if test { config.websiteDataStore = .nonPersistent() }
        config.preferences.isElementFullscreenEnabled = true
        web = WKWebView(frame:window.contentView!.bounds,configuration:config)
        web.uiDelegate = self
        web.navigationDelegate = self
        web.underPageBackgroundColor = window.backgroundColor
        web.autoresizingMask = [.width, .height]
        window.contentView!.addSubview(web)
        installStatus.textColor = .white
        installStatus.font = .systemFont(ofSize:16, weight:.medium)
        installStatus.alignment = .center
        installStatus.stringValue = "На бис · Открываем сцену"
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
            installStatus.stringValue = "На бис · Проверяем компоненты"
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
            installStatus.stringValue = "Первая установка · Загружаем компоненты"
        case "NABIS_SETUP weights":
            installStatus.stringValue = "Загружаем и проверяем три модели разделения"
        case "NABIS_SETUP verify":
            installStatus.stringValue = "Проверяем звук и скорость Kim Vocal 2"
        case "NABIS_SETUP ready":
            installing = false
            installStatus.stringValue = "Открываем «На бис»"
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
        if command == "state" { syncWindow(); return }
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
        save.nameFieldStringValue = "Текст.lrc"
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
            window.NaBisDesktop && window.NaBisListen && one('#deskNav') && one('#themePicker') &&
            one('#source option') && one('#modelChoice option[value=kim]') &&
            one('#countArc') && one('#songProgress') && !one('#wordLine') &&
            document.scrollingElement.scrollHeight<=innerHeight+1 &&
            getComputedStyle(one('#library')).overflowY==='auto' &&
            getComputedStyle(one('#query')).webkitUserSelect==='text' &&
            getComputedStyle(document.body).webkitUserSelect==='none';
          return JSON.stringify({ok:!!ok,warm,serverMS:\(serverMS),pageMS:\(pageMS),readyMS:\(elapsedMS)});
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
            alert.messageText = "Не удалось открыть «На бис»"
            alert.informativeText = installing
                ? "Проверь интернет и свободное место. Подробности в ~/Library/Application Support/NaBis/setup.log и kim-plan.log."
                : "Закрой предыдущую копию программы и запусти караоке снова."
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
let menu = NSMenu()
let item = menu.addItem(withTitle:"На бис",action:nil,keyEquivalent:"")
let sub = NSMenu()
sub.addItem(withTitle:"Завершить «На бис»",action:#selector(NSApplication.terminate(_:)),keyEquivalent:"q")
item.submenu = sub
let edit = menu.addItem(withTitle:"Правка",action:nil,keyEquivalent:"")
let em = NSMenu(title:"Правка")
for (name, action, key) in [("Вырезать","cut:","x"),("Копировать","copy:","c"),("Вставить","paste:","v"),("Выделить всё","selectAll:","a")] {
    em.addItem(withTitle:name,action:NSSelectorFromString(action),keyEquivalent:key)
}
edit.submenu = em
app.mainMenu = menu
app.run()
if delegate.test && !delegate.loaded { exit(1) }
