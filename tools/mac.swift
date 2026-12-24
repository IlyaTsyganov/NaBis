import AppKit
import WebKit

final class Host: NSObject, NSApplicationDelegate, NSWindowDelegate, WKUIDelegate, WKNavigationDelegate, WKDownloadDelegate {
    let task = Process(), input = Pipe(), output = Pipe()
    var window: NSWindow!
    var web: WKWebView!
    var ending = false, started = false, loaded = false
    let test = CommandLine.arguments.contains("--self-test")
    let address = URL(string: "http://127.0.0.1:8765/")!

    func applicationDidFinishLaunching(_ note: Notification) {
        window = NSWindow(contentRect: NSRect(x:0,y:0,width:1180,height:755),
            styleMask:[.titled,.closable,.resizable,.miniaturizable],backing:.buffered,defer:false)
        window.title = "На бис"
        window.minSize = NSSize(width:620,height:450)
        window.delegate = self
        window.isReleasedWhenClosed = false
        window.appearance = NSAppearance(named: .darkAqua)
        window.backgroundColor = NSColor(srgbRed:0.067,green:0.067,blue:0.078,alpha:1)
        let config = WKWebViewConfiguration()
        config.mediaTypesRequiringUserActionForPlayback = []
        config.preferences.isElementFullscreenEnabled = true
        web = WKWebView(frame:window.contentView!.bounds,configuration:config)
        web.uiDelegate = self
        web.navigationDelegate = self
        web.underPageBackgroundColor = window.backgroundColor
        window.contentView = web
        window.center()
        window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps:true)
        let root = Bundle.main.resourceURL!
        task.executableURL = root.appendingPathComponent("runtime/bin/python3.12")
        task.currentDirectoryURL = root.appendingPathComponent("app")
        task.arguments = ["-E","-s","-B","-X","utf8","server.py","--desktop","--no-browser"]
        var env = ProcessInfo.processInfo.environment
        env["SSL_CERT_FILE"] = root.appendingPathComponent("runtime/lib/python3.12/site-packages/certifi/cacert.pem").path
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
                if lines.contains("NABIS_READY") {
                    DispatchQueue.main.async {
                        if !self.started {
                            self.started = true
                            self.web.load(URLRequest(url:self.address))
                        }
                    }
                }
                lines = String(lines.suffix(16))
            }
        }
        DispatchQueue.main.asyncAfter(deadline:.now()+45) {
            if !self.started || (self.test && !self.loaded) { self.fail() }
        }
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
    func webView(_ view:WKWebView, didFinish navigation:WKNavigation!) {
        if test { checkInterface() }
    }
    func checkInterface() {
        web.evaluateJavaScript("!!(document.querySelector('#source option') && document.querySelector('#countArc') && document.querySelector('#songProgress'))") { result,err in
            if (result as? Bool) == true {
                self.loaded = true
                print("NABIS_GUI_OK")
                NSApp.terminate(nil)
            } else {
                DispatchQueue.main.asyncAfter(deadline:.now()+0.2) { self.checkInterface() }
            }
        }
    }
    func fail() {
        if ending { return }
        if !test {
            let alert = NSAlert()
            alert.messageText = "Не удалось открыть «На бис»"
            alert.informativeText = "Закрой предыдущую копию программы и запусти караоке снова."
            alert.runModal()
        }
        NSApp.terminate(nil)
    }
    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { true }
    func applicationWillTerminate(_ note: Notification) {
        ending = true
        input.fileHandleForWriting.closeFile()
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
