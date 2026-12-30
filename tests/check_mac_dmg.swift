// End-to-end installer test for a local DMG. The test workspace must be new.
// All three app paths, including the fake previous version, stay inside it.
import Foundation
import CryptoKit

@main struct CheckMacDMG {
    static func main() throws {
        guard CommandLine.arguments.count == 4 else { throw MacInstall.Failure.invalid }
        let source = URL(fileURLWithPath:CommandLine.arguments[1])
        let pub = try String(contentsOfFile:CommandLine.arguments[2],encoding:.utf8)
            .trimmingCharacters(in:.whitespacesAndNewlines)
        let box = URL(fileURLWithPath:CommandLine.arguments[3],isDirectory:true)
        let files = FileManager.default
        try files.createDirectory(at:box, withIntermediateDirectories:false, attributes:[.posixPermissions:0o700])
        let image = box.appendingPathComponent(source.lastPathComponent)
        try files.copyItem(at:source,to:image)
        let handle = try FileHandle(forReadingFrom:image)
        var hash = SHA256(), bytes = 0
        while let block = try handle.read(upToCount:1024*1024), !block.isEmpty {
            hash.update(data:block)
            bytes += block.count
        }
        try handle.close()
        let digest = hash.finalize().map { String(format:"%02x",$0) }.joined()
        let data = Data("\(image.lastPathComponent)\n\(bytes)\n\(digest)\n".utf8)
        let signature = try Data(contentsOf:source.appendingPathExtension("sig"))
        guard let raw = Data(base64Encoded:pub),
              try Curve25519.Signing.PublicKey(rawRepresentation:raw).isValidSignature(signature,for:data)
        else { throw MacInstall.Failure.invalid }
        let parts = image.lastPathComponent.split(separator:"-")
        guard parts.count == 4 else { throw MacInstall.Failure.invalid }
        let next = String(parts[1])
        let app = box.appendingPathComponent("Test.app")
        let contents = app.appendingPathComponent("Contents")
        try files.createDirectory(at:contents,withIntermediateDirectories:true)
        let old = ["CFBundleIdentifier":MacInstall.id,"CFBundleExecutable":"NaBis","CFBundleShortVersionString":"0.0.0"]
        try PropertyListSerialization.data(fromPropertyList:old,format:.xml,options:0)
            .write(to:contents.appendingPathComponent("Info.plist"))
        func instance() throws -> MacInstall { try MacInstall(app:app,support:box) }
        do {
            let job = try instance()
            try job.prepare(image:image,next:next)
            let bundle = try Data(contentsOf:job.slot.appendingPathComponent("Contents/Info.plist"))
            let plist = try PropertyListSerialization.propertyList(from:bundle,format:nil) as? [String:Any]
            guard plist?["NaBisUpdateKey"] as? String == pub else { throw MacInstall.Failure.invalid }
            try job.commit(next)
        }
        do {
            let job = try instance()
            guard job.version == next, try !job.beginBoot() else { throw MacInstall.Failure.invalid }
            try job.rollback()
        }
        do {
            let job = try instance()
            guard job.version == "0.0.0", job.rejected == next else { throw MacInstall.Failure.invalid }
            // Reuse the already verified staged copy to simulate a successful launch.
            try job.commit(next)
        }
        do {
            let job = try instance()
            guard job.version == next, try !job.beginBoot() else { throw MacInstall.Failure.invalid }
            try job.confirmBoot()
            job.clean()
            precondition(!job.pending && job.rejected == nil && !files.fileExists(atPath:job.slot.path))
        }
        print("DMG_OK",next,bytes,digest,"signature, attach, codesign, isolated startup, swap, rollback, confirmation")
    }
}
