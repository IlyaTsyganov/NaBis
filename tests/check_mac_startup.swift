// swiftc tools/mac_feed.swift tools/mac_update.swift tests/check_mac_startup.swift -o /tmp/check-startup
// Exercise the real startup / atomic swap on disposable bundles without a network.
import Foundation

@main @MainActor struct StartupCheck {
    static func main() async throws {
        let files = FileManager.default
        let dir = files.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        let app = dir.appendingPathComponent("Installed.app")
        defer { try? files.removeItem(at:dir) }
        func make(_ url: URL, version: String) throws {
            let contents = url.appendingPathComponent("Contents")
            try files.createDirectory(at:contents,withIntermediateDirectories:true)
            let info = ["CFBundleIdentifier":MacInstall.id, "CFBundleExecutable":"NaBis",
                        "CFBundleShortVersionString":version]
            try PropertyListSerialization.data(fromPropertyList:info,format:.xml,options:0)
                .write(to:contents.appendingPathComponent("Info.plist"))
        }
        func job() throws -> MacInstall { try MacInstall(app:app,support:dir) }
        func version() -> String { try! MacInstall.version(app) }
        func unexpected(_ job: MacInstall) -> Never { fatalError("unexpected restart") }
        try make(app, version:"1.0.0")
        do {
            let u = MacUpdates(), j = try job()
            var snapshots = 0
            let open = await u.start(j, online:{ snapshots += 1; return false },
                                     stage:{ _ in fatalError("offline fetch") },restart:{ unexpected($0) })
            precondition(open && snapshots == 1)
            u.ready()
            let again = await u.start(j, online:{ fatalError("reconnected during session") },
                                      stage:{ _ in fatalError() },restart:{ unexpected($0) })
            precondition(!again && !u.startupFailed())
            try make(j.slot,version:"1.0.1")
            u.stop()
            precondition(version() == "1.0.0" && !j.pending)
        }
        do {
            let u = MacUpdates(), j = try job()
            let open = await u.start(j,online:{ true },stage:{ _ in
                try make(j.slot,version:"1.0.1")
                throw MacInstall.Failure.invalid
            },restart:{ unexpected($0) })
            precondition(open && !files.fileExists(atPath:j.slot.path))
            u.ready()
            u.stop()
            precondition(version() == "1.0.0" && !j.pending)
        }
        do {
            let u = MacUpdates(), j = try job()
            let open = await u.start(j,online:{ true },stage:{ _ in
                try make(j.slot,version:"1.0.1")
                u.stop() // quit while the download / verification is in progress
                return "1.0.1"
            },restart:{ unexpected($0) })
            precondition(!open && version() == "1.0.0" && !j.pending)
        }
        do {
            let u = MacUpdates(), j = try job()
            let open = await u.start(j,online:{ true },stage:{ _ in
                try make(j.slot,version:"1.0.1")
                return "1.0.1"
            },restart:{ _ in
                precondition(version() == "1.0.1")
                throw MacInstall.Failure.failed
            })
            precondition(open && version() == "1.0.0" && !j.pending && j.rejected == "1.0.1")
            u.ready()
            u.stop()
        }
        do {
            let u = MacUpdates(), j = try job()
            var events = [String]()
            let open = await u.start(j,online:{ events.append("network"); return true },stage:{ _ in
                events.append("verify")
                try make(j.slot,version:"1.0.2")
                return "1.0.2"
            },restart:{ _ in
                precondition(version() == "1.0.2" && j.pending)
                events.append("restart")
            })
            precondition(!open && events == ["network","verify","restart"])
        }
        do {
            let u = MacUpdates(), j = try job()
            let open = await u.start(j,online:{ fatalError("duplicate launch check") },
                                     stage:{ _ in fatalError() },restart:{ unexpected($0) })
            precondition(open && j.pending)
            u.ready()
            u.ready()
            precondition(!j.pending && !u.startupFailed())
            u.stop()
            precondition(version() == "1.0.2")
        }
        print("STARTUP_OK offline, reconnect, failed verification, quit, failed restart, swap before session, no repeat")
    }
}
