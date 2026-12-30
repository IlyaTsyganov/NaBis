import Foundation

// Run with tools/mac_feed.swift and tools/mac_update.swift. All swaps take
// place under a new private temporary directory, never in /Applications.
@main struct CheckMacInstall {
    static func main() throws {
        let fm = FileManager.default
        let box = fm.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try fm.createDirectory(at:box,withIntermediateDirectories:true)
        defer { try? fm.removeItem(at:box) }
        let app = box.appendingPathComponent("Installed.app")
        func installed() throws -> MacInstall { try MacInstall(app:app,support:box) }
        func make(_ url: URL, _ version: String, _ id: String = MacInstall.id) throws {
            let folder = url.appendingPathComponent("Contents")
            try fm.createDirectory(at:folder,withIntermediateDirectories:true)
            let dict = ["CFBundleIdentifier":id,"CFBundleExecutable":"NaBis","CFBundleShortVersionString":version]
            try PropertyListSerialization.data(fromPropertyList:dict,format:.xml,options:0)
                .write(to:folder.appendingPathComponent("Info.plist"))
        }
        func mustFail(_ operation: () throws -> Void) {
            do { try operation(); fatalError("unsafe install accepted") } catch { }
        }
        func has(_ v: String) { precondition((try? MacInstall.version(app)) == v) }
        try make(app,"1.6.0")
        do {
            let i = try installed()
            let empty = i.root.appendingPathComponent(UUID().uuidString)
            let busy = i.root.appendingPathComponent(UUID().uuidString)
            for dir in [empty,busy] {
                try fm.createDirectory(at:dir.appendingPathComponent("mount"),withIntermediateDirectories:true)
            }
            try Data().write(to:busy.appendingPathComponent("mount/keep"))
            i.clean()
            precondition(!fm.fileExists(atPath:empty.path) && fm.fileExists(atPath:busy.path))
            mustFail { _ = try installed() }
            mustFail { try i.commit("1.6.1") }
            try make(i.slot,"1.6.1","wrong.id")
            mustFail { try i.commit("1.6.1") }
            try make(i.slot,"1.5.9")
            mustFail { try i.commit("1.5.9") }
            try make(i.slot,"1.6.1")
            mustFail { try i.verifyStaged(next:"1.6.1",profile:box) }
            has("1.6.0")
            try i.commit("1.6.1")
            has("1.6.1")
        }
        do {
            let i = try installed()
            let restored = try i.beginBoot()
            precondition(!restored && i.pending)
            try i.rollback()  // server or WebKit failed before startup
            has("1.6.0")
            precondition(i.rejected == "1.6.1")
        }
        do {
            let i = try installed()
            i.clean()
            try make(i.slot,"1.6.2")
            try i.commit("1.6.2")
        }
        do {
            let i = try installed()
            _ = try i.beginBoot()  // simulate crash without confirmation
        }
        do {
            let i = try installed()
            let recovered = try i.beginBoot()
            precondition(recovered)
            has("1.6.0")
        }
        do {
            let i = try installed()
            i.clean()
            try make(i.slot,"1.6.3")
            try i.commit("1.6.3")
        }
        do {
            let i = try installed()
            _ = try i.beginBoot()
            try i.confirmBoot()
            i.clean()
            has("1.6.3")
            precondition(!i.pending && i.rejected == nil && !fm.fileExists(atPath:i.slot.path))
        }
        print("INSTALL_OK busy, missing, wrong id, older, corrupt, swap, rollback, interrupted boot, healthy boot")
    }
}
